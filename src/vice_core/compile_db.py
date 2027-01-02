"""Trust-gated ``compile_commands.json`` loader, flag sanitizer, and cache.

Key guarantees:
- NEVER applies POSIX ``shlex.split(..., posix=True)`` to Windows paths (which
  would strip backslashes from ``-IC:\\proj\\inc``).
- Expands ``@response.rsp`` files safely relative to entry ``directory``.
- Drops code-loading / output-redirecting flags (``-fplugin``, ``-B``, ``-specs``,
  ``--config``, ``-wrapper``, ``--output``; see ``flag_policy.GNU_CC_PROJECT_DENIED``).
- Strips build-only / assembly-breaking flags (``-c``, ``-o``, ``-MF/-MD/-MMD``,
  ``-flto``, ``-Werror``, ``-g0``, ``-save-temps``).
- Caches parsed compilation databases by ``(canonical_path, st_mtime_ns, st_size)``
  plus the trusted digest, so unchanged databases are not re-read or re-hashed.
- Enforces :class:`WorkspaceTrustStore` before returning flags.
"""

from __future__ import annotations

import contextlib
import json
import os
import shlex
import stat
import sys
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from vice_core._fs import (
    PathConfinementError,
    confine_regular_file,
    sha256_regular_file_nofollow,
)
from vice_core.config import (
    MAX_TRUST_FILE_BYTES,
    WorkspaceTrustStore,
    canonical_key,
    is_symlink_path,
)
from vice_core.flag_policy import GNU_CC_PROJECT_DENIED, match_denied_flag

MAX_RSP_BYTES: int = 1 * 1024 * 1024
MAX_DB_CACHE_ENTRIES: int = 64
MAX_DB_CACHE_BYTES: int = 64 * 1024 * 1024
#: Upper bound for a trusted ``compile_commands.json`` (large monorepo DBs are legitimate).
MAX_DB_BYTES: int = 256 * 1024 * 1024
#: Upper bound on databases returned by :func:`list_compile_dbs`.
MAX_DISCOVERED_DBS: int = 64


class CompileDbTooLargeError(ValueError):
    """Raised when a ``compile_commands.json`` exceeds :data:`MAX_DB_BYTES`."""

    def __init__(self, db_path: Path, size: int) -> None:
        self.db_path = db_path
        self.size = size
        super().__init__(
            f"compile_commands.json too large ({size / (1024 * 1024):.1f} MiB > "
            f"{MAX_DB_BYTES // (1024 * 1024)} MiB limit): {db_path}"
        )


# Flags that take a separate argument whose value must NOT be mistaken for a source file.
_KEEP_FLAGS_WITH_ARG: frozenset[str] = frozenset(
    {
        "-I",
        "-isystem",
        "-iquote",
        "-include",
        "-imacros",
        "-D",
        "-U",
        "-x",
        "-target",
        "-arch",
        "-sysroot",
        "--sysroot",
        "-isysroot",
        "-F",
    }
)

# Flags taking a single separate argument that must be removed for assembly output.
_FLAGS_WITH_ARG: frozenset[str] = frozenset(
    {
        "-o",
        "-MF",
        "-MT",
        "-MQ",
        "-MJ",
        "-serialize-diagnostics",
    }
)

# Standalone flags that must be removed.
_STANDALONE_STRIP_FLAGS: frozenset[str] = frozenset(
    {
        "-c",
        "-S",
        "-E",
        "-M",
        "-MM",
        "-MD",
        "-MMD",
        "-MP",
        "-MG",
        "-flto",
        "-Werror",
        "-g0",
        "-save-temps",
        "-fcolor-diagnostics",
        "-fno-diagnostics-color",
    }
)

# Prefixes for attached-value flags to strip.
_STRIP_PREFIXES: tuple[str, ...] = (
    "-flto=",
    "-Werror=",
    "-save-temps=",
    "-fdiagnostics-color=",
    "-MF",
    "-MT",
    "-MQ",
)


@dataclass(frozen=True)
class CompileDbMatch:
    """Sanitized compiler flags and working directory for one translation unit."""

    directory: str
    args: tuple[str, ...]
    db_path: Path


