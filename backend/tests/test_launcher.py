"""Verify that solver prewarming requires a launch-supervisor signal."""

import pytest

from backend import launcher


@pytest.mark.parametrize(("signal", "modules"), [
    (b"", []),
    (b"0", []),
    (b"1", ["backend.solver.service"]),
])
def test_prewarm_signal(monkeypatch, tmp_path, signal, modules):
    """Load the solver only after a readiness signal, with EOF leaving it lazy."""
    loaded = []
    monkeypatch.setattr(launcher, "import_module", loaded.append)
    channel = tmp_path / "signal"
    channel.write_bytes(signal)
    with channel.open("rb") as stream:
        monkeypatch.setattr(launcher.sys, "stdin", stream)
        launcher._warm_on_signal()
    assert loaded == modules
