"""Shared Markdown inline code-span escaping helper."""

from __future__ import annotations

import re

_BACKTICK_RUN_RE = re.compile(r"`+")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0a-\x1f\x7f\x85\u2028\u2029]")
_PIPE_WITH_BS_RE = re.compile(r"(\\*)\|")


def md_code(value: str, *, escape_pipes: bool = False) -> str:
    """Render an inline Markdown code span safe against backtick/HTML-comment breakout."""
    cleaned = _CONTROL_CHAR_RE.sub(" ", value)
    cleaned = cleaned.replace("<!--", "<\\!--").replace("-->", "--\\>")
    if escape_pipes:
        cleaned = _PIPE_WITH_BS_RE.sub(
            lambda m: m.group(1) + ("\\|" if len(m.group(1)) % 2 == 0 else "|"),
            cleaned,
        )
    runs = [len(m.group(0)) for m in _BACKTICK_RUN_RE.finditer(cleaned)]
    fence = "`" * (max(runs, default=0) + 1)
    pad = " " if cleaned.startswith("`") or cleaned.endswith("`") else ""
    return f"{fence}{pad}{cleaned}{pad}{fence}"
