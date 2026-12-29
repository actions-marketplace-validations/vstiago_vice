"""Pure per-source-line codegen cost aggregation & heat bucketing (no I/O)."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from vice_core.parsers.llvm_mca import HeatLevel, McaInstructionMetric
from vice_core.schema import AsmLine, CompilationResult

# Matches objdump-style byte dumps: "   401000:\t55 48 89 e5\tpush rbp"
_OBJDUMP_BYTES_RE = re.compile(
    r"^\s*[0-9a-fA-F]+:\s+(?P<hex>[0-9a-fA-F]{2}(?:\s+[0-9a-fA-F]{2})*)\s+\S"
)
# Matches ARM64/RISC-V 32-bit word hex encodings: "  0:  d503201f  nop"
_OBJDUMP_WORD_RE = re.compile(r"^\s*[0-9a-fA-F]+:\s+(?P<word>[0-9a-fA-F]{8})\s+\S")

#: Safety cap for source text passed to :func:`classify_elided_lines` via RPC.
MAX_ELIDED_SOURCE_BYTES: int = 2 * 1024 * 1024

# Local basic-block / internal labels that do NOT start a new top-level function.
# Linear-time (distinct prefix alternatives, flat character classes).
_LOCAL_BLOCK_LABEL_RE = re.compile(
    r"^\s*(?:"
    r"\.[A-Za-z0-9_.$@-]*"
    r"|\$(?:L|LN|BB)[A-Za-z0-9_.$@-]*"
    r"|L(?:BB|tmp|func_|JTI|CPI|_\.)[A-Za-z0-9_.$@-]*"
    r"|l(?:BB|tmp|func_|JTI|CPI|_\.)[A-Za-z0-9_.$@-]*"
    r"|\^[A-Za-z0-9_.$@-]*"
    r"|\d+"
    r")\s*:"
)

_CXX_ATTR_ONLY_RE = re.compile(r"^\[\[[^\]]*\]\]$")
_BRACE_HEADER_RE = re.compile(
    r"^(?:\}\s*)?(?:else|do|try|finally|unsafe|async(?:\s+move)?|loop)\s*\{?$"
    r"|^(?:\}\s*)?catch\s*(?:\([^)]*\))?\s*\{?$"
)
_C_LABEL_RE = re.compile(r"^(?:case\b[^:]*|default|[A-Za-z_][A-Za-z0-9_]*)\s*:$")
_C_DECL_PREFIX_RE = re.compile(
    r"^(?:typedef|using|namespace|extern|friend|static_assert|_Static_assert)\b"
)
_C_TEMPLATE_RE = re.compile(r"^template\s*<")
_C_AGGREGATE_KW_RE = re.compile(r"^(?:struct|class|enum(?:\s+(?:class|struct))?|union)\b")
_C_UNINIT_DECL_CHARS = frozenset(
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_:*&,<>[] \t"
)
_C_STMT_KEYWORDS: frozenset[str] = frozenset(
    {
        "return",
        "break",
        "continue",
        "goto",
        "throw",
        "delete",
        "if",
        "else",
        "while",
        "for",
        "switch",
        "sizeof",
        "alignof",
        "new",
        "co_return",
        "co_yield",
        "co_await",
        "asm",
        "__asm",
        "__asm__",
    }
)
_C_DECL_START_KEYWORDS: frozenset[str] = frozenset(
    {
        "void",
        "char",
        "short",
        "int",
        "long",
        "float",
        "double",
        "bool",
        "signed",
        "unsigned",
        "auto",
        "const",
        "volatile",
        "static",
        "inline",
        "virtual",
        "constexpr",
        "consteval",
        "explicit",
        "friend",
        "extern",
        "typename",
        "struct",
        "class",
        "enum",
        "union",
    }
)

_RUST_DECL_RE = re.compile(
    r"^(?:pub(?:\([^)]*\))?\s+)?"
    r"(?:(?:default|const|async|unsafe)\s+)*"
    r"(?:extern\s+(?:\"[^\"]*\"\s+)?)?"
    r"(?:fn|struct|enum|trait|impl|mod|use|type|static|const)\b"
)
_RUST_EXTERN_CRATE_RE = re.compile(r"^(?:pub(?:\([^)]*\))?\s+)?extern\s+crate\b")
_RUST_WHERE_RE = re.compile(r"^where\b")
_RUST_UNINIT_LET_RE = re.compile(r"^let\s+(?:mut\s+)?[^=;]+;$")

_PY_DECL_RE = re.compile(r"^(?:(?:async\s+)?def|class|import|from|global|nonlocal)\b")
_PY_TYPE_ALIAS_RE = re.compile(r"^type\s+[A-Za-z_][A-Za-z0-9_]*\b")
_PY_STRUCT_HDR_RE = re.compile(r"^(?:else|try|finally)\s*:$")
_PY_TYPE_CHECKING_RE = re.compile(r"^if\s+(?:typing\.)?TYPE_CHECKING\s*:$")
_PY_MULTI_SIG_END_RE = re.compile(r"^\)\s*->\s*[^:]+:$")
_PY_BARE_ANNOT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*\s*:\s*[^=]+,?$")

_PUNCT_ONLY_CHARS = frozenset("{}[]();,: \t")

_PYTHON_LANGUAGES: frozenset[str] = frozenset(
    {"python", "py", "python3", "pyi", "pyw", "python-dis", "python-ast", "python-mode"}
)
_RUST_LANGUAGES: frozenset[str] = frozenset({"rust", "rs", "rustc", "rust-mode", "rustic"})
_C_FAMILY_LANGUAGES: frozenset[str] = frozenset(
    {
        "c",
        "cpp",
        "c++",
        "cc",
        "cxx",
        "h",
        "hpp",
        "hh",
        "hxx",
        "objc",
        "objcpp",
        "cuda",
        "cu",
        "cuh",
        "hip",
        "amdgpu",
        "opencl",
        "cl",
        "c_family",
        "c-family",
        "c-mode",
        "c++-mode",
        "c-ts-mode",
        "c++-ts-mode",
        "clang",
        "clang++",
        "gcc",
        "g++",
        "msvc",
    }
)
_EXT_TO_FAMILY: dict[str, str] = {
    ".py": "python",
    ".pyi": "python",
    ".pyw": "python",
    ".rs": "rust",
    ".c": "c_family",
    ".h": "c_family",
    ".cc": "c_family",
    ".cpp": "c_family",
    ".cxx": "c_family",
    ".hpp": "c_family",
    ".hh": "c_family",
    ".hxx": "c_family",
    ".cu": "c_family",
    ".cuh": "c_family",
    ".hip": "c_family",
    ".m": "c_family",
    ".mm": "c_family",
    ".cl": "c_family",
}


@dataclass(frozen=True)
class SourceLineCost:
    """Aggregated generated-code cost for a single ``(file_id, line)`` location."""

    file_id: int
    line: int
    instruction_count: int
    byte_count: int = 0
    mca_latency: int = 0
    mca_rthroughput: float = 0.0
    inlined_instruction_count: int = 0
    heat: HeatLevel = "cool"
    file_path: str = ""

    @property
    def badge(self) -> str:
        """Compact end-of-line annotation such as ``[12 insns · 9c]``."""
        unit = "insn" if self.instruction_count == 1 else "insns"
        parts = [f"{self.instruction_count} {unit}"]
        if self.byte_count > 0:
            parts.append(f"{self.byte_count}B")
        if self.mca_latency > 0:
            parts.append(f"{self.mca_latency}c")
        if self.inlined_instruction_count > 0:
            parts.append(f"+{self.inlined_instruction_count} inl")
        return "[" + " · ".join(parts) + "]"

    def to_dict(self) -> dict[str, Any]:
        return {
            "file_id": self.file_id,
            "file_path": self.file_path,
            "line": self.line,
            "instruction_count": self.instruction_count,
            "byte_count": self.byte_count,
            "mca_latency": self.mca_latency,
            "mca_rthroughput": round(self.mca_rthroughput, 2),
            "inlined_instruction_count": self.inlined_instruction_count,
            "heat": self.heat,
            "badge": self.badge,
        }


@dataclass(frozen=True)
class SourceCostReport:
    """Per-source-line cost summary for one compilation."""

    ok: bool
    lines: tuple[SourceLineCost, ...] = ()
    total_instructions: int = 0
    total_bytes: int = 0
    total_mca_latency: int = 0
    has_bytes: bool = False
    has_mca: bool = False
    files: tuple[str, ...] = ()
    error: str | None = None
    elided_lines: tuple[int, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "lines": [item.to_dict() for item in self.lines],
            "total_instructions": self.total_instructions,
            "total_bytes": self.total_bytes,
            "total_mca_latency": self.total_mca_latency,
            "has_bytes": self.has_bytes,
            "has_mca": self.has_mca,
            "files": list(self.files),
            "error": self.error,
            "elided_lines": list(self.elided_lines),
        }


def _infer_encoded_bytes(text: str) -> int:
    m_bytes = _OBJDUMP_BYTES_RE.match(text)
    if m_bytes is not None:
        return len(m_bytes.group("hex").split())
    m_word = _OBJDUMP_WORD_RE.match(text)
    if m_word is not None:
        return 4
    return 0


def _bucket_heat(scores: Sequence[float]) -> list[HeatLevel]:
    """Deterministically bucket scores into cool/warm/hot using p50/p85 thresholds."""
    if not scores:
        return []
    ordered = sorted(scores)
    lo = ordered[0]
    hi = ordered[-1]
    if lo == hi:
        return ["cool" for _ in scores]
    p50 = ordered[(len(ordered) - 1) // 2]
    p85_idx = min(len(ordered) - 1, -(-int(0.85 * (len(ordered) - 1) * 100) // 100))
    p85 = ordered[p85_idx]
    out: list[HeatLevel] = []
    for score in scores:
        if score >= p85 and score > lo:
            out.append("hot")
        elif score >= p50 and score > lo:
            out.append("warm")
        else:
            out.append("cool")
    return out


class _Accum:
    __slots__ = ("bytes", "inlined", "insns", "latency", "rt")

    def __init__(self) -> None:
        self.insns = 0
        self.bytes = 0
        self.latency = 0
        self.rt = 0.0
        self.inlined = 0


def _accumulate(
    acc: _Accum,
    *,
    n_bytes: int,
    latency: int,
    rt: float,
    is_inlined_attr: bool,
) -> None:
    acc.insns += 1
    acc.bytes += n_bytes
    acc.latency += latency
    acc.rt += rt
    if is_inlined_attr:
        acc.inlined += 1


def _infer_language_family(primary_file: str, language: str | None) -> str:
    if language:
        norm = language.strip().lower().lstrip(".")
        if norm in _PYTHON_LANGUAGES:
            return "python"
        if norm in _RUST_LANGUAGES:
            return "rust"
        if norm in _C_FAMILY_LANGUAGES:
            return "c_family"
    if primary_file:
        basename = primary_file.replace("\\", "/").rsplit("/", 1)[-1]
        dot = basename.rfind(".")
        if dot > 0:
            return _EXT_TO_FAMILY.get(basename[dot:].lower(), "generic")
    return "generic"


def _is_top_level_label(text: str) -> bool:
    return _LOCAL_BLOCK_LABEL_RE.match(text) is None


def _collect_function_bounds(
    asm_lines: Sequence[AsmLine],
) -> tuple[list[tuple[int, int]], set[int]]:
    """Return ``(bounds, mapped_primary_lines)`` grouped by top-level label blocks."""
    bounds: list[tuple[int, int]] = []
    all_mapped: set[int] = set()
    block_lo: int | None = None
    block_hi: int | None = None

    def _flush() -> None:
        nonlocal block_lo, block_hi
        if block_lo is not None and block_hi is not None and block_lo < block_hi:
            bounds.append((block_lo, block_hi))
        block_lo = None
        block_hi = None

    for ln in asm_lines:
        if ln.kind == "label":
            if _is_top_level_label(ln.text):
                _flush()
            continue
        if ln.kind != "instruction":
            continue
        if ln.source_file_id != 0 or ln.source_line is None or ln.source_line < 1:
            continue
        sline = ln.source_line
        all_mapped.add(sline)
        if block_lo is None:
            block_lo = sline
            block_hi = sline
        else:
            if sline < block_lo:
                block_lo = sline
            if block_hi is not None and sline > block_hi:
                block_hi = sline

    _flush()
    return bounds, all_mapped


def _is_inside_any_bound(lineno: int, bounds: Sequence[tuple[int, int]]) -> bool:
    return any(lo < lineno < hi for lo, hi in bounds)


class _ScanState:
    __slots__ = (
        "block_comment_depth",
        "in_cpp_directive",
        "in_line_comment",
        "in_string",
        "py_triple_quote",
        "raw_end",
        "rust_attr_depth",
    )

    def __init__(self) -> None:
        self.block_comment_depth = 0
        self.in_line_comment = False
        self.in_cpp_directive = False
        self.in_string = False
        self.raw_end: str | None = None
        self.rust_attr_depth = 0
        self.py_triple_quote: str | None = None


def _quote_aware_bracket_delta(code: str) -> int:
    delta = 0
    i = 0
    n = len(code)
    in_str = False
    while i < n:
        ch = code[i]
        if in_str:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_str = False
            i += 1
            continue
        if ch == '"':
            in_str = True
        elif ch == "'" and i + 2 < n:
            if code[i + 1] != "\\" and code[i + 2] == "'":
                i += 3
                continue
            if code[i + 1] == "\\":
                end = code.find("'", i + 3, min(n, i + 14))
                if end != -1:
                    i = end + 1
                    continue
        elif ch == "[":
            delta += 1
        elif ch == "]":
            delta -= 1
        i += 1
    return delta


def _has_odd_trailing_backslashes(text: str) -> bool:
    count = 0
    idx = len(text) - 1
    while idx >= 0 and text[idx] == "\\":
        count += 1
        idx -= 1
    return (count % 2) == 1


def _try_match_raw_string(line: str, i: int, family: str) -> tuple[int, str] | None:
    """Return ``(content_start_idx, end_marker)`` if ``line[i:]`` starts a raw string."""
    n = len(line)
    if family == "c_family" and line[i] == "R" and i + 2 < n and line[i + 1] == '"':
        if i > 0 and (line[i - 1].isalnum() or line[i - 1] == "_"):
            prev_prefix = line[max(0, i - 2) : i]
            if prev_prefix != "u8" and line[i - 1] not in ("L", "u", "U"):
                return None
        paren = line.find("(", i + 2, min(n, i + 19))
        if paren == -1:
            return None
        delim = line[i + 2 : paren]
        if any(c in " \t\r\n\\)" for c in delim):
            return None
        return paren + 1, f'){delim}"'
    if family == "rust" and line[i] == "r":
        if (
            i > 0
            and (line[i - 1].isalnum() or line[i - 1] == "_")
            and not (
                line[i - 1] == "b" and (i == 1 or not (line[i - 2].isalnum() or line[i - 2] == "_"))
            )
        ):
            return None
        j = i + 1
        while j < n and line[j] == "#":
            j += 1
        if j < n and line[j] == '"':
            return j + 1, '"' + ("#" * (j - (i + 1)))
    return None


def _scan_c_like_line(line: str, family: str, state: _ScanState) -> str:
    if state.in_line_comment:
        state.in_line_comment = family == "c_family" and line.rstrip().endswith("\\")
        return ""
    if state.in_cpp_directive:
        state.in_cpp_directive = line.rstrip().endswith("\\")
        return ""

    out: list[str] = []
    i = 0
    n = len(line)
    while i < n:
        if state.raw_end is not None:
            pos = line.find(state.raw_end, i)
            if pos == -1:
                break
            i = pos + len(state.raw_end)
            state.raw_end = None
            out.append(" ")
            continue
        if state.in_string:
            if line[i] == "\\":
                if i + 1 < n:
                    i += 2
                    continue
                i = n
                break
            if line[i] == '"':
                state.in_string = False
                out.append(" ")
                i += 1
                continue
            i += 1
            continue
        if state.block_comment_depth > 0:
            if family == "rust" and line.startswith("/*", i):
                state.block_comment_depth += 1
                i += 2
                continue
            if line.startswith("*/", i):
                state.block_comment_depth -= 1
                i += 2
                if state.block_comment_depth == 0:
                    out.append(" ")
                continue
            i += 1
            continue

        if line.startswith("//", i):
            if family == "c_family" and line.rstrip().endswith("\\"):
                state.in_line_comment = True
            break
        if line.startswith("/*", i):
            state.block_comment_depth = 1
            i += 2
            continue

        raw_match = _try_match_raw_string(line, i, family)
        if raw_match is not None:
            content_start, end_marker = raw_match
            end_pos = line.find(end_marker, content_start)
            if end_pos == -1:
                out.append(line[i:content_start])
                state.raw_end = end_marker
                break
            out.append(line[i : end_pos + len(end_marker)])
            i = end_pos + len(end_marker)
            continue

        ch = line[i]
        if ch == '"':
            start = i
            i += 1
            closed = False
            while i < n:
                if line[i] == "\\":
                    if i + 1 < n:
                        i += 2
                        continue
                    i = n
                    break
                if line[i] == '"':
                    i += 1
                    closed = True
                    break
                i += 1
            out.append(line[start:i])
            if not closed and (
                family == "rust" or (family == "c_family" and _has_odd_trailing_backslashes(line))
            ):
                state.in_string = True
            continue

        if ch == "'":
            if (
                family == "c_family"
                and i > 0
                and line[i - 1].isalnum()
                and i + 1 < n
                and line[i + 1].isdigit()
            ):
                out.append("'")
                i += 1
                continue
            if i + 2 < n and line[i + 1] != "\\" and line[i + 2] == "'":
                out.append(line[i : i + 3])
                i += 3
                continue
            if i + 2 < n and line[i + 1] == "\\":
                end = line.find("'", i + 3, min(n, i + 14))
                if end != -1:
                    out.append(line[i : end + 1])
                    i = end + 1
                    continue
            out.append("'")
            i += 1
            continue

        out.append(ch)
        i += 1

    code = "".join(out)
    if family == "c_family" and state.in_string and not _has_odd_trailing_backslashes(line):
        state.in_string = False

    if state.rust_attr_depth > 0:
        state.rust_attr_depth = max(0, state.rust_attr_depth + _quote_aware_bracket_delta(code))
        return ""

    stripped = code.strip()
    if family == "rust" and stripped.startswith(("#[", "#![")):
        delta = _quote_aware_bracket_delta(code)
        if delta > 0:
            state.rust_attr_depth = delta
        return ""
    if family == "c_family" and stripped.startswith("#"):
        if line.rstrip().endswith("\\"):
            state.in_cpp_directive = True
        return ""
    return code


def _find_py_triple_end(line: str, start: int, quote: str) -> int:
    i = start
    n = len(line)
    while i < n:
        if line[i] == "\\":
            i += 2
            continue
        if line.startswith(quote, i):
            return i
        i += 1
    return -1


def _scan_python_line(line: str, state: _ScanState) -> str:
    out: list[str] = []
    i = 0
    n = len(line)

    if state.py_triple_quote is not None:
        end_pos = _find_py_triple_end(line, 0, state.py_triple_quote)
        if end_pos == -1:
            return ""
        i = end_pos + 3
        state.py_triple_quote = None

    while i < n:
        ch = line[i]
        if ch == "#":
            break
        if line.startswith('"""', i) or line.startswith("'''", i):
            q = line[i : i + 3]
            before = "".join(out).strip()
            is_standalone = before in ("", "r", "R", "u", "U")
            end_pos = _find_py_triple_end(line, i + 3, q)
            if end_pos == -1:
                state.py_triple_quote = q
                if is_standalone:
                    out.clear()
                else:
                    out.append(line[i:])
                break
            if is_standalone:
                out.clear()
            else:
                out.append(line[i : end_pos + 3])
            i = end_pos + 3
            continue
        if ch in ('"', "'"):
            start = i
            i += 1
            while i < n:
                if line[i] == "\\":
                    i += 2
                    continue
                if line[i] == ch:
                    i += 1
                    break
                i += 1
            out.append(line[start:i])
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _first_ident(token: str) -> str:
    out: list[str] = []
    for ch in token:
        if ch.isalnum() or ch == "_":
            out.append(ch)
        else:
            break
    return "".join(out)


