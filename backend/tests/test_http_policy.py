"""HTTP boundary and private exception regressions, run with pytest."""

import asyncio
import json

import pytest

from backend.http_policy import BodyLimitMiddleware, allowed_origins
from backend.solver import LPResponse


@pytest.mark.parametrize("route", ["/api/calculate", "/api/debug"])
@pytest.mark.parametrize("receive_seconds", [0, 11], ids=["fast-body", "expired-body"])
def test_stream_receiving_consumes_request_budget(monkeypatch, production_graph, route, receive_seconds):
    """Charge streamed body reception to the same deadline used by native dispatch."""
    from backend import http_policy
    from backend.main import app
    from backend.solver import runtime as runtime_module, solve_lp

    async def scenario():
        """Submit a streamed calculation with a controlled clock."""
        now = 100.0
        calls, messages = [], []
        response_finished = asyncio.Event()
        monkeypatch.setattr(http_policy, "perf_counter", lambda: now)
        monkeypatch.setattr(runtime_module, "perf_counter", lambda: now)

        def solve(request, *, limits):
            """Record native dispatch by request ID and delegate to the solver."""
            calls.append(request.request_id)
            return solve_lp(request, limits=limits)

        body = json.dumps(production_graph).encode()
        chunks = iter([
            {"type": "http.request", "body": body[:10], "more_body": True},
            {"type": "http.request", "body": body[10:], "more_body": False},
        ])
        received = 0

        async def receive():
            """Advance the clock while receiving request body chunks."""
            nonlocal now, received
            if received == 2:
                await response_finished.wait()
                return {"type": "http.disconnect"}
            if received == 1:
                now += receive_seconds
            received += 1
            return next(chunks)

        async def send(message):
            """Collect the ASGI messages emitted by the response."""
            messages.append(message)
            if message["type"] == "http.response.body" and not message.get("more_body", False):
                response_finished.set()

        scope = {
            "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
            "http_version": "1.1", "method": "POST", "scheme": "http",
            "path": route, "raw_path": route.encode(), "query_string": b"",
            "root_path": "", "headers": [(b"content-type", b"application/json")],
            "client": ("127.0.0.1", 12345), "server": ("testserver", 80),
        }
        async with app.router.lifespan_context(app):
            app.state.solver_runtime.solver = solve
            await asyncio.wait_for(app(scope, receive, send), timeout=5)

        assert received == 2
        assert messages[0]["status"] == 200
        result = LPResponse.model_validate_json(b"".join(
            message.get("body", b"") for message in messages if message["type"] == "http.response.body"
        ))
        if receive_seconds:
            assert calls == []
            assert result.status == "limit_reached"
            assert result.solution is None
            assert result.diagnostics[0].code in {"queue_budget_exhausted", "request_budget_exhausted"}
        else:
            assert result.status == "success"
            assert result.solution.values == pytest.approx([10, 10, 10])
            assert calls == [production_graph["request_id"]]
        assert result.timings.total_ms == receive_seconds * 1000

    asyncio.run(scenario())


@pytest.mark.parametrize("origin,allowed", [
    ("http://localhost:5173", True), ("http://127.0.0.1:5173", True),
    ("http://localhost:4173", True), ("http://127.0.0.1:4173", True),
    ("https://foreign.example", False), ("http://localhost:5174", False),
])
def test_exact_browser_origins(client, production_graph, origin, allowed):
    """Match preflight and actual browser access to the same exact allowlist."""
    preflight = client.options("/api/calculate", headers={
        "origin": origin, "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
    })
    response = client.post("/api/calculate", json=production_graph, headers={"origin": origin})
    assert preflight.status_code == (200 if allowed else 400)
    assert response.headers.get("access-control-allow-origin") == (origin if allowed else None)
    assert "access-control-allow-credentials" not in response.headers


def test_configured_origins_are_exact(monkeypatch):
    """Support explicit local/LAN origins without enabling wildcards."""
    monkeypatch.setenv("OMNIFLOW_ALLOWED_ORIGINS", "http://192.168.0.2:5173, http://localhost:9999")
    assert allowed_origins() == ["http://192.168.0.2:5173", "http://localhost:9999"]
    monkeypatch.setenv("OMNIFLOW_ALLOWED_ORIGINS", "*")
    with pytest.raises(ValueError):
        allowed_origins()


@pytest.mark.parametrize("length", [None, b"1", b"999"])
def test_streamed_body_limit_counts_actual_bytes(length):
    """Reject cumulative chunks regardless of a missing or false content length."""
    async def scenario():
        """Drive the byte limiter directly with a streamed body."""
        called, messages = [], []

        async def application(scope, receive, send):
            """Record the body delivered to the downstream application."""
            called.append(True)

        chunks = iter([
            {"type": "http.request", "body": b"1234", "more_body": True},
            {"type": "http.request", "body": b"5678", "more_body": True},
            {"type": "http.request", "body": b"unread", "more_body": False},
        ])

        async def receive():
            """Yield the next request chunk from the controlled stream."""
            return next(chunks)

        async def send(message):
            """Collect response messages from the middleware or application."""
            messages.append(message)

        headers = [] if length is None else [(b"content-length", length)]
        await BodyLimitMiddleware(application, max_bytes=7)({"type": "http", "headers": headers}, receive, send)
        assert not called
        assert messages[0]["status"] == 413
        result = LPResponse.model_validate(json.loads(messages[1]["body"]))
        assert result.diagnostics[0].code == "request_body_too_large"
        assert next(chunks)["body"] == b"unread"
    asyncio.run(scenario())


def test_oversized_http_response_keeps_cors_and_health(client, monkeypatch):
    """Return the API envelope and browser headers on byte-limit rejection."""
    from backend.main import app
    app.middleware_stack = None
    monkeypatch.setenv("OMNIFLOW_MAX_BODY_BYTES", "7")
    try:
        response = client.post("/api/debug", content=b"12345678", headers={"origin": "http://localhost:5173"})
        assert response.status_code == 413
        assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
        LPResponse.model_validate(response.json())
        assert client.get("/api/health").status_code == 200
    finally:
        app.middleware_stack = None


def test_unexpected_request_failure_is_private_and_logged(client, production_graph, caplog, monkeypatch):
    """Keep traceback and identity in server logs, excluding details from the client."""
    async def fail(*args, **kwargs):
        """Inject an unexpected request-side failure with private details."""
        raise RuntimeError("sentinel-private-path")

    monkeypatch.setattr(client.app.state.solver_runtime, "submit", fail)
    response = client.post("/api/calculate", json=production_graph)
    assert response.status_code == 500
    assert "sentinel-private-path" not in response.text
    LPResponse.model_validate(response.json())
    assert any("request_id=production" in record.getMessage() and record.exc_info for record in caplog.records)


def test_optimizer_exception_is_private_and_logged(production_graph, caplog, monkeypatch):
    """Retain a failing native stage traceback without exposing its exception string."""
    from backend.solver import service

    def fail(*args, **kwargs):
        """Inject an unexpected optimizer failure with private details."""
        raise RuntimeError("private-optimizer-detail")

    monkeypatch.setattr(service, "linprog", fail)
    result = service.solve_lp(production_graph)
    assert result.status == "solver_error"
    assert "private-optimizer-detail" not in result.model_dump_json()
    assert any("request_id=production" in record.getMessage() and record.exc_info for record in caplog.records)
