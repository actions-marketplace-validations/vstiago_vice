# AGENTS.md — Repository Guide for AI Agents & Contributors

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md) before making structural changes. See [docs/USE_CASES.md](docs/USE_CASES.md) for end-to-end user workflows.

---

## Non-Negotiable Architecture Rules

1. **Zero runtime third-party dependencies in `vice-core`**:
   - `src/vice_core/` MUST run on **Python 3.11+ stdlib only** (`tomllib`, `json`, `subprocess`, `threading`, `dataclasses`, `ast`, `dis`, `difflib`, `sqlite3`, `ctypes`, `importlib.metadata`, `importlib.resources`).
   - `pyproject.toml` MUST keep `dependencies = []`; dev tools (`pytest`, `ruff`, `mypy`) belong strictly in `[project.optional-dependencies].dev`.
2. **No embedded `+python3` in Vim/Neovim**:
   - Editors communicate with `vice-core` exclusively via async binary **NDJSON JSON-RPC 2.0** over stdio (`vice serve`) or CLI (`vice compile --format json`).
3. **Security boundary is strict**:
   - Custom compiler executables/templates are loaded ONLY from user-owned `compilers.toml`, NEVER from repository `.vice.toml` (`SecurityBoundaryError`).
   - Project `.vice.toml` flags, `compile_commands.json`, and any expanded `@file.rsp` response files MUST pass through the TOCTOU-free `WorkspaceTrustStore` (`.rsp` paths constrained inside project/build roots).
   - Never invoke compilers with `shell=True`. Never apply POSIX `shlex.split(..., posix=True)` to Windows paths.
   - Never `exec()`/`eval()` user Python buffers (`compile()`/`ast.parse()` only with recursion/size guards); SQLite VDBE runs strictly on `:memory:` `EXPLAIN` (blocking `ATTACH`/`DETACH`/`PRAGMA`/`VACUUM`).
   - MCP tools (`src/vice_core/mcp_server.py`) MUST validate flags via `_validate_mcp_extra_args()` and reject dangerous output/plugin flags.
   - Untrusted adapter & editor execution boundaries: mark unsafe adapters `safe_for_untrusted = False` (checked strictly with `is True`), keep VS Code `vice.pythonPath` at `"scope": "application"`, and keep Emacs `vice-command` marked `:risky t`.
   - Public disclosure hygiene: keep issues, WBS entries, commits, code comments, `SECURITY.md`, `CHANGELOG.md`, and PR bodies strictly defensive/high-level (no exploit/bypass recipes or sensitive host paths).
4. **Cross-platform parity (Windows + Linux, Vim 8.2+/9+ + Neovim 0.10+)**:
   - Handle ELF DWARF (v4/v5 `.file`/`.loc`), Windows COFF/CodeView (`.cv_file`/4-field `.cv_loc`, quoted MSVC labels, `.seh_*`), and Mach-O (`LBB*`).
   - Gate `-masm=intel` to x86/x86-64 targets only.
   - Use `sys.stdin.buffer` / `sys.stdout.buffer` (binary UTF-8 `\n`) for stdio RPC/MCP, `process_utils.creation_flags()` (`CREATE_NO_WINDOW`) on Windows subprocesses, and `bufnr` (never `file={name}`) in Vim signs.
5. **Pure parsers & clean golden fixtures**:
   - Keep `parse_assembly()` and `parse_diagnostics()` pure functions tested against golden fixtures under `tests/fixtures/` so unit tests pass offline on every OS.
   - **Never leak local/personal paths** (e.g., `C:\Users\...` or `/home/...`) into `tests/fixtures/` — enforced automatically by `test_no_personal_paths_leaked_in_any_fixture`.

---

## Repository Map

