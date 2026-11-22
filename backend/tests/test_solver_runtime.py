"""Deterministic runtime admission, cancellation and deadline regression tests."""
import asyncio
import copy
from threading import Event
from time import perf_counter

import pytest

from backend.solver import solve_lp, SolverLimits
from backend.solver.runtime import SolverRuntime


@pytest.mark.parametrize("workers,queue_size", [(0, 8), (-1, 8), (2, -1)])
def test_runtime_rejects_invalid_admission_limits(workers, queue_size):
    """Reject invalid server capacity before allocating the worker executor."""
    with pytest.raises(ValueError, match="positive workers and nonnegative queue size"):
        SolverRuntime(workers=workers, queue_size=queue_size)


@pytest.mark.parametrize("invalid", [None, "schema", "semantics"])
def test_default_runtime_validates_once_without_request_serialization(monkeypatch, production_graph, invalid):
    """Validate raw worker input once, then solve or report its original diagnostics."""
    from backend.solver import LPRequest, LPResponse

    payload = copy.deepcopy(production_graph)
    if invalid == "schema":
        payload["variables"][0]["lower"] = "not-a-number"
    elif invalid == "semantics":
        payload["variables"][0]["upper"] = -1
    original_payload = copy.deepcopy(payload)
    validate = LPRequest.model_validate
    calls = []

    def counted(cls, data, **kwargs):
        """Count schema validations and delegate to the original validator."""
        calls.append(data)
        return validate(data, **kwargs)

    def forbidden_dump(*args, **kwargs):
        """Fail if the worker serializes a request for repeat validation."""
        raise AssertionError("The runtime must not serialize its validated request")

    monkeypatch.setattr(LPRequest, "model_validate", classmethod(counted))
    monkeypatch.setattr(LPRequest, "model_dump", forbidden_dump)

    async def scenario():
        """Run the default worker with the request instrumentation installed."""
        runtime = SolverRuntime(workers=1)
        await runtime.start()
        try:
            result, http = await runtime.submit(payload)
            assert http == 200
            assert result.status == ("success" if invalid is None else "invalid_model")
            assert result.request_id == (None if invalid == "schema" else "production")
            if invalid is None:
                assert not result.diagnostics
                assert len(result.objective_results) == 1
                assert result.objective_results[0].status == "optimal"
                assert result.objective_results[0].proven_optimal
                assert result.solution is not None
                assert result.solution.values == pytest.approx([10, 10, 10])
                assert result.solution.feasibility.passed
            else:
                assert result.solution is None
                assert not result.objective_results
                assert [(item.code, item.path) for item in result.diagnostics] == [
                    ("float_type", ["variables", 0, "lower"]) if invalid == "schema"
                    else ("inverted_bounds", ["variables", 0])]
            LPResponse.model_validate_json(result.model_dump_json())
            assert len(calls) == 1
            assert calls[0] is payload
            assert payload == original_payload
        finally:
            await runtime.close()

    asyncio.run(scenario())


def test_queue_overload_cancellation_and_slot_retention(production_graph):
    """A timed-out native call retains its slot; queued cancellation frees admission."""
    async def scenario():
        """Exercise overload, queued cancellation, and native slot retention on one event loop."""
        entered, release = Event(), Event()
        calls = []

        def blocked(request, *, limits):
            """Hold the active worker until the test releases it."""
            calls.append(request.request_id)
            entered.set()
            release.wait(2)
            return solve_lp(request, limits=limits)

        runtime = SolverRuntime(workers=1, queue_size=1, solver=blocked)
        await runtime.start()
        first = copy.deepcopy(production_graph)
        first["solver_options"]["time_limit_ms"] = 50
        running = asyncio.create_task(runtime.submit(first))
        try:
            assert await asyncio.to_thread(entered.wait, 2)
            second = copy.deepcopy(production_graph)
            second["request_id"] = "second"
            queued = asyncio.create_task(runtime.submit(second))
            await asyncio.sleep(0.001)
            third = copy.deepcopy(production_graph)
            third["request_id"] = "third"
            result, http = await runtime.submit(third)
            assert http == 503
            assert result.diagnostics[0].code == "queue_full"
            result, _ = await running
            assert result.status == "limit_reached"
            assert not await runtime.cancel(first["request_id"])
            assert first["request_id"] in runtime.active
            assert await runtime.cancel("second")
            cancelled, _ = await queued
            assert cancelled.diagnostics[0].code == "queued_request_cancelled"
            assert calls == ["production"]
        finally:
            release.set()
            await runtime.close()
        assert not runtime.active
    asyncio.run(scenario())


