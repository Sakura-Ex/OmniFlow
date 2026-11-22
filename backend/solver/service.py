"""Solve validated sparse linear programs with explicit lexicographic stages."""

from dataclasses import dataclass
from collections.abc import Mapping, Sequence
import logging
from math import fsum, isfinite
from time import perf_counter
from typing import Any, Literal

import numpy as np
from pydantic import ValidationError
from scipy.optimize import linprog
from scipy.sparse import coo_matrix, csr_matrix, vstack

from .numerics import (
    NumericalFailure, condition_objective, condition_rows,
    explicit_bounds, native_options, primal_passes, verify_optimality,
)
from .schema import (
    BoundSlack, Diagnostic, FeasibilityEvidence, LPRequest, LPResponse, ModelStats,
    Objective, ObjectiveResult, RowResidual, Solution, SparseRows, Timings, Status, StageStatus,
)

logger = logging.getLogger(__name__)

type _Candidate = tuple[np.ndarray, FeasibilityEvidence]
type _TerminalStageStatus = Literal["infeasible", "unbounded", "limit_reached", "solver_error"]


@dataclass(frozen=True)
class _CompletedStage:
    """Carry a verified optimum with representable objective and lock evidence."""

    candidate: _Candidate
    value: float
    normalized_value: float
    lock_upper: float


@dataclass(frozen=True)
class _IncumbentStage:
    """Carry a verified interrupted-stage candidate without an optimality claim."""

    candidate: _Candidate
    value: float
    normalized_value: float


@dataclass(frozen=True)
class _FailedStage:
    """Stop a stage without publishable candidate evidence."""

    status: _TerminalStageStatus


type _StageOutcome = _CompletedStage | _IncumbentStage | _FailedStage


@dataclass(frozen=True)
class SolverLimits:
    """Set server-owned size and budget limits."""

    max_threads: int = 1
    max_variables: int = 50_000
    max_rows: int = 100_000
    max_nonzeros: int = 1_000_000
    max_objective_layers: int = 32
    max_time_limit_ms: float = 60_000

    def __post_init__(self) -> None:
        """Reject invalid server configuration before handling a model.

        Raises:
            ValueError: If a model size cap is negative or not an integer,
                the thread count is not a positive integer, or the time cap
                is not finite and positive.
        """
        for value in (
            self.max_variables, self.max_rows, self.max_nonzeros, self.max_objective_layers,
        ):
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise ValueError("Model size limits must be nonnegative integers")
        for time_limit in (
            self.max_time_limit_ms,
        ):
            if not isfinite(time_limit) or time_limit < 0:
                raise ValueError("Solver time limit must be finite and nonnegative")
        if isinstance(self.max_threads, bool) or not isinstance(self.max_threads, int) or self.max_threads < 1:
            raise ValueError("Native thread limit must be a positive integer")
        if self.max_time_limit_ms == 0:
            raise ValueError("The server time limit must be positive")


class InvalidModel(ValueError):
    """Carry a structured model error raised before the optimizer is called."""

    def __init__(self, diagnostic: Diagnostic):
        """Retain the diagnostic for a JSON-safe invalid_model response.

        Args:
            diagnostic: Located validation issue suitable for the LP response.
        """
        super().__init__(diagnostic.message)
        self.diagnostic = diagnostic


@dataclass(frozen=True)
class CompiledObjective:
    """Keep raw coefficients for reporting and normalized coefficients for solving."""

    spec: Objective | None
    raw: csr_matrix
    normalized: csr_matrix


@dataclass(frozen=True)
class ObjectiveLock:
    """Represent a previously proven objective's normalized upper bound."""

    objective_id: str
    coefficients: csr_matrix
    upper: float


@dataclass(frozen=True)
class CompiledModel:
    """Retain sparse data, explicit bounds and stable caller identities."""

    request: LPRequest
    equalities: csr_matrix
    inequalities: csr_matrix
    objectives: list[CompiledObjective]
    stats: ModelStats
    constant_conflicts: list[Diagnostic]


