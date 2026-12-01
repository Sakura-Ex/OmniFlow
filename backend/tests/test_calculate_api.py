"""HTTP regressions for the versioned LP contract (pytest)."""
import copy
import json
from pathlib import Path
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.exceptions import HTTPException
from backend.main import app
from backend.solver import LPRequest, LPResponse


@pytest.fixture
def crashing_runtime(client, monkeypatch):
    """Make an exception escape the runtime through the real HTTP routes."""
    class CrashingRuntime:
        """Stand in for a runtime that fails before returning an outcome."""

        async def submit(self, payload, *, started):
            """Raise an exception with text that must stay out of the wire response."""
            raise RuntimeError("private runtime detail")

    monkeypatch.setattr(app.state, "solver_runtime", CrashingRuntime())


@pytest.mark.parametrize("route", ["/api/calculate", "/api/debug"])
def test_unexpected_runtime_error_echoes_admission_identity(
    client, production_graph, crashing_runtime, route, caplog,
):
    """A legal request can bind the sanitized HTTP 500 to its submitted model."""
    request = LPRequest.model_validate(production_graph)
    response = client.post(route, json=production_graph)
    assert response.status_code == 500
    result = LPResponse.model_validate(response.json())
    assert (result.request_id, result.document_revision, result.compiler_fingerprint) == (
        request.request_id, request.document_revision, request.compiler_fingerprint,
    )
    actual = response.json()
    assert actual["timings"]["total_ms"] >= 0
    actual["timings"]["total_ms"] = 0
    fixture = Path(__file__).parents[2] / "fixtures/lp/runtime-failure.json"
    assert actual == json.loads(fixture.read_text(encoding="utf-8"))
    assert "private runtime detail" not in response.text
    assert any(
        record.getMessage() == f"Calculation request failed request_id={request.request_id}"
        and record.exc_info
        and isinstance(record.exc_info[1], RuntimeError)
        for record in caplog.records
    )


@pytest.mark.parametrize("field, value", [
    ("request_id", ""), ("request_id", "\ud800"), ("request_id", "x" * 201),
    ("document_revision", "1"), ("document_revision", True),
    ("document_revision", 9_007_199_254_740_992),
    ("compiler_fingerprint", {"private": "fingerprint"}), ("compiler_fingerprint", "x" * 201),
])
def test_unexpected_runtime_error_does_not_echo_invalid_identity(
    client, production_graph, crashing_runtime, field, value, caplog,
):
    """An invalid identity remains anonymous as a whole, even during a runtime crash."""
    production_graph[field] = value
    response = client.post(
        "/api/calculate", content=json.dumps(production_graph), headers={"content-type": "application/json"},
    )
    assert response.status_code == 500
    result = LPResponse.model_validate(response.json())
    assert result.request_id is result.document_revision is result.compiler_fingerprint is None
    assert [item.code for item in result.diagnostics] == ["request_execution_error"]
    assert "private" not in response.text
    assert any(
        record.getMessage() == "Calculation request failed request_id=None"
        and record.exc_info
        and isinstance(record.exc_info[1], RuntimeError)
        for record in caplog.records
    )


@pytest.mark.parametrize("route", ["/api/calculate", "/api/debug"])
def test_real_conserved_model(client, production_graph, route):
    """Preserve explicit input and delivery identities, precision and evidence."""
    response = client.post(route, json=production_graph)
    assert response.status_code == 200
    result = LPResponse.model_validate(response.json())
    assert result.status == "success"
    assert result.solution.variable_ids == ["source", "operation", "delivery"]
    assert result.solution.values == pytest.approx([10, 10, 10])
    assert result.solution.feasibility.passed
    for key in ("request_id", "document_revision", "compiler_fingerprint"):
        assert response.json()[key] == production_graph[key]


@pytest.mark.parametrize("mutate", [
    lambda p: p.update(schema_version="old"),
    lambda p: p.update(nodes=[]),
    lambda p: p["variables"].append(copy.deepcopy(p["variables"][0])),
    lambda p: p["variables"][0].update(upper=-1),
    lambda p: p["variables"][0].update(lower="0"),
    lambda p: p["variables"][0].update(lower=True),
    lambda p: p["variables"][0].update(id=""),
    lambda p: p["equalities"]["entries"][0].update(col=99),
    lambda p: p.update(document_revision=-1),
])
def test_invalid_model_rejects_entire_request(client, production_graph, mutate):
    """Reject invalid identities, numbers, bounds, versions and stale graph fields."""
    mutate(production_graph)
    response = client.post("/api/calculate", json=production_graph)
    assert response.status_code == 422
    result = LPResponse.model_validate(response.json())
    assert result.status == "invalid_model"
    assert result.solution is None
    assert result.diagnostics


def test_old_graph_is_rejected(client):
    """Never silently downgrade to the old graph-based mathematical rules."""
    result = client.post("/api/calculate", json={"nodes": [], "edges": []})
    assert result.status_code == 422
    assert result.json()["status"] == "invalid_model"


@pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
def test_nonfinite_numbers_are_json_safe(client, production_graph, literal):
    """Reject nonfinite JSON numbers without echoing them into the response."""
    import json
    body = json.dumps(production_graph).replace('"lower": 0', '"lower": ' + literal, 1)
    response = client.post("/api/calculate", content=body, headers={"content-type": "application/json"})
    assert response.status_code == 422
    assert response.json()["status"] == "invalid_model"


def test_malformed_json(client):
    """Outer JSON parsing failures use the same runtime-validated envelope."""
    response = client.post("/api/calculate", content="{", headers={"content-type": "application/json"})
    assert response.status_code == 422
    LPResponse.model_validate(response.json())


@pytest.mark.parametrize("route", ["/api/calculate", "/api/debug"])
@pytest.mark.parametrize("body, code", [
    pytest.param(b'{"secret":"\xff"}', "body_invalid_encoding", id="invalid-utf8"),
    pytest.param(b'[' * 20000 + b'0' + b']' * 20000, "body_json_depth_exceeded", id="excessive-depth"),
])
def test_body_decoding_failures_have_safe_invalid_model_envelopes(client, route, body, code):
    """Invalid encoding and excessive JSON depth are input failures, not service outages."""
    response = client.post(route, content=body, headers={"content-type": "application/json"})
    assert response.status_code == 422
    result = LPResponse.model_validate(response.json())
    assert result.status == "invalid_model"
    assert result.solution is None
    assert result.request_id is None
    assert result.diagnostics
    assert result.diagnostics[0].path == ["body"]
    assert result.diagnostics[0].code == code
    assert "secret" not in response.text
    fixtures = json.loads((Path(__file__).parents[2] / "fixtures/lp/input-rejections.json").read_text(encoding="utf-8"))
    expected = next(item for item in fixtures if item["response"]["diagnostics"][0]["code"] == code)
    assert response.json() == expected["response"]


def test_unrelated_http_errors_keep_their_status_and_contract(client):
    """Body error normalization must not replace routing errors with LP envelopes."""
    missing = client.get("/api/not-a-route")
    assert missing.status_code == 404
    assert missing.json() == {"detail": "Not Found"}
    method = client.get("/api/calculate")
    assert method.status_code == 405
    assert method.json() == {"detail": "Method Not Allowed"}


@pytest.mark.parametrize("route", ["/api/calculate", "/api/debug"])
@pytest.mark.parametrize("cause", [None, ValueError("unrelated failure")])
def test_non_parser_bad_requests_preserve_detail_and_headers(route, cause):
    """The registered handler must not reinterpret unrelated 400s as LP errors."""
    boundary = FastAPI(exception_handlers={HTTPException: app.exception_handlers[HTTPException]})

    @boundary.post(route)
    async def reject():
        """Raise an application-owned HTTP error for the normal FastAPI handler."""
        raise HTTPException(400, detail="Request rejected", headers={"X-Rejection": "policy"}) from cause

    with TestClient(boundary) as client:
        response = client.post(route, json={})
    assert response.status_code == 400
    assert response.json() == {"detail": "Request rejected"}
    assert response.headers["X-Rejection"] == "policy"


@pytest.mark.parametrize("route", ["/api/calculate", "/api/debug"])
def test_parser_envelopes_use_route_identity_when_application_is_mounted(route):
    """A deployment URL prefix must not change input rejection semantics."""
    mounted = FastAPI()
    mounted.mount("/service", app)
    with TestClient(mounted) as client:
        response = client.post("/service" + route, content=b"\xff", headers={"content-type": "application/json"})
    assert response.status_code == 422
    assert LPResponse.model_validate(response.json()).diagnostics[0].code == "body_invalid_encoding"


def test_fractional_throughput(client, production_graph):
    """Source 0.25/s stays fractional; installation rounding belongs to planning."""
    production_graph["variables"][0]["upper"] = 0.25
    production_graph["equalities"]["rhs"][2] = 0.25
    assert client.post("/api/calculate", json=production_graph).json()["solution"]["values"] == pytest.approx([0.25] * 3)


def test_graph_instance_identity_not_template_identity(client, production_graph):
    """Independent operation variables cannot collapse by recipe template identity."""
    production_graph["variables"][1]["id"] = "graph-instance:recipe-template"
    result = client.post("/api/calculate", json=production_graph).json()
    assert result["solution"]["variable_ids"][1] == "graph-instance:recipe-template"


def test_empty_model_and_health(client, production_graph):
    """A valid empty feasibility problem and responsiveness endpoint remain supported."""
    production_graph.update(variables=[], equalities={"row_ids": [], "rhs": [], "entries": []})
    result = client.post("/api/calculate", json=production_graph).json()
    assert result["status"] == "success"
    assert result["solution"]["variable_ids"] == []
    assert result["solution"]["values"] == []
    assert client.get("/api/health").status_code == 200
