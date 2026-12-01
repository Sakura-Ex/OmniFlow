"""Expose a standalone sparse LP service without adding an HTTP route."""

from collections.abc import Mapping
from typing import Any

from .policy import SolverLimits
from .schema import LPRequest, LPResponse

__all__ = ["LPRequest", "LPResponse", "SolverLimits", "solve_lp"]


def solve_lp(payload: LPRequest | Mapping[str, Any], *, limits: SolverLimits | None = None) -> LPResponse:
    """Solve a standalone LP, loading the native solver on first use.

    Args:
        payload: Versioned wire payload or validated model.
        limits: Optional server-owned size and time caps.

    Returns:
        The structured solver outcome.
    """
    from .service import solve_lp as solve

    return solve(payload, limits=limits)