def _invalid(code: str, message: str, path: list[str | int]) -> None:
    """Raise a located validation error.

    Args:
        code: Stable validation diagnostic code.
        message: Human-readable explanation.
        path: Field path within the LP request.

    Raises:
        InvalidModel: Always, with the supplied diagnostic.
    """
    raise InvalidModel(Diagnostic(code=code, message=message, path=path))


def _unique(values: Sequence[str | int], path: list[str | int]) -> None:
    """Reject duplicate stable identities and ambiguous objective priorities."""
    seen: set[str | int] = set()
    for index, value in enumerate(values):
        if value in seen:
            _invalid("duplicate_id", "Identities and objective priorities must be unique", [*path, index])
        seen.add(value)


def _sum_entries(entries: list[tuple[int, int, float]]) -> dict[tuple[int, int], float]:
    """Sum duplicate coordinates accurately and remove only exact zero sums.

    Args:
        entries: Additive row, column, and coefficient triplets.

    Returns:
        Finite nonzero sums keyed by sparse coordinates.

    Raises:
        InvalidModel: If any coordinate sum is nonfinite or overflows.
    """
    groups: dict[tuple[int, int], list[float]] = {}
    for row, col, value in entries:
        groups.setdefault((row, col), []).append(value)
    result: dict[tuple[int, int], float] = {}
    for coordinate, values in groups.items():
        try:
            value = fsum(values)
        except (ValueError, OverflowError):
            _invalid("nonfinite_sum", "Duplicate coefficients overflowed", [])
        if not isfinite(value):
            _invalid("nonfinite_sum", "Duplicate coefficients must sum to a finite value", [])
        if value != 0:
            result[coordinate] = value
    return result


def _matrix(entries: list[tuple[int, int, float]], shape: tuple[int, int]) -> csr_matrix:
    """Build CSR directly from canonical triplets without a dense intermediate."""
    reduced = _sum_entries(entries)
    coordinates = sorted(reduced)
    return coo_matrix((
        np.asarray([reduced[key] for key in coordinates], dtype=np.float64),
        (np.asarray([key[0] for key in coordinates], dtype=np.intp),
         np.asarray([key[1] for key in coordinates], dtype=np.intp)),
    ), shape=shape, dtype=np.float64).tocsr()


def _validate_rows(rows: SparseRows, columns: int, name: str) -> None:
    """Check row dimensions and every triplet index before sparse construction."""
    if len(rows.row_ids) != len(rows.rhs):
        _invalid("dimension_mismatch", "Row identities and right-hand sides must align", [name, "rhs"])
    for index, entry in enumerate(rows.entries):
        if entry.row >= len(rows.row_ids) or entry.col >= columns:
            _invalid("index_out_of_range", "Sparse coefficient index is out of range", [name, "entries", index])


