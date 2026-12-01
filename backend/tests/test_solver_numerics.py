"""Analytic numerical-range regressions using the real native optimizer."""

from collections.abc import Callable
from copy import deepcopy
import json
import random
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

from fastapi.testclient import TestClient
import numpy as np
import pytest
from scipy.optimize import OptimizeResult
from scipy.sparse import csr_matrix

from backend.solver import LPResponse, solve_lp
from backend.solver import service
from backend.solver.numerics import (
    NATIVE_OPTIONS, condition_rows, explicit_bounds, implied_bounds,
)
from backend.solver.schema import Variable


def interval_model(cost: float = -1.0, upper: float | None = None, coefficient: float | None = None,
                   rhs: float = 1.0, scale: float = 1.0) -> dict[str, Any]:
    """Build an independent interval LP with an analytic endpoint optimum."""
    return dict(schema_version="omniflow.solver.lp.v2", request_id="numerics", document_revision=0,
                compiler_fingerprint="analytic", variables=[dict(id="x", lower=0, upper=upper)],
                equalities=dict(row_ids=[], rhs=[], entries=[]),
                inequalities=dict(row_ids=[] if coefficient is None else ["cap"],
                                  rhs=[] if coefficient is None else [rhs],
                                  entries=[] if coefficient is None else [dict(row=0, col=0, value=coefficient)]),
                objectives=[dict(id="cost", priority=0, coefficients=[dict(col=0, value=cost)],
                                 normalization_scale=scale, abs_tolerance=0, rel_tolerance=0)],
                solver_options=dict(time_limit_ms=10000))


def coupled_model() -> dict[str, Any]:
    """Return a coupled small-cost counterexample with known optimal value -2+1e-9."""
    request = interval_model(upper=1, coefficient=1, rhs=1e9)
    request["variables"].append(dict(id="y", lower=0, upper=1e9))
    request["inequalities"]["entries"].append(dict(row=0, col=1, value=1))
    request["objectives"][0]["coefficients"].append(dict(col=1, value=-1e-9))
    return request


@pytest.mark.parametrize("payload,expected", [
    (interval_model(coefficient=1e-10), 1e10),
    (interval_model(coefficient=1, rhs=1e10), 1e10),
    (interval_model(cost=-1e-9, upper=1e9), 1e9),
    (interval_model(cost=-1, upper=1e9, scale=1e9), 1e9),
    (interval_model(cost=1e-9, upper=1e9), 0),
    (interval_model(cost=0, upper=10), 0),
])
def test_analytic_scaled_endpoints(payload: dict[str, Any], expected: float) -> None:
    """Compare scaled one-variable models against their analytic endpoints."""
    result = solve_lp(payload)
    assert result.status == "success", result.model_dump()
    assert result.solution is not None
    assert result.solution.values == pytest.approx([expected])
    stage = result.objective_results[0]
    assert stage.value == pytest.approx(payload["objectives"][0]["coefficients"][0]["value"] * expected)
    assert stage.normalized_value == pytest.approx(stage.value / payload["objectives"][0]["normalization_scale"])


def test_fixed_seed_analytic_interval_oracle() -> None:
    """Compare reproducible random intervals against an analytic optimum."""
    rng = random.Random(20261026)  # noqa: S311 - reproducible analytic test data, not secrets
    for trial in range(200):
        upper = rng.randint(1, 100)
        cost = rng.choice([-1, 1]) * 10 ** rng.randint(-9, 3)
        result = solve_lp(interval_model(cost=cost, upper=upper))
        assert result.status == "success", (trial, result.model_dump())
        assert result.solution is not None
        assert result.solution.values == [upper if cost < 0 else 0], trial


@pytest.mark.parametrize("size", [1, 1e-10, 1e10])
def test_scaled_semantic_locks_keep_business_units(size: float) -> None:
    """Check that native row conditioning preserves objective lock units."""
    request = interval_model(cost=-size, upper=10)
    request["objectives"][0]["abs_tolerance"] = size
    request["objectives"].append(dict(id="later", priority=1, coefficients=[dict(col=0, value=1)],
                                      normalization_scale=1, abs_tolerance=0, rel_tolerance=0))
    result = solve_lp(request)
    assert result.status == "success", result.model_dump()
    assert result.solution is not None
    assert result.solution.values == pytest.approx([9])
    assert result.objective_results[0].lock_upper == pytest.approx(-9 * size)