```text
src/vice_core/
├── schema.py            # Frozen Schema v1 dataclasses (CompilationResult, CompileRequest, invariants)
├── registry.py          # CompilerRegistry (language-first auto routing, plugins, compilers.toml)
├── runner.py            # Safe subprocess runner (shell=False, timeouts, cancel, byte caps)
├── process_utils.py     # Shared Windows CREATE_NO_WINDOW, LLVM discovery & cached compiler probes
├── proctree.py          # Process-tree kill on timeout/cancel (POSIX killpg, Windows Job Objects)
├── config.py            # compilers.toml, .vice.toml & TOCTOU-free atomic WorkspaceTrustStore
├── compile_db.py        # Multi-build-dir compile_commands.json loader, Windows splitter & @rsp guard
├── demangle.py          # Batched thread-safe demangler (Windows dbghelp.dll + llvm-cxxfilt/c++filt)
├── diff.py              # Label-normalized semantic assembly diff (difflib)
├── cfg.py               # Control-flow graph jump-arrow layout (x86-64, ARM64, PTX, RISC-V)
├── source_cost.py       # Per-source-line instruction/byte/MCA cost aggregation & heat buckets
├── matrix.py            # Versioned toolchain discovery, user [[matrix]] presets & parallel runner
├── codegen_diff.py      # CI codegen metrics, MCA delta, Markdown/text reports & regression guard
├── git_source.py        # Read-only `git show` baseline fetcher for `:ViceSnapshot git` & `vice diff --git`
├── binary_inspect.py    # Compiled binary symbol listing & DWARF/PDB-mapped disassembly (`:ViceInspectBin`, `vice inspect`)
├── profile.py           # Read-only workspace-confined profile mapping & heat attribution (`:ViceProfile`, `vice profile`)
├── binary_size.py       # Workspace-confined binary size attribution & CI growth diffing (`:ViceSize`, `vice size`)
├── flag_policy.py       # Declarative per-adapter MCP/CLI flag allowlist policies (incl. CUDA, MLIR, AMDGPU, SPIR-V, Node/V8, LuaJIT, Swift, OCaml, Haskell, Nim, Odin)
├── ci_manifest.py       # `.vice-ci.toml` manifest loader & `vice ci-check` runner for composite GitHub Action
├── opt_pipeline.py      # Clang `-mllvm -print-after-all` & `mlir-opt --mlir-print-ir-after-all` runner
├── opcodes.py           # Lazy loader for packaged 326-opcode reference (data/opcodes.json)
├── data/opcodes.json    # Packaged offline ISA reference (x86-64, ARM64, RISC-V, PTX, AMDGPU, SPIR-V, Python, JVM, WASM)
├── plugins.py           # vice.compilers entry-point discovery with error isolation
├── _fs.py               # Shared workspace path confinement & no-follow regular-file readers
├── _md.py               # Shared Markdown inline code-span escaping helper
├── rpc.py               # Persistent async NDJSON JSON-RPC 2.0 stdio server (`vice serve`)
├── mcp_server.py        # Zero-dep MCP v3 stdio server (`vice mcp`, 11 tools)
├── cli.py               # Standalone CLI (`compile`, `diff`, `ci-check`, `cost`, `matrix`, `passes`, `inspect`, `profile`, `size`, `explain`, `list-compilers`, `trust`, `serve`, `mcp`)
├── adapters/            # 28 registered adapter IDs from 24 modules + `custom` (c_cpp, cuda, amdgpu, spirv, mlir, llvm_ir, llvm_mca, wasm, objdump, preprocess, rust, msvc, go, zig, swift, ocaml, haskell, nim_odin, node_v8, luajit, python_dis, python_ast, java, sqlite_vdbe, custom)
└── parsers/             # Pure parsers (gas, ptx, sass, amdgpu, spirv, mlir, llvm_ir, llvm_mca, wasm, objdump, masm, plan9, ghc, v8_bytecode, luajit, python_dis, python_ast, javap, sqlite_vdbe, opt_pipeline, opt_remarks, debug_lines, profile, binary_size, diagnostics)

plugin/vice.vim          # Commands (:Vice*), <Plug> mappings, global options, highlight & Termdebug autocmds
autoload/vice/
├── bootstrap.vim        # Zero-install Python 3.11+ engine discovery & health checks
├── rpc.vim              # Async NDJSON client (Neovim jobstart + Vim job_start) & crash backoff
├── core.vim             # Multi-pane session manager, debounce, :ViceCompare, :ViceSnapshot [git], :ViceInspectBin, :ViceTrust
├── view.vim             # Scroll-safe rendering, highlights, CFG arrows, MCA/source heatmap, inlined gD, remarks/]r, reg/SSA hl, K hover, gd, folding
├── matrix.vim           # :ViceMatrix summary pane with best/worst highlights & <CR> jump-to-mirror
├── profile.vim          # :ViceProfile read-only hot-line heat & hotspot quickfix overlay
├── size.vim             # :ViceSize foldable Section -> Namespace -> Symbol tree pane with <CR> jump-to-inspect
├── debug.vim            # Debugger PC highlight mapper (mirror/inspect panes & classic Vim :Termdebug hook)
├── passes.vim           # Interactive two-pane :VicePasses LLVM & MLIR optimization pipeline explorer
├── context.vim          # :ViceContext Markdown/JSON AI context exporter
└── compat.vim           # Vim/Neovim compatibility shim (extmarks vs signs/matchaddpos/textprops/popups)
lua/vice/
├── init.lua             # Idiomatic Neovim require("vice").setup() & Lua API wrappers
├── dap.lua              # Optional zero-dep nvim-dap listener for mirror/inspect PC highlights
└── health.lua           # :checkhealth vice integration

editors/vscode/          # Thin zero-dep VS Code extension talking directly to `vice serve` (no LSP)
editors/emacs/           # Thin zero-dep Emacs 27.1+ client (`vice.el` + `vice-test.el`)
examples/vice-ml-plugin/ # Out-of-core trust-gated ML compiler plugin scaffold (Triton/TorchInductor/JAX)

tests/
├── fixtures/            # Offline golden fixtures (must stay free of personal/machine paths!)
├── unit/                # Fast offline unit + conditional live compiler tests
└── editor/              # Live headless Neovim & classic Vim integration tests
```

