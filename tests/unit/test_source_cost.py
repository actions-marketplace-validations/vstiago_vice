"""Unit tests for vice_core.source_cost (pure per-source-line cost aggregation)."""

from __future__ import annotations

from pathlib import Path

from vice_core.parsers.gas import parse_gas_assembly
from vice_core.parsers.llvm_mca import McaInstructionMetric, parse_llvm_mca_metrics
from vice_core.parsers.ptx import parse_ptx_assembly
from vice_core.parsers.python_dis import disassemble_python_to_text, parse_python_bytecode
from vice_core.schema import AsmLine, CompilationResult, CompilerInfo
from vice_core.source_cost import (
    _bucket_heat,
    aggregate_asm_lines,
    classify_elided_lines,
    compute_source_cost,
    format_source_cost_markdown,
    format_source_cost_text,
)

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"
_DUMMY_COMP = CompilerInfo(id="clang", executable="clang")


def test_x86_64_fixture_with_inlined_attribution() -> None:
    raw = (FIXTURES / "linux_elf_x86_64" / "with_include_dwarf5_O2.s").read_text(encoding="utf-8")
    parsed = parse_gas_assembly(raw, source_path="main.cpp")
    res = CompilationResult(ok=True, compiler=_DUMMY_COMP, files=parsed.files, lines=parsed.lines)
    report = compute_source_cost(res)
    assert report.ok
    assert report.total_instructions > 0
    assert report.lines
    assert report.to_dict()["total_instructions"] == report.total_instructions
    # Header/inlined file_id > 0 entries exist in with_include_dwarf5_O2.s.
    fids = {item.file_id for item in report.lines}
    assert 0 in fids
    primary_only = compute_source_cost(res, file_id=0)
    assert all(item.file_id == 0 for item in primary_only.lines)
    assert primary_only.lines
    assert any(item.heat in ("cool", "warm", "hot") for item in primary_only.lines)


def test_arm64_and_ptx_fixtures() -> None:
    arm_raw = (FIXTURES / "linux_elf_aarch64" / "math_cpp_O2.s").read_text(encoding="utf-8")
    arm_parsed = parse_gas_assembly(arm_raw, source_path="math.cpp")
    arm_report = aggregate_asm_lines(arm_parsed.lines, files=arm_parsed.files)
    assert arm_report.ok and arm_report.total_instructions > 0 and arm_report.lines

    ptx_raw = (FIXTURES / "cuda" / "saxpy.ptx").read_text(encoding="utf-8")
    ptx_parsed = parse_ptx_assembly(ptx_raw, source_path="saxpy.cu")
    ptx_report = aggregate_asm_lines(ptx_parsed.lines, files=ptx_parsed.files)
    assert ptx_report.ok and ptx_report.total_instructions > 0 and ptx_report.lines


def test_mca_bytes_inlined_and_label_reset() -> None:
    lines = (
        AsmLine(1, "foo:", "label"),
        AsmLine(2, "  401000: 55 48 89 e5  push rbp", "instruction", 0, 1),
        AsmLine(3, "  401004: d503201f  nop", "instruction", 0, 2),
        AsmLine(4, "  imul rax, rbx", "instruction", 1, 10),  # attributed to primary line 2
        AsmLine(5, "  # comment", "comment", 0, 2),
        AsmLine(6, "  mov eax, 1", "instruction", None, None),  # counted in totals only
        AsmLine(7, "bar:", "label"),  # resets last_primary_line
        AsmLine(8, "  add eax, 1", "instruction", 1, 20),  # inlinee only, no callsite
    )
    mca = (
        McaInstructionMetric(2, 1, 1, 0.5, "push rbp", "cool"),
        McaInstructionMetric(3, 1, 1, 0.25, "nop", "cool"),
        McaInstructionMetric(4, 1, 3, 1.0, "imul rax, rbx", "warm"),
        McaInstructionMetric(8, 1, 10, 2.0, "add eax, 1", "hot"),
    )
    report = aggregate_asm_lines(
        lines,
        files=("main.cpp", "helper.h"),
        mca_metrics=mca,
    )
    assert report.has_bytes and report.has_mca
    assert report.total_instructions == 5
    assert report.total_bytes == 8  # 4 bytes (x86 hex) + 4 bytes (word)
    assert report.total_mca_latency == 15
    by_key = {(r.file_id, r.line): r for r in report.lines}
    assert by_key[(0, 1)].badge == "[1 insn · 4B · 1c]"
    assert by_key[(0, 2)].instruction_count == 2  # own + inlined
    assert by_key[(0, 2)].inlined_instruction_count == 1
    assert by_key[(0, 2)].mca_latency == 4
    assert by_key[(0, 2)].badge == "[2 insns · 4B · 4c · +1 inl]"
    assert by_key[(1, 10)].instruction_count == 1
    assert by_key[(1, 20)].heat == "hot"
    assert by_key[(0, 1)].heat == "cool"

    # Explicit byte_counts override text inference.
    override = aggregate_asm_lines(lines, files=("main.cpp", "helper.h"), byte_counts={2: 12})
    assert override.total_bytes == 12