@pytest.mark.parametrize("cancel_queued", [True, False], ids=["queued", "running"])
def test_caller_cancellation_preserves_native_capacity(production_graph, cancel_queued):
    """Cancelling a submit task frees queued admission, but never a native slot."""
    async def scenario():
        """Cancel the caller while checking that native execution retains capacity."""
        entered, release = Event(), Event()
        calls = []

        def blocked(request, *, limits):
            """Hold the running request independently of its caller task."""
            calls.append(request.request_id)
            entered.set()
            release.wait(5)
            return solve_lp(request, limits=limits)

        runtime = SolverRuntime(workers=1, queue_size=int(cancel_queued), solver=blocked)
        await runtime.start()
        running = asyncio.create_task(runtime.submit(production_graph))
        submissions = [running]
        try:
            assert await asyncio.to_thread(entered.wait, 2)
            target = running
            if cancel_queued:
                payload = copy.deepcopy(production_graph)
                payload["request_id"] = "cancelled-queued"
                target = asyncio.create_task(runtime.submit(payload))
                submissions.append(target)
                await asyncio.sleep(0)
                assert len(runtime.pending) == 1

            target.cancel()
            with pytest.raises(asyncio.CancelledError):
                await target
            assert not runtime.pending
            assert set(runtime.active) == {production_graph["request_id"]}

            replacement = copy.deepcopy(production_graph)
            replacement["request_id"] = "replacement"
            if cancel_queued:
                admitted = asyncio.create_task(runtime.submit(replacement))
                submissions.append(admitted)
                await asyncio.sleep(0)
                assert not admitted.done()
                assert len(runtime.pending) == 1

            overflow = copy.deepcopy(production_graph)
            overflow["request_id"] = "overflow"
            rejected, http = await runtime.submit(overflow)
            assert http == 503 and rejected.diagnostics[0].code == "queue_full"
            assert calls == [production_graph["request_id"]]

            release.set()
            if cancel_queued:
                result, http = await admitted
                assert http == 200 and result.status == "success"
                assert calls == [production_graph["request_id"], "replacement"]
        finally:
            release.set()
            await runtime.close()
            await asyncio.gather(*submissions, return_exceptions=True)
        assert not runtime.active
        assert not runtime.pending
        assert all(task.done() for task in runtime.tasks)
    asyncio.run(scenario())


def test_queue_wait_reduces_solver_budget(production_graph):
    """Queue time is charged once, and the native service receives only the remainder."""
    async def scenario():
        """Compare elapsed queue time against the remaining solver budget."""
        entered, release = Event(), Event()
        budgets = []

        def solver(request, *, limits):
            """Record each dispatched request's remaining budget."""
            budgets.append(request.solver_options.time_limit_ms)
            if request.request_id == "production":
                entered.set()
                release.wait(2)
            return solve_lp(request, limits=limits)

        runtime = SolverRuntime(workers=1, queue_size=1, solver=solver)
        await runtime.start()
        first = asyncio.create_task(runtime.submit(production_graph))
        try:
            assert await asyncio.to_thread(entered.wait, 2)
            second = copy.deepcopy(production_graph)
            second["request_id"] = "second"
            second["solver_options"]["time_limit_ms"] = 500
            queued = asyncio.create_task(runtime.submit(second))
            await asyncio.sleep(0.025)
            release.set()
            result, http = await queued
            assert http == 200 and result.status == "success"
            assert result.timings.queue_ms >= 20
            assert result.timings.total_ms >= result.timings.queue_ms
            assert 0 < budgets[1] < 480
            await first
        finally:
            release.set()
            await runtime.close()
    asyncio.run(scenario())


def test_expired_queued_job_never_reaches_native_solver(production_graph):
    """Repeated expired work cannot build an unbounded native backlog."""
    async def scenario():
        """Expire a queued request while another request occupies the only worker."""
        entered, release = Event(), Event()
        calls = []

        def solver(request, *, limits):
            """Record solver invocations while controlling when the worker finishes."""
            calls.append(request.request_id)
            entered.set()
            release.wait(2)
            return solve_lp(request, limits=limits)

        runtime = SolverRuntime(workers=1, queue_size=1, solver=solver)
        await runtime.start()
        first = asyncio.create_task(runtime.submit(production_graph))
        try:
            assert await asyncio.to_thread(entered.wait, 2)
            for i in range(3):
                payload = copy.deepcopy(production_graph)
                payload["request_id"] = f"queued-{i}"
                payload["solver_options"]["time_limit_ms"] = 10
                result, _ = await runtime.submit(payload)
                assert result.status == "limit_reached"
                assert not runtime.pending
                assert len(runtime.active) == 1
            assert calls == ["production"]
        finally:
            release.set()
            await first
            await runtime.close()
    asyncio.run(scenario())


def test_size_caps_before_admission(production_graph):
    """Oversized requests fail without invoking the worker or consuming queue slots."""
    async def scenario():
        """Submit an oversized model before it can acquire a worker slot."""
        def forbidden(*args, **kwargs):
            """Fail if a model rejected at admission reaches the solver."""
            raise AssertionError("Native solver must not run")
        runtime = SolverRuntime(workers=1, queue_size=0,
                                limits=SolverLimits(max_variables=1), solver=forbidden)
        await runtime.start()
        try:
            result, http = await runtime.submit(production_graph)
            assert http == 422 and result.status == "invalid_model"
            assert not runtime.active
        finally:
            await runtime.close()
    asyncio.run(scenario())


