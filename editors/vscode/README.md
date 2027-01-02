# `vice` for VS Code

A thin, zero-runtime-dependency VS Code client for [`vice`](https://vstiago.github.io/vice/) ([VS Code docs](https://vstiago.github.io/vice/editors.html#vscode) · [GitHub](https://github.com/vstiago/vice)) that talks directly to `vice serve` over binary NDJSON JSON-RPC 2.0 (no LSP overhead).

![vice live side-by-side disassembly, 16-color sync, source cost heatmap, optimization remarks, and offline opcode hover in VS Code](https://raw.githubusercontent.com/vstiago/vice/main/docs/assets/vscode-live-sync.png)

## Prerequisites

Requires **Python 3.11+** (or `vice` installed on `PATH`). The published `.vsix` bundles the zero-dependency `vice_core` engine, so `pip install vice-core` is optional:

```bash
# Optional: install CLI globally (also works without pip using the bundled core)
pip install vice-core
```

Discovery order when `vice.pythonPath` is configured or unset:
1. User/application `vice.pythonPath` (`"scope": "application"` — ignored in workspace settings and untrusted workspaces).
2. `vice` on `PATH`.
3. System Python 3.11+ (`py -3`, `python`, `python3` on Windows; `python3`, `python` on POSIX — skipping Windows Store `WindowsApps` alias stubs), using preinstalled `vice_core` if importable or the bundled `vice_core` via `PYTHONPATH` otherwise.

If Python 3.11+ or a compiler for the current language is missing, `vice` shows an actionable notification with options to open a setup terminal (pre-typed command only when Python 3.11+ is present without `vice_core` — never auto-executed), download Python 3.11+, open `vice.pythonPath` User settings, run **`Vice: Check Health`**, or open the **`vice`** Output channel.

> **`vice.pythonPath` & Remote SSH / WSL**: `vice.pythonPath` uses `"scope": "application"` so untrusted repositories cannot redirect the worker executable through workspace settings. On Remote SSH or WSL, either put `vice` / `python3` on the remote host's `PATH` (recommended) or configure `vice.pythonPath` in your User/Application settings instead of `.vscode/settings.json`.

## Quick Start

1. **Open any supported source file** (`.c`, `.cpp`, `.rs`, `.go`, `.zig`, `.py`, `.java`, `.js`, `.sql`, `.cu`, `.mlir`, etc.).
2. **Launch `vice`** via any of:
   - the **chip icon** in the editor title bar,
   - **`Ctrl+K V`** (`Cmd+K V` on macOS) — scoped to supported languages so Markdown Preview is untouched,
   - right-click in the editor → **`vice`** → **`Vice: Open Compiler Output`**,
   - right-click a supported file in the Explorer → **`Vice: Open Compiler Output`**, or
   - the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) → **`Vice: Open Compiler Output`**.
3. A read-only `vice://` pane opens beside your source file with built-in syntax highlighting (`vice-asm`, `vice-ir`, or `vice-bytecode`) and recompiles automatically as you type (400 ms debounce):
   - **Move the cursor** in either pane to highlight matching lines in both directions.
   - **Hover any opcode** (e.g. `imul`, `lea`, `vaddps`) for offline ISA documentation (326 opcodes across 9 ISAs).
   - **Click any register or SSA value** (e.g. `eax`, `r8d`, `a0`, `v[0:3]`, `%0`) to highlight occurrences within the enclosing function (x86-64, ARM64, RISC-V, AMDGPU).
   - **Click the status bar pill** (e.g. `$(chip) clang · -O2`) to open the **Action Hub** QuickPick: switch optimization level (`-O0`..`-O3`/`-Os`/`-Oz` preserving non-opt flags), switch compilers (`list_compilers`), edit flags with MRU history, or toggle syntax/demangle/overlays.
   - Press **`Ctrl+K Alt+F`** (`Cmd+K Alt+F`) or run **`Vice: Set Compiler Flags`** (pre-filled with current flags plus user-scoped MRU history).
   - Press **`Ctrl+K Shift+V`** (`Cmd+K Shift+V`) or run **`Vice: Compare Two Compilers / Flags`** to pick a preset (`-O0 vs -O3`, `-O0 vs -O2`, `clang vs gcc`, `Current vs Git HEAD`), step through two compilers, or enter a custom expression.
   - **Hover any source line** with an open `vice` pane for an instant 0 ms preview of emitted instructions (counts, optional cached cost, `[Reveal in Assembly]`, and `[Compare vs -O0]`; unmapped lines inside a function show a truthful folded/elided note).
   - Toggle overlays with **`Vice: Toggle Function CodeLens`**, **`Vice: Toggle Source Cost Heatmap`**, and **`Vice: Toggle Remarks`**.
   - Follow the 3-step **Get Started with vice** walkthrough on the Getting Started page, or run **`Vice: Check Health`** / check **Output → `vice`** (`Ctrl+Shift+U`) if the worker or compiler fails to start.

## Keybindings

| Action | Windows / Linux | macOS | Scope |
| --- | --- | --- | --- |
| `Vice: Open Compiler Output` | `Ctrl+K V` | `Cmd+K V` | Supported source languages (leaves Markdown Preview untouched) |
| `Vice: Compare Two Compilers / Flags` | `Ctrl+K Shift+V` | `Cmd+K Shift+V` | Supported source languages |
| `Vice: Set Compiler Flags` | `Ctrl+K Alt+F` | `Cmd+K Alt+F` | Supported source languages or `vice://` panes |

## Features

- **Live Compiler Explorer (`Vice: Open Compiler Output`)**: Opens a read-only `vice://` side pane covering the full `LANGUAGE_ID_MAP` scope: C, C++, Objective-C/C++, CUDA, HIP, GLSL, HLSL, OpenCL, MLIR, Rust, Go, Zig, Swift, OCaml, Haskell (incl. literate), Nim, Odin, Python, Java, JavaScript, Lua, and SQL.
- **Built-in 3-Tier Syntax Highlighting**: Zero-dependency TextMate grammars automatically route every `vice://` pane to `vice-asm` (x86-64, ARM64, RISC-V, PTX, AMDGPU, SASS, objdump, `llvm-mca`), `vice-ir` (LLVM IR, MLIR, SPIR-V, WAT/WASM, GHC Core), or `vice-bytecode` (Python `dis`/AST, JVM `javap`, Node/V8, LuaJIT, SQLite VDBE) without installing extra extensions or hijacking `.s`/`.asm`/`.ll` files.
- **Discoverability Chrome & Walkthrough**: Editor title-bar icon (plus quick Set Flags / Close icons on `vice://` panes), right-click `vice` submenu, Explorer context menu entry, non-conflicting chord keybindings, and a 3-step **Get Started with vice** walkthrough (no eager activation).
- **16-Color Bidirectional Cursor Sync**: Highlights matching source lines and assembly instructions in both directions (source ↔ mirror and sibling mirrors) with guarded reveal scrolling.
- **Status Bar Action Hub & Flag History**: Clicking the status bar summary pill (`clang · -O2`, warning style when stale, error style when failed) opens a structured QuickPick to change optimization level via `rewrite_opt_level` (preserving `-std=`, `-march=`, `-D`), switch compilers via `list_compilers`, edit raw flags with user-scoped MRU history (up to 20 entries in `globalState`), and toggle syntax, demangling, CodeLens, remarks, heatmap, or elided-line dimming overlays.
- **Side-by-Side Compare (`Vice: Compare Two Compilers / Flags`)**: 2-step QuickPick featuring `-O0 vs -O3`, `-O0 vs -O2`, `clang vs gcc` (availability-checked), `Current vs Git HEAD` (`git_snapshot` RPC on saved files), step-by-step compiler picking, and a `Custom expression…` escape hatch with server-cached semantic diff gutter markers (`+`, `-`, `~`) while reusing the 2-pane layout.
- **Offline Opcode Hover**: Hover any assembly or bytecode mnemonic in a `vice://` pane to inspect offline ISA documentation (`explain_opcode` RPC across 9 ISAs: x86-64, ARM64, RISC-V, PTX, AMDGPU, SPIR-V, Python, JVM, WASM).
- **Register & SSA Highlighting**: Highlights all occurrences of the register/SSA value under the cursor, scoped to the enclosing function bounds with support for x86-64, ARM64 (`x0`–`x30`/`w0`–`w30`), RISC-V (`x0`–`x31`/ABI aliases & FP regs), and AMDGPU (`v0`–`v255`, `s0`–`s105`, `a0`–`a255`, and ranges like `v[0:3]`).
- **0 ms Source-Line Hover**: Hover any line in a source file with an open `vice` pane to inspect emitted instructions immediately from cached results (zero extra RPC calls), complete with instruction counts, optional cached bytes/cycles, `[Reveal in Assembly]`, and `[Compare vs -O0]` links. Executable lines inside a function with no direct emitted code display a truthful folded/elided notice with `[Compare vs -O0]`; inactive files stay silent.
- **Function-Level CodeLens (`Vice: Toggle Function CodeLens`)**: Displays clickable `N insns · M BB | Focus` lenses above compiled functions only (backed by `pane_symbols`) — clicking jumps directly to that function in the `vice://` pane.
- **Source Cost Heatmap (`Vice: Toggle Source Cost Heatmap`)**: Fetches per-source-line costs via `source_cost` (`vice.showSourceHeat`) and renders readable gutter/overview-ruler heat while automatically yielding full-line 16-color sync fill on the source editor (demoting sync to subtle left borders on unheated lines, keeping the assembly pane synced, and displaying a `$(flame) heat` indicator in the status bar pill).
- **Opt-In Elided-Line Soft Dimming (`vice.dimDeadLines`, default `false`)**: Fetches `elided_lines` from `source_cost` (pre-checking the 2 MiB UTF-8 byte cap before sending source text) and softly dims lines inside compiled functions with no directly attributed code (*"No directly attributed code — possibly folded or elided"*). Toggle directly from the Status Bar Action Hub or settings.
- **Assembly Navigation Providers (`vice://` panes)**: Cached 0 ms `DefinitionProvider` (`F12`), `ReferenceProvider` (`Shift+F12`), `DocumentSymbolProvider` (Outline/Breadcrumbs), `DocumentHighlightProvider` (`Write`/`Read`), and `FoldingRangeProvider` backed by `pane_symbols`.
- **Build DB Picker (`Select Build DB (compile_commands.json)…`)**: Available in the Status Bar Action Hub for saved files via `list_compile_dbs`, showing trust status, build-type hint, entry indicator, and errors, with an `Auto (default)` reset and explicit modal confirmation before trusting any untrusted database.
- **Unified EOL Badges & Optimization Remarks (`Vice: Toggle Remarks`)**: Collects structured Clang/GCC/rustc optimization remarks (`vice.remarks` / `vice.remarksDefault`) and merges them with Source Cost Heatmap badges into a single coordinated end-of-line annotation joined with ` · ` (priority `missed` > `passed` > `analysis` > neutral, `(+N)` for extras) with combined hover details.
- **Deterministic Columns, Rename & Reload Resilience**: Opens single mirror and 2-pane compare splits in deterministic adjacent columns without stealing focus, carries active panes across file/directory renames and untitled-to-saved transitions, and silently re-attaches open `vice://` tabs via validated `workspaceState` metadata when `vice` activates after a window reload (preserving command-only `activationEvents` with zero eager startup).
- **Health Check & Guided Recovery (`Vice: Check Health`)**: Re-runs engine discovery, queries available compilers and demanglers via the `health` RPC, prints diagnostics to the `vice` Output channel, and surfaces actionable recovery prompts when Python 3.11+ or a compiler is missing.
- **Diagnostics, Output Channel & Workspace Trust**: Maps compiler errors/warnings to VS Code Problems, logs worker stderr/lifecycle events to the `vice` Output channel, surfaces a 1-time non-blocking banner when `discover_untrusted` finds `.vice.toml` or `compile_commands.json` (`Trust & Use` and `Pick Different Build`, or `Review & Trust…` when truncated, plus `Ignore`), and backs `Vice: Trust Project Config` with a QuickPick listing discovered files plus a `Browse file…` fallback. `vice.pythonPath` is restricted to user/application scope and is ignored in workspace settings and untrusted workspaces.

## Settings

See the full searchable reference on [vstiago.github.io/vice/editors.html#vscode-settings](https://vstiago.github.io/vice/editors.html#vscode-settings).

| Setting | Default | Description |
| --- | --- | --- |
| `vice.pythonPath` | `""` | Python 3.11+ path (`"scope": "application"`; ignored in workspace settings and untrusted workspaces). |
| `vice.defaultCompiler` | `"auto"` | Default compiler adapter ID (`auto`, `clang`, `gcc`, `llvm-ir`, `rustc`, `cuda-ptx`, `mlir`, `python-dis`, etc.). |
| `vice.syntax` | `"intel"` | x86/x86-64 assembly syntax dialect (`"intel"` or `"att"`). |
| `vice.demangle` | `true` | Demangle C++/Rust/Itanium/MSVC symbols in output. |
| `vice.debounceMs` | `400` | Debounce delay in ms before recompiling on edit (min `50`). |
| `vice.showMetrics` | `false` | Show clickable function-level CodeLens above compiled functions. |
| `vice.showSourceHeat` | `false` | Show per-source-line cost heatmap and unified EOL badges (yields 16-color sync fill). |
| `vice.dimDeadLines` | `false` | Softly dim source lines inside compiled functions with no directly attributed code. |
| `vice.remarks` | `"off"` | Optimization remarks mode (`off`, `missed`, `passed`, `analysis`, `all`). |
| `vice.remarksDefault` | `"missed"` | Remarks mode enabled by `Vice: Toggle Remarks`. |

### Side-by-Side Compiler & Flag Comparison

![vice side-by-side compiler flag comparison with semantic diff markers in VS Code](https://raw.githubusercontent.com/vstiago/vice/main/docs/assets/vscode-compare.png)

## Installation

- **VS Code Marketplace**: [vstiago.vice-vscode](https://marketplace.visualstudio.com/items?itemName=vstiago.vice-vscode) — install via Quick Open or CLI:
  ```bash
  code --install-extension vstiago.vice-vscode
  ```
- **Open VSX** (VSCodium, Cursor, Windsurf, Theia, etc.): [vstiago/vice-vscode](https://open-vsx.org/extension/vstiago/vice-vscode) — install via CLI:
  ```bash
  codium --install-extension vstiago.vice-vscode
  ```
- **GitHub Releases**: download `vice-vscode-<version>.vsix` from [Releases](https://github.com/vstiago/vice/releases) and install via `code --install-extension vice-vscode-<version>.vsix`.

## Development

```bash
cd editors/vscode
npm install
npm run typecheck
npm test
```

## Release Publishing

`.github/workflows/release.yml` packages the `.vsix` on every `v*.*.*` tag after verifying its `package.json` version matches `vice-core` (`__version__`) and attaches it to the GitHub Release. Registry uploads are opt-in:

- Configure a Visual Studio Marketplace Trusted Publishing policy for workflow `release.yml` (environment `vscode-marketplace`) and set repository variable `VSCODE_PUBLISH=true` to publish to the VS Code Marketplace via OIDC (no PAT required).
- Configure an Open VSX Trusted Publisher for workflow `release.yml` (environment `open-vsx`) and set repository variable `OPENVSX_PUBLISH=true` to publish to Open VSX via OIDC (no PAT required).