def test_real_mca_fixture_join() -> None:
    mca_raw = (FIXTURES / "llvm_mca" / "math_cpp_O2.mca.txt").read_text(encoding="utf-8")
    metrics = parse_llvm_mca_metrics(mca_raw)
    assert metrics
    lines = tuple(
        AsmLine(m.asm_line, m.instruction, "instruction", 0, (i % 3) + 1)
        for i, m in enumerate(metrics)
    )
    report = aggregate_asm_lines(lines, files=("math.cpp",), mca_metrics=metrics)
    assert report.has_mca and report.total_mca_latency > 0


def test_bucket_edge_cases_and_formatters() -> None:
    assert _bucket_heat([]) == []
    assert _bucket_heat([3.0, 3.0]) == ["cool", "cool"]
    assert _bucket_heat([1.0, 2.0, 3.0, 10.0]) == ["cool", "warm", "warm", "hot"]

    err_report = compute_source_cost(
        CompilationResult.failure(compiler=_DUMMY_COMP, error_kind="compile_error")
    )
    assert not err_report.ok and err_report.error == "compile_error"
    assert "error: compile_error" in format_source_cost_text(err_report)
    assert "**Error:** compile_error" in format_source_cost_markdown(err_report)

    ok_lines = (
        AsmLine(1, "  nop", "instruction", 0, 1),
        AsmLine(2, "  nop", "instruction", 0, 2),
        AsmLine(3, "  nop", "instruction", 0, 2),
    )
    plain = aggregate_asm_lines(ok_lines, files=())
    txt = format_source_cost_text(plain)
    assert "total: 3 insns" in txt and "line 2" in txt
    md = format_source_cost_markdown(plain)
    assert "| File | Line | Heat | Insns | Inlined |" in md and "file#0" in md

    rich = aggregate_asm_lines(
        ok_lines,
        files=("a.c",),
        byte_counts={1: 1, 2: 2, 3: 3},
        mca_metrics=(McaInstructionMetric(2, 1, 4, 1.0, "nop", "warm"),),
    )
    assert "B" in format_source_cost_text(rich) and "c" in format_source_cost_text(rich)
    rich_md = format_source_cost_markdown(rich)
    assert "| Bytes | Cycles |" in rich_md