@pytest.mark.parametrize("factor", [1e-12, 1e-9, 1e-6, 1e-3, 1.0, 1e3, 1e6, 1e9, 1e12])
def test_positive_objective_scaling_preserves_lexicographic_optimum(factor: float) -> None:
    """Keep the optimum and priority locks when only objective coefficients scale."""
    request = interval_model(cost=-factor, upper=10, scale=2)
    request["variables"].extend(dict(id=name, lower=0, upper=10) for name in ("y", "z"))
    request["inequalities"] = dict(
        row_ids=["sum-cap", "difference-cap"],
        rhs=[10, 6],
        entries=[
            dict(row=0, col=0, value=1),
            dict(row=0, col=1, value=1),
            dict(row=1, col=1, value=1),
            dict(row=1, col=2, value=-1),
        ],
    )
    request["objectives"][0]["coefficients"].append(dict(col=1, value=-2 * factor))
    request["objectives"].append(dict(
        id="finish",
        priority=1,
        coefficients=[dict(col=1, value=factor), dict(col=2, value=factor)],
        normalization_scale=1,
        abs_tolerance=0,
        rel_tolerance=0,
    ))

    # Maximizing (x + y) + y attains 20 only at x = 0, y = 10.
    # With y locked at 10, minimizing y + z chooses z = 4 from y - z <= 6.
    result = solve_lp(request)
    assert result.status == "success", result.model_dump()
    assert result.solution is not None
    assert result.solution.variable_ids == ["x", "y", "z"]
    assert result.solution.values == pytest.approx([0, 10, 4])
    assert result.solution.feasibility.passed

    stages = result.objective_results
    assert [(stage.objective_id, stage.priority) for stage in stages] == [("cost", 0), ("finish", 1)]
    assert all(stage.status == "optimal" and stage.proven_optimal for stage in stages)
    assert [stage.value for stage in stages] == pytest.approx([-20 * factor, 14 * factor], rel=1e-12, abs=0)
    expected_normalized = pytest.approx([-10 * factor, 14 * factor], rel=1e-12, abs=0)
    assert [stage.normalized_value for stage in stages] == expected_normalized
    assert [stage.lock_upper for stage in stages] == expected_normalized

    first, second = stages
    assert first.feasibility is not None and first.feasibility.passed
    assert second.feasibility is not None and second.feasibility.passed
    first_lock, = [row for row in second.feasibility.row_residuals if row.kind == "objective_lock"]
    assert first_lock.row_id == "cost"
    assert first_lock.passed
    assert first_lock.rhs == pytest.approx(-10 * factor, rel=1e-12, abs=0)
    assert first_lock.activity == pytest.approx(-10 * factor, rel=1e-12, abs=0)


@pytest.mark.parametrize("upper_sign_case", [False, True])
def test_coupled_small_cost_cannot_claim_suboptimal_success(upper_sign_case: bool) -> None:
    """Reject an apparently optimal coupled solution when a small cost invalidates its certificate."""
    payload = coupled_model()
    if upper_sign_case:
        # Exact optimum (10, 2.5); native returns (10, 10) and an illegal
        # positive upper marginal. Projection exposes the 7.5e-7 loss.
        payload["variables"][0]["upper"] = payload["variables"][1]["upper"] = 10
        payload["objectives"][0]["coefficients"][1]["value"] = 1e-7
        payload["inequalities"]["entries"][0]["value"] = 3
        payload["inequalities"]["entries"][1]["value"] = -4
        payload["inequalities"]["rhs"] = [20]
    result = solve_lp(payload)
    assert result.status == "solver_error"
    assert result.solution is None
    assert result.diagnostics[0].code == "unverified_optimality"
    assert not result.objective_results[0].proven_optimal


