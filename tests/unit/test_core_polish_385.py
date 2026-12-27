"""Focused unit tests for core engine hardening & polish (#385)."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from io import BytesIO
from pathlib import Path
from typing import Any

import pytest

from vice_core import _fs, _md, compile_db, config, demangle, matrix, process_utils, rpc, runner
from vice_core.codegen_diff import CodegenMetrics
from vice_core.matrix import (
    MatrixEntryResult,
    MatrixReport,
    format_matrix_markdown,
    format_matrix_text,
)
from vice_core.profile import (
    ProfileHotspot,
    ProfileReport,
    format_profile_markdown,
    format_profile_text,
)


def test_process_lock_for_releases_ref_when_acquire_raises_base_exception(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """BaseException during lock.acquire() must decrement refs, skip release, and allow eviction."""
    with config._PROCESS_LOCKS_GUARD:
        config._PROCESS_LOCKS.clear()

    released = False

    class _InterruptLock:
        def acquire(self) -> bool:
            raise KeyboardInterrupt("interrupted while waiting")

        def release(self) -> None:
            nonlocal released
            released = True

    target = tmp_path / "contended.lock"
    target_key = os.path.normcase(os.path.abspath(target))

    with monkeypatch.context() as mp:
        mp.setattr(config.threading, "Lock", _InterruptLock)
        with pytest.raises(KeyboardInterrupt), config._process_lock_for(target):
            pass

    assert released is False
    with config._PROCESS_LOCKS_GUARD:
        assert config._PROCESS_LOCKS[target_key].refs == 0

    # Fill past MAX_PROCESS_LOCKS with real locks: the interrupted entry must be evicted.
    for idx in range(config.MAX_PROCESS_LOCKS + 2):
        with config._process_lock_for(tmp_path / f"evict_{idx}.lock"):
            pass

    with config._PROCESS_LOCKS_GUARD:
        assert target_key not in config._PROCESS_LOCKS
        assert len(config._PROCESS_LOCKS) <= config.MAX_PROCESS_LOCKS


def test_rpc_reuses_config_max_project_config_bytes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """rpc.discover_untrusted should enforce config.MAX_PROJECT_CONFIG_BYTES."""
    assert config.MAX_PROJECT_CONFIG_BYTES == 8 * 1024 * 1024
    seen_limits: dict[Path, int] = {}

    cfg = tmp_path / ".vice.toml"
    cfg.write_text('flags = ["-O2"]\n', encoding="utf-8")
    store = config.WorkspaceTrustStore(tmp_path / "trust.json")
    store.trust(cfg)

    real_hash = _fs.sha256_regular_file_nofollow

    def spy_hash(path: Path, *, max_bytes: int) -> str:
        seen_limits[path.resolve()] = max_bytes
        return real_hash(path, max_bytes=max_bytes)

    monkeypatch.setattr(_fs, "sha256_regular_file_nofollow", spy_hash)

    server = rpc.RpcServer(trust_store=store)
    out = BytesIO()
    req = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "discover_untrusted",
            "params": {"path": str(tmp_path)},
        }
    ).encode("utf-8")
    assert server.serve(BytesIO(req + b"\n"), out) == 0
    reply = json.loads(out.getvalue().decode("utf-8"))
    assert reply["result"]["untrusted"] == []
    assert seen_limits[cfg.resolve()] == config.MAX_PROJECT_CONFIG_BYTES


def test_compile_db_cache_validates_actual_byte_length(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """_load_trusted_index skips caching on size mismatch and accounts len(trusted_bytes)."""
    compile_db.clear_compile_db_cache()
    try:
        db_path = tmp_path / "compile_commands.json"
        payload = json.dumps(
            [{"directory": str(tmp_path), "file": "a.c", "arguments": ["cc", "-c", "a.c"]}]
        ).encode("utf-8")
        db_path.write_bytes(payload)

        store = config.WorkspaceTrustStore(tmp_path / "trust.json")
        store.trust(db_path)

        # Simulate a mid-read file size change: returned bytes are shorter than stat().st_size.
        shorter = b"[]"
        assert len(shorter) != len(payload)
        monkeypatch.setattr(store, "read_trusted_bytes", lambda _p, max_bytes=0: shorter)

        idx = compile_db._load_trusted_index(db_path, store)
        assert idx is not None
        assert compile_db._DB_CACHE == {}
        assert compile_db._DB_CACHE_BYTES == 0

        # Normal read: cache byte total matches len(trusted_bytes).
        monkeypatch.undo()
        compile_db.clear_compile_db_cache()
        idx_ok = compile_db._load_trusted_index(db_path, store)
        assert idx_ok is not None
        key = config.canonical_key(db_path)
        assert len(payload) == compile_db._DB_CACHE[key].size
        assert len(payload) == compile_db._DB_CACHE_BYTES
    finally:
        compile_db.clear_compile_db_cache()


def test_runner_kills_child_when_on_process_start_raises() -> None:
    """An exception from on_process_start must terminate the child process before re-raising."""
    captured_procs: list[subprocess.Popen[bytes]] = []

    def boom(proc: subprocess.Popen[bytes]) -> None:
        captured_procs.append(proc)
        raise RuntimeError("callback failed")

    with pytest.raises(RuntimeError, match="callback failed"):
        runner.run_captured_subprocess(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            timeout_ms=5_000,
            on_process_start=boom,
        )

    assert len(captured_procs) == 1
    proc = captured_procs[0]
    assert proc.poll() is not None
    for pipe in (proc.stdin, proc.stdout, proc.stderr):
        if pipe is not None:
            assert pipe.closed is True


@pytest.mark.skipif(sys.platform == "win32", reason="uses POSIX shell wrapper script")
def test_helper_probes_enforce_bounded_capture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """matrix, demangle, and process_utils probes must stop and fail closed on output overflow."""
    noisy = tmp_path / "noisy.py"
    noisy.write_text(
        "import sys\n"
        "for _ in range(128):\n"
        "    sys.stdout.write('A' * 4096)\n"
        "    sys.stdout.flush()\n",
        encoding="utf-8",
    )

    def write_wrapper(name: str) -> Path:
        wrapper = tmp_path / name
        wrapper.write_text(
            f'#!/bin/sh\nexec "{sys.executable}" "{noisy}" "$@"\n',
            encoding="utf-8",
        )
        wrapper.chmod(0o755)
        return wrapper

    real_run = runner.run_captured_subprocess
    observed: list[runner.CapturedRun] = []

    def spy_run(*args: Any, **kwargs: Any) -> runner.CapturedRun:
        res = real_run(*args, **kwargs)
        observed.append(res)
        return res

    monkeypatch.setattr(runner, "run_captured_subprocess", spy_run)
    monkeypatch.setattr(demangle, "run_captured_subprocess", spy_run)
    monkeypatch.setattr(matrix, "run_captured_subprocess", spy_run)

    process_utils.clear_probe_cache()
    try:
        # process_utils probe cap (3 distinct calls: compiler, rustc, tool version).
        monkeypatch.setattr(process_utils, "_MAX_PROBE_OUTPUT_BYTES", 1024)
        fake_cc = write_wrapper("fake_cc")
        assert process_utils.probe_compiler_cached(str(fake_cc)) == ("", "")
        assert process_utils.probe_rustc_cached(str(fake_cc)) == ("", "")
        assert process_utils.probe_tool_version_cached(str(fake_cc)) == ""

        # demangle probe cap (3 distinct calls: llvm-undname, line tool, undname).
        monkeypatch.setattr(demangle, "_MAX_DEMANGLE_OUTPUT_BYTES", 1024)
        dem = demangle.Demangler(
            llvm_cxxfilt=str(fake_cc),
            llvm_undname=str(fake_cc),
            undname=str(fake_cc),
            auto_discover=False,
        )
        assert dem._exec_llvm_undname(["?f@@YAXXZ"]) is None
        assert dem._exec_line_tool([str(fake_cc)], ["_Z1fv"]) is None
        assert dem._exec_undname(["?f@@YAXXZ"]) is None

        # matrix vswhere probe cap (1 call).
        monkeypatch.setattr(matrix, "_MAX_VSWHERE_BYTES", 1024)
        fake_vswhere = write_wrapper("vswhere")
        assert (
            matrix._discover_msvc_via_vswhere(
                fake_vswhere,
                probe_fn=lambda _exe: ("", ""),
                seen=set(),
            )
            == []
        )

        assert len(observed) == 7
        for res in observed:
            assert res.stdout_truncated is True
            assert res.not_found is False
            assert res.error == ""
    finally:
        process_utils.clear_probe_cache()


def test_helper_probes_fail_closed_on_truncated_capture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every helper probe caller must reject stdout_truncated=True even with valid prefixes."""
    dummy_exe = tmp_path / "dummy_tool"
    dummy_exe.write_text("", encoding="utf-8")

    def _truncated_run(
        argv: list[str], *, stdin_bytes: bytes | None = None, **_kwargs: Any
    ) -> runner.CapturedRun:
        if "-all" in argv:
            payload = json.dumps([{"installationPath": str(tmp_path)}]).encode("utf-8")
        elif stdin_bytes is not None:
            payload = b"void f(void)\n" if b"?f@@YAXXZ" in stdin_bytes else b"f()\n"
        elif "?f@@YAXXZ" in argv:
            payload = b'Undecoration of :- "?f@@YAXXZ"\nis :- "void f(void)"\n'
        else:
            payload = (
                b"clang version 18.1.0\nTarget: x86_64-pc-linux-gnu\nhost: x86_64-pc-linux-gnu\n"
            )
        return runner.CapturedRun(
            exit_code=0,
            stdout_bytes=payload,
            stderr_bytes=b"",
            stdout_truncated=True,
        )

    monkeypatch.setattr(runner, "run_captured_subprocess", _truncated_run)
    monkeypatch.setattr(demangle, "run_captured_subprocess", _truncated_run)
    monkeypatch.setattr(matrix, "run_captured_subprocess", _truncated_run)

    process_utils.clear_probe_cache()
    try:
        assert process_utils.probe_compiler_cached(str(dummy_exe)) == ("", "")
        assert process_utils.probe_rustc_cached(str(dummy_exe)) == ("", "")
        assert process_utils.probe_tool_version_cached(str(dummy_exe)) == ""

        dem = demangle.Demangler(
            llvm_cxxfilt=str(dummy_exe),
            llvm_undname=str(dummy_exe),
            undname=str(dummy_exe),
            auto_discover=False,
        )
        assert dem._exec_llvm_undname(["?f@@YAXXZ"]) is None
        assert dem._exec_line_tool([str(dummy_exe)], ["_Z1fv"]) is None
        assert dem._exec_undname(["?f@@YAXXZ"]) is None

        assert (
            matrix._discover_msvc_via_vswhere(
                dummy_exe,
                probe_fn=lambda _exe: ("", ""),
                seen=set(),
            )
            == []
        )
    finally:
        process_utils.clear_probe_cache()