def test_elided_lines_real_fixtures_c_cpp_rust_python() -> None:
    # C fixture (-O0): brace-only line 5 and blank line 8 between functions stay excluded;
    # .LBB0_2 / .LBB0_3 local labels must not split `add`.
    c_src = (FIXTURES / "sources" / "math_c.c").read_text(encoding="utf-8")
    c_asm = (FIXTURES / "linux_elf_x86_64" / "math_c_dwarf4_O0.s").read_text(encoding="utf-8")
    c_parsed = parse_gas_assembly(c_asm, source_path="math_c.c")
    c_report = aggregate_asm_lines(c_parsed.lines, files=c_parsed.files, source_text=c_src)
    assert c_report.elided_lines == ()
    assert c_report.to_dict()["elided_lines"] == []

    # C++ fixture (-O2 ELF): lines 9 and 11 are folded/if-converted into branchless
    # `cmovg` (attributed to line 8), not deleted; brace line 10 and lines outside
    # function bounds remain excluded.
    cpp_src = (FIXTURES / "sources" / "math_cpp.cpp").read_text(encoding="utf-8")
    cpp_asm = (FIXTURES / "linux_elf_x86_64" / "math_cpp_dwarf4_O2.s").read_text(encoding="utf-8")
    cpp_parsed = parse_gas_assembly(cpp_asm, source_path="math_cpp.cpp")
    cpp_report = aggregate_asm_lines(cpp_parsed.lines, files=cpp_parsed.files, source_text=cpp_src)
    assert cpp_report.elided_lines == (9, 11)

    # C++ MSVC COFF/CodeView fixture: quoted MSVC labels split square (1 line) and compute
    # (lines 9 and 11 are likewise folded into `cmovg` on line 8).
    msvc_asm = (FIXTURES / "windows_msvc_clang" / "math_cpp_O2.s").read_text(encoding="utf-8")
    msvc_parsed = parse_gas_assembly(msvc_asm, source_path="math_cpp.cpp")
    msvc_report = aggregate_asm_lines(
        msvc_parsed.lines, files=msvc_parsed.files, source_text=cpp_src
    )
    assert msvc_report.elided_lines == (9, 11)

    # Inlined header fixture: non-primary file_id=1 and single-line primary leave ().
    inc_src = (FIXTURES / "sources" / "with_include.cpp").read_text(encoding="utf-8")
    inc_asm = (FIXTURES / "linux_elf_x86_64" / "with_include_dwarf5_O2.s").read_text(
        encoding="utf-8"
    )
    inc_parsed = parse_gas_assembly(inc_asm, source_path="with_include.cpp")
    assert (
        aggregate_asm_lines(
            inc_parsed.lines, files=inc_parsed.files, source_text=inc_src
        ).elided_lines
        == ()
    )
    assert (
        aggregate_asm_lines(
            inc_parsed.lines, files=inc_parsed.files, source_text=inc_src, file_id=1
        ).elided_lines
        == ()
    )

    # Rust fixture: single mapped primary line produces no elided lines.
    rs_asm = (FIXTURES / "rust" / "math_rs_O2.s").read_text(encoding="utf-8")
    rs_parsed = parse_gas_assembly(rs_asm, source_path="math.rs")
    rs_src = (
        "pub fn square(x: i32) -> i32 {\n    let _ = x * x;\n    let dead = 99;\n    x * x\n}\n"
    )
    rs_report = aggregate_asm_lines(rs_parsed.lines, files=rs_parsed.files, source_text=rs_src)
    assert rs_report.elided_lines == ()

    # Python fixture: blank lines and docstring stay excluded; Accumulator is outside bounds.
    py_src = (FIXTURES / "python" / "math_py.py").read_text(encoding="utf-8")
    py_dis = (FIXTURES / "python" / "math_py.pydis").read_text(encoding="utf-8")
    py_parsed = parse_python_bytecode(py_dis)
    py_report = aggregate_asm_lines(py_parsed.lines, files=py_parsed.files, source_text=py_src)
    assert py_report.elided_lines == ()


