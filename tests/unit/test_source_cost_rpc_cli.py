"""Unit tests for source_cost RPC method and `vice cost` CLI (#264)."""

from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Any

import pytest

from vice_core import cli
from vice_core.config import WorkspaceTrustStore
from vice_core.parsers.llvm_mca import parse_llvm_mca_metrics
from vice_core.registry import CompilerRegistry
from vice_core.rpc import RpcServer
from vice_core.schema import AsmLine, CompilationResult, CompileRequest, CompilerInfo

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"
_COMP = CompilerInfo(id="clang", executable="clang")


def _rpc(srv: RpcServer, payload: dict[str, Any]) -> dict[str, Any]:
    out = io.BytesIO()
    srv.handle_line(json.dumps(payload).encode("utf-8") + b"\n", out)
    return json.loads(out.getvalue().decode("utf-8"))  # type: ignore[no-any-return]


def _sample_result(mca_raw: str) -> CompilationResult:
    metrics = parse_llvm_mca_metrics(mca_raw)
    assert metrics
    first = metrics[0].asm_line
    pad = [AsmLine(i, "", "comment") for i in range(1, first)]
    pad[0] = AsmLine(1, "foo:", "label")
    return CompilationResult(
        ok=True,
        compiler=_COMP,
        files=("main.cpp", "helper.h"),
        lines=(
            *pad,
            AsmLine(first, "  mov eax, 1", "instruction", 0, 1),
            AsmLine(first + 1, "  imul eax, ebx", "instruction", 0, 2),
            AsmLine(first + 2, "  add eax, ecx", "instruction", 1, 9),
        ),
    )


def test_rpc_source_cost_uses_pane_cache_and_explicit_lines(tmp_path: Path) -> None:
    mca_raw = (FIXTURES / "llvm_mca" / "math_cpp_O2.mca.txt").read_text(encoding="utf-8")
    sample = _sample_result(mca_raw)
    reg = CompilerRegistry(user_config_path=tmp_path / "none.toml", load_plugins=False)
    srv = RpcServer(registry=reg, trust_store=WorkspaceTrustStore(tmp_path / "trust.json"))

    srv._cache_pane_result("p1", sample)
    resp = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "source_cost",
            "params": {"pane_id": "p1", "mca_raw_text": mca_raw},
        },
    )
    res = resp["result"]
    assert res["ok"] is True
    assert res["total_instructions"] == 3
    assert res["has_mca"] is True
    by_key = {(item["file_id"], item["line"]): item for item in res["lines"]}
    assert by_key[(0, 2)]["inlined_instruction_count"] == 1
    assert by_key[(1, 9)]["instruction_count"] == 1

    resp_f = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "source_cost",
            "params": {"pane_id": "p1", "file_id": 0},
        },
    )
    assert {i["file_id"] for i in resp_f["result"]["lines"]} == {0}

    resp_exp = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "source_cost",
            "params": {
                "lines": [ln.to_dict() for ln in sample.lines],
                "files": list(sample.files),
            },
        },
    )
    assert resp_exp["result"]["total_instructions"] == 3

    srv._cache_pane_lines("mca1", mca_raw.splitlines())
    resp_mca_pane = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 4,
            "method": "source_cost",
            "params": {"pane_id": "p1", "mca_pane_id": "mca1"},
        },
    )
    assert resp_mca_pane["result"]["has_mca"] is True

    err1 = _rpc(
        srv,
        {"jsonrpc": "2.0", "id": 5, "method": "source_cost", "params": {"pane_id": "missing"}},
    )
    assert err1["error"]["code"] == -32602
    err2 = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 6,
            "method": "source_cost",
            "params": {"pane_id": "p1", "file_id": -1},
        },
    )
    assert err2["error"]["code"] == -32602


