"""Check the local runtime and start Uvicorn in the same Python process."""

import logging
import sys
from importlib import import_module
from importlib.metadata import PackageNotFoundError, version
from os import read
from pathlib import Path
from threading import Thread


def _warm_on_signal() -> None:
    """Load the native solver when the supervisor signals successful readiness."""
    try:
        # Avoid holding Python's buffered stdin lock if Uvicorn exits before readiness.
        if read(sys.stdin.fileno(), 1) == b"1":
            import_module("backend.solver.service")
    except Exception:
        logging.getLogger(__name__).exception("Solver prewarm failed; calculation will retry")


def main() -> int:
    """Validate locked dependencies and optionally serve the local backend.

    Returns:
        Zero on success, 42 when packages need installation, or 1 for an
        unsupported Python version.
    """
    if sys.version_info < (3, 11):  # noqa: UP036 - this is the launcher compatibility check
        print("Python 3.11+ is required.", file=sys.stderr)
        return 1
    requirements = Path(__file__).with_name("requirements.txt")
    for line in requirements.read_text(encoding="utf-8").splitlines():
        name, expected = line.split("==")
        try:
            if version(name) == expected:
                continue
        except PackageNotFoundError:
            pass
        print(f"Backend dependency {name} needs version {expected}.", file=sys.stderr)
        return 42
    if sys.argv[1:] != ["--check"]:
        import uvicorn
        if sys.argv[2:] == ["--warm-on-stdin"]:
            Thread(target=_warm_on_signal, name="omniflow-prewarm", daemon=True).start()
        uvicorn.run("backend.main:app", host="127.0.0.1", port=int(sys.argv[1]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