def test_elided_lines_c_cpp_exclusions_and_detection() -> None:
    source = "\n".join(
        [
            "int f(int a, int* ptr) {",  # 1 mapped
            "    // single line comment \\",  # 2 comment
            "    continued comment line",  # 3 comment continuation
            "    /* multi-line",  # 4 comment
            "       comment body",  # 5 comment
            "       end */",  # 6 comment
            "    /* end */ int dead_after_comment = 1;",  # 7 ELIDED
            "",  # 8 blank
            "    {",  # 9 brace
            "    }",  # 10 brace
            "    };",  # 11 punct
            "    });",  # 12 punct
            "    #include <stdint.h>",  # 13 preprocessor
            "    #define FOO(x) \\",  # 14 preprocessor
            "        ((x) + 1)",  # 15 preprocessor continuation
            "    #if 0",  # 16 preprocessor
            "    #endif",  # 17 preprocessor
            "    [[maybe_unused]]",  # 18 attribute
            "    typedef int my_int;",  # 19 decl
            "    using alias_t = int;",  # 20 decl
            "    namespace inner {",  # 21 decl
            "    template <typename T>",  # 22 decl
            "    struct S { int v; };",  # 23 decl
            "    enum class Kind { A, B };",  # 24 decl
            "    static_assert(sizeof(int) >= 4);",  # 25 decl
            "    extern int ext_val;",  # 26 decl
            "    void helper(int x);",  # 27 forward decl
            "    int uninit;",  # 28 uninit decl
            "    const int* uninit_ptr;",  # 29 uninit decl
            "    char buf[16];",  # 30 uninit decl
            "    int multi_a, multi_b;",  # 31 uninit decl
            "    public:",  # 32 label
            "    case 1:",  # 33 label
            "    default:",  # 34 label
            "    done:",  # 35 label
            "    else {",  # 36 brace header
            "    } else {",  # 37 brace header
            "    try {",  # 38 brace header
            "    } catch (const int& e) {",  # 39 brace header
            "    do {",  # 40 brace header
            '    const char* raw = R"tag(',  # 41 mapped (avoid flagging opening expr)
            "        raw string body",  # 42 inside raw string
            '    )tag";',  # 43 closing raw string + ;
            '    const char* cont = "hi \\',  # 44 mapped
            '    still string";',  # 45 continued string end + ;
            "    int sep = 1'000'000; // comment",  # 46 ELIDED
            "    int dead = a * 2;",  # 47 ELIDED
            "    if (0) { a = 99; }",  # 48 ELIDED
            "    } else if (0) {",  # 49 ELIDED
            "    struct S s = make();",  # 50 ELIDED
            "    a * a;",  # 51 ELIDED (binary mul, not ptr decl)
            "    delete ptr;",  # 52 ELIDED
            "    return -1;",  # 53 ELIDED
            "    return a + 1;",  # 54 mapped
            "}",  # 55
            "int between = 123;",  # 56 outside bounds!
            "int g(int x) {",  # 57 mapped
            "    return x;",  # 58 mapped
            "}",  # 59
        ]
    )
    asm = (
        AsmLine(1, "f:", "label"),
        AsmLine(2, "  mov eax, edi", "instruction", 0, 1),
        AsmLine(3, "  .LBB0_1:", "label"),
        AsmLine(4, "  nop", "instruction", 0, 41),
        AsmLine(5, "  nop", "instruction", 0, 44),
        AsmLine(6, "  mov eax, 1", "instruction", 0, 54),
        AsmLine(7, "  ret", "instruction", 0, 54),
        AsmLine(8, "g:", "label"),
        AsmLine(9, "  mov eax, edi", "instruction", 0, 57),
        AsmLine(10, "  ret", "instruction", 0, 58),
    )
    got = classify_elided_lines(asm, source, primary_file="demo.cpp")
    assert got == (7, 46, 47, 48, 49, 50, 51, 52, 53)

    # CRLF produces identical 1-based line numbers.
    assert classify_elided_lines(asm, source.replace("\n", "\r\n"), primary_file="demo.cpp") == got


def test_elided_lines_rust_nested_comments_attrs_and_decls() -> None:
    source = "\n".join(
        [
            "pub fn f<'a>(x: i32, _r: &'a str) -> i32 {",  # 1 mapped
            "    // single-line comment",  # 2 comment
            "    /* outer",  # 3 comment
            "       /* inner */",  # 4 nested comment
            "       let inside_comment = 1;",  # 5 still inside outer comment!
            "    */",  # 6 end outer comment
            "    #[allow(unused)]",  # 7 attr
            "    #[cfg(any(",  # 8 multi-line attr
            '        feature = "a[b",',  # 9 attr body with [ inside string
            "    ))]",  # 10 attr close
            "    #![allow(dead_code)]",  # 11 inner attr
            "    use std::fmt;",  # 12 decl
            "    type Num = i32;",  # 13 decl
            "    const K: i32 = 5;",  # 14 decl
            "    static S: i32 = 0;",  # 15 decl
            "    extern crate core;",  # 16 decl
            "    pub struct Foo;",  # 17 decl
            "    where",  # 18 where clause
            "    unsafe {",  # 19 brace header
            "    } else {",  # 20 brace header
            "    let uninit: i32;",  # 21 uninit let
            "    let mut uninit_mut;",  # 22 uninit let
            "    let slash = '/'; // char safe",  # 23 mapped (must not enter // or /*)
            '    let raw = r#"',  # 24 mapped
            "        raw body",  # 25 inside raw string
            '    "#;',  # 26 closing raw string + ;
            '    let ml = "hello',  # 27 mapped
            '    world";',  # 28 closing multi-line string + ;
            "    let dead = 42;",  # 29 ELIDED
            "    let unused = x + 1;",  # 30 ELIDED
            "    crate::dead_fn();",  # 31 ELIDED
            "    x * 2",  # 32 mapped
            "}",  # 33
        ]
    )
    asm = (
        AsmLine(1, "demo::f:", "label"),
        AsmLine(2, "  mov eax, edi", "instruction", 0, 1),
        AsmLine(3, "  LBB1_5:", "label"),
        AsmLine(4, "  nop", "instruction", 0, 23),
        AsmLine(5, "  nop", "instruction", 0, 24),
        AsmLine(6, "  nop", "instruction", 0, 27),
        AsmLine(7, "  lea eax, [rdi + rdi]", "instruction", 0, 32),
    )
    assert classify_elided_lines(asm, source, primary_file="lib.rs") == (29, 30, 31)