def test_rpc_source_cost_elided_lines_and_validation(tmp_path: Path) -> None:
    from vice_core.source_cost import MAX_ELIDED_SOURCE_BYTES

    reg = CompilerRegistry(user_config_path=tmp_path / "none.toml", load_plugins=False)
    srv = RpcServer(registry=reg, trust_store=WorkspaceTrustStore(tmp_path / "trust.json"))

    sample = CompilationResult(
        ok=True,
        compiler=_COMP,
        files=("demo.cpp", "helper.h"),
        lines=(
            AsmLine(1, "f:", "label"),
            AsmLine(2, "  mov eax, edi", "instruction", 0, 1),
            AsmLine(3, "  .LBB0_1:", "label"),
            AsmLine(4, "  ret", "instruction", 0, 5),
        ),
    )
    src = "\n".join(
        [
            "int f(int x) {",
            "    // comment",
            "    int uninit;",
            "    int dead = x * 2;",
            "    return x;",
            "}",
        ]
    )
    srv._cache_pane_result("p_elided", sample)

    # Omitted source_text keeps additive empty list.
    omitted = _rpc(
        srv,
        {"jsonrpc": "2.0", "id": 10, "method": "source_cost", "params": {"pane_id": "p_elided"}},
    )
    assert omitted["result"]["elided_lines"] == []

    # Cached pane + source_text + language.
    with_src = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 11,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": src, "language": "cpp"},
        },
    )
    assert with_src["result"]["elided_lines"] == [4]

    # Explicit lines + source_text.
    explicit = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 12,
            "method": "source_cost",
            "params": {
                "lines": [ln.to_dict() for ln in sample.lines],
                "files": list(sample.files),
                "source_text": src,
            },
        },
    )
    assert explicit["result"]["elided_lines"] == [4]

    # Non-primary file_id suppresses elided_lines.
    non_primary = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 13,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": src, "file_id": 1},
        },
    )
    assert non_primary["result"]["elided_lines"] == []

    # Invalid types and oversized UTF-8 payloads return ERR_INVALID_PARAMS.
    bad_src_type = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 14,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": 123},
        },
    )
    assert bad_src_type["error"]["code"] == -32602

    bad_lang_type = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 15,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": src, "language": ["cpp"]},
        },
    )
    assert bad_lang_type["error"]["code"] == -32602

    oversized_ascii = "a" * (MAX_ELIDED_SOURCE_BYTES + 1)
    bad_oversized = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 16,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": oversized_ascii},
        },
    )
    assert bad_oversized["error"]["code"] == -32602

    oversized_utf8 = "é" * ((MAX_ELIDED_SOURCE_BYTES // 2) + 1)
    assert len(oversized_utf8) <= MAX_ELIDED_SOURCE_BYTES
    bad_utf8 = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 17,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": oversized_utf8},
        },
    )
    assert bad_utf8["error"]["code"] == -32602

    # Lone UTF-16 surrogate in raw JSON must return ERR_INVALID_PARAMS, not crash.
    raw_surrogate = (
        b'{"jsonrpc":"2.0","id":18,"method":"source_cost",'
        b'"params":{"pane_id":"p_elided","source_text":"\\ud800"}}\n'
    )
    out_surr = io.BytesIO()
    srv.handle_line(raw_surrogate, out_surr)
    assert json.loads(out_surr.getvalue().decode("utf-8"))["error"]["code"] == -32602

    # Overlong language string is rejected with ERR_INVALID_PARAMS.
    bad_lang_len = _rpc(
        srv,
        {
            "jsonrpc": "2.0",
            "id": 19,
            "method": "source_cost",
            "params": {"pane_id": "p_elided", "source_text": src, "language": "c" * 65},
        },
    )
    assert bad_lang_len["error"]["code"] == -32602

    # Cached <stdin>/<anon>/path\<stdin> panes fall back to cached.compiler.id when language is omitted.
    for idx, (fname, comp_id, body, expected) in enumerate(
        [
            (
                "<stdin>",
                "python-dis",
                "def f():\n    x: int\n    dead = 1\n    return 0\n",
                [3],
            ),
            (
                "<anon>",
                "rustc",
                "fn f() {\n    let x: i32;\n    let dead = 1;\n    0\n}\n",
                [3],
            ),
            (
                "build/<stdin>",
                "clang",
                "int f() {\n    constexpr int N = 4;\n    int dead = 1;\n    return 0;\n}\n",
                [3],
            ),
        ]
    ):
        pid = f"stdin_{idx}"
        srv._cache_pane_result(
            pid,
            CompilationResult(
                ok=True,
                compiler=CompilerInfo(id=comp_id, executable=comp_id),
                files=(fname,),
                lines=(
                    AsmLine(1, "f:", "label"),
                    AsmLine(2, "  nop", "instruction", 0, 1),
                    AsmLine(3, "  ret", "instruction", 0, 4),
                ),
            ),
        )
        resp = _rpc(
            srv,
            {
                "jsonrpc": "2.0",
                "id": 20 + idx,
                "method": "source_cost",
                "params": {"pane_id": pid, "source_text": body},
            },
        )
        assert resp["result"]["elided_lines"] == expected


