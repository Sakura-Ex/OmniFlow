"""Expose the versioned mathematical LP service over HTTP."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging
from time import perf_counter
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import http_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.exceptions import HTTPException

from backend.solver import LPResponse
from backend.solver.runtime import AdmissionIdentity, SolverRuntime
from backend.solver.schema import Diagnostic, Timings, Identifier
from backend.http_policy import BodyLimitMiddleware, allowed_origins

logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Own the bounded solver workers for the complete application lifetime.

    Args:
        app: Application whose state exposes the solver runtime.

    Yields:
        Control to FastAPI while the worker pool serves requests. Shutdown
        waits for dispatched jobs before releasing the runtime.
    """
    app.state.solver_runtime = SolverRuntime()
    await app.state.solver_runtime.start()
    try:
        yield
    finally:
        await app.state.solver_runtime.close()

app = FastAPI(title="OmniFlow Backend", version="2.0.0", lifespan=lifespan)
app.add_middleware(BodyLimitMiddleware)
app.add_middleware(
    CORSMiddleware, allow_origins=allowed_origins(), allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"],
)


def http_response(result: LPResponse) -> JSONResponse:
    """Preserve mathematical outcomes and distinguish invalid/server failures.

    Args:
        result: Verified LP outcome or structured failure.

    Returns:
        JSON with HTTP 422 for an invalid model, 500 for a solver error,
        or 200 for the remaining mathematical outcomes.
    """
    status = {"invalid_model": 422, "solver_error": 500}.get(result.status, 200)
    return JSONResponse(status_code=status, content=result.model_dump(mode="json"))


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, error: RequestValidationError) -> JSONResponse:
    """Return the LP envelope for malformed JSON without echoing request data.

    Args:
        _request: Request supplied by FastAPI's exception handler.
        error: Validation failure containing diagnostic types and field paths.

    Returns:
        HTTP 422 with validation diagnostics in the LP response schema.
    """
    result = LPResponse(
        request_id=None, document_revision=None, compiler_fingerprint=None,
        status="invalid_model", solution=None, objective_results=[], model_stats=None,
        diagnostics=[Diagnostic(code=item["type"], message=item["msg"], path=list(item["loc"]))
                     for item in error.errors()],
        timings=Timings(queue_ms=0, solve_ms=0, total_ms=0),
    )
    return http_response(result)


@app.exception_handler(HTTPException)
async def body_decoding_failure(request: Request, error: HTTPException) -> Response:
    """Normalize only the calculation parser failures wrapped by FastAPI.

    Args:
        request: Request whose method and route determine parser handling.
        error: HTTP exception raised during request processing.

    Returns:
        LP validation response for oversized nesting or invalid Unicode
        on calculation routes, or FastAPI's original error response.
    """
    # FastAPI wraps non-JSONDecodeError parser failures in HTTP 400 with a cause.
    # Preserve unrelated HTTP errors rather than globally rewriting every 400.
    route_path = getattr(request.scope.get("route"), "path", None)
    if error.status_code == 400 and request.method == "POST" and route_path in ("/api/calculate", "/api/debug"):
        cause = error.__cause__
        if isinstance(cause, UnicodeDecodeError):
            code, message = "body_invalid_encoding", "Request body must contain valid Unicode JSON"
        elif isinstance(cause, RecursionError):
            code, message = "body_json_depth_exceeded", "Request JSON exceeds the supported nesting depth"
        else:
            return await http_exception_handler(request, error)
        return await invalid_request(request, RequestValidationError([
            {"type": code, "loc": ("body",), "msg": message},
        ]))
    return await http_exception_handler(request, error)


@app.get("/api/health")
async def health() -> dict[str, str]:
    """Provide a cheap event-loop responsiveness probe.

    Returns:
        Service status and the supported LP schema identifier.
    """
    return {"status": "ok", "schema_version": "omniflow.solver.lp.v2"}



async def run_calculation(payload: dict, request: Request) -> JSONResponse:
    """Use the same runtime for calculation and debug, with no alternate modeling.

    Args:
        payload: Parsed JSON object to admit to the solver pool.
        request: Request carrying the runtime and the body-read start time.

    Returns:
        The LP response with its status mapped to HTTP, preserving explicit
        admission errors. Unexpected execution failures return HTTP 500
        with a sanitized solver error.
    """
    try:
        result, status = await request.app.state.solver_runtime.submit(payload, started=request.state.started)
    except Exception:
        try:
            identity = AdmissionIdentity.model_validate(payload)
        except ValidationError:
            identity = None
        request_id = identity.request_id if identity is not None else None
        logger.exception("Calculation request failed request_id=%s", request_id)
        result = LPResponse(
            request_id=request_id,
            document_revision=identity.document_revision if identity else None,
            compiler_fingerprint=identity.compiler_fingerprint if identity else None,
            status="solver_error", solution=None, objective_results=[], model_stats=None,
            diagnostics=[Diagnostic(code="request_execution_error", message="The calculation service failed to execute")],
            timings=Timings(queue_ms=0, solve_ms=0, total_ms=(perf_counter() - request.state.started) * 1000),
        )
        status = 500
    response = http_response(result)
    if status != 200:
        response.status_code = status
    return response


@app.post("/api/calculate")
async def calculate(payload: dict, request: Request) -> JSONResponse:
    """Solve only the versioned LP contract through bounded execution.

    Args:
        payload: Parsed LP request with sparse constraints and objectives.
        request: Request carrying the runtime and ingress timing.

    Returns:
        LP response with admission, validation, or solve evidence.
    """
    return await run_calculation(payload, request)


@app.post("/api/debug")
async def debug(payload: dict, request: Request) -> JSONResponse:
    """Inspect the same verified stages and residuals as the calculation service.

    Args:
        payload: Parsed LP request supplied to the shared solver runtime.
        request: Request carrying the runtime and ingress timing.

    Returns:
        LP response with the same status and evidence as calculation.
    """
    return await run_calculation(payload, request)


@app.delete("/api/calculate/{request_id}", deprecated=True)
@app.delete("/api/calculate")
async def cancel_queued(request_id: Identifier, request: Request) -> dict[str, bool]:
    """Cancel pending work by its opaque identity.

    Args:
        request_id: Validated query identity or legacy path segment.
        request: HTTP request carrying the application runtime.

    Returns:
        A mapping whose cancelled flag is true if the job was removed from
        the queue. A dispatched or absent job returns false.
    """
    cancelled = await request.app.state.solver_runtime.cancel(request_id)
    return {"cancelled": cancelled}