def test_elided_lines_python_docstrings_decls_and_live_dis() -> None:
    # Deterministic inline bytecode check covering docstrings, decorators, annotations, and dead code.
    source = "\n".join(
        [
            "def f(",  # 1 mapped
            "    x: int,",  # 2 multi-line param annotation
            ") -> int:",  # 3 multi-line signature end
            '    """Multi-line',  # 4 docstring
            '    escaped \\"\\"\\" body',  # 5 docstring
            '    end"""',  # 6 docstring
            "    r'''single-line docstring'''  # note",  # 7 docstring
            "    # comment",  # 8 comment
            "    @decorator",  # 9 decorator
            "    import os",  # 10 decl
            "    from math import sqrt",  # 11 decl
            "    class Inner:",  # 12 decl
            "    global G",  # 13 decl
            "    nonlocal N",  # 14 decl
            "    type Alias = int",  # 15 type alias decl
            "    if TYPE_CHECKING:",  # 16 type-checking guard
            "    pass",  # 17 pass
            "    ...",  # 18 ellipsis
            "    else:",  # 19 struct header
            "    try:",  # 20 struct header
            "    finally:",  # 21 struct header
            "    y: int",  # 22 bare annotation
            "    self.val: float",  # 23 bare attr annotation
            '    """doc"""; dead_after_doc = 1',  # 24 ELIDED
            "    tag = 'a#b'  # comment",  # 25 ELIDED
            "    t = type(x)",  # 26 ELIDED (type() call is NOT a type alias)
            "    dead = x * 2",  # 27 ELIDED
            "    return x + 1",  # 28 mapped
        ]
    )
    asm = (
        AsmLine(1, "f:", "label", 0, 1),
        AsmLine(2, "  RESUME 0", "instruction", 0, 1),
        AsmLine(3, "  RETURN_VALUE", "instruction", 0, 28),
    )
    assert classify_elided_lines(asm, source, primary_file="<stdin>", language="python") == (
        24,
        25,
        26,
        27,
    )

    # End-to-end with stdlib disassemble_python_to_text / parse_python_bytecode.
    live_src = (
        '"""Module doc."""\n'
        "\n"
        "def calc(x: int) -> int:\n"
        '    """Calc doc."""\n'
        "    # comment\n"
        "    pass\n"
        "    y: int\n"
        "    if False:\n"
        "        dead = x * 2\n"
        "    return x + 1\n"
    )
    parsed = parse_python_bytecode(disassemble_python_to_text(live_src, filename="calc.py"))
    report = aggregate_asm_lines(parsed.lines, files=parsed.files, source_text=live_src)
    assert report.elided_lines == (9,)


