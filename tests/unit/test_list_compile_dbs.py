"""Unit tests for list_compile_dbs, CompileRequest.compile_db_path, RPC, and MCP isolation (#412)."""

from __future__ import annotations

import io
import json
import os
from pathlib import Path
from typing import Any

import pytest

from vice_core import compile_db
from vice_core._fs import PathConfinementError
from vice_core.adapters.base import CompilerAdapter, CompilerDescriptor
from vice_core.compile_db import (
    MAX_DISCOVERED_DBS,
    clear_compile_db_cache,
    list_compile_dbs,
    lookup_compile_flags,
    validate_explicit_compile_db_path,
)
from vice_core.config import WorkspaceTrustStore
from vice_core.mcp_server import TOOLS_SPEC, McpServer
from vice_core.parsers._common import ParsedAssembly
from vice_core.registry import CompilerRegistry, compile_source
from vice_core.rpc import ERR_INVALID_PARAMS, RpcServer
from vice_core.schema import CommandSpec, CompileRequest, CompilerInfo, Diagnostic, LineMappings


def _entry(directory: Path, src: Path, *flags: str) -> dict[str, Any]:
    return {
        "directory": str(directory),
        "file": str(src),
        "arguments": ["clang++", *flags, "-c", str(src)],
    }


def _symlink_or_skip(link: Path, target: Path) -> None:
    try:
        link.symlink_to(target)
    except OSError:
        pytest.skip("symlinks unavailable on this platform")


class _CaptureAdapter(CompilerAdapter):
    """Minimal adapter recording project_args without invoking any host compiler."""

    def __init__(self) -> None:
        self.seen_project_args: list[tuple[str, ...]] = []

    @property
    def id(self) -> str:
        return "capture"

    @property
    def name(self) -> str:
        return "Capture"

    @property
    def languages(self) -> tuple[str, ...]:
        return ("c", "cpp")

    def detect(self) -> CompilerDescriptor:
        return CompilerDescriptor(
            id=self.id, name=self.name, available=True, languages=self.languages
        )

    def build_command(
        self,
        req: CompileRequest,
        *,
        project_args: list[str] | tuple[str, ...] = (),
        cwd_override: str | None = None,
    ) -> CommandSpec:
        _ = (req, cwd_override)
        self.seen_project_args.append(tuple(project_args))
        return CommandSpec(argv=("capture", *project_args))

    def execute(
        self,
        req: CompileRequest,
        spec: CommandSpec,
        *,
        project_args: list[str] | tuple[str, ...] = (),
        cancel_event: Any = None,
        on_process_start: Any = None,
    ) -> Any:
        _ = (req, spec, project_args, cancel_event, on_process_start)
        from vice_core.runner import RunResult

        return RunResult(
            exit_code=0,
            stdout="",
            stderr="",
            compile_ms=1,
            raw_bytes=0,
            truncated=False,
            timed_out=False,
            cancelled=False,
            not_found=False,
        )

    def parse_assembly(self, raw_output: str, req: CompileRequest) -> ParsedAssembly:
        _ = (raw_output, req)
        return ParsedAssembly(
            files=("<stdin>",),
            lines=(),
            mappings=LineMappings(),
            instruction_count=0,
        )

    def parse_diagnostics(self, raw_stderr: str, req: CompileRequest) -> tuple[Diagnostic, ...]:
        _ = (raw_stderr, req)
        return ()

    def compiler_info(self, spec: CommandSpec) -> CompilerInfo:
        return CompilerInfo(id=self.id, executable=spec.argv[0], args=spec.argv[1:])


@pytest.fixture(autouse=True)
def _clean_cache() -> Any:
    clear_compile_db_cache()
    yield
    clear_compile_db_cache()


def _make_repo(tmp_path: Path, name: str = "repo") -> tuple[Path, Path, WorkspaceTrustStore]:
    repo = tmp_path / name
    (repo / "src").mkdir(parents=True)
    src = repo / "src" / "main.cpp"
    src.write_text("int main() { return 0; }\n", encoding="utf-8")
    store = WorkspaceTrustStore(tmp_path / "state" / "trust.json")
    return repo, src, store