def test_profile_and_matrix_markdown_escape_special_characters() -> None:
    """Markdown formatters must escape backticks, pipes, newlines, and HTML comments."""
    tricky = "sym`foo | bar<!--x-->\nnext"

    # Profile error Markdown
    err_rep = ProfileReport(ok=False, error=tricky)
    err_md = format_profile_markdown(err_rep)
    assert "\n" not in err_md.rstrip("\n")
    assert "<!--" not in err_md and "-->" not in err_md
    assert "``" in err_md

    # Profile table Markdown vs plain text
    prof_rep = ProfileReport(
        ok=True,
        format="csv",
        total_samples=10.0,
        hotspots=(
            ProfileHotspot(
                symbol=tricky,
                samples=10.0,
                pct=100.0,
                cumulative_pct=100.0,
                heat="hot",
                file="/src/a`b|c.cpp",
                line=7,
            ),
        ),
    )
    prof_md = format_profile_markdown(prof_rep)
    data_row = prof_md.splitlines()[2]
    assert "<!--" not in prof_md and "-->" not in prof_md
    assert "\\|" in data_row
    assert "``" in data_row
    # Unescaped pipes must match the 6-column table structure (7 delimiters).
    unescaped = sum(
        1 for i, ch in enumerate(data_row) if ch == "|" and (i == 0 or data_row[i - 1] != "\\")
    )
    assert unescaped == 7
    prof_txt = format_profile_text(prof_rep)
    assert "``" not in prof_txt

    # Matrix Markdown vs plain text
    metrics = CodegenMetrics(
        instruction_count=4,
        branch_count=1,
        call_count=0,
        simd_count=0,
        memory_op_count=1,
        label_count=1,
    )
    mat_rep = MatrixReport(
        ok=True,
        best_index=0,
        entries=(
            MatrixEntryResult(
                label=tricky,
                compiler_id="clang",
                extra_args=(),
                ok=True,
                compile_ms=10,
                metrics=metrics,
            ),
            MatrixEntryResult(
                label="broken`a|b\nc",
                compiler_id="gcc",
                extra_args=(),
                ok=False,
                compile_ms=5,
                error=tricky,
            ),
        ),
    )
    mat_md = format_matrix_markdown(mat_rep)
    assert "<!--" not in mat_md and "-->" not in mat_md
    for line in mat_md.splitlines()[2:]:
        assert "\\|" in line
        assert "``" in line
        # 8-column table => 9 unescaped pipe delimiters per row.
        unescaped_mat = sum(
            1 for i, ch in enumerate(line) if ch == "|" and (i == 0 or line[i - 1] != "\\")
        )
        assert unescaped_mat == 9
    mat_txt = format_matrix_text(mat_rep)
    assert "``" not in mat_txt


def test_md_code_control_chars_and_pipe_backslash_parity() -> None:
    """md_code strips non-tab control chars and preserves backslash parity before pipes."""
    assert _md.md_code(r"a\|b", escape_pipes=True) == r"`a\|b`"
    assert _md.md_code(r"a\\|b", escape_pipes=True) == r"`a\\\|b`"
    assert _md.md_code("a|b", escape_pipes=True) == r"`a\|b`"
    assert _md.md_code("a|b", escape_pipes=False) == "`a|b`"

    dirty = "hi\x1b[31m\x00\r\n\x7f\x85\u2028\u2029\tok"
    escaped = _md.md_code(dirty, escape_pipes=True)
    for bad in ("\x1b", "\x00", "\r", "\n", "\x7f", "\x85", "\u2028", "\u2029"):
        assert bad not in escaped
    assert "\tok`" in escaped