def test_event_loop_remains_responsive(production_graph):
    """A native call runs off-loop while an independent lightweight coroutine completes."""
    async def scenario():
        """Run a responsiveness probe while a solver worker is busy."""
        entered, release = Event(), Event()
        def solver(request, *, limits):
            """Hold the worker temporarily to expose accidental event-loop blocking."""
            entered.set()
            release.wait(2)
            return solve_lp(request, limits=limits)
        runtime = SolverRuntime(workers=1, solver=solver)
        await runtime.start()
        first = asyncio.create_task(runtime.submit(production_graph))
        try:
            assert await asyncio.to_thread(entered.wait, 2)
            async def probe():
                """Check whether the application loop runs before the worker finishes."""
                await asyncio.sleep(0)
                return "responsive"
            assert await asyncio.wait_for(probe(), 0.1) == "responsive"
        finally:
            release.set()
            await first
            await runtime.close()
    asyncio.run(scenario())


def test_native_thread_limit_is_forwarded(monkeypatch, production_graph):
    """Set an actual HiGHS option rather than relying only on process environment."""
    from backend.solver import service
    original = service.linprog
    seen = []
    def capture(*args, **kwargs):
        """Record native options before delegating to the optimizer."""
        seen.append(kwargs["options"]["threads"])
        return original(*args, **kwargs)
    monkeypatch.setattr(service, "linprog", capture)
    assert solve_lp(production_graph, limits=SolverLimits(max_threads=1)).status == "success"
    assert seen == [1]


def test_validation_uses_bounded_worker_and_retains_expired_slot(monkeypatch, production_graph):
    """Slow validation stays off-loop and cannot release a still-running worker."""
    from backend.solver import LPRequest
    original = LPRequest.model_validate
    entered, release = Event(), Event()

    def blocked(cls, payload, **kwargs):
        """Pause schema validation inside a worker to test slot retention."""
        entered.set()
        release.wait(2)
        return original(payload, **kwargs)

    monkeypatch.setattr(LPRequest, "model_validate", classmethod(blocked))

    async def scenario():
        """Let the request expire during validation and measure remaining capacity."""
        payload = copy.deepcopy(production_graph)
        payload["solver_options"]["time_limit_ms"] = 20
        runtime = SolverRuntime(workers=1, queue_size=0)
        await runtime.start()
        pending = asyncio.create_task(runtime.submit(payload))
        try:
            assert await asyncio.to_thread(entered.wait, 2)
            await asyncio.wait_for(asyncio.sleep(0), 0.1)
            result, _ = await pending
            assert result.status == "limit_reached"
            assert len(runtime.active) == 1
            second = copy.deepcopy(production_graph)
            second["request_id"] = "second"
            rejected, http = await runtime.submit(second)
            assert http == 503 and rejected.diagnostics[0].code == "queue_full"
        finally:
            release.set()
            await runtime.close()
    asyncio.run(scenario())


def test_worker_exception_is_logged_without_client_details(production_graph, caplog):
    """Preserve request correlation and traceback when a worker unexpectedly fails."""
    def fail(*args, **kwargs):
        """Raise an unexpected worker error with private details."""
        raise RuntimeError("private-worker-detail")

    async def scenario():
        """Capture the runtime response and logs for an unexpected failure."""
        runtime = SolverRuntime(solver=fail)
        await runtime.start()
        try:
            result, _ = await runtime.submit(production_graph)
            assert result.status == "solver_error"
            assert "private-worker-detail" not in result.model_dump_json()
            assert any("request_id=production" in record.getMessage() and record.exc_info for record in caplog.records)
        finally:
            await runtime.close()
    asyncio.run(scenario())


def test_http_health_and_explicit_queued_cancel(client, production_graph):
    """The API answers health/cancel while a native request holds its worker slot."""
    from concurrent.futures import ThreadPoolExecutor
    entered, release = Event(), Event()
    runtime = client.app.state.solver_runtime
    runtime.workers = 2
    def solver(request, *, limits):
        """Block the first request so the second can be cancelled through HTTP."""
        entered.set()
        release.wait(2)
        return solve_lp(request, limits=limits)
    runtime.solver = solver
    with ThreadPoolExecutor(max_workers=3) as executor:
        running = executor.submit(client.post, "/api/calculate", json=production_graph)
        assert entered.wait(1)
        try:
            before = perf_counter()
            assert client.get("/api/health").json()["status"] == "ok"
            assert perf_counter() - before < 0.5
            duplicate = client.post("/api/calculate", json=production_graph)
            assert duplicate.status_code == 409
            assert duplicate.json()["diagnostics"][0]["code"] == "duplicate_request_id"
            assert client.delete("/api/calculate/production").json() == {"cancelled": False}
            assert client.delete("/api/calculate/unknown").json() == {"cancelled": False}
        finally:
            release.set()
        assert running.result().status_code == 200