def _compile(request: LPRequest, limits: SolverLimits) -> CompiledModel:
    """Validate model invariants and construct sparse coefficient matrices.

    Args:
        request: Schema-validated LP request.
        limits: Server-owned dimension, entry, and budget limits.

    Returns:
        Sparse equality and inequality matrices, sorted objective stages,
        canonical counts, and diagnostics for inconsistent constant rows.

    Raises:
        InvalidModel: If the request violates model invariants or server limits.
        NumericalFailure: If objective normalization loses a coefficient.
    """
    columns = len(request.variables)
    rows = len(request.equalities.row_ids) + len(request.inequalities.row_ids)
    # Count submitted entries, including duplicates, to bound preprocessing work.
    nonzeros = len(request.equalities.entries) + len(request.inequalities.entries)
    nonzeros += sum(len(objective.coefficients) for objective in request.objectives)
    for actual, maximum, field in (
        (columns, limits.max_variables, "variables"), (rows, limits.max_rows, "equalities"),
        (nonzeros, limits.max_nonzeros, "entries"),
        (len(request.objectives), limits.max_objective_layers, "objectives"),
    ):
        if actual > maximum:
            _invalid("model_size_limit", "The model exceeds a server-owned resource limit", [field])
    if request.solver_options.time_limit_ms > limits.max_time_limit_ms:
        _invalid("time_limit_exceeded", "The requested budget exceeds the server limit", ["solver_options", "time_limit_ms"])
    _unique([variable.id for variable in request.variables], ["variables"])
    _unique(request.equalities.row_ids + request.inequalities.row_ids, ["row_ids"])
    _unique([objective.id for objective in request.objectives], ["objectives"])
    _unique([objective.priority for objective in request.objectives], ["objectives", "priority"])
    for index, variable in enumerate(request.variables):
        if variable.lower is not None and variable.upper is not None and variable.lower > variable.upper:
            _invalid("inverted_bounds", "The lower bound exceeds the upper bound", ["variables", index])
    _validate_rows(request.equalities, columns, "equalities")
    _validate_rows(request.inequalities, columns, "inequalities")
    equalities = _matrix(
        [(entry.row, entry.col, entry.value) for entry in request.equalities.entries],
        (len(request.equalities.row_ids), columns),
    )
    inequalities = _matrix(
        [(entry.row, entry.col, entry.value) for entry in request.inequalities.entries],
        (len(request.inequalities.row_ids), columns),
    )
    objectives = []
    for objective in sorted(request.objectives, key=lambda item: item.priority):
        for index, coefficient in enumerate(objective.coefficients):
            if coefficient.col >= columns:
                _invalid("index_out_of_range", "Objective coefficient index is out of range", ["objectives", objective.id, "coefficients", index])
        raw = _matrix([(0, item.col, item.value) for item in objective.coefficients], (1, columns))
        normalized = raw.copy()
        with np.errstate(over="ignore", under="ignore", invalid="ignore"):
            normalized.data = raw.data / objective.normalization_scale
        if not np.all(np.isfinite(normalized.data)) or np.any(normalized.data == 0):
            raise NumericalFailure("Objective normalization must preserve finite nonzero coefficients", ["objectives", objective.id, "normalization_scale"])
        objectives.append(CompiledObjective(objective, raw, normalized))
    stats = ModelStats(
        variables=columns, equality_rows=equalities.shape[0], inequality_rows=inequalities.shape[0],
        matrix_nonzeros=equalities.nnz + inequalities.nnz,
        objective_nonzeros=sum(item.raw.nnz for item in objectives), objective_layers=len(objectives),
    )
    if not objectives:
        zero = csr_matrix((1, columns), dtype=float)
        objectives.append(CompiledObjective(None, zero, zero))
    constant_conflicts = []
    for matrix, source, equality in (
        (equalities, request.equalities, True), (inequalities, request.inequalities, False),
    ):
        for row, count in enumerate(np.diff(matrix.indptr)):
            if count == 0 and (source.rhs[row] != 0 if equality else source.rhs[row] < 0):
                constant_conflicts.append(Diagnostic(
                    code="constant_row_infeasible", message="A zero-coefficient row has an incompatible nonzero right-hand side",
                    row_id=source.row_ids[row],
                ))
    return CompiledModel(request, equalities, inequalities, objectives, stats, constant_conflicts)


def _finite(value: float) -> float:
    """Reject unrepresentable original-unit evidence."""
    if not isfinite(value):
        raise ValueError("Nonfinite evidence arithmetic")
    return value


def _product(left: float, right: float) -> float:
    """Reject overflow and nonzero multiplication lost to zero."""
    value = _finite(left * right)
    if value == 0 and left != 0 and right != 0:
        raise ValueError("Evidence product underflow")
    return value


def _activities(matrix: csr_matrix, x: np.ndarray) -> list[float]:
    """Accurately sum checked products of canonical, column-sorted rows."""
    return [_finite(fsum(_product(float(matrix.data[i]), float(x[matrix.indices[i]]))
                        for i in range(matrix.indptr[row], matrix.indptr[row + 1])))
            for row in range(matrix.shape[0])]


