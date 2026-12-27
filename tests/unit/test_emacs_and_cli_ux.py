"""Unit tests for M17 17.5.2: Emacs client static invariants and CLI UX consistency."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

from vice_core import binary_size, cli, config, opt_pipeline
from vice_core.adapters.base import CompilerDescriptor
from vice_core.parsers.opt_pipeline import OptPass, OptPipelineResult
from vice_core.plugins import PluginLoadError
from vice_core.registry import _BUILTIN_ADAPTER_SPECS, _BUILTIN_ALIASES
from vice_core.schema import AsmLine, CompilationResult, CompilerInfo, OptRemark

REPO_ROOT = Path(__file__).resolve().parents[2]
VICE_EL = REPO_ROOT / "editors" / "emacs" / "vice.el"
VICE_TEST_EL = REPO_ROOT / "editors" / "emacs" / "vice-test.el"


def _scan_elisp_parens(source: str) -> tuple[int, bool]:
    """Scan Emacs Lisp source for balanced parens and closed strings.

    Handles ``;`` line comments, double-quoted strings with backslash escapes,
    and Elisp character literals such as ``?\\(``, ``?\\)``, ``?\\"``, ``?\\;``.
    Returns ``(final_depth, strings_closed)``.
    """
    depth = 0
    in_string = False
    i = 0
    n = len(source)
    while i < n:
        ch = source[i]
        if in_string:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_string = False
            i += 1
            continue
        if ch == ";":
            nl = source.find("\n", i)
            if nl == -1:
                break
            i = nl + 1
            continue
        if ch == "?":
            # Elisp character literal: skip `?x` or `?\x` when `?` starts a token.
            prev = source[i - 1] if i > 0 else " "
            if prev in " \t\n\r([`'\",":
                if i + 1 < n and source[i + 1] == "\\":
                    i += 3
                else:
                    i += 2
                continue
        if ch == '"':
            in_string = True
            i += 1
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            assert depth >= 0, f"Unmatched ')' at offset {i}"
        i += 1
    return depth, not in_string


_ELISP_DOCSTRING_SLOTS: dict[str, int] = {
    "defun": 3,
    "defvar": 3,
    "defvar-local": 3,
    "defconst": 3,
    "defcustom": 3,
    "defface": 3,
    "defgroup": 3,
    "ert-deftest": 3,
    "define-derived-mode": 4,
}
_ELISP_NEEDS_BODY_AFTER_DOC: frozenset[str] = frozenset({"defun", "ert-deftest"})
_ELISP_DELIMITERS = " \t\n\r\f()[]\";'`,"


def _skip_elisp_ws_and_comments(src: str, i: int) -> int:
    n = len(src)
    while i < n:
        ch = src[i]
        if ch in " \t\n\r\f":
            i += 1
        elif ch == ";":
            nl = src.find("\n", i)
            i = n if nl == -1 else nl + 1
        else:
            break
    return i


def _read_elisp_datum(src: str, i: int) -> tuple[str, str, int]:
    """Read one Elisp datum at offset ``i``, returning ``(kind, value, next_offset)``."""
    n = len(src)
    i = _skip_elisp_ws_and_comments(src, i)
    if i >= n:
        return "eof", "", i
    ch = src[i]
    if ch in ("'", "`"):
        _, _, next_i = _read_elisp_datum(src, i + 1)
        return "other", "", next_i
    if ch == ",":
        step = 2 if i + 1 < n and src[i + 1] == "@" else 1
        _, _, next_i = _read_elisp_datum(src, i + step)
        return "other", "", next_i
    if ch == "#" and i + 1 < n and src[i + 1] == "'":
        _, _, next_i = _read_elisp_datum(src, i + 2)
        return "other", "", next_i
    if ch == '"':
        i += 1
        chars: list[str] = []
        while i < n:
            c = src[i]
            if c == "\\":
                if i + 1 < n:
                    nxt = src[i + 1]
                    if nxt == "\n":
                        pass
                    elif nxt == "n":
                        chars.append("\n")
                    elif nxt == "t":
                        chars.append("\t")
                    else:
                        chars.append(nxt)
                    i += 2
                    continue
                i += 1
                break
            if c == '"':
                i += 1
                break
            chars.append(c)
            i += 1
        return "string", "".join(chars), i
    if ch in "([":
        close = ")" if ch == "(" else "]"
        i += 1
        while i < n:
            i = _skip_elisp_ws_and_comments(src, i)
            if i >= n:
                break
            if src[i] == close:
                return "other", "", i + 1
            _, _, i = _read_elisp_datum(src, i)
        return "other", "", i
    if ch == "?":
        if i + 1 < n and src[i + 1] == "\\":
            i += 3
        else:
            i += 2
        while i < n and src[i] not in _ELISP_DELIMITERS:
            i += 1
        return "other", "", i
    start = i
    while i < n and src[i] not in _ELISP_DELIMITERS:
        if src[i] == "\\" and i + 1 < n:
            i += 2
        else:
            i += 1
    if i == start:
        i += 1
    return "symbol", src[start:i], i


def _extract_elisp_docstrings(source: str) -> list[tuple[str, str]]:
    """Extract ``(name, docstring)`` pairs from top-level Elisp definition forms."""
    results: list[tuple[str, str]] = []
    n = len(source)
    i = 0
    while True:
        i = _skip_elisp_ws_and_comments(source, i)
        if i >= n:
            break
        if source[i] != "(":
            _, _, i = _read_elisp_datum(source, i)
            continue
        i += 1
        elems: list[tuple[str, str]] = []
        while i < n:
            i = _skip_elisp_ws_and_comments(source, i)
            if i >= n:
                break
            if source[i] == ")":
                i += 1
                break
            kind, val, i = _read_elisp_datum(source, i)
            elems.append((kind, val))
        if len(elems) >= 2 and elems[0][0] == "symbol":
            form = elems[0][1]
            slot = _ELISP_DOCSTRING_SLOTS.get(form)
            if slot is not None and len(elems) > slot and elems[slot][0] == "string":
                if form in _ELISP_NEEDS_BODY_AFTER_DOC and len(elems) <= slot + 1:
                    continue
                name = elems[1][1] if elems[1][0] == "symbol" else form
                results.append((name, elems[slot][1]))
    return results


# ---------------------------------------------------------------------------
# Emacs client static checks (emacs binary may be absent locally)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("el_path", [VICE_EL, VICE_TEST_EL], ids=["vice.el", "vice-test.el"])
def test_elisp_files_have_balanced_parens_strings_and_lexical_binding(el_path: Path) -> None:
    text = el_path.read_text(encoding="utf-8")
    first_line = text.splitlines()[0]
    assert "lexical-binding: t" in first_line
    depth, strings_closed = _scan_elisp_parens(text)
    assert strings_closed, f"Unclosed string literal in {el_path.name}"
    assert depth == 0, f"Unbalanced parentheses (depth={depth}) in {el_path.name}"


def test_elisp_vice_command_is_risky() -> None:
    text = VICE_EL.read_text(encoding="utf-8")
    m = re.search(r"\(defcustom vice-command\b.*?\n\s*:group 'vice\)", text, re.DOTALL)
    assert m is not None
    assert ":risky t" in m.group(0)


def test_elisp_theme_aware_sync_faces_and_palettes() -> None:
    text = VICE_EL.read_text(encoding="utf-8")
    for idx in range(1, 17):
        pat = (
            rf"\(defface vice-sync-face-{idx}\b.*?"
            r"\(\(\(class color\) \(background light\)\)\s*:background \"#[0-9a-fA-F]{6}\".*?"
            r"\(\(\(class color\) \(background dark\)\)\s*:background \"#[0-9a-fA-F]{6}\""
        )
        assert re.search(pat, text, re.DOTALL), f"Missing light/dark spec for vice-sync-face-{idx}"
        assert f"vice-sync-face-{idx}" in text.split("defconst vice--sync-faces", 1)[1]

    dark_m = re.search(r"\(defcustom vice-sync-colors\s+'?\((.*?)\)", text, re.DOTALL)
    light_m = re.search(r"\(defcustom vice-sync-light-colors\s+'?\((.*?)\)", text, re.DOTALL)
    assert dark_m is not None and light_m is not None
    assert len(re.findall(r'"#[0-9a-fA-F]{6}"', dark_m.group(1))) == 16
    assert len(re.findall(r'"#[0-9a-fA-F]{6}"', light_m.group(1))) == 16


def test_elisp_crash_backoff_symbols_present() -> None:
    text = VICE_EL.read_text(encoding="utf-8")
    for sym in (
        "vice--crash-backoff-threshold",
        "vice--crash-backoff-base-seconds",
        "vice--crash-backoff-max-seconds",
        "vice--crash-stable-uptime-seconds",
        "vice--compute-backoff-seconds",
        "vice--record-process-exit",
        "vice--backoff-until",
        "vice--consecutive-crashes",
    ):
        assert sym in text, f"Missing backoff symbol {sym} in vice.el"


def test_elisp_compiler_completion_matches_registry_exactly() -> None:
    text = VICE_EL.read_text(encoding="utf-8")
    assert "completing-read" in text
    assert "vice--cached-compilers" in text
    assert "vice-refresh-compilers" in text

    m = re.search(r"\(defconst vice--builtin-compilers\s+'?\((.*?)\)", text, re.DOTALL)
    assert m is not None
    el_entries = re.findall(r'"([^"]+)"', m.group(1))
    assert len(el_entries) == len(set(el_entries)), "Duplicate entries in vice--builtin-compilers"

    expected = {"auto"} | {spec.id for spec in _BUILTIN_ADAPTER_SPECS} | set(_BUILTIN_ALIASES)
    assert set(el_entries) == expected


def test_elisp_refresh_compilers_captures_interactive_before_lambda() -> None:
    text = VICE_EL.read_text(encoding="utf-8")
    fn_start = text.index("(defun vice-refresh-compilers")
    fn_body = text[fn_start : text.index("(defun ", fn_start + 1)]
    assert fn_body.index("called-interactively-p") < fn_body.index("(lambda ")


def test_elisp_issue_387_invariants() -> None:
    text = VICE_EL.read_text(encoding="utf-8")
    test_text = VICE_TEST_EL.read_text(encoding="utf-8")

    # Backoff remaining time clamped against backward clock jumps.
    ensure_start = text.index("(defun vice--ensure-process")
    ensure_body = text[ensure_start : text.index("(defun ", ensure_start + 1)]
    assert "vice--crash-backoff-max-seconds" in ensure_body
    assert "max 0.0" in ensure_body
    assert "(- vice--backoff-until now)" in ensure_body
    assert "(setq vice--backoff-until (+ now vice--crash-backoff-max-seconds))" in ensure_body

    # Synchronous send errors clean pending entry and invoke callback.
    rpc_start = text.index("(defun vice--rpc-request")
    rpc_body = text[rpc_start : text.index(";;;###autoload", rpc_start)]
    assert "condition-case err" in rpc_body
    send_idx = rpc_body.index("process-send-string")
    assert rpc_body.rindex("condition-case err", 0, send_idx) < send_idx
    assert "(remhash id vice--pending)" in rpc_body[send_idx:]

    # Palette docstrings clarify overlays read vice-sync-face-1..16.
    for var_name in ("vice-sync-colors", "vice-sync-light-colors"):
        m = re.search(rf"\(defcustom {var_name}\b.*?:type", text, re.DOTALL)
        assert m is not None
        assert "vice-sync-face-1" in m.group(0)
        assert "vice-sync-face-16" in m.group(0)

    # One-time silent compiler refresh guard & session resets.
    assert "(defvar vice--compilers-refreshed nil" in text
    dispatch_start = text.index("(defun vice--dispatch-message")
    dispatch_body = text[dispatch_start : text.index("(defun ", dispatch_start + 1)]
    assert "vice--compilers-refreshed" in dispatch_body
    assert "(process-live-p vice--process)" in dispatch_body
    assert "(vice-refresh-compilers)" in dispatch_body

    sentinel_start = text.index("(defun vice--process-sentinel")
    sentinel_body = text[sentinel_start : text.index("(defun ", sentinel_start + 1)]
    assert "(setq vice--compilers-refreshed nil)" in sentinel_body

    stop_start = text.index("(defun vice-stop")
    stop_body = text[stop_start:]
    assert "(setq vice--compilers-refreshed nil)" in stop_body

    # Check docstring first lines stay <= 80 chars in both Elisp files.
    for path, src in ((VICE_EL, text), (VICE_TEST_EL, test_text)):
        docstrings = _extract_elisp_docstrings(src)
        assert docstrings, f"{path.name}: expected at least one Elisp docstring"
        for name, doc in docstrings:
            first_doc = doc.splitlines()[0] if doc else ""
            assert len(first_doc) <= 80, (
                f"{path.name}: {name} docstring first line exceeds 80 chars "
                f"({len(first_doc)}): {first_doc!r}"
            )
    vice_doc_names = {name for name, _ in _extract_elisp_docstrings(text)}
    assert {"vice-sync-colors", "vice-sync-light-colors", "vice-syntax"} <= vice_doc_names

    # New ERT tests exist in vice-test.el.
    for ert_name in (
        "vice-test-backoff-clamped-on-clock-jump",
        "vice-test-rpc-send-error-cleans-pending",
        "vice-test-auto-refresh-compilers-once",
    ):
        assert f"(ert-deftest {ert_name} " in test_text


def test_extract_elisp_docstrings_handles_edge_cases() -> None:
    sample = r"""
    ;; Leading comment with "ignored" string
    (defcustom sample-colors
      '("#111111"
        "#222222")
      "Actual palette docstring.
    Second line."
      :type '(repeat string))

    (defcustom sample-escaped "x"
      "Supports \"quotes\" and \\\\ backslashes.")

    (defun sample-undocumented ()
      "only-return-value")

    (defun sample-undocumented-body ()
      (let ((x "body-string"))
        x))

    (define-derived-mode sample-mode special-mode "Lighter"
      "Mode docstring."
      (setq buffer-read-only t))
    """
    extracted = dict(_extract_elisp_docstrings(sample))
    assert extracted == {
        "sample-colors": "Actual palette docstring.\n    Second line.",
        "sample-escaped": r'Supports "quotes" and \\ backslashes.',
        "sample-mode": "Mode docstring.",
    }


# ---------------------------------------------------------------------------
# CLI UX consistency checks
# ---------------------------------------------------------------------------


def test_cli_description_and_docstring_cover_all_subcommands() -> None:
    parser = cli.build_parser()
    subparsers = next(
        a for a in parser._actions if isinstance(a, type(parser._subparsers._group_actions[0]))
    )
    commands = set(subparsers.choices.keys())
    assert len(commands) == 14
    desc = parser.description or ""
    doc = cli.__doc__ or ""
    for cmd in commands:
        assert cmd in desc, f"Subcommand {cmd!r} missing from parser description"
        assert cmd in doc, f"Subcommand {cmd!r} missing from cli module docstring"


def test_cli_lang_filetype_and_compiler_aliases() -> None:
    parser = cli.build_parser()

    assert parser.parse_args(["compile", "a.c", "-c", "gcc", "--lang", "c"]).compiler == "gcc"
    assert parser.parse_args(["compile", "a.c", "--lang", "c"]).filetype == "c"
    assert parser.parse_args(["compile", "a.c", "--filetype", "cpp"]).filetype == "cpp"

    assert parser.parse_args(["explain", "mov", "-c", "clang"]).compiler == "clang"
    assert parser.parse_args(["explain", "mov", "--compiler", "gcc"]).compiler == "gcc"

    assert parser.parse_args(["passes", "a.mlir", "--lang", "mlir"]).filetype == "mlir"
    assert parser.parse_args(["passes", "a.cpp", "--filetype", "cpp"]).filetype == "cpp"

    ns_diff = parser.parse_args(["diff", "a.c", "b.c", "-c", "clang", "--lang", "c"])
    assert ns_diff.compiler == "clang"
    assert ns_diff.filetype == "c"

    assert parser.parse_args(["cost", "a.c", "-c", "gcc", "--filetype", "c"]).lang == "c"
    assert parser.parse_args(["cost", "a.c", "--lang", "cpp"]).lang == "cpp"

    assert parser.parse_args(["matrix", "a.c", "--filetype", "c"]).lang == "c"
    assert parser.parse_args(["matrix", "a.c", "--lang", "cpp"]).lang == "cpp"


def test_cli_compile_text_renders_remarks_only_when_enabled(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    src = tmp_path / "f.cpp"
    src.write_text("int f(int x) { return x + 1; }\n", encoding="utf-8")

    fake_result = CompilationResult(
        ok=True,
        compiler=CompilerInfo(id="clang", executable="clang++"),
        lines=(AsmLine(asm_line=1, text="  ret", kind="instruction"),),
        files=(str(src),),
        remarks=(
            OptRemark(
                kind="missed",
                pass_name="loop-vectorize",
                message="loop not vectorized",
                file_id=0,
                line=1,
                column=5,
            ),
        ),
    )
    monkeypatch.setattr(cli, "compile_source", lambda _req: fake_result)

    # With default --remarks off, remarks are suppressed in text mode.
    assert cli.main(["compile", str(src), "--format", "text"]) == 0
    out_off = capsys.readouterr().out
    assert "ret" in out_off
    assert "Optimization remarks:" not in out_off
    assert "loop not vectorized" not in out_off

    # With --remarks missed, remarks are rendered in text mode.
    assert cli.main(["compile", str(src), "--remarks", "missed", "--format", "text"]) == 0
    out_on = capsys.readouterr().out
    assert "Optimization remarks:" in out_on
    assert "remark: missed:" in out_on
    assert "[loop-vectorize]" in out_on
    assert "loop not vectorized" in out_on
    assert f"{src}:1:5:" in out_on


def test_cli_size_diff_text_is_plain_text(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    ws = tmp_path / "ws"
    ws.mkdir()
    a = ws / "a.elf"
    b = ws / "b.elf"
    a.write_bytes(b"\x7fELF")
    b.write_bytes(b"\x7fELF")

    def fake_tool(argv: list[str], timeout_ms: int, **_: Any) -> str:
        _ = timeout_ms
        name = Path(argv[-1]).name
        if "size" in Path(argv[0]).name:
            return (
                "b.elf :\nsection size addr\n.text 1200 0\n"
                if name == "b.elf"
                else "a.elf :\nsection size addr\n.text 1000 0\n"
            )
        return ""

    monkeypatch.setattr(binary_size, "_run_size_tool", fake_tool)
    monkeypatch.setattr(binary_size, "find_llvm_tool", lambda names: f"/usr/bin/{names[0]}")

    rc_text = cli.main(["size", str(a), "--diff", str(b), "--format", "text"])
    assert rc_text == 0
    text_out = capsys.readouterr().out
    assert "Binary size diff (OK):" in text_out
    assert ".text" in text_out
    assert "|" not in text_out
    assert "`" not in text_out
    assert "###" not in text_out

    rc_md = cli.main(["size", str(a), "--diff", str(b), "--format", "markdown"])
    assert rc_md == 0
    md_out = capsys.readouterr().out
    assert "### Binary Size Diff" in md_out
    assert "|" in md_out

    rc_json = cli.main(["size", str(a), "--diff", str(b), "--format", "json"])
    assert rc_json == 0
    data = json.loads(capsys.readouterr().out)
    assert data["ok"] is True
    assert data["delta_bytes"] == 200


def test_cli_trust_honors_json_format(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    cfg_file = tmp_path / ".vice.toml"
    cfg_file.write_text("[build]\n", encoding="utf-8")

    class FakeStore:
        def __init__(self) -> None:
            self.entries: dict[str, str] = {}

        def list_trusted(self) -> dict[str, str]:
            return dict(self.entries)

        def trust(self, path: Path) -> str:
            digest = "a" * 64
            self.entries[str(path)] = digest
            return digest

        def revoke(self, path: Path) -> bool:
            return self.entries.pop(str(path), None) is not None

    monkeypatch.setattr(config, "WorkspaceTrustStore", FakeStore)

    assert cli.main(["trust", str(cfg_file), "--format", "json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is True
    assert payload["action"] == "trust"
    assert payload["sha256"] == "a" * 64

    assert cli.main(["trust", "--revoke", str(cfg_file), "--format", "json"]) == 0
    rev_payload = json.loads(capsys.readouterr().out)
    assert rev_payload["ok"] is True
    assert rev_payload["action"] == "revoke"

    assert cli.main(["trust", "--format", "json"]) == 2
    err_payload = json.loads(capsys.readouterr().out)
    assert err_payload["ok"] is False

    assert cli.main(["trust", str(tmp_path / "missing.toml"), "--format", "json"]) == 2
    missing_payload = json.loads(capsys.readouterr().out)
    assert missing_payload["ok"] is False


def test_cli_list_compilers_text_includes_demanglers_and_errors(
    monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    class FakeRegistry:
        plugin_errors = (PluginLoadError(entry_point="bad_ep", error="boom"),)
        config_errors = ("invalid compilers.toml entry",)

        def list_compilers(self) -> list[CompilerDescriptor]:
            return [
                CompilerDescriptor(
                    id="clang",
                    name="Clang",
                    executable="/usr/bin/clang",
                    available=True,
                    source="builtin",
                    languages=("c", "cpp"),
                    target="x86_64-linux-gnu",
                )
            ]

    class FakeDemangler:
        def __init__(self) -> None:
            self.available_tools = {"llvm-cxxfilt": "/usr/bin/llvm-cxxfilt", "c++filt": None}

    monkeypatch.setattr(cli, "CompilerRegistry", FakeRegistry)
    import vice_core.demangle as demangle_mod

    monkeypatch.setattr(demangle_mod, "get_default_demangler", FakeDemangler)

    assert cli.main(["list-compilers", "--format", "text"]) == 0
    out = capsys.readouterr().out
    assert "clang" in out
    assert "Demanglers: llvm-cxxfilt (/usr/bin/llvm-cxxfilt)" in out
    assert "Plugin errors:" in out
    assert "bad_ep: boom" in out
    assert "Config errors:" in out
    assert "invalid compilers.toml entry" in out


def test_cli_passes_header_reflects_mlir_vs_llvm(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    mlir_file = tmp_path / "kernel.mlir"
    mlir_file.write_text("module {}\n", encoding="utf-8")
    cpp_file = tmp_path / "fn.cpp"
    cpp_file.write_text("int f() { return 0; }\n", encoding="utf-8")

    def fake_run(**kwargs: Any) -> OptPipelineResult:
        is_mlir = kwargs.get("filetype") == "mlir" or str(kwargs.get("source_path", "")).endswith(
            ".mlir"
        )
        return OptPipelineResult(
            ok=True,
            passes=(
                OptPass(
                    index=1,
                    raw_index=1,
                    name="canonicalize",
                    scope="module",
                    changed=True,
                    ir_lines=("module {}",),
                    diff_cues={},
                    added=0,
                    removed=0,
                    modified=0,
                ),
            ),
            total_raw_passes=1,
            changed_only=True,
            compile_ms=7,
            compiler="mlir-opt" if is_mlir else "clang++",
            args=("--canonicalize",) if is_mlir else ("-O2",),
        )

    monkeypatch.setattr(opt_pipeline, "run_opt_pipeline", fake_run)

    assert cli.main(["passes", str(mlir_file)]) == 0
    mlir_out = capsys.readouterr().out
    assert mlir_out.startswith("MLIR Optimization Pipeline (")

    assert cli.main(["passes", str(cpp_file)]) == 0
    llvm_out = capsys.readouterr().out
    assert llvm_out.startswith("LLVM Optimization Pipeline (")

    assert cli.main(["passes", str(cpp_file), "--lang", "mlir"]) == 0
    lang_out = capsys.readouterr().out
    assert lang_out.startswith("MLIR Optimization Pipeline (")