@pytest.mark.parametrize("ratio,supported", [
    (np.nextafter(1e-9, 0), False), (1e-9, False), (np.nextafter(1e-9, 1), True),
    (1e-320, False),
])
def test_matrix_native_drop_threshold_is_screened(ratio: float, supported: bool) -> None:
    """Check acceptance on both sides of the native matrix drop threshold."""
    request = coupled_model()
    request["objectives"] = []
    request["inequalities"]["entries"][1]["value"] = ratio
    result = solve_lp(request)
    assert result.status == ("success" if supported else "solver_error")
    if not supported:
        assert result.diagnostics[0].code == "unsupported_numerical_range"
        assert result.diagnostics[0].path == ["inequalities", "cap"]


@pytest.mark.parametrize("bound,supported", [(np.nextafter(1e20, 0), True), (1e20, False), (np.nextafter(1e20, np.inf), False)])
def test_native_infinite_bound_threshold(bound: float, supported: bool) -> None:
    """Reject finite bounds that reach the native infinity threshold."""
    result = solve_lp(interval_model(cost=1, upper=bound))
    assert result.status == ("success" if supported else "solver_error")
    if not supported:
        assert result.diagnostics[0].path == ["variables", 0, "upper"]


@pytest.mark.parametrize("coefficient,rhs", [(1e-300, 1e100), (1e-10, 1e10)])
def test_conditioned_rhs_overflow_or_native_infinity_is_unsupported(coefficient: float, rhs: float) -> None:
    """Reject a conditioned right-hand side outside the supported native range."""
    result = solve_lp(interval_model(coefficient=coefficient, rhs=rhs))
    assert result.status == "solver_error"
    assert result.diagnostics[0].code == "unsupported_numerical_range"