def _is_c_uninit_decl(stripped: str) -> bool:
    if not stripped.endswith(";"):
        return False
    body = stripped[:-1].strip()
    if not body or not all(ch in _C_UNINIT_DECL_CHARS for ch in body):
        return False
    if body.count("<") != body.count(">") or " < " in body or " > " in body:
        return False
    if body.replace("::", "").find(":") != -1:
        return False
    tokens = body.split()
    if len(tokens) < 2 or tokens[0].endswith(","):
        return False
    if any(tok in ("*", "&", "&&", ",") for tok in tokens):
        return False
    first = _first_ident(tokens[0])
    return bool(first) and not first[0].isdigit() and first not in _C_STMT_KEYWORDS


def _is_c_forward_decl(stripped: str) -> bool:
    if not stripped.endswith(");") or "=" in stripped:
        return False
    paren = stripped.find("(")
    if paren <= 0:
        return False
    prefix = stripped[:paren].strip()
    if not all(ch in _C_UNINIT_DECL_CHARS for ch in prefix):
        return False
    if prefix.replace("::", "").find(":") != -1:
        return False
    tokens = prefix.split()
    if len(tokens) < 2 or any(tok in ("*", "&", "&&", ",") for tok in tokens):
        return False
    first = _first_ident(tokens[0])
    return first in _C_DECL_START_KEYWORDS