def _verify(model: CompiledModel, x: np.ndarray, locks: list[ObjectiveLock], limits: SolverLimits) -> FeasibilityEvidence:
    """Back-substitute every original row, objective lock and explicit bound."""
    abs_tol = 1e-7
    rel_tol = 1e-9
    row_checks: list[RowResidual] = []
    bound_checks: list[BoundSlack] = []
    row_sets: list[tuple[csr_matrix, list[float], list[str], Literal["equality", "inequality", "objective_lock"]]] = [
        (model.equalities, model.request.equalities.rhs, model.request.equalities.row_ids, "equality"),
        (model.inequalities, model.request.inequalities.rhs, model.request.inequalities.row_ids, "inequality"),
    ]
    row_sets.extend((lock.coefficients, [lock.upper], [lock.objective_id], "objective_lock") for lock in locks)
    with np.errstate(over="raise", invalid="raise"):
        for matrix, rhs_values, ids, kind in row_sets:
            activities = _activities(matrix, x)
            for row, row_id in enumerate(ids):
                activity, rhs = float(activities[row]), rhs_values[row]
                residual = _finite(activity - rhs)
                tolerance = _finite(abs_tol + _product(rel_tol, max(abs(rhs), abs(activity))))
                violation = abs(residual) if kind == "equality" else max(0.0, residual)
                row_checks.append(RowResidual(
                    row_id=row_id, kind=kind, activity=activity, rhs=rhs, residual=residual,
                    slack=None if kind == "equality" else -residual,
                    tolerance=tolerance, violation=violation, passed=violation <= tolerance,
                ))
        for index, variable in enumerate(model.request.variables):
            value = float(x[index])
            lower_slack = None if variable.lower is None else _finite(value - variable.lower)
            upper_slack = None if variable.upper is None else _finite(variable.upper - value)
            scales = [max(abs(value), abs(bound)) for bound in (variable.lower, variable.upper) if bound is not None]
            tolerance = min(_finite(abs_tol + _product(rel_tol, scale)) for scale in (scales or [abs(value)]))
            violation = max(0.0, -(lower_slack or 0), -(upper_slack or 0))
            bound_checks.append(BoundSlack(
                variable_id=variable.id, value=value, lower_slack=lower_slack, upper_slack=upper_slack,
                tolerance=tolerance, violation=violation, passed=violation <= tolerance,
            ))
    checks: list[RowResidual | BoundSlack] = [*row_checks, *bound_checks]
    return FeasibilityEvidence(
        passed=all(item.passed for item in checks),
        absolute_tolerance=abs_tol, relative_tolerance=rel_tol,
        max_violation=max((item.violation for item in checks), default=0.0),
        row_residuals=row_checks, bound_slacks=bound_checks,
    )


def _candidate(model: CompiledModel, candidate: Any, locks: list[ObjectiveLock], limits: SolverLimits) -> _Candidate | None:
    """Accept only finite, correctly sized vectors with complete residual evidence."""
    if candidate is None:
        return None
    try:
        x = np.asarray(candidate, dtype=float)
        if x.shape != (len(model.request.variables),) or not np.all(np.isfinite(x)):
            return None
        evidence = _verify(model, x, locks, limits)
        return (x, evidence) if evidence.passed else None
    except (ValueError, TypeError, OverflowError, FloatingPointError, ValidationError):
        return None


def _values(objective: CompiledObjective, x: np.ndarray) -> tuple[float, float]:
    """Evaluate both reported and normalized objective values with finite checks."""
    with np.errstate(over="raise", invalid="raise"):
        raw = _activities(objective.raw, x)[0]
        normalized = _activities(objective.normalized, x)[0]
    if not isfinite(raw) or not isfinite(normalized):
        raise ValueError("Nonfinite objective value")
    return raw, normalized