def test_native_threshold_policy_is_forwarded(monkeypatch: pytest.MonkeyPatch) -> None:
    """Check that SciPy receives the explicit numerical thresholds."""
    actual = service.linprog

    def inspect(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Assert the numerical options and delegate to the real optimizer."""
        assert all(kwargs["options"][key] == value for key, value in NATIVE_OPTIONS.items())
        return actual(*args, **kwargs)

    monkeypatch.setattr(service, "linprog", inspect)
    assert solve_lp(interval_model(upper=1)).status == "success"


def test_conditioned_primal_rejects_tiny_lock_violation(monkeypatch: pytest.MonkeyPatch) -> None:
    """Reject a lock violation exposed by the conditioned primal check."""
    actual = service.linprog
    calls = []

    def inject(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Inject a later-stage candidate that violates the earlier objective lock."""
        result = actual(*args, **kwargs)
        calls.append(1)
        if len(calls) == 2:
            result.x = np.asarray([0.0])  # Raw tiny lock passes old absolute tolerance.
        return result

    request = interval_model(cost=-1e-10, upper=10)
    request["objectives"].append(dict(id="later", priority=1, coefficients=[dict(col=0, value=1)], normalization_scale=1, abs_tolerance=0, rel_tolerance=0))
    monkeypatch.setattr(service, "linprog", inject)
    result = solve_lp(request)
    assert result.status == "solver_error"
    assert result.diagnostics[0].code == "invalid_solution"


@pytest.mark.parametrize("malform", [
    lambda result: result.update(lower=SimpleNamespace(marginals=[])),
    lambda result: result.update(upper=SimpleNamespace(marginals=[float("nan")])),
    lambda result: result.pop("ineqlin"),
    lambda result: result.pop("eqlin"),
])
@pytest.mark.parametrize("cost", [-1, 1])
def test_malformed_marginals_cannot_claim_optimality(
    monkeypatch: pytest.MonkeyPatch, malform: Callable[[OptimizeResult], object], cost: float,
) -> None:
    """Reject optimality evidence with malformed marginal vectors."""
    actual = service.linprog

    def inject(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Replace one marginal vector in otherwise valid optimizer evidence."""
        result = actual(*args, **kwargs)
        malform(result)
        return result

    monkeypatch.setattr(service, "linprog", inject)
    result = solve_lp(interval_model(cost=cost, upper=1))
    assert result.status == "solver_error"
    assert not result.objective_results[0].proven_optimal


def test_implied_endpoints_do_not_tighten_original_bounds_or_cycle() -> None:
    # x=y, y=z, z<=5; x<=100 stays 100, missing y/z uppers become finite.
    """Check that inferred endpoints preserve explicit bounds and handle cyclic rows."""
    eq = csr_matrix([[1., -1., 0.], [0., 1., -1.]])
    ub = csr_matrix([[0., 0., 1.]])
    lo, hi = implied_bounds(eq, np.zeros(2), ub, np.asarray([5.]), np.zeros(3),
                           np.asarray([100., np.inf, np.inf]), lambda: None)
    assert hi[0] == 100
    assert np.all(np.isfinite(hi))
    assert np.all(hi >= 5)
    assert lo.tolist() == [0, 0, 0]


def test_budget_exhaustion_during_conditioning_skips_native(monkeypatch: pytest.MonkeyPatch) -> None:
    """Skip the native optimizer when row conditioning exhausts the budget."""
    now = [0.0]
    monkeypatch.setattr(service, "perf_counter", lambda: now[0])
    actual = service.condition_rows

    def delay(*args: Any, **kwargs: Any) -> tuple[csr_matrix, np.ndarray]:
        """Advance the clock during row conditioning."""
        now[0] = 11
        return actual(*args, **kwargs)

    monkeypatch.setattr(service, "condition_rows", delay)
    monkeypatch.setattr(service, "linprog", lambda *args, **kwargs: pytest.fail("Expired preparation must not call native"))
    result = solve_lp(interval_model(coefficient=1))
    assert result.status == "limit_reached"
    assert result.solution is None


@pytest.mark.parametrize("payload", [interval_model(), interval_model(coefficient=1, rhs=-1), interval_model(upper=1)])
def test_deadline_applies_to_every_native_terminal_status(
    monkeypatch: pytest.MonkeyPatch, payload: dict[str, Any],
) -> None:
    """Enforce the deadline before processing any late native terminal result."""
    now = [0.0]
    actual = service.linprog
    monkeypatch.setattr(service, "perf_counter", lambda: now[0])

    def delay(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Return the selected optimizer status after advancing past the deadline."""
        result = actual(*args, **kwargs)
        now[0] = 11
        return result

    monkeypatch.setattr(service, "linprog", delay)
    result = solve_lp(payload)
    assert result.status == "limit_reached"
    assert all(not stage.proven_optimal and stage.lock_upper is None for stage in result.objective_results)


@pytest.mark.parametrize("phase", ["preparation", "objective_value", "final_validation"])
def test_deadline_covers_completed_numerical_phases(monkeypatch: pytest.MonkeyPatch, phase: str) -> None:
    """Keep real numerical evidence while charging each phase to one deadline."""
    now = [0.0]
    monkeypatch.setattr(service, "perf_counter", lambda: now[0])
    function = {"preparation": "explicit_bounds", "objective_value": "_values",
                "final_validation": "_candidate"}[phase]
    actual_phase = getattr(service, function)
    completed = []

    def complete_phase(*args: Any, **kwargs: Any) -> Any:
        """Expire the budget after the selected numerical phase completes."""
        value = actual_phase(*args, **kwargs)
        # A nonempty lock set identifies final revalidation semantically;
        # initial candidate checks must still run within the budget.
        if phase != "final_validation" or args[2]:
            completed.append(value)
            now[0] = 11.0
        return value

    native_calls = []
    actual_native = service.linprog

    def optimize(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Track native stages to detect work started after the deadline."""
        native_calls.append(kwargs["options"]["time_limit"])
        return actual_native(*args, **kwargs)

    monkeypatch.setattr(service, function, complete_phase)
    monkeypatch.setattr(service, "linprog", optimize)
    result = solve_lp(interval_model(coefficient=2, rhs=20, scale=2))

    assert completed
    assert native_calls == ([] if phase == "preparation" else [10.0])
    assert result.status == "limit_reached"
    assert result.timings.total_ms == 11000
    assert len(result.objective_results) == 1
    stage = result.objective_results[0]
    final = phase == "final_validation"
    assert stage.status == ("optimal" if final else "limit_reached")
    assert stage.proven_optimal is final
    assert stage.lock_upper == (-5.0 if final else None)
    if phase == "preparation":
        assert result.solution is None
        assert stage.value is None and stage.normalized_value is None
        assert stage.feasibility is None
    else:
        assert stage.value == -10.0
        assert stage.normalized_value == -5.0
        assert stage.feasibility is not None
        assert stage.feasibility.passed
        assert result.solution is not None
        assert result.solution.values == [10.0]
        evidence = result.solution.feasibility
        assert evidence.passed
        assert all(row.passed for row in evidence.row_residuals)
        assert all(bound.passed for bound in evidence.bound_slacks)
        assert [(row.row_id, row.kind) for row in evidence.row_residuals] == (
            [("cap", "inequality"), ("cost", "objective_lock")] if final
            else [("cap", "inequality")])
    if final:
        assert any(diagnostic.code == "time_budget_exhausted" for diagnostic in result.diagnostics)


def test_infinite_residual_direction_is_not_erased_by_epsilon(monkeypatch: pytest.MonkeyPatch) -> None:
    """A tiny negative cost on an unbounded variable prevents optimality."""
    actual = service.linprog

    def omit_tiny_cost(c: np.ndarray, **kwargs: Any) -> OptimizeResult:
        """Return marginal evidence that omits a tiny objective coefficient."""
        assert c.tolist() == [1, -1e-18]
        return actual(np.array([1., 0.]), **kwargs)

    request = interval_model(cost=1)
    request["variables"].append(dict(id="y", lower=0, upper=None))
    request["objectives"][0]["coefficients"].append(dict(col=1, value=-1e-18))
    monkeypatch.setattr(service, "linprog", omit_tiny_cost)
    result = solve_lp(request)
    assert result.status == "solver_error"
    assert result.diagnostics[0].code == "unverified_optimality"
    assert result.diagnostics[0].variable_id == "y"


@pytest.mark.parametrize("constraint", ["equality", "inequality", "bound", "nonzero_candidate"])
def test_zero_candidate_must_satisfy_constraints_exactly_to_prove_optimality(
    monkeypatch: pytest.MonkeyPatch, constraint: str,
) -> None:
    """A near-zero point or a near-feasible origin needs the general verifier."""
    actual = service.linprog

    def return_approximate_candidate(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Return an approximately feasible zero vector with matching marginal shapes."""
        result = actual(*args, **kwargs)
        result.x = np.array([0, 5e-8 if constraint == "nonzero_candidate" else 0])
        result.lower.marginals[0] = np.nextafter(1., np.inf)
        return result

    request = interval_model(cost=1)
    request["variables"].append(dict(id="y", lower=5e-8 if constraint == "bound" else 0, upper=None))
    if constraint == "equality":
        request["equalities"] = dict(row_ids=["exact"], rhs=[5e-8], entries=[dict(row=0, col=1, value=1)])
    if constraint == "inequality":
        request["inequalities"] = dict(row_ids=["minimum"], rhs=[-5e-8], entries=[dict(row=0, col=1, value=-1)])
    monkeypatch.setattr(service, "linprog", return_approximate_candidate)
    result = solve_lp(request)
    assert result.status == "solver_error"
    assert result.diagnostics[0].code == "unverified_optimality"
    assert result.diagnostics[0].variable_id == "x"


def test_zero_upper_bound_proves_minimum_of_negative_cost(monkeypatch: pytest.MonkeyPatch) -> None:
    """The upper bound supplies the proof when the native residual needs a lower bound."""
    actual = service.linprog

    def round_upper_marginal(*args: Any, **kwargs: Any) -> OptimizeResult:
        """Round the upper marginal to exercise the explicit-bound proof."""
        result = actual(*args, **kwargs)
        result.upper.marginals[0] = np.nextafter(-1., -np.inf)
        return result

    request = interval_model(cost=-1, upper=0)
    request["variables"][0]["lower"] = None
    monkeypatch.setattr(service, "linprog", round_upper_marginal)
    result = solve_lp(request)
    assert result.status == "success"
    assert result.solution is not None
    assert result.solution.values == [0]
    assert result.objective_results[0].proven_optimal


def test_objective_conditioning_underflow_is_unsupported() -> None:
    """Reject native objective scaling that rounds a nonzero term to zero."""
    request = coupled_model()
    request["objectives"][0]["coefficients"][0]["value"] = -1e308
    request["objectives"][0]["coefficients"][1]["value"] = -1e-308
    result = solve_lp(request)
    assert result.status == "solver_error"
    assert result.diagnostics[0].code == "unsupported_numerical_range"


@pytest.mark.parametrize("payload,expected,http_status", [
    (interval_model(coefficient=1e-10), "success", 200),
    (interval_model(upper=1e20), "solver_error", 500),
    (coupled_model(), "solver_error", 500),
])
def test_numerical_outcomes_cross_real_http_contract(
    client: TestClient, payload: dict[str, Any], expected: str, http_status: int,
) -> None:
    """Verify that numerical outcomes retain their status and evidence over HTTP."""
    response = client.post("/api/calculate", json=deepcopy(payload))
    assert response.status_code == http_status
    assert LPResponse.model_validate(response.json()).status == expected


def test_zero_optimum_with_coupled_unbounded_variables_crosses_real_http_contract(client: TestClient) -> None:
    """Zero attains the objective lower bound even with rounded HiGHS marginals."""
    request = interval_model(cost=1)
    request["variables"].extend(dict(id=name, lower=0, upper=None) for name in ("y", "s", "t"))
    request["objectives"][0]["coefficients"].append(dict(col=1, value=1))
    request["equalities"] = dict(
        row_ids=["balance"], rhs=[0],
        entries=[dict(row=0, col=col, value=value) for col, value in enumerate((-320, -2400, 1, 1))],
    )

    response = client.post("/api/calculate", json=request)
    assert response.status_code == 200, response.json()
    result = LPResponse.model_validate(response.json())
    assert result.status == "success"
    assert result.solution is not None
    assert result.solution.values == [0, 0, 0, 0]
    assert result.solution.feasibility.passed
    stage = result.objective_results[0]
    assert stage.proven_optimal
    assert stage.value == stage.normalized_value == stage.lock_upper == 0


@pytest.mark.parametrize("fixed, cost, tolerance, code", [
    pytest.param(2.0, 1e308, 0.0, "nonfinite_objective", id="original-value-overflow"),
    pytest.param(1.0, 1e308, 1e308, "nonfinite_objective", id="lock-overflow"),
    pytest.param(1.0, 1e-320, 0.0, "invalid_objective_lock", id="lock-evidence-underflow"),
])
def test_unrepresentable_objective_evidence_never_publishes_solution(
    monkeypatch: pytest.MonkeyPatch, fixed: float, cost: float, tolerance: float, code: str,
) -> None:
    """Real native optima cannot publish unrepresentable original-unit evidence."""
    request = interval_model(cost=cost, upper=fixed)
    request["variables"][0]["lower"] = fixed
    request["objectives"][0]["abs_tolerance"] = tolerance
    request["objectives"].append(dict(id="never-run", priority=1, coefficients=[],
                                      normalization_scale=1, abs_tolerance=0, rel_tolerance=0))
    native = Mock(wraps=service.linprog)
    monkeypatch.setattr(service, "linprog", native)
    result = solve_lp(request)
    assert native.call_count == 1
    assert result.status == "solver_error"
    assert result.solution is None
    assert [item.code for item in result.diagnostics] == [code]
    assert result.diagnostics[0].objective_id == "cost"
    assert len(result.objective_results) == 1
    if code == "nonfinite_objective":
        stage = result.objective_results[0]
        assert stage.status == "solver_error"
        assert not stage.proven_optimal
        assert stage.value is stage.normalized_value is stage.lock_upper is None
        assert stage.feasibility is None
    # Tiny lock evidence currently fails during final revalidation, after the
    # native optimum is recorded; the terminal response must still withhold it.
    encoded = json.dumps(result.model_dump(mode="json"), allow_nan=False)
    assert LPResponse.model_validate_json(encoded).status == "solver_error"


def test_implied_endpoints_require_all_other_term_minima() -> None:
    # x+y<=0 permits either variable to grow while the other decreases.
    """Leave endpoints unknown when any other term lacks a finite minimum."""
    matrix, rhs = condition_rows(csr_matrix([[1., 1.]]), [0.],
                                 [["inequalities", "free-sum"]], lambda: None)
    lower, upper = explicit_bounds([
        Variable(id="x", lower=None, upper=None),
        Variable(id="y", lower=None, upper=None),
    ])
    original_lower, original_upper = lower.copy(), upper.copy()
    lo, hi = implied_bounds(csr_matrix((0, 2)), np.asarray([]), matrix, rhs,
                           lower, upper, lambda: None)
    assert np.all(np.isneginf(lo))
    assert np.all(np.isposinf(hi))
    np.testing.assert_array_equal(lower, original_lower)
    np.testing.assert_array_equal(upper, original_upper)
    assert np.all(matrix @ np.asarray([1e10, -1e10]) <= rhs)
    assert np.all(matrix @ np.asarray([-1e10, 1e10]) <= rhs)


@pytest.mark.parametrize("last_coefficient,finite_count", [
    pytest.param(1e-8, 37, id="division-overflow"),
    pytest.param(0.055626846462681644, 38, id="outward-product-overflow"),
])
def test_implied_endpoints_leave_unrepresentable_chain_bounds_missing(last_coefficient: float, finite_count: int) -> None:
    # Each row gives x[i+1]<=1e8*x[i]; zero remains a feasible point.
    """Leave propagated endpoints unknown when arithmetic exceeds the representable range."""
    count = 40
    coefficients = np.zeros((count - 1, count))
    for index in range(count - 1):
        coefficients[index, index] = -1.
        coefficients[index, index + 1] = 1e-8
    # A supported ratio can infer the largest finite endpoint; using it in
    # the next row rounds -max_float outward to -infinity. Zero stays feasible.
    coefficients[36, 37] = last_coefficient
    matrix, rhs = condition_rows(csr_matrix(coefficients), [0.] * (count - 1),
                                 [["inequalities", str(i)] for i in range(count - 1)],
                                 lambda: None)
    lower, upper = explicit_bounds([
        Variable(id=str(i), lower=0., upper=1e19 if i == 0 else None)
        for i in range(count)
    ])
    original_lower, original_upper = lower.copy(), upper.copy()
    with np.errstate(over="ignore"):
        lo, hi = implied_bounds(csr_matrix((0, count)), np.asarray([]), matrix, rhs,
                               lower, upper, lambda: None)
    exact_upper = np.asarray([10. ** (19 + 8 * i) for i in range(37)])
    assert np.all(np.isfinite(hi[:37]))
    assert np.all(hi[:37] >= exact_upper)
    np.testing.assert_allclose(hi[:37], exact_upper, rtol=1e-12)
    if finite_count == 38:
        assert hi[37] == np.finfo(float).max
    assert np.all(np.isposinf(hi[finite_count:]))
    assert hi[0] == 1e19
    np.testing.assert_array_equal(lo, original_lower)
    np.testing.assert_array_equal(lower, original_lower)
    np.testing.assert_array_equal(upper, original_upper)
    assert np.all(matrix @ np.zeros(count) <= rhs)


@pytest.mark.parametrize("location", ["equalities", "inequalities", "normalization", "conditioning", "bound"])
def test_real_numerical_failures_retain_location(location: str) -> None:
    """Locate finite wire inputs that exceed conditioning or native ranges."""
    path: list[str | int]
    if location in ("equalities", "inequalities"):
        request = interval_model(coefficient=1e-300, rhs=1e100)
        if location == "equalities":
            request["equalities"], request["inequalities"] = request["inequalities"], request["equalities"]
        path, row_id, objective_id = [location, "cap"], "cap", "cost"
    elif location == "normalization":
        request = interval_model(cost=1e308, scale=1e-308, upper=1)
        path, row_id, objective_id = ["objectives", "cost", "normalization_scale"], None, "cost"
    elif location == "conditioning":
        request = coupled_model()
        request["objectives"][0]["coefficients"][0]["value"] = -1e308
        request["objectives"][0]["coefficients"][1]["value"] = -1e-308
        path, row_id, objective_id = ["objectives", "cost"], None, "cost"
    else:
        request = interval_model(upper=1e20)
        path, row_id, objective_id = ["variables", 0, "upper"], None, "cost"

    result = solve_lp(request)
    assert result.status == "solver_error"
    assert result.solution is None
    assert len(result.diagnostics) == 1
    diagnostic = result.diagnostics[0]
    assert diagnostic.code == "unsupported_numerical_range"
    assert diagnostic.path == path
    assert diagnostic.row_id == row_id
    assert diagnostic.objective_id == objective_id
    assert diagnostic.variable_id == ("x" if location == "bound" else None)
    assert LPResponse.model_validate_json(result.model_dump_json()).model_dump() == result.model_dump()