def _is_excluded_code(stripped: str, family: str) -> bool:
    if not stripped:
        return True
    if all(ch in _PUNCT_ONLY_CHARS for ch in stripped):
        return True

    if family == "python":
        if stripped.startswith("@"):
            return True
        if stripped in ("pass", "..."):
            return True
        return bool(
            _PY_DECL_RE.match(stripped)
            or _PY_TYPE_ALIAS_RE.match(stripped)
            or _PY_STRUCT_HDR_RE.match(stripped)
            or _PY_TYPE_CHECKING_RE.match(stripped)
            or _PY_MULTI_SIG_END_RE.match(stripped)
            or _PY_BARE_ANNOT_RE.match(stripped)
        )

    if _BRACE_HEADER_RE.match(stripped):
        return True

    if family == "c_family":
        if stripped.startswith("#"):
            return True
        if _CXX_ATTR_ONLY_RE.match(stripped):
            return True
        if _C_LABEL_RE.match(stripped):
            return True
        if _C_DECL_PREFIX_RE.match(stripped) or _C_TEMPLATE_RE.match(stripped):
            return True
        if (
            _C_AGGREGATE_KW_RE.match(stripped)
            and "=" not in stripped
            and "(" not in stripped
            and (";" not in stripped[:-1] or ("{" in stripped and "}" in stripped))
        ):
            return True
        return _is_c_uninit_decl(stripped) or _is_c_forward_decl(stripped)

    if family == "rust":
        if stripped.startswith(("#[", "#![")):
            return True
        return bool(
            _RUST_DECL_RE.match(stripped)
            or _RUST_EXTERN_CRATE_RE.match(stripped)
            or _RUST_WHERE_RE.match(stripped)
            or _RUST_UNINIT_LET_RE.match(stripped)
        )

    return False