---

## Common Extension Checklists

### Adding a New Compiler / Bytecode Adapter
1. Add a pure parser under `src/vice_core/parsers/<name>.py` returning `ParsedAssembly` (sequential 1-based `asm_line`, `None` for unmapped lines, primary file at index `0`).
2. Add the adapter under `src/vice_core/adapters/<name>.py` implementing `CompilerAdapter` (`id`, `name`, `languages`, `detect()`, `build_command()`, optional `execute()`, `parse_assembly()`, `parse_diagnostics()`, `compiler_info()`).
   - Implement `flag_policy()` (default-deny for untrusted MCP), set `safe_for_untrusted = False` if the toolchain can execute user code or read build config, and forward `project_args` and `on_process_start` in custom `execute()` implementations.
3. Register it (plus aliases and filetype/extension mappings if applicable) in `src/vice_core/registry.py`. Add it to `_AUXILIARY_ANALYSIS_IDS` if it is a secondary view (like `llvm-ir`, `llvm-mca`, `preprocess`) rather than the default `auto` compiler.
4. Add offline golden fixture(s) under `tests/fixtures/` and unit tests under `tests/unit/`.
5. Sync all cross-client tables and verify them without mocks against `registry.py` / `flag_policy.py`: `plugin/vice.vim` (`s:comp_choices`), `editors/emacs/vice.el` (`vice--builtin-compilers`), `editors/vscode/src/protocol.ts` (`LANGUAGE_ID_MAP` / `EXTENSION_TO_FILETYPE`), `autoload/vice/core.vim` (`scratch_filetype`), and `src/vice_core/mcp_server.py` (per-adapter defaults).

### Adding a New Vim / Neovim Command
1. Implement the logic in `autoload/vice/*.vim` so both Vim and Neovim share one implementation.
2. Expose `:Vice<Name>` and `<Plug>(Vice<Name>)` in `plugin/vice.vim` (never hardcode leader mappings).
3. Mirror the wrapper function and `keymaps.<action>` entry in `lua/vice/init.lua`.
4. Add a parameterized `@pytest.mark.parametrize("editor", ["nvim", "vim"])` test in `tests/editor/test_editor_headless.py`.
5. Document the command in `doc/vice.txt` (refresh `:helptags doc`) and `README.md`.

