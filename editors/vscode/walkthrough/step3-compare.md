# Compare Compilers & Flags

Inspect how optimization levels, flags, or different compilers affect code generation side by side:

- Press **`Ctrl+K Shift+V`** (`Cmd+K Shift+V` on macOS) or right-click → **`vice`** → **Compare Two Compilers / Flags**.
- Enter a comparison expression such as:
  - `-O0 vs -O3`
  - `clang -O2 vs gcc -O2`
  - `clang -O2 vs llvm-ir -O2`

Both panes stay synchronized with your source file and highlight semantic differences (`+`, `-`, `~`) in the gutter.

Use **`Ctrl+K Alt+F`** (`Cmd+K Alt+F` on macOS) anytime to update compiler flags and recompile instantly.