def _rpc_serve_one(server: RpcServer, method: str, params: dict[str, Any]) -> dict[str, Any]:
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(
        "utf-8"
    )
    out = io.BytesIO()
    server.serve(io.BytesIO(payload + b"\n"), out)
    lines = [ln for ln in out.getvalue().decode("utf-8").splitlines() if ln.strip()]
    assert len(lines) == 1, lines
    result: dict[str, Any] = json.loads(lines[0])
    return result


def test_list_compile_dbs_multi_build_hints_and_rel_paths(tmp_path: Path) -> None:
    repo, src, store = _make_repo(tmp_path, name="my-debug-project")
    expected_hints = {
        "compile_commands.json": "",
        "build/compile_commands.json": "",
        "build-debug/compile_commands.json": "debug",
        "build-release/compile_commands.json": "release",
        "out/asan/compile_commands.json": "asan",
        "out/ubsan/compile_commands.json": "ubsan",
        "out/tsan/compile_commands.json": "tsan",
        "out/build/x64-RelWithDebInfo/compile_commands.json": "relwithdebinfo",
        "out/build/x64-MinSizeRel/compile_commands.json": "minsizerel",
    }
    for rel in expected_hints:
        db = repo / rel
        db.parent.mkdir(parents=True, exist_ok=True)
        db.write_text("[]", encoding="utf-8")

    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    by_rel = {info.rel_path: info for info in dbs}
    assert set(expected_hints).issubset(by_rel.keys())
    for rel, hint in expected_hints.items():
        info = by_rel[rel]
        assert info.build_type_hint == hint, rel
        assert info.trusted is False
        assert info.has_entry_for_file is None
        assert info.to_dict()["has_entry_for_file"] is None


def test_list_compile_dbs_caps_at_max_discovered_dbs(tmp_path: Path) -> None:
    repo, src, store = _make_repo(tmp_path)
    out_build = repo / "out" / "build"
    for i in range(MAX_DISCOVERED_DBS + 10):
        db = out_build / f"preset-{i:03d}" / "compile_commands.json"
        db.parent.mkdir(parents=True)
        db.write_text("[]", encoding="utf-8")

    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    assert len(dbs) == MAX_DISCOVERED_DBS