---

## Known Vim / Neovim & Cross-Platform Gotchas

- **`v:t_none` is Vim-only**: Neovim does not define `v:t_none`. Check `type(x) != v:t_dict` (or `x is# v:null`) instead.
- **`:highlight!` vs `:highlight`**: Only `:highlight! link` accepts `!`; `:highlight! Group guibg=...` is a syntax error. Use `:highlight Group ...` to overwrite `highlight default`.
- **Script-local functions inside `map()`/`filter()`**: String expressions (`'s:helper(v:val)'`) cannot call `s:` functions; always pass a lambda `{_, x -> s:helper(x)}` or `function('s:helper')`.
- **`OptionSet background` in headless tests**: `OptionSet` autocmds do not fire before `VimEnter` (including in `-S script.vim`); headless tests must run `doautocmd OptionSet background` to simulate post-startup theme switches.
- **Vim `matchaddpos()` batch limit**: Accepts at most 8 `[lnum, col, len]` items per call — chunk spans in batches of 8 (see `vice#compat#set_reg_highlights`).
- **Clang `<stdin>` paths**: When compiling stdin (`-`), `llvm-objdump` / DWARF / preprocessor output may record `<cwd>/<stdin>`. Always normalize any path ending in `/<stdin>` or `\<stdin>` to `primary_file` (`file_id=0`).
- **Package data**: Non-`.py` runtime files under `src/vice_core/` (like `data/opcodes.json`) MUST be listed in `[tool.setuptools.package-data]` in `pyproject.toml` and loaded via `importlib.resources`.
- **LuaJIT `-bl` rejects preceding flags**: `luajit`'s `collectargs()` fails on `-E` before `-bl`. Isolate child env via `CommandSpec.unset_env` (stripped case-insensitively in `runner.py`) instead of `-E`.
- **Windows `os.environ` case-folding**: Windows uppercases env var keys (`vice_foo` → `VICE_FOO`). Compare env var names case-insensitively in both production code and tests.
- **Vim 8.2 virtual-text gating & Neovim sign namespaces**: `toggle_metrics`, `toggle_jumps`, and `toggle_inlined` intentionally warn and return `0` when `!vice#compat#has_virtual_text()` — gate headless assertions on `has_virtual_text()`. Keep Neovim remark signs in a dedicated namespace (`s:nvim_remarks_signs_ns`) separate from EOL virtual-text layers so re-renders never wipe signs.
- **`doc/vice.txt` → `website/docs.html` rendering**: Keep at least 2 spaces before `*tag*` on command lines (`tw=78`) so `scripts/build_vimdoc_html.py` emits searchable `.cmd-entry` cards. After editing `doc/vice.txt`, regenerate `website/docs.html` and verify `:helptags doc`.

---

## Verification Commands

### Windows (PowerShell)
```powershell
.\.venv\Scripts\ruff.exe check src tests scripts
.\.venv\Scripts\ruff.exe format --check src tests scripts
.\.venv\Scripts\mypy.exe src
.\.venv\Scripts\pytest.exe -v
```

### Linux / macOS
```bash
ruff check src tests scripts
ruff format --check src tests scripts
mypy src
pytest -v
```

---

## Git & GitHub Workflow

- Use one feature branch per Epic/Task (e.g., `feat/9.1-ci-codegen-diff`), with small, focused commits per sub-issue.
- Reference GitHub issues (`Closes #N`) in PR descriptions and confirm all local checks pass before pushing.
- When merging stacked PRs sequentially via `gh pr merge <num> --merge`, omit `--delete-branch` so GitHub's `delete_branch_on_merge` atomically retargets the next child PR to `main`; confirm `baseRefName == "main"` before merging the next PR.
- Wait for post-merge CI on `main` (live toolchains, Windows, macOS, Vim 8.2, Neovim, Emacs) to pass before creating/pushing a release tag (`vX.Y.Z`).
- Legacy 2021 `+python3` prototype code is preserved at git tag `v0.0-legacy`.
