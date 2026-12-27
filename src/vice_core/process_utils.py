"""Shared subprocess, Windows toolchain discovery, and thread-safe probe cache utilities."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from vice_core.runner import CapturedRun

#: Default TTL (seconds) for caching failed probes so broken binaries aren't re-spawned on every keystroke.
DEFAULT_PROBE_FAILURE_TTL_S = 5.0
_MAX_PROBE_CACHE = 128
_MAX_PROBE_OUTPUT_BYTES = 256 * 1024
_MAX_PROBE_STDERR_BYTES = 256 * 1024

# Maps (executable, mtime_ns, mode) -> ((version, target), expires_at | None).
# expires_at is None for positive results, or a monotonic deadline for negative results.
_PROBE_CACHE: OrderedDict[tuple[str, int, str], tuple[tuple[str, str], float | None]] = (
    OrderedDict()
)
_PROBE_CACHE_LOCK = threading.Lock()


def creation_flags() -> int:
    """Return ``CREATE_NO_WINDOW`` on Windows to prevent console window flashes."""
    if sys.platform == "win32":
        return int(getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))
    return 0


def find_llvm_tool(names: Sequence[str]) -> str | None:
    """Locate an LLVM/compiler tool on ``PATH`` or standard Windows LLVM install paths."""
    for name in names:
        found = shutil.which(name)
        if found:
            return found

    if sys.platform == "win32":
        search_dirs: list[Path] = []
        llvm_home = os.environ.get("LLVM_HOME")
        if llvm_home:
            search_dirs.append(Path(llvm_home) / "bin")
        prog_files = os.environ.get("PROGRAMFILES")
        if prog_files:
            search_dirs.append(Path(prog_files) / "LLVM" / "bin")
        default_dir = Path(r"C:\Program Files\LLVM\bin")
        if default_dir not in search_dirs:
            search_dirs.append(default_dir)

        for directory in search_dirs:
            if not directory.is_dir():
                continue
            for name in names:
                exe_name = name if name.lower().endswith(".exe") else f"{name}.exe"
                cand = directory / exe_name
                if cand.is_file():
                    return str(cand)
    return None


def clear_probe_cache() -> None:
    """Clear the process-wide compiler probe cache (useful for tests)."""
    with _PROBE_CACHE_LOCK:
        _PROBE_CACHE.clear()


def _cached_probe(
    executable: str,
    mode: str,
    probe_fn: Callable[[], tuple[str, str]],
    *,
    failure_ttl_s: float = DEFAULT_PROBE_FAILURE_TTL_S,
) -> tuple[str, str]:
    try:
        mtime_ns = Path(executable).stat().st_mtime_ns
    except OSError:
        mtime_ns = 0
    cache_key = (executable, mtime_ns, mode)
    now = time.monotonic()
    with _PROBE_CACHE_LOCK:
        entry = _PROBE_CACHE.get(cache_key)
        if entry is not None:
            value, expires_at = entry
            if expires_at is None or now < expires_at:
                _PROBE_CACHE.move_to_end(cache_key)
                return value
            del _PROBE_CACHE[cache_key]

    result = probe_fn()
    is_failure = result == ("", "")
    expires_at = (time.monotonic() + failure_ttl_s) if (is_failure and failure_ttl_s > 0) else None
    if not is_failure or failure_ttl_s > 0:
        with _PROBE_CACHE_LOCK:
            _PROBE_CACHE[cache_key] = (result, expires_at)
            _PROBE_CACHE.move_to_end(cache_key)
            while len(_PROBE_CACHE) > _MAX_PROBE_CACHE:
                _PROBE_CACHE.popitem(last=False)
    return result


def _run_probe_subprocess(
    argv: list[str],
    *,
    timeout: float,
    max_output_bytes: int | None = None,
    max_stderr_bytes: int | None = None,
) -> CapturedRun | None:
    """Execute a short-lived toolchain probe with capped output without import cycles."""
    from vice_core.runner import run_captured_subprocess

    out_cap = _MAX_PROBE_OUTPUT_BYTES if max_output_bytes is None else max_output_bytes
    err_cap = _MAX_PROBE_STDERR_BYTES if max_stderr_bytes is None else max_stderr_bytes
    res = run_captured_subprocess(
        argv,
        timeout_ms=max(1, int(timeout * 1000)),
        max_output_bytes=out_cap,
        max_stderr_bytes=err_cap,
    )
    if res.not_found or res.timed_out or res.cancelled or res.stdout_truncated or res.error:
        return None
    return res


def probe_compiler_cached(
    executable: str,
    *,
    allow_dumpmachine: bool = True,
    timeout: float = 10.0,
    failure_ttl_s: float = DEFAULT_PROBE_FAILURE_TTL_S,
) -> tuple[str, str]:
    """Return cached ``(version_line, target_triple)`` for a C/C++ compiler executable."""

    def _run() -> tuple[str, str]:
        proc = _run_probe_subprocess([executable, "--version"], timeout=timeout)
        if proc is None or proc.exit_code != 0:
            return "", ""

        lines = proc.stdout_text.splitlines()
        version = lines[0].strip() if lines else ""
        target = ""
        for line in lines[1:5]:
            stripped = line.strip()
            if stripped.lower().startswith("target:"):
                target = stripped.split(":", 1)[1].strip()
                break
        if not target and allow_dumpmachine:
            dm = _run_probe_subprocess([executable, "-dumpmachine"], timeout=timeout)
            if dm is not None and dm.exit_code == 0:
                target = dm.stdout_text.strip()
        return version, target

    mode = "cc-dm" if allow_dumpmachine else "cc"
    return _cached_probe(executable, mode, _run, failure_ttl_s=failure_ttl_s)


def probe_rustc_cached(
    executable: str,
    *,
    timeout: float = 10.0,
    failure_ttl_s: float = DEFAULT_PROBE_FAILURE_TTL_S,
) -> tuple[str, str]:
    """Return cached ``(version_line, host_triple)`` for a ``rustc`` executable."""

    def _run() -> tuple[str, str]:
        proc = _run_probe_subprocess([executable, "--version", "--verbose"], timeout=timeout)
        if proc is None or proc.exit_code != 0:
            return "", ""
        lines = proc.stdout_text.splitlines()
        version = lines[0].strip() if lines else ""
        target = ""
        for line in lines[1:]:
            stripped = line.strip()
            if stripped.lower().startswith("host:"):
                target = stripped.split(":", 1)[1].strip()
                break
        return version, target

    return _cached_probe(executable, "rustc", _run, failure_ttl_s=failure_ttl_s)


def probe_tool_version_cached(
    executable: str,
    *,
    version_flag: str = "--version",
    allow_stderr: bool = False,
    timeout: float = 5.0,
    failure_ttl_s: float = DEFAULT_PROBE_FAILURE_TTL_S,
) -> str:
    """Return cached first-line version string for an external tool executable."""

    def _run() -> tuple[str, str]:
        proc = _run_probe_subprocess([executable, version_flag], timeout=timeout)
        if proc is None or proc.exit_code != 0:
            return "", ""
        if proc.stdout_bytes:
            text = proc.stdout_text.strip()
        elif allow_stderr and not proc.stderr_truncated:
            text = proc.stderr_text.strip()
        else:
            return "", ""
        version = text.splitlines()[0].strip() if text else ""
        return version, ""

    mode = f"ver:{version_flag}:{'err' if allow_stderr else 'out'}"
    ver, _target = _cached_probe(executable, mode, _run, failure_ttl_s=failure_ttl_s)
    return ver
