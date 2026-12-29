"""Offline unit tests for homepage metadata, editor docs parity, and website assets."""

from __future__ import annotations

import html
import json
import re
import subprocess
import sys
import tomllib
import xml.etree.ElementTree as ET
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
WEBSITE_DIR = REPO_ROOT / "website"
DOCS_ASSETS_DIR = REPO_ROOT / "docs" / "assets"
VSCODE_PKG = REPO_ROOT / "editors" / "vscode" / "package.json"
EMACS_EL = REPO_ROOT / "editors" / "emacs" / "vice.el"
PYPROJECT = REPO_ROOT / "pyproject.toml"
PAGES_YML = REPO_ROOT / ".github" / "workflows" / "pages.yml"
BUILD_VIMDOC = REPO_ROOT / "scripts" / "build_vimdoc_html.py"
VIMDOC_SRC = REPO_ROOT / "doc" / "vice.txt"

HOMEPAGE_URL = "https://vstiago.github.io/vice/"
DOCS_URL = "https://vstiago.github.io/vice/docs.html"
EDITORS_URL = "https://vstiago.github.io/vice/editors.html"


def _extract_elisp_interactive_commands(elisp: str) -> set[str]:
    """Return all top-level ``(defun vice-...)`` names containing ``(interactive...)``."""
    commands: set[str] = set()
    blocks = re.split(r"(?m)^(?=\(defun vice-)", elisp)
    for block in blocks:
        m = re.match(r"\(defun (vice-[a-z0-9-]+)\b", block)
        if not m:
            continue
        name = m.group(1)
        if not name.startswith("vice--") and "(interactive" in block:
            commands.add(name)
    return commands


def _extract_elisp_defcustoms(elisp: str) -> set[str]:
    """Return all top-level ``(defcustom vice-...)`` variable names."""
    return set(re.findall(r"(?m)^\(defcustom (vice-[a-z0-9-]+)\b", elisp))


def test_package_homepage_and_url_metadata() -> None:
    vscode_pkg = json.loads(VSCODE_PKG.read_text(encoding="utf-8"))
    assert vscode_pkg["homepage"] == HOMEPAGE_URL
    assert vscode_pkg["bugs"] == {"url": "https://github.com/vstiago/vice/issues"}
    assert vscode_pkg["contributes"]["configuration"]["properties"]["vice.pythonPath"]["scope"] == (
        "application"
    )

    with PYPROJECT.open("rb") as fh:
        pyproject = tomllib.load(fh)
    urls = pyproject["project"]["urls"]
    assert urls["Homepage"] == HOMEPAGE_URL
    assert urls["Documentation"] == DOCS_URL

    emacs_header = "\n".join(EMACS_EL.read_text(encoding="utf-8").splitlines()[:20])
    assert f";; URL: {HOMEPAGE_URL}" in emacs_header


def test_editors_html_matches_vscode_and_emacs_surfaces() -> None:
    editors_html = html.unescape((WEBSITE_DIR / "editors.html").read_text(encoding="utf-8"))
    vscode_pkg = json.loads(VSCODE_PKG.read_text(encoding="utf-8"))

    commands = vscode_pkg["contributes"]["commands"]
    assert commands
    for cmd in commands:
        assert cmd["command"] in editors_html, f"Missing VS Code command ID: {cmd['command']}"
        assert cmd["title"] in editors_html, f"Missing VS Code command title: {cmd['title']}"

    props = vscode_pkg["contributes"]["configuration"]["properties"]
    assert props
    for key in props:
        assert key in editors_html, f"Missing VS Code setting: {key}"

    elisp = EMACS_EL.read_text(encoding="utf-8")
    emacs_cmds = _extract_elisp_interactive_commands(elisp)
    assert emacs_cmds
    for cmd_name in sorted(emacs_cmds):
        assert cmd_name in editors_html, f"Missing Emacs command: {cmd_name}"

    emacs_opts = _extract_elisp_defcustoms(elisp)
    assert emacs_opts
    for opt_name in sorted(emacs_opts):
        assert opt_name in editors_html, f"Missing Emacs defcustom: {opt_name}"


def test_website_assets_exist_and_pages_copies_gifs_and_pngs() -> None:
    pages_yml = PAGES_YML.read_text(encoding="utf-8")
    assert "docs/assets/*.gif" in pages_yml
    assert "docs/assets/*.png" in pages_yml

    asset_re = re.compile(r'src="assets/([^"]+)"')
    referenced: set[str] = set()
    for page_name in ("index.html", "editors.html"):
        text = (WEBSITE_DIR / page_name).read_text(encoding="utf-8")
        referenced.update(asset_re.findall(text))

    assert referenced
    for filename in sorted(referenced):
        in_website = (WEBSITE_DIR / "assets" / filename).is_file()
        in_docs = (DOCS_ASSETS_DIR / filename).is_file()
        assert in_website or in_docs, f"Referenced asset missing from website/docs: {filename}"


def test_sitemap_lists_all_site_pages() -> None:
    tree = ET.parse(WEBSITE_DIR / "sitemap.xml")  # noqa: S314 - repo-local static sitemap.xml
    root = tree.getroot()
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = {el.text.strip() for el in root.findall("sm:url/sm:loc", ns) if el.text}
    assert {HOMEPAGE_URL, DOCS_URL, EDITORS_URL}.issubset(locs)


def test_docs_html_matches_build_vimdoc_html_output(tmp_path: Path) -> None:
    generated = tmp_path / "docs.html"
    subprocess.run(
        [
            sys.executable,
            str(BUILD_VIMDOC),
            "--input",
            str(VIMDOC_SRC),
            "--output",
            str(generated),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    assert generated.read_text(encoding="utf-8") == (WEBSITE_DIR / "docs.html").read_text(
        encoding="utf-8"
    )