def test_elided_lines_bounds_inlining_defaults_and_generic() -> None:
    # Default source_text=None leaves elided_lines empty and exposes [] in to_dict().
    asm = (
        AsmLine(1, "foo:", "label"),
        AsmLine(2, "  mov eax, 1", "instruction", 0, 1),
        AsmLine(
            3, "  add eax, 2", "instruction", 1, 50
        ),  # inlined from header (ignored for bounds)
        AsmLine(4, "  $LN3@foo:", "label"),
        AsmLine(5, "  ret", "instruction", 0, 4),
        AsmLine(6, "bar:", "label"),
        AsmLine(7, "  ret", "instruction", 0, 10),  # single mapped line
    )
    no_src = aggregate_asm_lines(asm, files=("main.go", "helper.go"))
    assert no_src.elided_lines == ()
    assert no_src.to_dict()["elided_lines"] == []

    src = "\n".join(
        [
            "func foo() int {",  # 1 mapped
            "    // comment",  # 2 comment
            "    dead := 99",  # 3 ELIDED (generic fallback)
            "    return 1",  # 4 mapped
            "}",  # 5
            "deadOutside := 1",  # 6 outside bounds
            "",  # 7
            "",  # 8
            "",  # 9
            "func bar() int {",  # 10 mapped (single line)
            "    deadSingle := 2",  # 11 outside multi-line bounds
            "}",  # 12
        ]
    )
    res = CompilationResult(
        ok=True, compiler=_DUMMY_COMP, files=("main.go", "helper.go"), lines=asm
    )
    assert compute_source_cost(res, source_text=src).elided_lines == (3,)
    assert compute_source_cost(res, source_text=src, file_id=0).elided_lines == (3,)
    assert compute_source_cost(res, source_text=src, file_id=1).elided_lines == ()
    assert classify_elided_lines(asm, "") == ()
    assert (
        compute_source_cost(
            CompilationResult.failure(compiler=_DUMMY_COMP, error_kind="compile_error"),
            source_text=src,
        ).elided_lines
        == ()
    )
    # Language override takes precedence over unknown filename.
    assert classify_elided_lines(
        (
            AsmLine(1, "f:", "label"),
            AsmLine(2, "  nop", "instruction", 0, 1),
            AsmLine(3, "  ret", "instruction", 0, 4),
        ),
        "def f():\n    x: int\n    dead = 1\n    return 0\n",
        primary_file="<stdin>",
        language="python",
    ) == (3,)
    # Non-primary instructions do not leave primary callsite marked elided.
    assert (
        classify_elided_lines(
            (
                AsmLine(1, "f:", "label"),
                AsmLine(2, "  nop", "instruction", 0, 1),
                AsmLine(3, "  nop", "instruction", 0, 2),
                AsmLine(4, "  nop", "instruction", 1, 99),
                AsmLine(5, "  ret", "instruction", 0, 3),
            ),
            "int f() {\n    call_inlined();\n    return 0;\n}\n",
            primary_file="f.c",
        )
        == ()
    )


def test_elided_lines_round1_cpp_rust_python_edges() -> None:
    # C++ attributes, constexpr/consteval/constinit, spaced ptr/ref, scoped case labels, typed params.
    cpp_src = "\n".join(
        [
            "int f(",  # 1 mapped
            "    int a,",  # 2 typed param
            "    const int & b,",  # 3 typed ref param
            ") {",  # 4 brace
            "    [[maybe_unused]] int x;",  # 5 attr + uninit decl
            "    [[nodiscard]] int helper(int v);",  # 6 attr + forward decl
            "    [[fallthrough]];",  # 7 attr + semicolon
            "    [[maybe_unused]] static constexpr int N = 16;",  # 8 attr + constexpr decl
            "    constexpr int K = 32;",  # 9 constexpr decl
            "    consteval int ce(int v);",  # 10 consteval decl
            "    constinit int ci = 0;",  # 11 constinit decl
            "    int * p;",  # 12 spaced ptr uninit decl
            "    const char * name;",  # 13 spaced const ptr uninit decl
            "    int & r;",  # 14 spaced ref uninit decl
            "    void * ptr_helper(int v);",  # 15 spaced ptr forward decl
            "    case ns::Kind::A:",  # 16 scoped case label
            '    const wchar_t* w = LR"d(',  # 17 mapped (valid L raw-string prefix)
            "        raw body",  # 18 inside raw string
            '    )d";',  # 19 closing raw string + ;
            '    auto fake = fooLR"(x)";',  # 20 ELIDED (not a raw string prefix)
            "    [[maybe_unused]] int dead_attr = a * 2;",  # 21 ELIDED
            "    a * a;",  # 22 ELIDED (binary mul, not ptr decl)
            "    int dead = a * 2;",  # 23 ELIDED
            "    return a + 1;",  # 24 mapped
            "}",  # 25
        ]
    )
    cpp_asm = (
        AsmLine(1, "f:", "label"),
        AsmLine(2, "  nop", "instruction", 0, 1),
        AsmLine(3, "  nop", "instruction", 0, 17),
        AsmLine(4, "  ret", "instruction", 0, 24),
    )
    assert classify_elided_lines(cpp_asm, cpp_src, primary_file="demo.cpp") == (20, 21, 22, 23)

    # Rust raw string inside attribute (no depth leak), multi-line fn + where clause.
    rust_src = "\n".join(
        [
            '#[doc = r#"\\"["#]',  # 1 mapped (must NOT leak rust_attr_depth)
            "pub fn g<T>(",  # 2 multi-line fn start
            "    x: T,",  # 3 param
            "    y: i32,",  # 4 param
            ") -> i32",  # 5 return type
            "where",  # 6 where keyword
            "    T: Copy + Ord,",  # 7 where predicate
            "{",  # 8 opens body
            "    let dead = 42;",  # 9 ELIDED
            "    y",  # 10 mapped
            "}",  # 11
        ]
    )
    rust_asm = (
        AsmLine(1, "g:", "label"),
        AsmLine(2, "  nop", "instruction", 0, 1),
        AsmLine(3, "  ret", "instruction", 0, 10),
    )
    assert classify_elided_lines(rust_asm, rust_src, primary_file="lib.rs") == (9,)

    # Python multi-line def signature + return generic + compound control-flow statements.
    py_src = "\n".join(
        [
            "def h(",  # 1 mapped
            "    self,",  # 2 unannotated param
            "    x,",  # 3 unannotated param
            "    *args,",  # 4 varargs param
            "    y: int = 0,",  # 5 defaulted annotated param
            "    items: list[",  # 6 nested generic param
            "        int,",  # 7 nested generic inner
            "    ],",  # 8 nested generic close
            ") -> tuple[",  # 9 multi-line return generic
            "    int,",  # 10 return generic inner
            "    str,",  # 11 return generic inner
            "]:",  # 12 closes signature
            "    dead = 1",  # 13 ELIDED
            "    else: return 1",  # 14 ELIDED (must NOT match bare annotation)
            "    try: foo()",  # 15 ELIDED
            "    finally: bar()",  # 16 ELIDED
            "    return (y, '')",  # 17 mapped
        ]
    )
    py_asm = (
        AsmLine(1, "h:", "label", 0, 1),
        AsmLine(2, "  RESUME 0", "instruction", 0, 1),
        AsmLine(3, "  RETURN_VALUE", "instruction", 0, 17),
    )
    assert classify_elided_lines(py_asm, py_src, primary_file="m.py") == (13, 14, 15, 16)


