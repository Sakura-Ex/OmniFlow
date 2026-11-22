"""Condition native LP inputs and verify candidates using objective bounds.

An exact bound can prove a zero candidate optimal. The general primal/dual
check uses bounded precision. Native infeasible/unbounded classifications have
no independent ray/Farkas verification.
"""

from collections import deque
from collections.abc import Callable, Sequence
from math import fsum, isfinite, nextafter, inf
from typing import Any, TypedDict

import numpy as np
from scipy.sparse import csr_matrix, vstack

from .schema import Diagnostic, Variable


class _NativeThresholds(TypedDict):
    """Type the numerical policy forwarded unchanged to HiGHS."""

    small_matrix_value: float
    large_matrix_value: float
    infinite_bound: float
    infinite_cost: float
    primal_feasibility_tolerance: float
    dual_feasibility_tolerance: float


class _NativeOptions(_NativeThresholds):
    """Add the per-call budget and server-owned native thread limit."""

    time_limit: float
    threads: int


# Explicitly forwarded to HiGHS; do not rely on installation-specific defaults.
SMALL_MATRIX = 1e-9
INFINITE_BOUND = 1e20
NATIVE_OPTIONS: _NativeThresholds = {
    "small_matrix_value": SMALL_MATRIX, "large_matrix_value": 1e15,
    "infinite_bound": INFINITE_BOUND, "infinite_cost": 1e20,
    "primal_feasibility_tolerance": 1e-7, "dual_feasibility_tolerance": 1e-7,
}
PRIMAL_PRECISION = 1e-7
OPTIMALITY_PRECISION = 1e-7


def native_options(*, time_limit: float, threads: int) -> _NativeOptions:
    """Combine native numerical policy with the remaining budget and thread cap.

    Args:
        time_limit: Remaining native execution budget in seconds.
        threads: Server-owned limit on native solver threads.

    Returns:
        HiGHS options for this invocation.
    """
    return {**NATIVE_OPTIONS, "time_limit": time_limit, "threads": threads}


class NumericalFailure(ValueError):
    """Carry a located numerical failure without changing the wire status set."""

    def __init__(self, message: str, path: list[str | int], *, code: str = "unsupported_numerical_range"):
        """Build a numerical diagnostic linked to a wire field.

        Args:
            message: Safe diagnostic text.
            path: Request field path, optionally including a row or objective ID.
            code: Stable diagnostic code returned to callers.
        """
        super().__init__(message)
        self.diagnostic = Diagnostic(code=code, message=message, path=path)
        match path:
            case ["equalities" | "inequalities", str(row_id), *_]:
                self.diagnostic.row_id = row_id
            case ["objectives", str(objective_id), *_]:
                self.diagnostic.objective_id = objective_id


def condition_rows(matrix: csr_matrix, rhs: Sequence[float], paths: Sequence[Sequence[str | int]], check: Callable[[], None]) -> tuple[csr_matrix, np.ndarray]:
    """Scale each row and its right-hand side by the largest coefficient magnitude.

    Args:
        matrix: Original sparse row coefficients.
        rhs: Original right-hand sides in the same row order.
        paths: Wire diagnostic locations in the same row order.
        check: Deadline check called before conditioning each row.

    Returns:
        A conditioned sparse matrix and dense right-hand sides for HiGHS.

    Raises:
        NumericalFailure: If conditioning would exceed the supported native
            range or change a nonzero term into zero.
        TimeoutError: If the deadline check detects an expired budget.
    """
    result = matrix.copy()
    bounds = np.asarray(rhs, dtype=float).copy()
    for row, path in enumerate(paths):
        check()
        start, end = result.indptr[row:row + 2]
        values = result.data[start:end]
        scale = float(np.max(np.abs(values))) if len(values) else 1.0
        with np.errstate(over="ignore", under="ignore", invalid="ignore"):
            values /= scale
            bounds[row] /= scale
        if (not np.all(np.isfinite(values)) or np.any(np.abs(values) <= SMALL_MATRIX)
                or not isfinite(bounds[row]) or abs(bounds[row]) >= INFINITE_BOUND
                or (rhs[row] != 0 and bounds[row] == 0)):
            raise NumericalFailure("Conditioned row exceeds the supported native coefficient or right-hand-side range", list(path))
    return result, bounds


def condition_objective(objective: csr_matrix, objective_id: str | None) -> np.ndarray:
    """Build the dense cost vector for the native solve.

    Args:
        objective: Sparse single-row objective with canonical variable indices.
        objective_id: Objective identity for diagnostics, if there is one.

    Returns:
        Dense costs scaled by their largest magnitude. Business objective
        values are evaluated separately using the original scale.

    Raises:
        NumericalFailure: If scaling yields a nonfinite or zero coefficient.
    """
    c = np.zeros(objective.shape[1], dtype=float)
    if objective.nnz:
        with np.errstate(over="ignore", under="ignore", invalid="ignore"):
            values = objective.data / np.max(np.abs(objective.data))
        if not np.all(np.isfinite(values)) or np.any(values == 0):
            raise NumericalFailure("Objective conditioning lost a finite nonzero coefficient", ["objectives", objective_id or "feasibility"])
        c[objective.indices] = values
    return c