def classify_elided_lines(
    asm_lines: Sequence[AsmLine],
    source_text: str,
    *,
    primary_file: str = "",
    language: str | None = None,
) -> tuple[int, ...]:
    """Conservatively identify primary-file lines inside compiled functions with no emitted code.

    Inspects only 1-based line numbers strictly inside a top-level function's
    mapped primary-file bounds (``min < line < max`` for functions with at least
    two distinct mapped primary lines) and excludes blank lines, comments,
    docstrings, punctuation/brace-only lines, preprocessor directives,
    attributes/decorators, and obvious declarations.
    """
    if not source_text:
        return ()
    bounds, mapped_primary = _collect_function_bounds(asm_lines)
    if not bounds:
        return ()

    family = _infer_language_family(primary_file, language)
    src_lines = source_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    state = _ScanState()
    elided: list[int] = []

    for lineno, raw_line in enumerate(src_lines, start=1):
        if family == "python":
            effective = _scan_python_line(raw_line, state)
        else:
            effective = _scan_c_like_line(raw_line, family, state)

        if lineno in mapped_primary or not _is_inside_any_bound(lineno, bounds):
            continue
        if _is_excluded_code(effective.strip(), family):
            continue
        elided.append(lineno)

    return tuple(elided)


def compute_source_cost(
    result: CompilationResult,
    *,
    mca_metrics: Sequence[McaInstructionMetric] = (),
    byte_counts: Mapping[int, int] | None = None,
    file_id: int | None = None,
    source_text: str | None = None,
    language: str | None = None,
) -> SourceCostReport:
    """Aggregate instruction count, bytes, and MCA cycles per ``(file_id, line)``.

    Inlined instructions (``source_file_id > 0``) are attributed both to the
    inlinee location and, when a primary-file callsite line was seen earlier in
    the same function/label block, to that primary callsite line (counted in
    ``inlined_instruction_count``). When ``source_text`` is provided and
    ``file_id`` is ``None`` or ``0``, conservatively classifies unmapped
    non-boilerplate primary-file lines inside compiled function bounds as
    ``elided_lines``.
    """
    return aggregate_asm_lines(
        result.lines,
        files=result.files,
        ok=result.ok,
        error=result.error_kind if not result.ok else None,
        mca_metrics=mca_metrics,
        byte_counts=byte_counts,
        file_id=file_id,
        source_text=source_text,
        language=language,
    )