@dataclass(frozen=True)
class CompileDbInfo:
    """Metadata for a discovered ``compile_commands.json`` database.

    ``path`` uses the OS-native path format and should be passed to
    ``compile_db_path`` / ``vice trust``. ``rel_path`` uses POSIX ``/``
    separators for display only (relative to ``workspace_root`` when provided
    and wider than the inferred project root).

    ``has_entry_for_file`` is ``None`` whenever the database is untrusted (or could
    not be parsed safely); untrusted database JSON is never read or parsed.
    ``error`` is empty when healthy or untrusted, and holds a short reason
    (``"oversized"``, ``"invalid_json"``, or ``"unreadable"`` when OS metadata/I/O
    failed before trust could be verified). Note that ``trusted=True`` with
    ``error="oversized"`` is only reachable when ``MAX_DB_BYTES < MAX_TRUST_FILE_BYTES``.
    """

    path: str
    rel_path: str
    trusted: bool
    has_entry_for_file: bool | None
    build_type_hint: str = ""
    error: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "rel_path": self.rel_path,
            "trusted": self.trusted,
            "has_entry_for_file": self.has_entry_for_file,
            "build_type_hint": self.build_type_hint,
            "error": self.error,
        }


@dataclass
class _CachedDb:
    mtime_ns: int
    size: int
    content_hash: str
    entries_by_file: dict[str, dict[str, Any]]


_DB_CACHE: OrderedDict[str, _CachedDb] = OrderedDict()
_DB_CACHE_BYTES: int = 0
_DB_CACHE_LOCK = threading.Lock()


def _evict_db_cache_locked() -> None:
    global _DB_CACHE_BYTES
    while _DB_CACHE and (
        len(_DB_CACHE) > MAX_DB_CACHE_ENTRIES or _DB_CACHE_BYTES > MAX_DB_CACHE_BYTES
    ):
        _k, evicted = _DB_CACHE.popitem(last=False)
        _DB_CACHE_BYTES = max(0, _DB_CACHE_BYTES - evicted.size)


def clear_compile_db_cache() -> None:
    """Clear the in-memory ``compile_commands.json`` cache (useful for tests)."""
    global _DB_CACHE_BYTES
    with _DB_CACHE_LOCK:
        _DB_CACHE.clear()
        _DB_CACHE_BYTES = 0