def explicit_bounds(variables: list[Variable]) -> tuple[np.ndarray, np.ndarray]:
    """Screen finite bounds before passing them to HiGHS.

    Args:
        variables: Variables in native column order with nullable endpoints.

    Returns:
        Lower and upper arrays with signed infinity for missing endpoints.

    Raises:
        NumericalFailure: If an explicit bound reaches the native infinity
            threshold.
    """
    lower, upper = [], []
    for index, variable in enumerate(variables):
        for name, value in (("lower", variable.lower), ("upper", variable.upper)):
            if value is not None and abs(value) >= INFINITE_BOUND:
                raise NumericalFailure("Finite bound reaches the native infinity threshold", ["variables", index, name])
        lower.append(-np.inf if variable.lower is None else variable.lower)
        upper.append(np.inf if variable.upper is None else variable.upper)
    return np.asarray(lower), np.asarray(upper)


def primal_passes(x: np.ndarray, eq: csr_matrix, eq_rhs: np.ndarray, ub: csr_matrix, ub_rhs: np.ndarray, lower: np.ndarray, upper: np.ndarray) -> bool:
    """Check the conditioned rows and explicit bounds with absolute precision.

    Args:
        x: Candidate variable values in native column order.
        eq: Conditioned equality coefficient matrix.
        eq_rhs: Conditioned equality right-hand sides.
        ub: Conditioned upper-bound inequality coefficient matrix.
        ub_rhs: Conditioned inequality right-hand sides.
        lower: Explicit lower bounds, with negative infinity when absent.
        upper: Explicit upper bounds, with positive infinity when absent.

    Returns:
        Whether row residuals are finite and the rows and bounds pass the
        absolute native precision check.
    """
    with np.errstate(over="ignore", invalid="ignore"):
        equality = eq @ x - eq_rhs
        inequality = ub @ x - ub_rhs
        return bool(np.all(np.isfinite(equality)) and np.all(np.isfinite(inequality))
                    and np.all(np.abs(equality) <= PRIMAL_PRECISION)
                    and np.all(inequality <= PRIMAL_PRECISION)
                    and np.all(lower - x <= PRIMAL_PRECISION)
                    and np.all(x - upper <= PRIMAL_PRECISION))


def implied_bounds(eq: csr_matrix, eq_rhs: np.ndarray, ub: csr_matrix, ub_rhs: np.ndarray, lower: np.ndarray, upper: np.ndarray, check: Callable[[], None]) -> tuple[np.ndarray, np.ndarray]:
    """Fill missing certificate endpoints via single-row interval implications.

    Each endpoint is filled at most once; existing finite endpoints are never
    tightened. The sparse work queue terminates even for cyclic constraints.
    Outward rounding limits arithmetic optimism, but is not interval proof.
    These endpoints never change native bounds or reported feasibility.

    Args:
        eq: Conditioned equality rows, evaluated in both directions.
        eq_rhs: Conditioned equality right-hand sides.
        ub: Conditioned upper-bound inequality rows.
        ub_rhs: Conditioned inequality right-hand sides.
        lower: Explicit lower bounds used to seed inference.
        upper: Explicit upper bounds used to seed inference.
        check: Callback that enforces the shared solve deadline.

    Returns:
        Copies of the bound arrays with inferred finite endpoints filled in.
    """
    rows = vstack([ub, eq, -eq], format="csr")
    rhs = np.concatenate([ub_rhs, eq_rhs, -eq_rhs])
    lo, hi = lower.copy(), upper.copy()
    columns = rows.tocsc()
    queue = deque(range(rows.shape[0]))
    queued = set(queue)
    while queue:
        check()
        row = queue.popleft()
        queued.remove(row)
        start, end = rows.indptr[row:row + 2]
        indices, values = rows.indices[start:end], rows.data[start:end]
        endpoints = np.where(values > 0, lo[indices], hi[indices])
        missing = np.flatnonzero(~np.isfinite(endpoints))
        if len(missing) > 1:
            continue
        products = [nextafter(float(a * e), -inf) if isfinite(e) else 0.0
                    for a, e in zip(values, endpoints, strict=True)]
        if not all(isfinite(term) for term in products):
            continue
        # Prefix/suffix lower sums make all exclusions linear in row length.
        prefix = [0.0]
        for term in products:
            prefix.append(nextafter(prefix[-1] + term, -inf))
        suffix = [0.0] * (len(products) + 1)
        for offset in range(len(products) - 1, -1, -1):
            suffix[offset] = nextafter(suffix[offset + 1] + products[offset], -inf)
        # Only an absent upper endpoint for positive a, or lower for negative a,
        # can be inferred; every other term needs a finite minimum.
        for offset, (column, coefficient) in enumerate(zip(indices, values, strict=True)):
            check()
            target = hi if coefficient > 0 else lo
            if isfinite(target[column]) or (len(missing) and missing[0] != offset):
                continue
            minimum = nextafter(prefix[offset] + suffix[offset + 1], -inf)
            numerator = nextafter(float(rhs[row] - minimum), inf)
            bound = nextafter(numerator / coefficient, inf if coefficient > 0 else -inf)
            if not isfinite(bound):
                continue
            target[column] = bound
            for affected in columns.indices[columns.indptr[column]:columns.indptr[column + 1]]:
                if affected not in queued:
                    queue.append(int(affected))
                    queued.add(int(affected))
    return lo, hi


