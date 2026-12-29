# `vice` for Emacs

A thin, zero-external-dependency Emacs (27.1+) client for [`vice`](https://vstiago.github.io/vice/) ([Emacs docs](https://vstiago.github.io/vice/editors.html#emacs) · [GitHub](https://github.com/vstiago/vice)) that talks directly to `vice serve` over async UTF-8 NDJSON JSON-RPC 2.0 via `make-process`.

## Prerequisites

Install `vice-core` (Python 3.11+, zero runtime dependencies):

```bash
pip install vice-core
```

## Installation

Add `editors/emacs/` to your `load-path` and require `vice`:

```elisp
(add-to-list 'load-path "/path/to/vice/editors/emacs")
(require 'vice)
```

## Commands

- `M-x vice-open` — open a read-only `*vice: <buffer>*` side window with 16-color light/dark-aware sync overlays, compiler ID/alias completion (`completing-read`), and idle-debounced recompilation.
- `M-x vice-refresh-compilers` — refresh the cached compiler list used for `M-x vice-open` completion.
- `M-x vice-compile` — manually trigger a recompile.
- `M-x vice-set-flags` — update compiler flags for the current buffer and recompile.
- `M-x vice-explain-opcode` — query offline ISA docs via `explain_opcode`.
- `M-x vice-close` — close the output window and remove sync overlays.
- `M-x vice-stop` — terminate the background `vice serve` subprocess and reset crash backoff.

## Customization & Safety

- `vice-command` (default `'("vice" "serve")`, marked `:risky t` so untrusted file/dir-local variables cannot override the worker command)
- `vice-default-compiler` (default `"auto"`)
- `vice-debounce-seconds` (default `0.4`)
- `vice-syntax` (default `"intel"`)
- `vice-demangle` (default `t`)
- `vice-sync-colors` / `vice-sync-light-colors` (16-color dark and light palettes; overlay faces adapt automatically to frame background)
- **Crash backoff**: after 3 quick consecutive worker exits, restarts use exponential backoff (1s–30s cap) until the worker responds cleanly or `M-x vice-stop` resets it.

## Tests

```bash
emacs -batch -L editors/emacs -l vice -l vice-test -f ert-run-tests-batch-and-exit
```
