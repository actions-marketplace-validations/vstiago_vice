"""Focused unit tests for adapters, matrix, CLI hygiene & MCP defaults (#386)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import pytest

from vice_core import adapters, cli, matrix, mcp_server
from vice_core.adapters.base import CompilerDescriptor
from vice_core.adapters.preprocess import PreprocessAdapter
from vice_core.adapters.sqlite_vdbe import SqliteVdbeAdapter, _explain_sql
from vice_core.config import WorkspaceTrustStore
from vice_core.flag_policy import MSVC_POLICY, check_args
from vice_core.plugins import PluginLoadError
from vice_core.registry import CompilerRegistry
from vice_core.runner import CapturedRun
from vice_core.schema import AsmLine, CompilationResult, CompileRequest, CompilerInfo


def test_preprocess_detect_falls_back_to_gcc(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """PreprocessAdapter.detect() must report available on GCC-only hosts."""
    fake_gxx = tmp_path / "g++"
    fake_gxx.write_text("", encoding="utf-8")
    fake_gxx_str = str(fake_gxx)

    def fake_which(name: str) -> str | None:
        if name in ("clang++", "clang"):
            return None
        if name in ("g++", fake_gxx_str):
            return fake_gxx_str
        return None

    monkeypatch.setattr("vice_core.adapters.preprocess.shutil.which", fake_which)
    monkeypatch.setattr("vice_core.adapters.c_cpp.shutil.which", fake_which)
    monkeypatch.setattr("vice_core.adapters.c_cpp.find_llvm_tool", lambda _n: None)
    monkeypatch.setattr(
        "vice_core.adapters.c_cpp._probe_compiler",
        lambda exe: ("g++ (GCC) 14.1.0", "x86_64-linux-gnu"),
    )

    desc = PreprocessAdapter().detect()
    assert desc.available is True
    assert desc.executable == fake_gxx_str
    assert desc.name == "C/C++ Preprocessor (-E)"
    assert "clang" not in desc.name.lower()
    assert "GCC" in desc.version

    # When neither Clang nor GCC is present, detect() reports available=False.
    monkeypatch.setattr("vice_core.adapters.preprocess.shutil.which", lambda _n: None)
    monkeypatch.setattr("vice_core.adapters.c_cpp.shutil.which", lambda _n: None)
    missing = PreprocessAdapter().detect()
    assert missing.available is False


def test_sqlite_vdbe_respects_max_output_bytes_including_headers() -> None:
    """Total emitted bytes (including headers and empty-SQL notice) never exceed max_output_bytes."""
    sql = (
        "CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT);\nSELECT id, name FROM t WHERE id = 1;\n"
    )
    ok_full, full_out, err_full, abort_full, trunc_full = _explain_sql(sql)
    assert ok_full is True and err_full == "" and abort_full is None and trunc_full is False
    full_len = len(full_out.encode("utf-8"))

    for limit in (0, 10, 50, 100, 150, 220, 400):
        ok, out, err, abort, truncated = _explain_sql(sql, max_output_bytes=limit)
        assert ok is True
        assert err == ""
        assert abort is None
        encoded_len = len(out.encode("utf-8"))
        assert encoded_len <= limit, f"limit={limit} emitted {encoded_len} bytes"
        assert truncated == (encoded_len < full_len)

    # Empty SQL buffer also honors tiny max_output_bytes.
    ok_empty, out_empty, _err_empty, _abort_empty, trunc_empty = _explain_sql(
        "   -- comment only\n", max_output_bytes=5
    )
    assert ok_empty is True
    assert out_empty == ""
    assert trunc_empty is True

    # Adapter execute() preserves the byte bound and truncated flag.
    req = CompileRequest(source_text=sql, filetype="sql", max_output_bytes=100)
    adapter = SqliteVdbeAdapter()
    run = adapter.execute(req, adapter.build_command(req))
    assert run.exit_code == 0
    assert run.raw_bytes <= 100
    assert len(run.stdout.encode("utf-8")) <= 100
    assert run.truncated is True


def test_adapters_all_matches_sorted_exports() -> None:
    """adapters.__all__ must match sorted(_EXPORTS) and every exported symbol must resolve."""
    assert adapters.__all__ == sorted(adapters._EXPORTS)
    for name in adapters.__all__:
        sym = getattr(adapters, name)
        assert sym is not None


def test_matrix_masm_syntax_last_flag_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    """_analyze_entry_mca() applies last-flag-wins precedence for -masm=att and -masm=intel."""
    seen_inputs: list[str] = []

    def fake_mca(
        argv: list[str], *, stdin_bytes: bytes | None = None, **_kwargs: Any
    ) -> CapturedRun:
        _ = argv
        seen_inputs.append((stdin_bytes or b"").decode("utf-8"))
        return CapturedRun(
            exit_code=0,
            stdout_bytes=b"Iterations: 100\nBlock RThroughput: 1.0\n",
            stderr_bytes=b"",
        )

    monkeypatch.setattr(matrix, "find_llvm_tool", lambda _names: "/fake/llvm-mca")
    monkeypatch.setattr(matrix, "run_captured_subprocess", fake_mca)

    res = CompilationResult(
        ok=True,
        compiler=CompilerInfo(id="gcc", executable="gcc", target="x86_64-linux-gnu"),
        files=("a.cpp",),
        lines=(AsmLine(1, "mov eax, edi", "instruction", 0, 1),),
    )

    matrix._analyze_entry_mca(
        res,
        comp_args=("-masm=att", "-masm=intel"),
        syntax="intel",
        timeout_ms=2_000,
        cancel_event=None,
        on_process_start=None,
    )
    matrix._analyze_entry_mca(
        res,
        comp_args=("-masm=intel", "-masm=att"),
        syntax="intel",
        timeout_ms=2_000,
        cancel_event=None,
        on_process_start=None,
    )

    assert len(seen_inputs) == 2
    assert seen_inputs[0].startswith(".intel_syntax noprefix\n")
    assert not seen_inputs[1].startswith(".intel_syntax noprefix\n")


def test_select_default_matrix_compilers_stays_lazy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """select_default_matrix_compilers() must not materialize non-matching default adapters."""
    reg = CompilerRegistry(user_config_path=tmp_path / "missing.toml", load_plugins=False)
    loaded_ids: list[str] = []
    real_get = reg.get

    def spy_get(compiler_id: str) -> Any:
        loaded_ids.append(compiler_id)
        return real_get(compiler_id)

    monkeypatch.setattr(reg, "get", spy_get)
    assert reg.languages_for("gcc") == ("c", "cpp")
    assert reg.languages_for("rustc") == ("rust", "rs")
    assert reg.languages_for("does-not-exist") is None

    selected = matrix.select_default_matrix_compilers(reg, filetype="python")
    assert selected == ["auto"]
    assert loaded_ids == []
    assert reg._adapters == {}


def test_mcp_auto_resolves_msvc_default_flags_without_flag_policy_mocks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """compare_compilers and analyze_performance pick MSVC flags when auto resolves to msvc."""
    reg = CompilerRegistry(user_config_path=tmp_path / "missing.toml", load_plugins=False)

    class _FakeMsvc:
        id = "msvc"
        name = "MSVC cl.exe"
        languages = ("c", "cpp")
        safe_for_untrusted = True

        def detect(self) -> CompilerDescriptor:
            return CompilerDescriptor(
                id="msvc",
                name="MSVC cl.exe",
                executable="cl.exe",
                languages=("c", "cpp"),
                available=True,
                version="19.40",
                target="x86_64-pc-windows-msvc",
                source="builtin",
            )

        def flag_policy(self) -> Any:
            return MSVC_POLICY

    fake_msvc = _FakeMsvc()
    monkeypatch.setattr(reg, "resolve", lambda *_a, **_k: fake_msvc)

    captured_requests: list[CompileRequest] = []

    def fake_compile_source(req: CompileRequest, **_kwargs: Any) -> CompilationResult:
        # Validate chosen defaults against the real MSVC_POLICY without mocks.
        check_args(req.extra_args, MSVC_POLICY, source=f"mcp:{req.compiler_id}")
        captured_requests.append(req)
        return CompilationResult(
            ok=True,
            compiler=CompilerInfo(
                id="msvc",
                executable="cl.exe",
                version="19.40",
                target="x86_64-pc-windows-msvc",
                args=req.extra_args,
            ),
            files=("a.cpp",),
            lines=(AsmLine(1, "ret", "instruction", 0, 1),),
        )

    monkeypatch.setattr(mcp_server, "compile_source", fake_compile_source)

    server = mcp_server.McpServer(
        workspace_root=tmp_path,
        registry=reg,
        trust_store=WorkspaceTrustStore(tmp_path / "trust.json"),
    )
    cmp_out = server._tool_compare_compilers(
        {"source_text": "int f() { return 0; }\n", "filetype": "cpp"}
    )
    assert cmp_out["isError"] is False
    assert [r.extra_args for r in captured_requests] == [("/Od",), ("/O2",)]

    captured_requests.clear()
    perf_out = server._tool_analyze_performance(
        {"source_text": "int f() { return 0; }\n", "filetype": "cpp"}
    )
    assert perf_out["isError"] is False
    assert [r.extra_args for r in captured_requests] == [("/O2",)]
    perf_payload = json.loads(perf_out["content"][0]["text"])
    assert perf_payload["mca_available"] is False


def test_cli_list_compilers_sanitizes_errors_and_trust_help_documents_json_shapes(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """list-compilers strips ANSI/control chars in text mode while keeping JSON exact."""
    dirty_ep = "bad\x1b[31m_ep\x1b[0m\nline"
    dirty_err = "boom\x1b]0;pwn\x07\r\x00\x7f\tok"
    dirty_cfg = "cfg\x1b[2J\x85oops\nnext"

    class _FakeRegistry:
        plugin_errors = (PluginLoadError(entry_point=dirty_ep, error=dirty_err),)
        config_errors = (dirty_cfg,)

        def list_compilers(self) -> list[CompilerDescriptor]:
            return []

    monkeypatch.setattr(cli, "_get_registry_cls", lambda: _FakeRegistry)
    rc_txt = cli._cmd_list_compilers(argparse.Namespace(format="text", pretty=False))
    assert rc_txt == 0
    txt_out = capsys.readouterr().out
    assert "\x1b" not in txt_out
    assert "\x00" not in txt_out
    assert "\x07" not in txt_out
    assert "\x7f" not in txt_out
    assert "\x85" not in txt_out
    assert "bad_ep line: boom   \tok" in txt_out
    assert "cfg oops next" in txt_out
    assert (
        cli._sanitize_terminal_text("ImportError: No module named 'foo'")
        == "ImportError: No module named 'foo'"
    )
    assert " " in cli._sanitize_terminal_text("a\u2028b")
    assert "\u2028" not in cli._sanitize_terminal_text("a\u2028b")
    assert "\u2029" not in cli._sanitize_terminal_text("a\u2029b")

    rc_json = cli._cmd_list_compilers(argparse.Namespace(format="json", pretty=False))
    assert rc_json == 0
    json_payload = json.loads(capsys.readouterr().out)
    assert json_payload["plugin_errors"][0]["entry_point"] == dirty_ep
    assert json_payload["plugin_errors"][0]["error"] == dirty_err
    assert json_payload["config_errors"] == [dirty_cfg]

    # Verify `vice trust --help` documents both JSON output shapes.
    parser = cli.build_parser()
    with pytest.raises(SystemExit) as exc_info:
        parser.parse_args(["trust", "--help"])
    assert exc_info.value.code == 0
    help_text = capsys.readouterr().out
    assert "--list" in help_text
    assert "<sha256>" in help_text
    assert '"ok": bool' in help_text
    assert "--revoke" in help_text