@pytest.mark.parametrize("fmt", ["text", "json", "markdown"])
def test_cli_cost_formats_and_mca(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any, fmt: str
) -> None:
    src = tmp_path / "main.cpp"
    src.write_text("int f() { return 1; }\n", encoding="utf-8")
    mca_raw = (FIXTURES / "llvm_mca" / "math_cpp_O2.mca.txt").read_text(encoding="utf-8")
    sample = _sample_result(mca_raw)
    mca_result = CompilationResult(
        ok=True,
        compiler=CompilerInfo(id="llvm-mca", executable="llvm-mca"),
        files=("main.cpp",),
        lines=tuple(
            AsmLine(i + 1, line, "instruction") for i, line in enumerate(mca_raw.splitlines())
        ),
    )

    def fake_compile(req: CompileRequest, **_: object) -> CompilationResult:
        return mca_result if req.compiler_id == "llvm-mca" else sample

    monkeypatch.setattr(cli, "compile_source", fake_compile)
    rc = cli.main(["cost", str(src), "--compiler", "clang", "--mca", "--format", fmt])
    assert rc == 0
    out = capsys.readouterr().out
    if fmt == "json":
        payload = json.loads(out)
        assert payload["ok"] is True and payload["has_mca"] is True
    elif fmt == "markdown":
        assert "| File | Line | Heat | Insns |" in out
    else:
        assert "total: 3 insns" in out


def test_cli_cost_missing_mca_graceful_and_compile_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    src = tmp_path / "a.c"
    src.write_text("int x;\n", encoding="utf-8")
    mca_raw = (FIXTURES / "llvm_mca" / "math_cpp_O2.mca.txt").read_text(encoding="utf-8")
    sample = _sample_result(mca_raw)

    def fake_no_mca(req: CompileRequest, **_: object) -> CompilationResult:
        if req.compiler_id == "llvm-mca":
            return CompilationResult.failure(
                compiler=CompilerInfo(id="llvm-mca", executable="llvm-mca"),
                error_kind="compiler_not_found",
            )
        return sample

    monkeypatch.setattr(cli, "compile_source", fake_no_mca)
    assert cli.main(["cost", str(src), "--mca"]) == 0
    captured = capsys.readouterr()
    assert "total: 3 insns" in captured.out
    assert "llvm-mca unavailable" in captured.err

    monkeypatch.setattr(
        cli,
        "compile_source",
        lambda *_a, **_kw: CompilationResult.failure(compiler=_COMP, error_kind="compile_error"),
    )
    assert cli.main(["cost", str(src), "--format", "json"]) == 1


def test_cli_cost_emits_elided_lines(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    src = tmp_path / "elided.cpp"
    src.write_text(
        "\n".join(
            [
                "int f() {",  # 1
                "    int dead = 42;",  # 2 (elided)
                "    return 1;",  # 3
                "}",  # 4
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    sample = CompilationResult(
        ok=True,
        compiler=_COMP,
        files=(str(src),),
        lines=(
            AsmLine(1, "f:", "label"),
            AsmLine(2, "  mov eax, 1", "instruction", 0, 1),
            AsmLine(3, "  ret", "instruction", 0, 3),
        ),
    )
    monkeypatch.setattr(cli, "compile_source", lambda *_a, **_kw: sample)
    assert cli.main(["cost", str(src), "--format", "json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["elided_lines"] == [2]


def test_cli_cost_stdin_forwards_language_for_elided_lines(
    monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    rust_src = "\n".join(
        [
            "fn f() {",  # 1
            "    let x: i32;",  # 2 uninit Rust decl (excluded when language='rust')
            "    let dead = 1;",  # 3 elided
            "    0",  # 4
            "}",  # 5
        ]
    )
    sample = CompilationResult(
        ok=True,
        compiler=CompilerInfo(id="rustc", executable="rustc"),
        files=("<stdin>",),
        lines=(
            AsmLine(1, "f:", "label"),
            AsmLine(2, "  nop", "instruction", 0, 1),
            AsmLine(3, "  ret", "instruction", 0, 4),
        ),
    )
    monkeypatch.setattr(cli, "compile_source", lambda *_a, **_kw: sample)
    monkeypatch.setattr("sys.stdin", io.StringIO(rust_src + "\n"))
    assert cli.main(["cost", "-", "--lang", "rust", "--format", "json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["elided_lines"] == [3]