def aggregate_asm_lines(
    asm_lines: Sequence[AsmLine],
    *,
    files: Sequence[str] = (),
    ok: bool = True,
    error: str | None = None,
    mca_metrics: Sequence[McaInstructionMetric] = (),
    byte_counts: Mapping[int, int] | None = None,
    file_id: int | None = None,
    source_text: str | None = None,
    language: str | None = None,
) -> SourceCostReport:
    """Pure line-level aggregation reusable by RPC caches and offline tests."""
    if not ok:
        return SourceCostReport(ok=False, files=tuple(files), error=error or "compile_error")

    mca_by_line = {m.asm_line: m for m in mca_metrics}
    buckets: dict[tuple[int, int], _Accum] = {}
    last_primary_line: int | None = None
    total_insns = 0
    total_bytes = 0
    total_latency = 0

    for ln in asm_lines:
        if ln.kind == "label":
            last_primary_line = None
            continue
        if ln.kind != "instruction":
            continue
        total_insns += 1
        n_bytes = (
            byte_counts.get(ln.asm_line, 0)
            if byte_counts is not None
            else _infer_encoded_bytes(ln.text)
        )
        mca = mca_by_line.get(ln.asm_line)
        lat = mca.latency if mca is not None else 0
        rt = mca.rthroughput if mca is not None else 0.0
        total_bytes += n_bytes
        total_latency += lat

        if ln.source_file_id is None or ln.source_line is None:
            continue

        key = (ln.source_file_id, ln.source_line)
        acc = buckets.setdefault(key, _Accum())
        _accumulate(acc, n_bytes=n_bytes, latency=lat, rt=rt, is_inlined_attr=False)

        if ln.source_file_id == 0:
            last_primary_line = ln.source_line
        elif last_primary_line is not None:
            callsite = buckets.setdefault((0, last_primary_line), _Accum())
            _accumulate(callsite, n_bytes=n_bytes, latency=lat, rt=rt, is_inlined_attr=True)

    has_bytes = total_bytes > 0
    has_mca = total_latency > 0

    items_raw = sorted(
        (key, acc) for key, acc in buckets.items() if file_id is None or key[0] == file_id
    )
    scores: list[float] = [
        float(acc.latency if has_mca else (acc.bytes if has_bytes else acc.insns))
        for _key, acc in items_raw
    ]
    heats = _bucket_heat(scores)

    out_lines: list[SourceLineCost] = []
    for ((fid, lnum), acc), heat in zip(items_raw, heats, strict=True):
        fpath = files[fid] if 0 <= fid < len(files) else ""
        out_lines.append(
            SourceLineCost(
                file_id=fid,
                line=lnum,
                instruction_count=acc.insns,
                byte_count=acc.bytes,
                mca_latency=acc.latency,
                mca_rthroughput=acc.rt,
                inlined_instruction_count=acc.inlined,
                heat=heat,
                file_path=fpath,
            )
        )

    elided_lines: tuple[int, ...] = ()
    if source_text is not None and (file_id is None or file_id == 0):
        primary_file = files[0] if files else ""
        elided_lines = classify_elided_lines(
            asm_lines,
            source_text,
            primary_file=primary_file,
            language=language,
        )

    return SourceCostReport(
        ok=True,
        lines=tuple(out_lines),
        total_instructions=total_insns,
        total_bytes=total_bytes,
        total_mca_latency=total_latency,
        has_bytes=has_bytes,
        has_mca=has_mca,
        files=tuple(files),
        elided_lines=elided_lines,
    )


