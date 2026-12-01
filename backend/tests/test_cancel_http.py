"""Exercise cancellation identity and queue admission through a real TCP server."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
import socket
from threading import Event, Thread
from time import monotonic, sleep
from urllib.parse import quote

import httpx
import pytest
import uvicorn

from backend.main import app
from backend.solver import solve_lp
from backend.solver.runtime import SolverRuntime


@pytest.fixture
def cancellation_server(monkeypatch):
    """Own a localhost ephemeral port and a single deliberately occupied worker."""
    entered, release = Event(), Event()
    calls = []
    loop = None

    def solver(request, *, limits):
        """Hold the worker slot until the test releases the blocking request."""
        calls.append(request.request_id)
        if request.request_id == "running":
            entered.set()
            if not release.wait(10):
                raise TimeoutError("HTTP test did not release its worker")
        return solve_lp(request, limits=limits)

    runtime = SolverRuntime(workers=1, queue_size=1, solver=solver)

    @asynccontextmanager
    async def lifespan(application):
        """Run a one-worker solver runtime for the test application lifetime."""
        nonlocal loop
        loop = asyncio.get_running_loop()
        application.state.solver_runtime = runtime
        await runtime.start()
        try:
            yield
        finally:
            await runtime.close()

    async def wait_queued(request_id):
        """Wait until the request occupies the queue behind the blocked worker."""
        async with asyncio.timeout(3):
            while True:
                async with runtime.condition:
                    job = runtime.active.get(request_id)
                    if job is not None and not job.dispatched:
                        return
                await asyncio.sleep(0.005)

    def queued(request_id):
        """Check queue admission on the server event loop."""
        asyncio.run_coroutine_threadsafe(wait_queued(request_id), loop).result(4)

    monkeypatch.setattr(app.router, "lifespan_context", lifespan)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 5
            while not server.started and thread.is_alive() and monotonic() < deadline:
                sleep(0.005)
            assert server.started, "Temporary HTTP server failed to start"
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=8, trust_env=False) as client:
                yield client, entered, release, calls, queued
        finally:
            release.set()
            server.should_exit = True
            thread.join(10)
            assert not thread.is_alive(), "Temporary HTTP server failed to stop"


@pytest.mark.parametrize("request_id,legacy", [(identity, False) for identity in [
    "ordinary", "group/request", "/leading/trailing/", " space / 空格 ",
    "literal%2F?query#fragment", "x" * 200, "line\nbreak", "tab\tand\x00null",
    ".", "..", "a/../b",
]] + [("ordinary", True)])
def test_http_cancel_preserves_opaque_request_identity(cancellation_server, production_graph, request_id, legacy):
    """An admitted opaque ID cancels exactly its queued job and frees admission."""
    client, entered, release, calls, queued = cancellation_server
    running_payload = dict(production_graph, request_id="running")
    payload = dict(production_graph, request_id=request_id)
    prefix = "/api/calculate/" if legacy else "/api/calculate?request_id="
    url = prefix + quote(request_id, safe="~()*!.'-")
    with ThreadPoolExecutor(max_workers=2) as executor:
        running = executor.submit(client.post, "/api/calculate", json=running_payload)
        try:
            assert entered.wait(3)
            pending = executor.submit(client.post, "/api/calculate", json=payload)
            queued(request_id)
            assert client.get("/api/health").json()["status"] == "ok"
            assert client.delete(prefix + "running").json() == {"cancelled": False}
            assert client.delete(prefix + "unknown").json() == {"cancelled": False}
            response = client.delete(url)
            assert response.status_code == 200, response.text
            assert response.json() == {"cancelled": True}
            result = pending.result(3)
            assert result.status_code == 200
            assert result.json()["request_id"] == request_id
            assert result.json()["diagnostics"][0]["code"] == "queued_request_cancelled"
            assert calls == ["running"]
            assert client.delete(url).json() == {"cancelled": False}
            replacement = executor.submit(client.post, "/api/calculate", json=payload)
            queued(request_id)
            release.set()
            assert replacement.result(3).json()["status"] == "success"
            assert running.result(3).json()["status"] == "success"
            assert calls == ["running", request_id]
        finally:
            release.set()


@pytest.mark.parametrize("request_id", ["", "x" * 201])
def test_http_cancel_rejects_ids_outside_admission_contract(cancellation_server, production_graph, request_id):
    """Cancellation validates the same identifier length boundary as admission."""
    client, _, _, calls, _ = cancellation_server
    posted = client.post("/api/calculate", json=dict(production_graph, request_id=request_id))
    deleted = client.delete("/api/calculate?request_id=" + quote(request_id, safe=""))
    assert posted.status_code == deleted.status_code == 422
    assert posted.json()["status"] == deleted.json()["status"] == "invalid_model"
    assert calls == []


def test_http_cancel_requires_query_identity(cancellation_server):
    """The canonical endpoint rejects an absent identity without touching the solver."""
    client, _, _, calls, _ = cancellation_server
    response = client.delete("/api/calculate")
    assert response.status_code == 422
    assert response.json()["status"] == "invalid_model"
    assert response.json()["diagnostics"][0]["path"] == ["query", "request_id"]
    operation = client.get("/openapi.json").json()["paths"]["/api/calculate"]["delete"]
    parameter = operation["parameters"][0]
    assert parameter["name"] == "request_id" and parameter["in"] == "query"
    assert parameter["required"] is True
    assert parameter["schema"]["minLength"] == 1
    assert parameter["schema"]["maxLength"] == 200
    assert calls == []
