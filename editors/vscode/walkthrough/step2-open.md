# Live Compiler Output

Open any supported source file (`.c`, `.cpp`, `.rs`, `.go`, `.zig`, `.py`, `.java`, `.js`, `.lua`, `.sql`, `.cu`, `.mlir`, etc.) and launch a read-only `vice://` side pane:

- **Toolbar button**: click the **chip icon** in the editor title bar
- **Keyboard shortcut**: press **`Ctrl+K V`** (`Cmd+K V` on macOS)
- **Context menu**: right-click in the editor → **`vice`** → **Open Compiler Output**
- **Explorer menu**: right-click a supported file → **Vice: Open Compiler Output**

Built-in TextMate grammars (`vice-asm`, `vice-ir`, `vice-bytecode`) automatically highlight assembly, LLVM IR/MLIR/SPIR-V/WAT, and bytecode output with zero extra extensions required.

Move the cursor in either pane to see 16-color bidirectional line sync, click any register or SSA value to highlight all uses, and hover any opcode for offline ISA documentation.
