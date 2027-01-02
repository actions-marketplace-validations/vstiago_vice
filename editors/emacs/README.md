# `vice` for Emacs

A thin, zero-external-dependency Emacs (27.1+) client for [`vice`](https://vstiago.github.io/vice/) ([Emacs docs](https://vstiago.github.io/vice/editors.html#emacs) · [GitHub](https://github.com/vstiago/vice)) that talks directly to `vice serve` over async UTF-8 NDJSON JSON-RPC 2.0 via `make-process`.

## Prerequisites

Requires **Python 3.11+** with `vice-core` installed (either `vice` on `PATH` or importable via `python3 -m vice_core`; zero runtime dependencies):

```bash
pip install vice-core
```

## Installation

Add `editors/emacs/` to your `load-path` and require `vice`:

```elisp
(add-to-list 'load-path "/path/to/vice/editors/emacs")
(require 'vice)
```

## Commands & Keymaps

See the full searchable reference on [vstiago.github.io/vice/editors.html#emacs-commands](https://vstiago.github.io/vice/editors.html#emacs-commands).

- `vice-mode` — minor mode enabled in source buffers with an active `vice` pane (`" vice"` lighter; `vice-mode-map` is empty by default so `C-c <letter>` is never clobbered).
- `vice-command-map` — user-bindable prefix keymap (`o` open, `c` compile, `f` set flags, `b` select build DB, `e` toggle elided-line dimming, `d` explain opcode, `R` refresh compilers, `q` close, `s` stop). Bind explicitly, e.g.:
  ```elisp
  (global-set-key (kbd "C-c v") vice-command-map)
  ```
- `M-x vice-open` — open a read-only `*vice: <buffer>*` side window immediately using `vice-default-compiler`; use `C-u M-x vice-open` to pick a compiler with availability and target annotations (`completing-read`).
- `M-x vice-refresh-compilers` — refresh the cached compiler list and metadata used for `C-u M-x vice-open` completion.
- `M-x vice-compile` — manually trigger a recompile.
- `M-x vice-set-flags` — pre-filled prompt with dedicated `vice-flags-history` and Windows backslash-safe flag splitting; updates compiler flags for the current buffer and recompiles.
- `M-x vice-select-build-db` — pick a workspace `compile_commands.json` database (or `Auto (default)`) via `list_compile_dbs` with trust/build-type/entry/error annotations; untrusted DBs require explicit `yes-or-no-p` confirmation before calling `trust`.
- `M-x vice-toggle-dead-lines` — toggle opt-in soft dimming (`vice-dead-line-face`) for source lines with no directly attributed code (possibly folded or elided).
- `M-x vice-explain-opcode` — query offline ISA docs via `explain_opcode`.
- `M-x vice-close` — close the output window, remove sync/cursor-sync/stale overlays, and clean up hooks.
- `M-x vice-stop` — terminate the background `vice serve` subprocess and reset crash backoff.

## IDE Integration (`vice-asm-mode` & `vice-mode`)

- **Syntax, Imenu, Outline & Xref**: Linear-time `font-lock-defaults`, `imenu-generic-expression` (top-level labels, LLVM IR `define`, MLIR `func.func`, Python `Disassembly of`, JVM `javap`, skipping local `.L*`/`LBB*`/`BB\d+`/`$L*` labels), `outline-regexp` (`outline-minor-mode`), and a buffer-local `xref` backend (`M-.`, `M-?`, `M-,`) resolving scoped per-function labels from cached `pane_symbols`.
- **Eldoc (Emacs 27.1+)**: Registers `eldoc-documentation-functions` (with `eldoc-documentation-function` fallback on Emacs 27.1) for non-blocking cached 1-line opcode summaries in `vice-asm-mode` and instruction/cost/elided summaries in source buffers.
- **Bidirectional cursor sync**: `post-command-hook` highlights the active line and its mapped counterparts using a dedicated `vice-cursor-sync` overlay face without disturbing the 16-color sync bands.
- **Stale-output dimming**: Transient compile errors retain prior output dimmed with `vice-stale-face` and mark the mode-line/header-line `(stale)` until the next successful compile.

## Customization & Safety

- `vice-command` (default `'("vice" "serve")`, marked `:risky t` so untrusted file/dir-local variables cannot override the worker command). When left at the default and `vice` is not on `PATH`, falls back safely to Python 3.11+ (`py -3`/`python`/`python3` on Windows; `python3`/`python` on POSIX, skipping Windows Store `WindowsApps` stubs) running `-P -m vice_core serve` with `PYTHONSAFEPATH=1` and pinned `default-directory`.
- `vice-default-compiler` (default `"auto"`)
- `vice-debounce-seconds` (default `0.4`)
- `vice-syntax` (default `"intel"`)
- `vice-demangle` (default `t`)
- `vice-dim-dead-lines` (default `nil`, opt-in soft dimming with truthful `help-echo` copy)
- `vice-sync-colors` / `vice-sync-light-colors` (16-color dark and light palettes; overlay faces adapt automatically to frame background)
- **Crash backoff**: after 3 quick consecutive worker exits, restarts use exponential backoff (1s–30s cap) until the worker responds cleanly or `M-x vice-stop` resets it.

## Tests

```bash
emacs -batch -L editors/emacs -l vice -l vice-test -f ert-run-tests-batch-and-exit
```