def test_elided_lines_local_labels_and_language_ids() -> None:
    # PTX/AMDGPU/GAS/Mach-O local labels do NOT split a function; List:/BBHelper: DO split.
    asm = (
        AsmLine(1, "kernel:", "label"),
        AsmLine(2, "  mov r0, r1", "instruction", 0, 1),
        AsmLine(3, "BB0_1:", "label"),
        AsmLine(4, "$L__BB0_2:", "label"),
        AsmLine(5, "LC0:", "label"),
        AsmLine(6, "LCPI0_1:", "label"),
        AsmLine(7, "LPI0_1:", "label"),
        AsmLine(8, "Lset0:", "label"),
        AsmLine(9, "L0_0_set_3:", "label"),
        AsmLine(10, "  ret", "instruction", 0, 3),
        AsmLine(11, "List:", "label"),
        AsmLine(12, "  ret", "instruction", 0, 5),
        AsmLine(13, "BBHelper:", "label"),
        AsmLine(14, "  ret", "instruction", 0, 7),
    )
    src = "\n".join(
        [
            "int kernel() {",  # 1 mapped
            "    int dead_in_kernel = 1;",  # 2 ELIDED
            "    return 0;",  # 3 mapped
            "}",  # 4 outside bounds (List starts at 5)
            "int List() {",  # 5 mapped
            "    int between_list_bb = 2;",  # 6 outside bounds (List and BBHelper are 1-line each)
            "    return 0;",  # 7 mapped
        ]
    )
    assert classify_elided_lines(asm, src, primary_file="<stdin>", language="cuda-cpp") == (2,)

    # Newly added VS Code raw IDs and Emacs modes map to the right language families.
    py_cases = ("python-ts-mode",)
    rs_cases = ("rust-ts-mode", "rustic-mode")
    c_cases = (
        "objective-c",
        "objective-cpp",
        "cuda-cpp",
        "cuda-ptx",
        "cuda-sass",
        "nvcc",
        "hipcc",
        "objc-mode",
        "cuda-mode",
    )
    simple_asm = (
        AsmLine(1, "f:", "label"),
        AsmLine(2, "  nop", "instruction", 0, 1),
        AsmLine(3, "  ret", "instruction", 0, 4),
    )
    for lang in py_cases:
        assert classify_elided_lines(
            simple_asm,
            "def f():\n    x: int\n    dead = 1\n    return 0\n",
            language=lang,
        ) == (3,)
    for lang in rs_cases:
        assert classify_elided_lines(
            simple_asm,
            "fn f() {\n    let x: i32;\n    let dead = 1;\n    0\n}\n",
            language=lang,
        ) == (3,)
    for lang in c_cases:
        assert classify_elided_lines(
            simple_asm,
            "int f() {\n    constexpr int N = 4;\n    int dead = 1;\n    return 0;\n}\n",
            language=lang,
        ) == (3,)