def test_list_compile_dbs_never_parses_untrusted_json(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, src, store = _make_repo(tmp_path)
    db_dbg = repo / "build-debug" / "compile_commands.json"
    db_dbg.parent.mkdir()
    db_dbg.write_text("{not even valid json", encoding="utf-8")

    calls: list[str] = []
    real_loads = json.loads

    def _spy_loads(s: Any, *args: Any, **kwargs: Any) -> Any:
        calls.append(str(s))
        return real_loads(s, *args, **kwargs)

    # No trust.json exists on disk yet, so neither store._load nor compile_db may invoke json.loads.
    monkeypatch.setattr(json, "loads", _spy_loads)
    monkeypatch.setattr(compile_db.json, "loads", _spy_loads)

    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    assert len(dbs) == 1
    assert dbs[0].trusted is False
    assert dbs[0].has_entry_for_file is None
    assert calls == []

    # Now trust a second DB; only the trusted DB's JSON may be decoded.
    db_rel = repo / "build-release" / "compile_commands.json"
    db_rel.parent.mkdir()
    db_rel.write_text(json.dumps([_entry(repo, src, "-O3")]), encoding="utf-8")
    store.trust(db_rel)

    db_calls: list[str] = []

    def _spy_db_loads(s: Any, *args: Any, **kwargs: Any) -> Any:
        db_calls.append(str(s))
        return real_loads(s, *args, **kwargs)

    monkeypatch.setattr(compile_db.json, "loads", _spy_db_loads)
    dbs_mixed = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    by_rel = {d.rel_path: d for d in dbs_mixed}
    assert by_rel["build-debug/compile_commands.json"].trusted is False
    assert by_rel["build-debug/compile_commands.json"].has_entry_for_file is None
    assert by_rel["build-release/compile_commands.json"].trusted is True
    assert by_rel["build-release/compile_commands.json"].has_entry_for_file is True
    # compile_db.json is the shared stdlib json module, so trust.json reads appear here too;
    # only the trusted compile_commands.json array (not the untrusted DB) is parsed.
    parsed_db_payloads = [c for c in db_calls if c.lstrip().startswith("[")]
    assert len(parsed_db_payloads) == 1
    assert not any("not even valid json" in c for c in db_calls)
    assert "-O3" in parsed_db_payloads[0]


def test_list_compile_dbs_trusted_entry_presence_and_fault_isolation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, src, store = _make_repo(tmp_path)
    other = repo / "src" / "other.cpp"
    other.write_text("int g() { return 2; }\n", encoding="utf-8")

    db_has = repo / "build-debug" / "compile_commands.json"
    db_miss = repo / "build-release" / "compile_commands.json"
    db_bad = repo / "out" / "asan" / "compile_commands.json"
    db_big = repo / "out" / "tsan" / "compile_commands.json"
    for p in (db_has, db_miss, db_bad, db_big):
        p.parent.mkdir(parents=True, exist_ok=True)

    db_has.write_text(json.dumps([_entry(repo, src, "-DDBG=1")]), encoding="utf-8")
    db_miss.write_text(json.dumps([_entry(repo, other, "-DREL=1")]), encoding="utf-8")
    db_bad.write_text("{broken json", encoding="utf-8")
    limit = max(db_has.stat().st_size, db_miss.stat().st_size) + 64
    db_big.write_text(" " * limit + json.dumps([_entry(repo, src)]), encoding="utf-8")

    for p in (db_has, db_miss, db_bad, db_big):
        store.trust(p)

    monkeypatch.setattr(compile_db, "MAX_DB_BYTES", limit)
    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    by_rel = {d.rel_path: d for d in dbs}

    assert by_rel["build-debug/compile_commands.json"].trusted is True
    assert by_rel["build-debug/compile_commands.json"].has_entry_for_file is True
    assert by_rel["build-debug/compile_commands.json"].error == ""
    assert by_rel["build-release/compile_commands.json"].trusted is True
    assert by_rel["build-release/compile_commands.json"].has_entry_for_file is False
    assert by_rel["build-release/compile_commands.json"].error == ""
    assert by_rel["out/asan/compile_commands.json"].trusted is True
    assert by_rel["out/asan/compile_commands.json"].has_entry_for_file is None
    assert by_rel["out/asan/compile_commands.json"].error == "invalid_json"
    assert by_rel["out/tsan/compile_commands.json"].trusted is True
    assert by_rel["out/tsan/compile_commands.json"].has_entry_for_file is None
    assert by_rel["out/tsan/compile_commands.json"].error == "oversized"

    # Tampering with a trusted DB (normal or inflated past MAX_DB_BYTES) invalidates trust.
    db_has.write_text(json.dumps([_entry(repo, src, "-DTAMPERED=1")]), encoding="utf-8")
    db_big.write_text(" " * (limit + 128) + json.dumps([_entry(repo, src)]), encoding="utf-8")
    dbs_after = {
        d.rel_path: d for d in list_compile_dbs(src, trust_store=store, workspace_root=repo)
    }
    assert dbs_after["build-debug/compile_commands.json"].trusted is False
    assert dbs_after["build-debug/compile_commands.json"].has_entry_for_file is None
    assert dbs_after["build-debug/compile_commands.json"].error == ""
    assert dbs_after["out/tsan/compile_commands.json"].trusted is False
    assert dbs_after["out/tsan/compile_commands.json"].has_entry_for_file is None
    assert dbs_after["out/tsan/compile_commands.json"].error == ""


def test_list_compile_dbs_untrusted_oversized_never_opened(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, src, store = _make_repo(tmp_path)
    db_untrusted_big = repo / "build-debug" / "compile_commands.json"
    db_untrusted_big.parent.mkdir()
    limit = 64
    db_untrusted_big.write_text(" " * (limit + 128), encoding="utf-8")

    opened: list[str] = []
    hashed: list[Path] = []
    real_os_open = os.open
    real_sha = compile_db.sha256_regular_file_nofollow

    def _spy_os_open(path: Any, *args: Any, **kwargs: Any) -> int:
        opened.append(os.fspath(path))
        return real_os_open(path, *args, **kwargs)

    def _spy_sha(path: Path, *args: Any, **kwargs: Any) -> str:
        hashed.append(path)
        return real_sha(path, *args, **kwargs)

    monkeypatch.setattr(compile_db, "MAX_DB_BYTES", limit)
    monkeypatch.setattr(os, "open", _spy_os_open)
    monkeypatch.setattr(compile_db, "sha256_regular_file_nofollow", _spy_sha)

    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    assert len(dbs) == 1
    assert dbs[0].trusted is False
    assert dbs[0].has_entry_for_file is None
    assert dbs[0].error == ""
    assert hashed == []
    assert all(Path(p).resolve() != db_untrusted_big.resolve() for p in opened)


def test_list_compile_dbs_deeply_nested_trusted_json_recursion_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, src, store = _make_repo(tmp_path)
    db_deep = repo / "build-debug" / "compile_commands.json"
    db_deep.parent.mkdir()
    db_deep.write_text("[[[]]]", encoding="utf-8")
    store.trust(db_deep)

    real_loads = json.loads
    raised: list[str] = []

    def _spy_loads(s: Any, *args: Any, **kwargs: Any) -> Any:
        text = str(s)
        if text.lstrip().startswith("["):
            raised.append(text)
            raise RecursionError("maximum recursion depth exceeded")
        return real_loads(s, *args, **kwargs)

    monkeypatch.setattr(compile_db.json, "loads", _spy_loads)
    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    assert len(raised) == 1
    assert len(dbs) == 1
    assert dbs[0].trusted is True
    assert dbs[0].has_entry_for_file is None
    assert dbs[0].error == "invalid_json"


def test_list_compile_dbs_respects_workspace_root_and_skips_symlinks(tmp_path: Path) -> None:
    parent_db = tmp_path / "compile_commands.json"
    parent_db.write_text("[]", encoding="utf-8")

    repo, src, store = _make_repo(tmp_path)
    real_db = repo / "build-debug" / "compile_commands.json"
    real_db.parent.mkdir()
    real_db.write_text("[]", encoding="utf-8")

    outside = tmp_path / "outside"
    outside.mkdir()
    ext_db = outside / "compile_commands.json"
    ext_db.write_text("[]", encoding="utf-8")

    link_db = repo / "compile_commands.json"
    _symlink_or_skip(link_db, ext_db)
    link_dir = repo / "build-release"
    _symlink_or_skip(link_dir, outside)

    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    assert [d.rel_path for d in dbs] == ["build-debug/compile_commands.json"]


def test_root_symlink_does_not_shadow_real_build_db(tmp_path: Path) -> None:
    repo, src, store = _make_repo(tmp_path)
    (repo / ".git").mkdir()
    real_db = repo / "build-debug" / "compile_commands.json"
    real_db.parent.mkdir()
    real_db.write_text(json.dumps([_entry(repo, src, "-DSHADOW_CHECK=1")]), encoding="utf-8")
    store.trust(real_db)

    root_link = repo / "compile_commands.json"
    _symlink_or_skip(root_link, real_db)

    dbs = list_compile_dbs(src, trust_store=store, workspace_root=repo)
    assert [d.rel_path for d in dbs] == ["build-debug/compile_commands.json"]
    assert dbs[0].trusted is True
    assert dbs[0].has_entry_for_file is True

    match, untrusted = lookup_compile_flags(src, trust_store=store)
    assert untrusted is None
    assert match is not None
    assert match.db_path == real_db
    assert "-DSHADOW_CHECK=1" in match.args


def test_list_compile_dbs_project_confinement_and_wider_workspace_hints(tmp_path: Path) -> None:
    ancestor_db = tmp_path / "compile_commands.json"
    ancestor_db.write_text("[]", encoding="utf-8")

    repo, src, store = _make_repo(tmp_path, name="my-debug-project")
    (repo / ".git").mkdir()
    root_db = repo / "compile_commands.json"
    root_db.write_text("[]", encoding="utf-8")
    rel_db = repo / "build-release" / "compile_commands.json"
    rel_db.parent.mkdir()
    rel_db.write_text("[]", encoding="utf-8")

    # Without workspace_root, ancestor DBs outside inferred project root are excluded
    # and every returned DB passes validate_explicit_compile_db_path().
    confined = list_compile_dbs(src, trust_store=store, workspace_root=None)
    assert {d.rel_path for d in confined} == {
        "compile_commands.json",
        "build-release/compile_commands.json",
    }
    for info in confined:
        assert validate_explicit_compile_db_path(info.path, src) == Path(info.path).resolve()

    # With a wider workspace_root, project folder name "my-debug-project" must not
    # trigger a false "debug" hint on the project root compile_commands.json.
    widened = {
        d.rel_path: d for d in list_compile_dbs(src, trust_store=store, workspace_root=tmp_path)
    }
    assert set(widened) == {
        "my-debug-project/compile_commands.json",
        "my-debug-project/build-release/compile_commands.json",
    }
    assert widened["my-debug-project/compile_commands.json"].build_type_hint == ""
    assert widened["my-debug-project/build-release/compile_commands.json"].build_type_hint == (
        "release"
    )


def test_validate_explicit_compile_db_path_security(tmp_path: Path) -> None:
    repo, src, store = _make_repo(tmp_path)
    (repo / ".git").mkdir()
    real_build = repo / "build-debug"
    real_build.mkdir()
    real_db = real_build / "compile_commands.json"
    real_db.write_text(json.dumps([_entry(repo, src, "-DDBG=1")]), encoding="utf-8")
    store.trust(real_db)

    # Valid relative & absolute paths inside project root.
    assert (
        validate_explicit_compile_db_path("build-debug/compile_commands.json", src)
        == real_db.resolve()
    )
    assert validate_explicit_compile_db_path(str(real_db), src) == real_db.resolve()

    # Case-insensitive filename match.
    upper_db = repo / "build-upper" / "COMPILE_COMMANDS.JSON"
    upper_db.parent.mkdir()
    upper_db.write_text("[]", encoding="utf-8")
    assert validate_explicit_compile_db_path(str(upper_db), src) == upper_db.resolve()

    # Empty, whitespace, NUL, wrong filename, trailing slash.
    for bad in (
        "",
        "   ",
        "build-debug/compile_commands.json\x00",
        "build-debug/evil.json",
        "build-debug/compile_commands.json.bak",
        "build-debug/compile_commands.json/",
    ):
        with pytest.raises(PathConfinementError):
            validate_explicit_compile_db_path(bad, src)

    # Missing file and directory named compile_commands.json.
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path("build-debug/missing/compile_commands.json", src)
    dir_as_db = repo / "dir-db" / "compile_commands.json"
    dir_as_db.mkdir(parents=True)
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path(str(dir_as_db), src)

    # Escape via .., sibling directory, and prefix-sharing sibling directory.
    sibling = tmp_path / "other"
    sibling.mkdir()
    (sibling / "compile_commands.json").write_text("[]", encoding="utf-8")
    prefix_sibling = tmp_path / "repo2"
    prefix_sibling.mkdir()
    (prefix_sibling / "compile_commands.json").write_text("[]", encoding="utf-8")

    for escape in (
        "../other/compile_commands.json",
        "src/../../other/compile_commands.json",
        str(sibling / "compile_commands.json"),
        str(prefix_sibling / "compile_commands.json"),
    ):
        with pytest.raises(PathConfinementError):
            validate_explicit_compile_db_path(escape, src)

    # Symlink leaf and symlink parent directory (even pointing inside the same repo).
    link_file = repo / "compile_commands.json"
    _symlink_or_skip(link_file, real_db)
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path(str(link_file), src)

    link_parent = repo / "build-link"
    _symlink_or_skip(link_parent, real_build)
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path(str(link_parent / "compile_commands.json"), src)
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path("build-link/../build-debug/compile_commands.json", src)

    # Explicit workspace_root confines strictly and rejects paths outside it.
    assert (
        validate_explicit_compile_db_path(
            "build-debug/compile_commands.json", src, workspace_root=repo
        )
        == real_db.resolve()
    )
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path(str(real_db), src, workspace_root=repo / "src")

    # Symlinked root alias matching source_path (e.g. macOS /var -> /private/var) still works.
    root_alias = tmp_path / "repo_alias"
    _symlink_or_skip(root_alias, repo)
    alias_src = root_alias / "src" / "main.cpp"
    alias_db = root_alias / "build-debug" / "compile_commands.json"
    assert validate_explicit_compile_db_path(str(alias_db), alias_src) == real_db.resolve()
    # A symlinked intermediate dir inside the aliased root is still rejected.
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path(
            str(root_alias / "build-link" / "compile_commands.json"), alias_src
        )
    # An unrelated symlink alias pointing at repo is rejected for non-aliased source_path.
    with pytest.raises(PathConfinementError):
        validate_explicit_compile_db_path(str(alias_db), src)

    # Direct lookup_compile_flags with symlinked db_path or symlinked parent returns untrusted, never flags.
    assert lookup_compile_flags(src, trust_store=store, db_path=link_file) == (None, link_file)
    link_db_via_parent = link_parent / "compile_commands.json"
    assert lookup_compile_flags(src, trust_store=store, db_path=link_db_via_parent) == (
        None,
        link_db_via_parent,
    )


def test_compile_source_explicit_db_override_and_isolation(tmp_path: Path) -> None:
    repo, src, store = _make_repo(tmp_path)
    (repo / ".git").mkdir()

    db_default = repo / "build-debug" / "compile_commands.json"
    db_override = repo / "build-release" / "compile_commands.json"
    db_untrusted = repo / "out" / "asan" / "compile_commands.json"
    db_empty = repo / "out" / "tsan" / "compile_commands.json"
    for p in (db_default, db_override, db_untrusted, db_empty):
        p.parent.mkdir(parents=True, exist_ok=True)
    db_default.write_text(json.dumps([_entry(repo, src, "-DDEFAULT_DB")]), encoding="utf-8")
    db_override.write_text(json.dumps([_entry(repo, src, "-DOVERRIDE_DB")]), encoding="utf-8")
    db_untrusted.write_text(json.dumps([_entry(repo, src, "-DUNTRUSTED_DB")]), encoding="utf-8")
    db_empty.write_text("[]", encoding="utf-8")
    store.trust(db_default)
    store.trust(db_override)
    store.trust(db_empty)

    adapter = _CaptureAdapter()
    reg = CompilerRegistry(load_defaults=False)
    reg.register(adapter)

    # Valid trusted override takes precedence over default DB.
    res = compile_source(
        CompileRequest(
            source_text="int main() { return 0; }\n",
            source_path=str(src),
            compiler_id="capture",
            compile_db_path=str(db_override),
        ),
        registry=reg,
        trust_store=store,
    )
    assert res.ok is True
    assert adapter.seen_project_args[-1] == ("-DOVERRIDE_DB",)

    # Untrusted explicit DB yields zero flags and emits untrusted notice naming that DB.
    res_untrusted = compile_source(
        CompileRequest(
            source_text="int main() { return 0; }\n",
            source_path=str(src),
            compiler_id="capture",
            compile_db_path=str(db_untrusted),
        ),
        registry=reg,
        trust_store=store,
    )
    assert res_untrusted.ok is True
    assert adapter.seen_project_args[-1] == ()
    assert any(
        "Untrusted compile_commands.json ignored" in d.message
        and str(db_untrusted.resolve()) in d.message
        for d in res_untrusted.diagnostics
    )

    # Trusted explicit DB with no entry does NOT fall back to default DB.
    res_empty = compile_source(
        CompileRequest(
            source_text="int main() { return 0; }\n",
            source_path=str(src),
            compiler_id="capture",
            compile_db_path=str(db_empty),
        ),
        registry=reg,
        trust_store=store,
    )
    assert res_empty.ok is True
    assert adapter.seen_project_args[-1] == ()
    assert any(
        d.severity == "note"
        and f"No entry for {src.name}" in d.message
        and str(db_empty.resolve()) in d.message
        for d in res_empty.diagnostics
    )

    # Outside DB fails cleanly even when caller sets req.cwd to parent dir.
    outside = tmp_path / "outside"
    outside.mkdir()
    outside_db = outside / "compile_commands.json"
    outside_db.write_text(json.dumps([_entry(repo, src, "-DEVILED")]), encoding="utf-8")
    store.trust(outside_db)
    count_before = len(adapter.seen_project_args)
    res_esc = compile_source(
        CompileRequest(
            source_text="int main() { return 0; }\n",
            source_path=str(src),
            compiler_id="capture",
            cwd=str(tmp_path),
            compile_db_path=str(outside_db),
        ),
        registry=reg,
        trust_store=store,
    )
    assert res_esc.ok is False
    assert res_esc.error_kind == "internal_error"
    assert len(adapter.seen_project_args) == count_before

    # Explicit compile_db_path without source_path fails cleanly.
    res_no_src = compile_source(
        CompileRequest(
            source_text="int main() { return 0; }\n",
            compiler_id="capture",
            compile_db_path=str(db_override),
        ),
        registry=reg,
        trust_store=store,
    )
    assert res_no_src.ok is False
    assert res_no_src.error_kind == "internal_error"
    assert any("saved source_path" in d.message for d in res_no_src.diagnostics)

    # Malformed explicit DB reports the DB path (not source_path) in diagnostic.file (M-37).
    db_bad = repo / "build-bad" / "compile_commands.json"
    db_bad.parent.mkdir()
    db_bad.write_text("{not valid json", encoding="utf-8")
    store.trust(db_bad)
    res_bad = compile_source(
        CompileRequest(
            source_text="int main() { return 0; }\n",
            source_path=str(src),
            compiler_id="capture",
            compile_db_path=str(db_bad),
        ),
        registry=reg,
        trust_store=store,
    )
    assert res_bad.ok is True
    assert any(
        d.severity == "warning"
        and "Malformed compile_commands.json" in d.message
        and d.file == str(db_bad.resolve())
        for d in res_bad.diagnostics
    )


def test_schema_compile_db_path_backwards_compat_and_validation() -> None:
    minimal = CompileRequest.from_dict({"source_text": "int x;"})
    assert minimal.compile_db_path is None
    assert minimal.to_dict()["compile_db_path"] is None

    req = CompileRequest(source_text="int x;", compile_db_path="build-debug/compile_commands.json")
    assert CompileRequest.from_dict(req.to_dict()) == req

    with pytest.raises(ValueError, match="must be a string"):
        CompileRequest.from_dict({"source_text": "int x;", "compile_db_path": 123})
    with pytest.raises(ValueError, match="non-empty"):
        CompileRequest.from_dict({"source_text": "int x;", "compile_db_path": "  "})
    with pytest.raises(ValueError, match="NUL"):
        CompileRequest.from_dict({"source_text": "int x;", "compile_db_path": "a\x00b"})


def test_rpc_list_compile_dbs_and_compile_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, src, store = _make_repo(tmp_path)
    (repo / ".git").mkdir()
    db_dbg = repo / "build-debug" / "compile_commands.json"
    db_dbg.parent.mkdir()
    db_dbg.write_text(json.dumps([_entry(repo, src, "-DRPC_DBG=1")]), encoding="utf-8")
    store.trust(db_dbg)

    adapter = _CaptureAdapter()
    reg = CompilerRegistry(load_defaults=False)
    reg.register(adapter)
    server = RpcServer(registry=reg, trust_store=store)

    spawned: list[tuple[str, bool]] = []
    real_spawn = server._spawn_job

    def _spy_spawn(*args: Any, **kwargs: Any) -> Any:
        spawned.append((str(args[2]), bool(kwargs.get("finish_on_shutdown", False))))
        return real_spawn(*args, **kwargs)

    monkeypatch.setattr(server, "_spawn_job", _spy_spawn)

    # Validation errors.
    for bad_params in (
        {},
        {"source_path": ""},
        {"source_path": "a\x00b"},
        {"source_path": str(src), "workspace_root": ""},
        {"source_path": str(src), "workspace_root": "x\x00y"},
    ):
        err = _rpc_serve_one(server, "list_compile_dbs", bad_params)
        assert err["error"]["code"] == ERR_INVALID_PARAMS

    assert spawned == []

    listed = _rpc_serve_one(
        server, "list_compile_dbs", {"source_path": str(src), "workspace_root": str(repo)}
    )
    assert len(spawned) == 1
    assert spawned[0][0].startswith("__list_compile_dbs__:")
    assert spawned[0][1] is True
    assert listed["result"]["ok"] is True
    assert listed["result"]["databases"] == [
        {
            "path": str(db_dbg.resolve()),
            "rel_path": "build-debug/compile_commands.json",
            "trusted": True,
            "has_entry_for_file": True,
            "build_type_hint": "debug",
            "error": "",
        }
    ]

    # compile RPC validates and forwards compile_db_path.
    bad_compile = _rpc_serve_one(
        server,
        "compile",
        {"source_text": "int x;", "source_path": str(src), "compile_db_path": "   "},
    )
    assert bad_compile["error"]["code"] == ERR_INVALID_PARAMS

    out = io.BytesIO()
    compile_msg = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "compile",
            "params": {
                "source_text": "int main() { return 0; }\n",
                "source_path": str(src),
                "compiler_id": "capture",
                "compile_db_path": str(db_dbg),
            },
        }
    ).encode("utf-8")
    server.handle_line(compile_msg + b"\n", out)
    with server._jobs_lock:
        workers = list(server._threads)
    for worker in workers:
        worker.join(timeout=5.0)
    ok_compile = json.loads(out.getvalue().decode("utf-8"))
    assert ok_compile["result"]["ok"] is True
    assert adapter.seen_project_args[-1] == ("-DRPC_DBG=1",)