def verify_optimality(result: Any, c: np.ndarray, x: np.ndarray, eq: csr_matrix, eq_rhs: np.ndarray, ub: csr_matrix, ub_rhs: np.ndarray, lower: np.ndarray, upper: np.ndarray, check: Callable[[], None]) -> None:
    """Prove a zero optimum by bounds or verify the conservative primal/dual gap.

    No epsilon erases a residual along an infinite direction. Stable sums avoid
    subtracting large primal and dual objective offsets; all arithmetic remains
    floating point and the absolute gap budget does not imply exact optimality.

    Args:
        result: Native result containing dual marginals.
        c: Conditioned objective coefficients.
        x: Candidate primal variable vector in column order.
        eq: Conditioned equality coefficient matrix.
        eq_rhs: Conditioned equality right-hand sides.
        ub: Conditioned inequality coefficient matrix, including objective locks.
        ub_rhs: Conditioned inequality right-hand sides.
        lower: Explicit lower bound array.
        upper: Explicit upper bound array.
        check: Callback that enforces the shared solve deadline.

    Raises:
        NumericalFailure: If the evidence fails to certify the objective
            within the native absolute gap budget.
        ValueError: If a native marginal vector has the wrong length or
            contains nonfinite values.
    """
    check()

    def marginal(name: str, length: int) -> np.ndarray:
        """Read one marginal vector and reject malformed optimality evidence."""
        values = np.asarray(getattr(result, name).marginals, dtype=float)
        if values.shape != (length,) or not np.all(np.isfinite(values)):
            raise ValueError("Malformed native marginal vector")
        return values

    y = np.minimum(marginal("ineqlin", ub.shape[0]), 0)
    z = marginal("eqlin", eq.shape[0])
    p = np.where(np.isfinite(lower), np.maximum(marginal("lower", len(c)), 0), 0)
    q = np.where(np.isfinite(upper), np.minimum(marginal("upper", len(c)), 0), 0)

    # When zero is exactly feasible and minimizes each objective term over its
    # explicit bounds, rounded native marginals cannot improve that proof.
    if (np.all(x == 0) and np.all(eq_rhs == 0) and np.all(ub_rhs >= 0)
            and np.all(lower <= 0) and np.all(upper >= 0)
            and np.all(lower[c > 0] == 0) and np.all(upper[c < 0] == 0)):
        check()
        return

    lo, hi = lower, upper
    inferred = False
    eq_columns, ub_columns = eq.tocsc(), ub.tocsc()
    terms = list(y * (ub @ x - ub_rhs)) + list(z * (eq @ x - eq_rhs))
    for column in range(len(c)):
        check()
        stationarity = [float(c[column]), -float(p[column]), -float(q[column])]
        for matrix, multipliers in ((eq_columns, z), (ub_columns, y)):
            start, end = matrix.indptr[column:column + 2]
            stationarity.extend(-float(a * multipliers[row]) for row, a in zip(matrix.indices[start:end], matrix.data[start:end], strict=True))
        residual = fsum(stationarity)
        if p[column]:
            terms.append(float(p[column] * (x[column] - lower[column])))
        if q[column]:
            terms.append(float(q[column] * (x[column] - upper[column])))
        if residual:
            endpoint = lo[column] if residual > 0 else hi[column]
            if not isfinite(endpoint) and not inferred:
                lo, hi = implied_bounds(eq, eq_rhs, ub, ub_rhs, lower, upper, check)
                inferred = True
                endpoint = lo[column] if residual > 0 else hi[column]
            if not isfinite(endpoint):
                raise NumericalFailure("Stationarity residual needs a finite certificate endpoint", ["variables", column], code="unverified_optimality")
            terms.append(float(residual * (x[column] - endpoint)))
    if not all(isfinite(term) for term in terms) or abs(fsum(terms)) > OPTIMALITY_PRECISION:
        raise NumericalFailure("Native optimum exceeds the absolute conditioned objective gap budget", ["objectives"], code="unverified_optimality")
    check()