def solve_lp(payload: LPRequest | Mapping[str, Any], *, limits: SolverLimits | None = None) -> LPResponse:
    """Solve generic sparse LP stages within one shared wall-clock budget.

    Args:
        payload: Versioned LP request or JSON-compatible mapping. Both forms
            undergo wire and semantic validation. The caller defines the units
            of each variable and row and supplies the objective normalization.
        limits: Server caps on model size, native threads and wall-clock
            time. Use the service defaults when omitted.

    Returns:
        Structured outcome with diagnostics and timings in milliseconds. Success
        includes a verified solution. A limit_reached outcome may include a
        verified incumbent. Invalid input returns invalid_model.
    """
    started = perf_counter()
    server_limits = limits or SolverLimits()
    try:
        # Public callers may supply mutable or constructed models, so validate their wire data.
        data = payload.model_dump() if isinstance(payload, LPRequest) else payload
        request = LPRequest.model_validate(data)
    except ValidationError as error:
        return _invalid_request(error, started=started)
    return _solve_validated(request, limits=server_limits, started=started)


def _invalid_request(error: ValidationError, *, started: float) -> LPResponse:
    """Report request validation errors using diagnostic codes and field paths.

    Args:
        error: Wire schema validation failure.
        started: Monotonic timestamp in seconds at the start of validation.

    Returns:
        An invalid_model response containing diagnostics and elapsed timing.
    """
    return LPResponse(
        request_id=None, document_revision=None, compiler_fingerprint=None,
        status="invalid_model", solution=None, objective_results=[], model_stats=None,
        diagnostics=[Diagnostic(code=item["type"], message=item["msg"], path=list(item["loc"]))
                     for item in error.errors(include_input=False, include_context=False, include_url=False)],
        timings=Timings(queue_ms=0, solve_ms=0, total_ms=max(0, (perf_counter() - started) * 1000)),
    )