def test_elided_lines_linear_scaling_regressions() -> None:
    import time

    from vice_core.source_cost import _scan_python_line, _ScanState

    # 1. Previously O(n^2) Python line with 20k repeated triple-quote pairs.
    tricky = "a" + '""""""' * 20_000
    t0 = time.monotonic()
    _scan_python_line(tricky, _ScanState())
    assert time.monotonic() - t0 < 2.0

    # 2. Previously O(L * B) bounds scan with 5,000 functions x 20,000 source lines.
    asm_lines: list[AsmLine] = []
    src_lines: list[str] = []
    for i in range(5_000):
        base = i * 4 + 1
        asm_lines.append(AsmLine(i * 3 + 1, f"f{i}:", "label"))
        asm_lines.append(AsmLine(i * 3 + 2, "  nop", "instruction", 0, base))
        asm_lines.append(AsmLine(i * 3 + 3, "  ret", "instruction", 0, base + 2))
        src_lines.extend(
            [
                f"int f{i}() {{",
                "    int dead = 1;",
                "    return 0;",
                "}",
            ]
        )
    t1 = time.monotonic()
    got = classify_elided_lines(asm_lines, "\n".join(src_lines), primary_file="big.c")
    assert time.monotonic() - t1 < 5.0
    assert len(got) == 5_000
    assert got[0] == 2 and got[-1] == 5_000 * 4 - 2


def test_elided_lines_m18_polish_edges() -> None:
    # M-39: `;` inside Rust array type `[u8; 16]` must not end signature before `where` predicates.
    rust_src = "\n".join(
        [
            "fn foo<T>(",  # 1 mapped
            "    buf: [u8; 16],",  # 2 sig with array `;`
            ") -> [u8; 16]",  # 3 sig return array `;`
            "where",  # 4 where keyword (excluded)
            "    T: Copy,",  # 5 where predicate (excluded)
            "{",  # 6 opening brace
            "    let dead = buf[0];",  # 7 ELIDED
            "    buf",  # 8 mapped
            "}",  # 9
        ]
    )
    rust_asm = (
        AsmLine(1, "foo:", "label"),
        AsmLine(2, "  nop", "instruction", 0, 1),
        AsmLine(3, "  ret", "instruction", 0, 8),
    )
    assert classify_elided_lines(rust_asm, rust_src, primary_file="lib.rs") == (7,)

    # M-44: `x: int; foo()` is not a bare Python type annotation.
    py_src = "\n".join(
        [
            "def f():",  # 1 mapped
            "    x: int; foo()",  # 2 ELIDED (has trailing statement)
            "    y: int",  # 3 bare annotation (excluded)
            "    return 0",  # 4 mapped
        ]
    )
    py_asm = (
        AsmLine(1, "f:", "label"),
        AsmLine(2, "  nop", "instruction", 0, 1),
        AsmLine(3, "  ret", "instruction", 0, 4),
    )
    assert classify_elided_lines(py_asm, py_src, primary_file="a.py") == (2,)

    # M-45: C++ attributes before brace headers (e.g. `[[unlikely]] else {`) are excluded.
    cpp_src = "\n".join(
        [
            "int f(int c) {",  # 1 mapped
            "    if (c)",  # 2 mapped
            "        return 1;",  # 3 mapped
            "    [[unlikely]] else {",  # 4 attr + brace header (excluded)
            "        int dead = 2;",  # 5 ELIDED
            "        return 0;",  # 6 mapped
            "    }",  # 7
            "}",  # 8
        ]
    )
    cpp_asm = (
        AsmLine(1, "f:", "label"),
        AsmLine(2, "  nop", "instruction", 0, 1),
        AsmLine(3, "  nop", "instruction", 0, 2),
        AsmLine(4, "  nop", "instruction", 0, 3),
        AsmLine(5, "  ret", "instruction", 0, 6),
    )
    assert classify_elided_lines(cpp_asm, cpp_src, primary_file="a.cpp") == (5,)
