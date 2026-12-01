"""Define server limits and schema failure responses without native dependencies."""

from dataclasses import dataclass
from math import isfinite
from time import perf_counter

from pydantic import ValidationError

from .schema import Diagnostic, LPResponse, Timings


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
        for value in (self.max_variables, self.max_rows, self.max_nonzeros, self.max_objective_layers):
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise ValueError("Model size limits must be nonnegative integers")
        if not isfinite(self.max_time_limit_ms) or self.max_time_limit_ms < 0:
            raise ValueError("Solver time limit must be finite and nonnegative")
        if isinstance(self.max_threads, bool) or not isinstance(self.max_threads, int) or self.max_threads < 1:
            raise ValueError("Native thread limit must be a positive integer")
        if self.max_time_limit_ms == 0:
            raise ValueError("The server time limit must be positive")


def invalid_request(error: ValidationError, *, started: float) -> LPResponse:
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