def test_rpc_list_compile_dbs_handles_runtime_error_symlink_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _repo, src, store = _make_repo(tmp_path)
    reg = CompilerRegistry(load_defaults=False)
    server = RpcServer(registry=reg, trust_store=store)

    def _boom(*_args: Any, **_kwargs: Any) -> Any:
        raise RuntimeError("Symlink loop detected")

    monkeypatch.setattr(compile_db, "list_compile_dbs", _boom)
    resp = _rpc_serve_one(server, "list_compile_dbs", {"source_path": str(src)})
    assert resp["error"]["code"] == ERR_INVALID_PARAMS
    assert "Invalid list_compile_dbs request" in resp["error"]["message"]


def test_mcp_rejects_compile_db_path_and_does_not_advertise_it(tmp_path: Path) -> None:
    for tool in TOOLS_SPEC:
        props = tool["inputSchema"]["properties"]
        assert "compile_db_path" not in props, tool["name"]

    ws = tmp_path / "ws"
    ws.mkdir()
    secret_db = tmp_path / "secret_host_dir" / "compile_commands.json"
    srv = McpServer(workspace_root=ws)
    msg = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "compile_code",
            "arguments": {
                "source_text": "int f() { return 1; }\n",
                "filetype": "c",
                "compile_db_path": str(secret_db),
            },
        },
    }
    out = io.BytesIO()
    srv.handle_line((json.dumps(msg) + "\n").encode("utf-8"), out)
    resp = json.loads(out.getvalue().decode("utf-8"))
    assert resp["result"]["isError"] is True
    structured = resp["result"]["structuredContent"]
    assert structured["error_kind"] == "security_boundary"
    assert "secret_host_dir" not in json.dumps(resp)
