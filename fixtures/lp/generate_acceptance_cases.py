"""Reproduce independent analytic v2 threshold fixtures, without solver imports.

Accept/reject labels are specified by the cases. Evidence is a mathematical
reference calculation; overflow cases deliberately carry finite forged evidence
to exercise fail-closed arithmetic beyond JSON/schema validation.
"""

import json, math
from pathlib import Path

cases = []


def add(name, terms, values, rhs=0.0, kind="equality", bounds=None, accept=True):
    """Append one reference case with its expected acceptance and evidence.

    Args:
        name: Fixture ID, also used as the request ID.
        terms: Sparse pairs of zero-based variable column and coefficient.
        values: Candidate variable values in request order.
        rhs: Right-hand side in the row's units.
        kind: Either "equality" or "inequality". Inequalities use <=.
        bounds: Optional lower/upper pairs aligned with values. None means
            an unbounded endpoint.
        accept: Expected acceptance of the supplied candidate.
    """
    variables = [
        {"id": f"x{i}", "lower": None, "upper": None} for i in range(len(values))
    ]
    if bounds:
        for v, b in zip(variables, bounds):
            v.update(lower=b[0], upper=b[1])
    rows = {
        "row_ids": ["row"],
        "rhs": [rhs],
        "entries": [{"row": 0, "col": c, "value": a} for c, a in terms],
    }
    request = {
        "schema_version": "omniflow.solver.lp.v2",
        "request_id": name,
        "document_revision": 1,
        "compiler_fingerprint": "acceptance:" + name,
        "variables": variables,
        "equalities": rows
        if kind == "equality"
        else {"row_ids": [], "rhs": [], "entries": []},
        "inequalities": rows
        if kind == "inequality"
        else {"row_ids": [], "rhs": [], "entries": []},
        "objectives": [],
        "solver_options": {"time_limit_ms": 10000},
    }
    checks = []
    bs = []
    try:
        coefficients = {
            c: math.fsum(a for col, a in terms if col == c) for c, _ in terms
        }
        activity = math.fsum(a * values[c] for c, a in sorted(coefficients.items()))
        residual = activity - rhs
        t = 1e-7 + 1e-9 * max(abs(activity), abs(rhs))
        violation = abs(residual) if kind == "equality" else max(0.0, residual)
        checks = [
            {
                "row_id": "row",
                "kind": kind,
                "activity": activity,
                "rhs": rhs,
                "residual": residual,
                "slack": None if kind == "equality" else -residual,
                "tolerance": t,
                "violation": violation,
                "passed": violation <= t,
            }
        ]
        for v, x in zip(variables, values):
            l = None if v["lower"] is None else x - v["lower"]
            u = None if v["upper"] is None else v["upper"] - x
            tolerances = [
                1e-7 + 1e-9 * max(abs(x), abs(b))
                for b in (v["lower"], v["upper"])
                if b is not None
            ]
            t = min(tolerances) if tolerances else 1e-7 + 1e-9 * abs(x)
            violation = max(0.0, -(l or 0.0), -(u or 0.0))
            bs.append(
                {
                    "variable_id": v["id"],
                    "value": x,
                    "lower_slack": l,
                    "upper_slack": u,
                    "tolerance": t,
                    "violation": violation,
                    "passed": violation <= t,
                }
            )
        evidence = {
            "passed": all(c["passed"] for c in checks + bs),
            "absolute_tolerance": 1e-7,
            "relative_tolerance": 1e-9,
            "max_violation": max(c["violation"] for c in checks + bs),
            "row_residuals": checks,
            "bound_slacks": bs,
        }
        json.dumps(evidence, allow_nan=False)
    except (ValueError, OverflowError):
        # Finite forged wire evidence lets both implementations reach range-loss arithmetic.
        evidence = {
            "passed": True,
            "absolute_tolerance": 1e-7,
            "relative_tolerance": 1e-9,
            "max_violation": 0.0,
            "row_residuals": [
                {
                    "row_id": "row",
                    "kind": kind,
                    "activity": 0.0,
                    "rhs": rhs,
                    "residual": 0.0,
                    "slack": None if kind == "equality" else 0.0,
                    "tolerance": 1e-7,
                    "violation": 0.0,
                    "passed": True,
                }
            ],
            "bound_slacks": [
                {
                    "variable_id": v["id"],
                    "value": x,
                    "lower_slack": None,
                    "upper_slack": None,
                    "tolerance": 1e-7 + 1e-9 * abs(x),
                    "violation": 0.0,
                    "passed": True,
                }
                for v, x in zip(variables, values)
            ],
        }
    cases.append(
        {
            "id": name,
            "request": request,
            "values": values,
            "accept": accept,
            "evidence": evidence,
        }
    )


t = 1e-7 / (1 - 1e-9)
for kind in ["equality", "inequality"]:
    for sign in [-1, 1]:
        for label, rhs in [
            ("zero", 0.0),
            ("half", t / 2),
            ("threshold", t),
            ("above", math.nextafter(t, math.inf)),
        ]:
            # positive residual is the violating direction for <= rows.
            add(
                f"{kind}-{sign}-{label}",
                [(0, 1.0)],
                [sign * rhs],
                0.0,
                kind,
                accept=(label != "above" or (kind == "inequality" and sign < 0)),
            )
add("tiny-rhs", [(0, 1.0)], [0.0], 1.005e-7, accept=False)
add("duplicate-cancellation", [(0, 1e16), (0, 1.0), (0, -1e16)], [1.0], 1.0)
add("duplicate-permutation", [(0, -1e16), (0, 1e16), (0, 1.0)], [1.0], 1.0)
add("column-cancellation", [(0, 1e16), (1, 1.0), (2, -1e16)], [1.0, 1.0, 1.0], 1.0)
add("cancellation-mismatch", [(0, 1e12), (1, -1e12)], [1.0, 1.0], 0.001, accept=False)
add("inactive-upper", [], [-1.0], bounds=[(0.0, 1e20)], accept=False)
add("inactive-lower", [], [1.0], bounds=[(-1e20, 0.0)], accept=False)
add("one-lower-pass", [], [-t], bounds=[(0.0, None)])
add(
    "one-lower-fail",
    [],
    [-math.nextafter(t, math.inf)],
    bounds=[(0.0, None)],
    accept=False,
)
add("one-upper-pass", [], [t], bounds=[(None, 0.0)])
add(
    "one-upper-fail",
    [],
    [math.nextafter(t, math.inf)],
    bounds=[(None, 0.0)],
    accept=False,
)
add("product-overflow", [(0, 1e308)], [2.0], accept=False)
add("sum-overflow", [(0, 1e308), (1, 1e308)], [1.0, 1.0], accept=False)
add("residual-overflow", [(0, 1e308)], [1.0], -1e308, accept=False)
add("product-underflow", [(0, 1e-300)], [1e-100], accept=False)
Path(__file__).with_name("acceptance-policy.json").write_text(
    json.dumps(cases, indent=2, allow_nan=False) + "\n", encoding="utf-8"
)