def _solve_validated(request: LPRequest, *, limits: SolverLimits | None = None,
                     started: float | None = None) -> LPResponse:
    """Solve a schema-validated request; retain semantic checks and one shared budget.

    Internal callers own schema validation and must not pass mutated wire data.
    Public entry validation time is charged through ``started``; runtime callers
    supply the remaining budget after validating inside their bounded worker.

    Args:
        request: Validated LP request and its active time budget.
        limits: Server caps on model size, native threads and wall-clock time.
        started: Monotonic timestamp to include time already spent validating.

    Returns:
        Verified LP outcome with per-stage evidence and diagnostics.
    """
    started = perf_counter() if started is None else started
    server_limits = limits or SolverLimits()
    model: CompiledModel | None = None
    stages: list[ObjectiveResult] = []
    diagnostics: list[Diagnostic] = []
    retained: _Candidate | None = None
    solve_ms = 0.0

    def response(status: Status) -> LPResponse:
        """Assemble a finite response without echoing invalid untrusted metadata."""
        solution = None
        if retained is not None and status in ("success", "limit_reached"):
            solution = Solution(
                variable_ids=[bound.variable_id for bound in retained[1].bound_slacks],
                values=retained[0].tolist(), feasibility=retained[1],
            )
        return LPResponse(
            request_id=request.request_id,
            document_revision=request.document_revision,
            compiler_fingerprint=request.compiler_fingerprint,
            status=status, solution=solution, objective_results=stages, diagnostics=diagnostics,
            model_stats=model.stats if model else None,
            timings=Timings(queue_ms=0, solve_ms=solve_ms, total_ms=max(0, (perf_counter() - started) * 1000)),
        )

    try:
        model = _compile(request, server_limits)
    except InvalidModel as error:
        diagnostics.append(error.diagnostic)
        return response("invalid_model")
    except NumericalFailure as error:
        diagnostics.append(error.diagnostic)
        return response("solver_error")

    deadline = started + request.solver_options.time_limit_ms / 1000

    def check_budget() -> None:
        """Include conditioning and numerical verification in the shared deadline."""
        if perf_counter() >= deadline:
            raise TimeoutError("Request budget exhausted")

    locks: list[ObjectiveLock] = []

    def finalize_stage(objective: CompiledObjective, status: StageStatus,
                       candidate: _Candidate | None) -> _StageOutcome:
        """Finalize objective evidence once; only completed stages own a lock."""
        nonlocal retained
        if status != "optimal" and status != "limit_reached":
            return _FailedStage(status)
        if candidate is None:
            return _FailedStage("solver_error" if status == "optimal" else status)
        spec = objective.spec
        try:
            raw_value, normalized_value = _values(objective, candidate[0])
            if status == "optimal" and perf_counter() >= deadline:
                status = "limit_reached"
            if status == "optimal":
                tolerance = _finite(spec.abs_tolerance + _product(spec.rel_tolerance, abs(normalized_value))) if spec else 0.0
                lock_upper = _finite(normalized_value + tolerance)
                retained = candidate
                return _CompletedStage(candidate, raw_value, normalized_value, lock_upper)
            if retained is None or normalized_value <= _values(objective, retained[0])[1]:
                retained = candidate
            return _IncumbentStage(candidate, raw_value, normalized_value)
        except (ValueError, OverflowError, FloatingPointError):
            diagnostics.append(Diagnostic(code="nonfinite_objective", message="The objective value or lock could not be represented finitely", objective_id=spec.id if spec else None))
            return _FailedStage("solver_error")

    for objective in model.objectives:
        remaining = deadline - perf_counter()
        if remaining <= 0:
            diagnostics.append(Diagnostic(code="time_budget_exhausted", message="The total request budget expired before the next stage", objective_id=objective.spec.id if objective.spec else None))
            return response("limit_reached")
        stage_started = perf_counter()
        spec = objective.spec
        stage_status: StageStatus = "solver_error"
        candidate = None
        try:
            if model.constant_conflicts:
                diagnostics.extend(model.constant_conflicts)
                stage_status = "infeasible"
            elif not request.variables:
                # SciPy rejects zero variables; the same residual verifier handles constants.
                candidate = _candidate(model, [], locks, server_limits)
                stage_status = "optimal" if candidate is not None else "infeasible"
            else:
                inequality_matrix = model.inequalities
                rhs = list(request.inequalities.rhs)
                if locks:
                    inequality_matrix = vstack([inequality_matrix, *(lock.coefficients for lock in locks)], format="csr")
                    rhs.extend(lock.upper for lock in locks)
                eq, eq_rhs = condition_rows(model.equalities, request.equalities.rhs,
                    [["equalities", row] for row in request.equalities.row_ids], check_budget)
                ub, ub_rhs = condition_rows(inequality_matrix, rhs,
                    [["inequalities", row] for row in request.inequalities.row_ids]
                    + [["objectives", lock.objective_id, "lock"] for lock in locks], check_budget)
                c = condition_objective(objective.normalized, spec.id if spec else None)
                lower, upper = explicit_bounds(request.variables)
                remaining = deadline - perf_counter()
                if remaining <= 0:
                    stage_status = "limit_reached"
                else:
                    optimizer_started = perf_counter()
                    try:
                        result = linprog(
                            c, A_eq=eq if eq.shape[0] else None,
                            b_eq=eq_rhs if eq.shape[0] else None,
                            A_ub=ub if ub.shape[0] else None,
                            b_ub=ub_rhs if ub.shape[0] else None,
                            bounds=[(variable.lower, variable.upper) for variable in request.variables],
                            method="highs", options=native_options(time_limit=remaining, threads=server_limits.max_threads),
                        )
                    finally:
                        solve_ms += max(0, (perf_counter() - optimizer_started) * 1000)
                    native_statuses: dict[int, StageStatus] = {0: "optimal", 1: "limit_reached", 2: "infeasible", 3: "unbounded"}
                    stage_status = native_statuses.get(result.status, "solver_error")
                    if stage_status == "optimal" and not result.success:
                        stage_status = "solver_error"
                    if stage_status in ("optimal", "limit_reached"):
                        candidate = _candidate(model, result.x, locks, server_limits)
                        if candidate is not None and not primal_passes(candidate[0], eq, eq_rhs, ub, ub_rhs, lower, upper):
                            candidate = None
                        if stage_status == "optimal" and candidate is None:
                            stage_status = "solver_error"
                            diagnostics.append(Diagnostic(code="invalid_solution", message="The optimizer's solution failed finite, residual or bound validation", objective_id=spec.id if spec else None))
                        if stage_status == "optimal" and candidate is not None:
                            verify_optimality(result, c, candidate[0], eq, eq_rhs, ub, ub_rhs, lower, upper, check_budget)
            check_budget()
        except TimeoutError:
            stage_status = "limit_reached"
            diagnostics.append(Diagnostic(code="time_budget_exhausted", message="The request budget expired during numerical preparation or validation", objective_id=spec.id if spec else None))
        except NumericalFailure as error:
            stage_status = "solver_error"
            candidate = None
            error.diagnostic.objective_id = spec.id if spec else None
            path = error.diagnostic.path
            if len(path) > 1 and path[0] == "variables" and isinstance(path[1], int):
                error.diagnostic.variable_id = request.variables[path[1]].id
            diagnostics.append(error.diagnostic)
        except Exception:
            logger.exception("Optimizer stage failed request_id=%s objective_id=%s", request.request_id, spec.id if spec else None)
            diagnostics.append(Diagnostic(code="solver_exception", message="The optimizer failed to execute or returned malformed data", objective_id=spec.id if spec else None))
            stage_status = "solver_error"
            candidate = None

        outcome = finalize_stage(objective, stage_status, candidate)
        if isinstance(outcome, _FailedStage) and outcome.status == "infeasible" and locks:
            outcome = _FailedStage("solver_error")
            diagnostics.append(Diagnostic(code="objective_lock_infeasible", message="A later stage contradicted an already verified feasible solution", objective_id=spec.id if spec else None))
        stage_status = ("optimal" if isinstance(outcome, _CompletedStage) else
                        "limit_reached" if isinstance(outcome, _IncumbentStage) else outcome.status)
        stages.append(ObjectiveResult(
            objective_id=spec.id if spec else None, priority=spec.priority if spec else None,
            status=stage_status, proven_optimal=isinstance(outcome, _CompletedStage),
            value=None if isinstance(outcome, _FailedStage) else outcome.value,
            normalized_value=None if isinstance(outcome, _FailedStage) else outcome.normalized_value,
            normalization_scale=spec.normalization_scale if spec else 1.0,
            abs_tolerance=spec.abs_tolerance if spec else 0.0,
            rel_tolerance=spec.rel_tolerance if spec else 0.0,
            lock_upper=outcome.lock_upper if isinstance(outcome, _CompletedStage) else None,
            elapsed_ms=max(0, (perf_counter() - stage_started) * 1000),
            feasibility=None if isinstance(outcome, _FailedStage) else outcome.candidate[1],
        ))
        if isinstance(outcome, _CompletedStage):
            if spec:
                locks.append(ObjectiveLock(spec.id, objective.normalized, outcome.lock_upper))
            retained = _candidate(model, outcome.candidate[0], locks, server_limits)
            if retained is None:
                diagnostics.append(Diagnostic(code="invalid_objective_lock", message="The verified optimum did not satisfy its objective lock", objective_id=spec.id if spec else None))
                return response("solver_error")
        else:
            terminal_status = outcome.status if isinstance(outcome, _FailedStage) else "limit_reached"
            if not diagnostics or diagnostics[-1].objective_id != (spec.id if spec else None):
                diagnostics.append(Diagnostic(code=terminal_status, message=f"Optimization stopped with {terminal_status}", objective_id=spec.id if spec else None))
            if terminal_status == "limit_reached" and retained is not None:
                # Reverify the retained vector against all locks active in the interrupted stage.
                retained = _candidate(model, retained[0], locks, server_limits)
            return response(terminal_status)
    if perf_counter() > deadline:
        diagnostics.append(Diagnostic(code="time_budget_exhausted", message="The total request budget expired during final validation"))
        return response("limit_reached")
    return response("success")