def format_source_cost_text(report: SourceCostReport) -> str:
    """Format a :class:`SourceCostReport` as a compact plain-text table."""
    if not report.ok:
        return f"error: {report.error or 'compile_error'}"
    header = f"total: {report.total_instructions} insns"
    if report.has_bytes:
        header += f" · {report.total_bytes}B"
    if report.has_mca:
        header += f" · {report.total_mca_latency}c"
    rows = [header]
    for item in report.lines:
        loc = f"{item.file_path}:{item.line}" if item.file_path else f"line {item.line}"
        rows.append(f"  {item.heat:4s}  {loc}  {item.badge}")
    return "\n".join(rows)


def format_source_cost_markdown(report: SourceCostReport) -> str:
    """Format a :class:`SourceCostReport` as a GitHub-flavored Markdown table."""
    if not report.ok:
        return f"**Error:** {report.error or 'compile_error'}"
    cols = ["File", "Line", "Heat", "Insns"]
    if report.has_bytes:
        cols.append("Bytes")
    if report.has_mca:
        cols.append("Cycles")
    cols.append("Inlined")
    sep = ["---"] * len(cols)
    out = [
        f"| {' | '.join(cols)} |",
        f"| {' | '.join(sep)} |",
    ]
    for item in report.lines:
        row = [
            item.file_path or f"file#{item.file_id}",
            str(item.line),
            item.heat,
            str(item.instruction_count),
        ]
        if report.has_bytes:
            row.append(str(item.byte_count))
        if report.has_mca:
            row.append(str(item.mca_latency))
        row.append(str(item.inlined_instruction_count))
        out.append(f"| {' | '.join(row)} |")
    return "\n".join(out)
