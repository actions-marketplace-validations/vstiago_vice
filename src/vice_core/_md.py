"""Shared Markdown inline code-span escaping helper."""

from __future__ import annotations

import re

_BACKTICK_RUN_RE = re.compile(r"`+")


def md_code(value: str, *, escape_pipes: bool = False) -> str:
    """Render an inline Markdown code span safe against backtick/HTML-comment breakout."""
    cleaned = value.replace("\r", " ").replace("\n", " ")
    cleaned = cleaned.replace("<!--", "<\\!--").replace("-->", "--\\>")
    if escape_pipes:
        cleaned = cleaned.replace("|", "\\|")
    runs = [len(m.group(0)) for m in _BACKTICK_RUN_RE.finditer(cleaned)]
    fence = "`" * (max(runs, default=0) + 1)
    pad = " " if cleaned.startswith("`") or cleaned.endswith("`") else ""
    return f"{fence}{pad}{cleaned}{pad}{fence}"
