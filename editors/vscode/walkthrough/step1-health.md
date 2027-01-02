# Verify Your Engine

`vice` ships with the zero-dependency **`vice-core`** engine bundled inside the extension `.vsix`, so `pip install vice-core` is optional.

All it needs is **Python 3.11+** (or the `vice` CLI on your `PATH`).

Click **Check Health** to confirm your engine and see which local compilers, GPU toolchains, and bytecode inspectors are detected:

- C / C++ (`clang`, `gcc`, `msvc`, `llvm-ir`, `llvm-mca`, `objdump`, `wasm`)
- GPU / ML (`cuda-ptx`, `cuda-sass`, `amdgpu`, `spirv`, `mlir`)
- Systems & Functional (`rustc`, `go`, `zig`, `swift`, `ocaml`, `haskell`, `nim`, `odin`)
- Bytecode & VM (`python-dis`, `python-ast`, `java`, `node-v8`, `luajit`, `sqlite`)

Diagnostics and compiler paths are printed to the **Output → `vice`** channel.
