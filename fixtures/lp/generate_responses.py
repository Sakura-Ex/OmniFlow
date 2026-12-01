"""Refresh deterministic cross-language response fixtures from the real LP service."""

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from scipy.optimize import linprog
from fastapi.testclient import TestClient

from backend.solver import solve_lp
from backend.main import app


def main() -> None:
    """Write real-model responses plus controlled timeout/error contract examples."""
    folder = Path(__file__).resolve().parent
    cases = json.loads((folder / "models.json").read_text())
    with TestClient(app) as client:
        responses = [{"id": case["id"], "response": client.post('/api/calculate', json=case['request']).json()}
                     for case in cases]
    calls = 0

    def interrupted(*args, **kwargs):
        """Keep genuine first-stage optimality evidence before a controlled timeout."""
        nonlocal calls
        calls += 1
        return linprog(*args, **kwargs) if calls == 1 else SimpleNamespace(status=1, success=False, x=None)

    with patch("backend.solver.service.linprog", interrupted):
        responses.append({"id": "T21-verified-first-layer-timeout", "response": solve_lp(cases[0]["request"]).model_dump()})
    with patch("backend.solver.service.linprog", Mock(side_effect=RuntimeError("private detail"))):
        responses.append({"id": "solver-exception", "response": solve_lp(cases[0]["request"]).model_dump()})
    responses.append({"id": "invalid-model", "response": solve_lp({"schema_version": "unsupported"}).model_dump()})
    for case in responses:
        case["response"]["timings"] = {"queue_ms": 0, "solve_ms": 0, "total_ms": 0}
        for stage in case["response"]["objective_results"]:
            stage["elapsed_ms"] = 0
    (folder / "responses.json").write_text(json.dumps(responses, indent=2, allow_nan=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