def _split_windows_command_line(cmd: str) -> list[str]:
    """Tokenize a Windows command string preserving path backslashes (MSVCRT rules)."""
    tokens: list[str] = []
    current: list[str] = []
    in_quotes = False
    i = 0
    n = len(cmd)

    while i < n:
        ch = cmd[i]
        if ch.isspace() and not in_quotes:
            if current:
                tokens.append("".join(current))
                current = []
            i += 1
            continue

        if ch == "\\":
            bs_count = 0
            while i < n and cmd[i] == "\\":
                bs_count += 1
                i += 1
            if i < n and cmd[i] == '"':
                current.append("\\" * (bs_count // 2))
                if bs_count % 2 == 1:
                    current.append('"')
                else:
                    in_quotes = not in_quotes
                i += 1
            else:
                current.append("\\" * bs_count)
            continue

        if ch == '"':
            if in_quotes and i + 1 < n and cmd[i + 1] == '"':
                current.append('"')
                i += 2
            else:
                in_quotes = not in_quotes
                i += 1
            continue

        current.append(ch)
        i += 1

    if current:
        tokens.append("".join(current))
    return tokens


def split_command_line(cmd: str, *, is_windows: bool | None = None) -> list[str]:
    """Split a compilation command string safely for the target OS."""
    use_win = (sys.platform == "win32") if is_windows is None else is_windows
    if use_win:
        return _split_windows_command_line(cmd)
    return shlex.split(cmd, posix=True)


def _is_within_any_root(candidate: Path, roots: tuple[Path, ...]) -> bool:
    try:
        resolved = candidate.resolve()
    except OSError:
        return False
    for root in roots:
        try:
            resolved.relative_to(root.resolve())
            return True
        except ValueError:
            continue
        except OSError:
            continue
    return False


def _expand_response_files(
    tokens: list[str],
    directory: Path,
    *,
    is_windows: bool | None = None,
    trust_store: WorkspaceTrustStore | None = None,
    allowed_roots: tuple[Path, ...] | None = None,
    untrusted_out: list[Path] | None = None,
    depth: int = 0,
) -> list[str]:
    if depth > 4:
        return [tok for tok in tokens if not (tok.startswith("@") and len(tok) > 1)]
    roots = allowed_roots if allowed_roots is not None else (directory,)
    expanded: list[str] = []
    for tok in tokens:
        if tok.startswith("@") and len(tok) > 1:
            rsp_raw = tok[1:]
            rsp_path = Path(rsp_raw)
            if not rsp_path.is_absolute():
                rsp_path = directory / rsp_path
            # Security: block path traversal outside allowed project/build roots.
            if not _is_within_any_root(rsp_path, roots):
                if untrusted_out is not None:
                    untrusted_out.append(rsp_path)
                continue
            if not rsp_path.is_file():
                continue
            if trust_store is not None:
                trusted_bytes = trust_store.read_trusted_bytes(rsp_path, max_bytes=MAX_RSP_BYTES)
                if trusted_bytes is None:
                    if untrusted_out is not None:
                        untrusted_out.append(rsp_path.resolve())
                    continue
                content = trusted_bytes.decode("utf-8", errors="replace")
            else:
                try:
                    if rsp_path.stat().st_size > MAX_RSP_BYTES:
                        continue
                    content = rsp_path.read_text(encoding="utf-8", errors="replace")
                except OSError:
                    continue
            sub_tokens = split_command_line(content, is_windows=is_windows)
            expanded.extend(
                _expand_response_files(
                    sub_tokens,
                    directory,
                    is_windows=is_windows,
                    trust_store=trust_store,
                    allowed_roots=roots,
                    untrusted_out=untrusted_out,
                    depth=depth + 1,
                )
            )
            continue
        expanded.append(tok)
    return expanded


def _norm_compare(path_str: str, base_dir: Path) -> str:
    p = Path(path_str)
    if not p.is_absolute():
        p = base_dir / p
    norm = str(p.resolve()) if p.exists() else str(p)
    norm = norm.replace("\\", "/")
    if sys.platform == "win32":
        return norm.lower()
    return norm


def sanitize_compile_db_args(
    raw_args: list[str],
    *,
    source_file: str,
    directory: Path,
    is_windows: bool | None = None,
    trust_store: WorkspaceTrustStore | None = None,
    allowed_roots: tuple[Path, ...] | None = None,
    untrusted_out: list[Path] | None = None,
) -> tuple[str, ...]:
    """Strip compiler executable, input file, and incompatible build flags."""
    if not raw_args:
        return ()

    # Drop argv[0] (the compiler executable itself).
    tokens = _expand_response_files(
        raw_args[1:],
        directory,
        is_windows=is_windows,
        trust_store=trust_store,
        allowed_roots=allowed_roots,
        untrusted_out=untrusted_out,
    )
    target_norm = _norm_compare(source_file, directory)
    target_name = Path(source_file).name.lower()

    sanitized: list[str] = []
    idx = 0
    n = len(tokens)
    while idx < n:
        tok = tokens[idx]

        # Defence in depth: drop flags that load code or redirect outputs/helpers.
        denied_len = match_denied_flag(tokens, idx, GNU_CC_PROJECT_DENIED)
        if denied_len:
            idx += denied_len
            continue

        if tok in _FLAGS_WITH_ARG:
            idx += 2
            continue

        if tok in _KEEP_FLAGS_WITH_ARG and idx + 1 < n:
            sanitized.append(tok)
            sanitized.append(tokens[idx + 1])
            idx += 2
            continue

        if tok in _STANDALONE_STRIP_FLAGS:
            idx += 1
            continue

        # Handle attached forms like -ofoo.o or -flto=thin without stripping -O2 or -objc*.
        if (tok.startswith("-o") and len(tok) > 2 and not tok.startswith("-obj")) or any(
            tok.startswith(prefix) and len(tok) > len(prefix) for prefix in _STRIP_PREFIXES
        ):
            idx += 1
            continue

        # Skip positional source file argument matching the entry's file.
        if not tok.startswith("-"):
            cand_norm = _norm_compare(tok, directory)
            if cand_norm == target_norm or Path(tok).name.lower() == target_name:
                idx += 1
                continue

        sanitized.append(tok)
        idx += 1

    return tuple(sanitized)


_COMPILE_DB_REL_CANDIDATES: tuple[str, ...] = (
    "compile_commands.json",
    "build/compile_commands.json",
    "build-debug/compile_commands.json",
    "build-release/compile_commands.json",
    "cmake-build-debug/compile_commands.json",
    "cmake-build-release/compile_commands.json",
)

# Checked in order so specific CMake/sanitizer names win over generic debug/release.
_BUILD_TYPE_HINTS: tuple[str, ...] = (
    "relwithdebinfo",
    "minsizerel",
    "asan",
    "ubsan",
    "tsan",
    "debug",
    "release",
)


def _infer_build_type_hint(db_path: Path, *, rel_path: str = "") -> str:
    """Infer a short build-type hint from the database directory name (linear scan)."""
    if not rel_path or "/" not in rel_path or rel_path.startswith("../"):
        return ""
    name = db_path.parent.name.lower()
    for hint in _BUILD_TYPE_HINTS:
        if hint in name:
            return hint
    return ""


def _has_symlink_subdir(base: Path, target: Path) -> bool:
    """Return True if any intermediate directory between ``base`` and ``target`` is a symlink."""
    try:
        rel = target.relative_to(base)
    except ValueError:
        return True
    cur = base
    for part in rel.parts[:-1]:
        cur = cur / part
        if is_symlink_path(cur):
            return True
    return False


def _iter_out_compile_db_candidates(parent: Path) -> list[Path]:
    """Return non-symlink ``out/build/*/compile_commands.json`` and ``out/*/compile_commands.json``."""
    out_dir = parent / "out"
    if is_symlink_path(out_dir) or not out_dir.is_dir():
        return []
    candidates: list[Path] = []
    out_build = out_dir / "build"
    if not is_symlink_path(out_build) and out_build.is_dir():
        try:
            children = sorted(out_build.iterdir())
        except OSError:
            children = []
        for child in children:
            try:
                if not is_symlink_path(child) and child.is_dir():
                    candidates.append(child / "compile_commands.json")
            except OSError:
                continue
    try:
        out_children = sorted(out_dir.iterdir())
    except OSError:
        out_children = []
    for child in out_children:
        try:
            if not is_symlink_path(child) and child.is_dir():
                candidates.append(child / "compile_commands.json")
        except OSError:
            continue
    return candidates


def _has_standard_compile_db(parent: Path) -> bool:
    """True if ``parent`` directly hosts a standard non-symlink ``compile_commands.json``."""
    for rel in _COMPILE_DB_REL_CANDIDATES:
        cand = parent / rel
        if not _has_symlink_subdir(parent, cand) and not is_symlink_path(cand) and cand.is_file():
            return True
    for cand in _iter_out_compile_db_candidates(parent):
        if not _has_symlink_subdir(parent, cand) and not is_symlink_path(cand) and cand.is_file():
            return True
    return False


def _start_dir_for(source_path: Path) -> Path:
    resolved = source_path.resolve()
    if resolved.is_dir():
        return resolved
    return resolved.parent


def _infer_project_root(source_path: Path) -> Path:
    """Infer a confinement root around ``source_path`` without widening to filesystem root."""
    cur = _start_dir_for(source_path)
    ancestors = [p for p in (cur, *cur.parents) if p != p.parent]
    for parent in ancestors:
        cfg = parent / ".vice.toml"
        if not is_symlink_path(cfg) and cfg.is_file():
            return parent
        git_marker = parent / ".git"
        if not is_symlink_path(git_marker) and git_marker.exists():
            return parent
    for parent in ancestors:
        if _has_standard_compile_db(parent):
            return parent
    return cur


def _raw_root_aliases(source_path: Path, resolved_root: Path) -> tuple[Path, ...]:
    """Include unresolved ancestors of ``source_path`` matching ``resolved_root``.

    Preserves compatibility when OS temp prefixes are symlinks (e.g. ``/var`` ->
    ``/private/var``) without allowing symlinks introduced inside ``resolved_root``.
    """
    abs_src = source_path if source_path.is_absolute() else (Path.cwd() / source_path)
    aliases: list[Path] = []
    for anc in (abs_src, *abs_src.parents):
        if anc == anc.parent:
            continue
        with contextlib.suppress(OSError, RuntimeError):
            if anc != resolved_root and anc.resolve() == resolved_root:
                aliases.append(anc)
    return tuple(aliases)


def find_all_compile_commands(start_path: Path, *, skip_symlinks: bool = False) -> list[Path]:
    """Walk upward from ``start_path`` to locate all ``compile_commands.json`` files."""
    cur = start_path.resolve()
    if cur.is_file():
        cur = cur.parent
    found: list[Path] = []
    seen: set[str] = set()
    seen_symlinks: set[str] = set()

    def _add(cand: Path, base: Path) -> None:
        if _has_symlink_subdir(base, cand):
            return
        try:
            st = os.lstat(cand)
        except OSError:
            return
        if stat.S_ISLNK(st.st_mode):
            if skip_symlinks or not cand.is_file():
                return
            # Track symlink leaves separately so a root symlink like
            # compile_commands.json -> build-debug/compile_commands.json never
            # shadows the real target in ``seen``.
            sym_key = os.path.normcase(os.path.abspath(cand))
            if sym_key not in seen_symlinks:
                seen_symlinks.add(sym_key)
                found.append(cand)
            return
        if not stat.S_ISREG(st.st_mode):
            return
        key = canonical_key(cand)
        if key not in seen:
            seen.add(key)
            found.append(cand)

    for parent in (cur, *cur.parents):
        for rel in _COMPILE_DB_REL_CANDIDATES:
            _add(parent / rel, parent)
        for cand in _iter_out_compile_db_candidates(parent):
            _add(cand, parent)
    return found


def find_compile_commands(start_path: Path) -> Path | None:
    """Walk upward from ``start_path`` to locate the nearest ``compile_commands.json``."""
    matches = find_all_compile_commands(start_path)
    return matches[0] if matches else None


def validate_explicit_compile_db_path(
    raw_path: str,
    source_path: Path,
    *,
    workspace_root: Path | None = None,
) -> Path:
    """Validate an explicit ``compile_commands.json`` override path.

    Rejects empty/whitespace/NUL inputs, filenames other than ``compile_commands.json``
    (case-insensitive), symlinked files or intermediate directories inside the root,
    non-regular files, and paths escaping ``workspace_root`` (or the project root
    inferred around ``source_path``).
    """
    if not isinstance(raw_path, str) or not raw_path or not raw_path.strip() or "\x00" in raw_path:
        raise PathConfinementError("invalid", f"Invalid compile_db_path: {raw_path!r}")
    if raw_path.endswith(("/", "\\")):
        raise PathConfinementError("invalid", f"Invalid compile_db_path: {raw_path!r}")

    cand = Path(raw_path)
    if cand.name.lower() != "compile_commands.json":
        raise PathConfinementError(
            "invalid",
            f"compile_db_path must point to a compile_commands.json file: {raw_path!r}",
        )

    raw_root = workspace_root if workspace_root is not None else _infer_project_root(source_path)
    try:
        resolved_root = raw_root.resolve()
    except (OSError, RuntimeError) as exc:
        raise PathConfinementError(
            "not_accessible", f"Project root is not accessible: {raw_root}"
        ) from exc

    allowed_bases: list[Path] = [resolved_root]
    if raw_root != resolved_root:
        allowed_bases.append(raw_root)
    if workspace_root is None:
        for alias in _raw_root_aliases(source_path, resolved_root):
            if alias not in allowed_bases:
                allowed_bases.append(alias)

    if not cand.is_absolute():
        cand = resolved_root / cand

    rel: Path | None = None
    for base in allowed_bases:
        try:
            rel = cand.relative_to(base)
            break
        except ValueError:
            continue
    if rel is None or not rel.parts:
        raise PathConfinementError(
            "escape", f"compile_db_path escapes workspace/project root: {raw_path}"
        )

    # Walk unresolved parts relative to resolved_root so symlinked intermediate
    # directories (even ones pointing elsewhere inside the root) and '..' escapes
    # are rejected before calling confine_regular_file().
    cur = resolved_root
    for part in rel.parts[:-1]:
        if part == "..":
            cur = cur.parent
            if not cur.is_relative_to(resolved_root):
                raise PathConfinementError(
                    "escape", f"compile_db_path escapes workspace/project root: {raw_path}"
                )
            continue
        cur = cur / part
        if is_symlink_path(cur):
            raise PathConfinementError(
                "symlink", f"Symlinked directory disallowed in compile_db_path: {raw_path}"
            )

    leaf = cur / rel.parts[-1]
    if not leaf.is_relative_to(resolved_root):
        raise PathConfinementError(
            "escape", f"compile_db_path escapes workspace/project root: {raw_path}"
        )
    resolved_leaf, _st = confine_regular_file(leaf, resolved_root)
    return resolved_leaf


def _lexical_key(path_str: str, base_dir: str) -> str:
    """Cheap lexical (no filesystem I/O) normalized key for index lookups."""
    norm = os.path.normpath(os.path.join(base_dir, path_str)).replace("\\", "/")
    if sys.platform == "win32":
        return norm.lower()
    return norm


def _build_index(trusted_bytes: bytes) -> dict[str, dict[str, Any]]:
    raw = json.loads(trusted_bytes.decode("utf-8"))
    if not isinstance(raw, list):
        raise ValueError("compile_commands.json root must be a JSON array")

    index: dict[str, dict[str, Any]] = {}
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        file_val = entry.get("file")
        dir_val = entry.get("directory")
        if not isinstance(file_val, str) or not isinstance(dir_val, str):
            continue
        index[_lexical_key(file_val, dir_val)] = entry
    return index


def _load_trusted_index(
    db_path: Path, store: WorkspaceTrustStore
) -> dict[str, dict[str, Any]] | None:
    """Return the parsed index of a TRUSTED database, or ``None`` when untrusted.

    Fast path: when ``(path, st_mtime_ns, st_size)`` and the recorded trusted digest
    are unchanged since the last successful load, the cached index is reused without
    re-reading or re-hashing the file.
    """
    st = os.lstat(db_path)
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        # A symlinked or non-regular DB would borrow the trust (and cache entry) of its target.
        return None
    key = canonical_key(db_path)
    if st.st_size > MAX_DB_BYTES:
        raise CompileDbTooLargeError(db_path, st.st_size)
    expected = store.trusted_digest(db_path)
    if not expected:
        return None
    with _DB_CACHE_LOCK:
        cached = _DB_CACHE.get(key)
        if (
            cached is not None
            and cached.mtime_ns == st.st_mtime_ns
            and cached.size == st.st_size
            and cached.content_hash == expected
        ):
            _DB_CACHE.move_to_end(key)
            return cached.entries_by_file

    trusted_bytes = store.read_trusted_bytes(db_path, max_bytes=MAX_DB_BYTES)
    if trusted_bytes is None:
        return None
    index = _build_index(trusted_bytes)
    actual_size = len(trusted_bytes)
    # Only cache under ``expected`` if the file size and trust record stayed consistent mid-read.
    if (
        actual_size == st.st_size
        and actual_size <= MAX_DB_CACHE_BYTES
        and store.trusted_digest(db_path) == expected
    ):
        global _DB_CACHE_BYTES
        with _DB_CACHE_LOCK:
            previous = _DB_CACHE.pop(key, None)
            if previous is not None:
                _DB_CACHE_BYTES = max(0, _DB_CACHE_BYTES - previous.size)
            _DB_CACHE[key] = _CachedDb(
                mtime_ns=st.st_mtime_ns,
                size=actual_size,
                content_hash=expected,
                entries_by_file=index,
            )
            _DB_CACHE_BYTES += actual_size
            _evict_db_cache_locked()
    return index


def _lookup_keys(source_path: Path) -> list[str]:
    """Lexical key for ``source_path`` plus its resolved form (only the lookup path is resolved)."""
    absolute = source_path if source_path.is_absolute() else Path.cwd() / source_path
    keys = [_lexical_key(str(absolute), "")]
    with contextlib.suppress(OSError, RuntimeError):
        resolved = _lexical_key(str(source_path.resolve()), "")
        if resolved not in keys:
            keys.append(resolved)
    return keys


def compile_db_rsp_roots(db_path: Path) -> tuple[Path, ...]:
    """Directories that may contain ``@file.rsp`` response files for ``db_path``.

    Only the database's own directory and the project root it was discovered from
    (e.g. ``proj`` for ``proj/build/compile_commands.json``) qualify. The entry's
    ``directory`` field is deliberately NOT a root: it is controlled by the DB
    content and could name ``/``.
    """
    db_path = db_path.resolve()
    parent = db_path.parent
    roots = [parent]
    posix = db_path.as_posix()
    for rel in _COMPILE_DB_REL_CANDIDATES:
        if "/" in rel and posix.endswith("/" + rel):
            root = db_path
            for _ in rel.split("/"):
                root = root.parent
            if root not in roots:
                roots.append(root)
            break
    return tuple(roots)


def _has_unsafe_explicit_db_symlink(db_path: Path, source_path: Path) -> bool:
    if is_symlink_path(db_path) or is_symlink_path(db_path.parent):
        return True
    resolved_root = _infer_project_root(source_path)
    for base in (resolved_root, *_raw_root_aliases(source_path, resolved_root)):
        if db_path.is_relative_to(base):
            return _has_symlink_subdir(base, db_path)
    return False


def list_compile_dbs(
    source_path: Path,
    *,
    trust_store: WorkspaceTrustStore | None = None,
    workspace_root: Path | None = None,
) -> list[CompileDbInfo]:
    """List discovered ``compile_commands.json`` files with trust & entry metadata.

    Results are confined to the project root inferred from ``source_path`` (and
    intersected with ``workspace_root`` when provided) so every returned database
    is selectable by :func:`~vice_core.registry.compile_source`. Symlinked
    databases and intermediate directories are skipped. For untrusted databases,
    the file is NEVER read or parsed (``has_entry_for_file=None``). Trusted
    databases are checked via :func:`_load_trusted_index` (SHA-256 verified before
    JSON decoding) and cached results are reused.
    """
    store = trust_store or WorkspaceTrustStore()
    inferred_root = _infer_project_root(source_path)
    resolved_ws = workspace_root.resolve() if workspace_root is not None else None
    rel_base = resolved_ws if resolved_ws is not None else inferred_root
    lookup_keys = _lookup_keys(source_path)
    results: list[CompileDbInfo] = []

    for cand in find_all_compile_commands(source_path, skip_symlinks=True):
        if len(results) >= MAX_DISCOVERED_DBS:
            break
        try:
            st = os.lstat(cand)
        except OSError:
            continue
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
            continue
        try:
            cand_resolved = cand.resolve()
        except (OSError, RuntimeError):
            continue
        if (
            not cand.is_relative_to(inferred_root)
            or not cand_resolved.is_relative_to(inferred_root)
            or _has_symlink_subdir(inferred_root, cand)
        ):
            continue
        if resolved_ws is not None and (
            not cand.is_relative_to(resolved_ws)
            or not cand_resolved.is_relative_to(resolved_ws)
            or _has_symlink_subdir(resolved_ws, cand)
        ):
            continue

        rel_path = cand.relative_to(rel_base).as_posix()
        rel_from_project = cand.relative_to(inferred_root).as_posix()
        build_type_hint = _infer_build_type_hint(cand, rel_path=rel_from_project)

        try:
            entries = _load_trusted_index(cand, store)
        except CompileDbTooLargeError:
            try:
                expected = store.trusted_digest(cand)
            except (OSError, ValueError, RuntimeError):
                expected = None
            if not expected:
                is_trusted = False
            else:
                try:
                    actual = sha256_regular_file_nofollow(cand, max_bytes=MAX_TRUST_FILE_BYTES)
                except (PathConfinementError, OSError):
                    is_trusted = False
                else:
                    is_trusted = actual == expected
            results.append(
                CompileDbInfo(
                    path=str(cand),
                    rel_path=rel_path,
                    trusted=is_trusted,
                    has_entry_for_file=None,
                    build_type_hint=build_type_hint,
                    error="oversized" if is_trusted else "",
                )
            )
            continue
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError, RecursionError):
            # _build_index() only runs after store.read_trusted_bytes() verifies
            # the exact SHA-256 against trust.json, so reaching this means trusted.
            results.append(
                CompileDbInfo(
                    path=str(cand),
                    rel_path=rel_path,
                    trusted=True,
                    has_entry_for_file=None,
                    build_type_hint=build_type_hint,
                    error="invalid_json",
                )
            )
            continue
        except OSError:
            # Trust SHA-256 could not be verified; fail closed.
            results.append(
                CompileDbInfo(
                    path=str(cand),
                    rel_path=rel_path,
                    trusted=False,
                    has_entry_for_file=None,
                    build_type_hint=build_type_hint,
                    error="unreadable",
                )
            )
            continue

        if entries is None:
            results.append(
                CompileDbInfo(
                    path=str(cand),
                    rel_path=rel_path,
                    trusted=False,
                    has_entry_for_file=None,
                    build_type_hint=build_type_hint,
                )
            )
            continue

        results.append(
            CompileDbInfo(
                path=str(cand),
                rel_path=rel_path,
                trusted=True,
                has_entry_for_file=any(k in entries for k in lookup_keys),
                build_type_hint=build_type_hint,
            )
        )
    return results


def lookup_compile_flags(
    source_path: Path,
    *,
    trust_store: WorkspaceTrustStore | None = None,
    db_path: Path | None = None,
) -> tuple[CompileDbMatch | None, Path | None]:
    """Look up sanitized flags for ``source_path`` from a TRUSTED ``compile_commands.json``.

    Returns ``(match, untrusted_path)``. Any referenced ``@file.rsp`` response
    files must also reside inside the project/build directory and be trusted.

    Without an explicit ``db_path`` every database from
    :func:`find_all_compile_commands` is searched (nearest first) until one
    contains an entry for ``source_path``. If none matches, the first problem
    encountered is reported: an untrusted database is returned as
    ``untrusted_path``; an oversized (:class:`CompileDbTooLargeError`) or
    malformed database is raised.
    """
    if db_path is not None and _has_unsafe_explicit_db_symlink(db_path, source_path):
        return None, db_path
    candidates = [db_path] if db_path is not None else find_all_compile_commands(source_path)
    store = trust_store or WorkspaceTrustStore()
    lookup_keys = _lookup_keys(source_path)
    first_issue: Path | Exception | None = None

    for cand in candidates:
        if is_symlink_path(cand):
            if first_issue is None:
                first_issue = cand
            continue
        if not cand.is_file():
            continue
        try:
            entries = _load_trusted_index(cand, store)
        except (OSError, ValueError) as exc:  # includes JSON errors and too-large DBs
            if first_issue is None:
                first_issue = exc
            continue
        if entries is None:
            if first_issue is None:
                first_issue = cand.resolve()
            continue
        entry = next((entries[k] for k in lookup_keys if k in entries), None)
        if entry is not None:
            return _match_from_entry(entry, cand, store)

    if isinstance(first_issue, Exception):
        raise first_issue
    return None, first_issue


def _match_from_entry(
    entry: dict[str, Any], resolved_db: Path, store: WorkspaceTrustStore
) -> tuple[CompileDbMatch | None, Path | None]:
    directory = Path(str(entry["directory"]))
    if isinstance(entry.get("arguments"), list):
        raw_args = [str(a) for a in entry["arguments"]]
    elif isinstance(entry.get("command"), str):
        raw_args = split_command_line(entry["command"])
    else:
        return None, None

    untrusted_rsps: list[Path] = []
    sanitized = sanitize_compile_db_args(
        raw_args,
        source_file=str(entry["file"]),
        directory=directory,
        trust_store=store,
        allowed_roots=compile_db_rsp_roots(resolved_db),
        untrusted_out=untrusted_rsps,
    )
    if untrusted_rsps:
        return None, untrusted_rsps[0]
    return (
        CompileDbMatch(
            directory=str(directory),
            args=sanitized,
            db_path=resolved_db,
        ),
        None,
    )
