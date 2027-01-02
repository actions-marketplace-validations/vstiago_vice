"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  MAX_PERSISTED_PANES,
  SESSION_STATE_STORAGE_KEY,
  composeEolBadges,
  findRegisterOrSsaSpans,
  formatStatusBarSummary,
  inferEnclosingFunctionBounds,
  migrateMapKey,
  parsePersistedPanes,
  recordUntitledHandoff,
  remapRenamedUri,
  resolveCompareViewColumns,
  shouldSuspendSourceSyncFill,
  takeMatchingUntitledHandoff,
} = require("../dist/protocol");

const DECORATIONS_TS = path.resolve(__dirname, "..", "src", "decorations.ts");

test("composeEolBadges merges heat and remarks cleanly with priority ordering", () => {
  const heat = [
    { line: 2, heat: "cool", badge: "[1 insn · 4B]", hover: "vice source cost (cool): 1 insn, 4 bytes" },
    { line: 5, heat: "hot", badge: "[12 insns · 9c]", hover: "vice source cost (hot): 12 insns, 9 cycles" },
    { line: -1, heat: "warm", badge: "[ignored]", hover: "bad line" },
  ];
  const remarks = [
    {
      line: 5,
      kind: "missed",
      label: "[missed] loop-vectorize: loop not vectorized",
      hover: ["[missed] loop-vectorize: loop not vectorized (in sum)"],
      count: 1,
    },
    {
      line: 5,
      kind: "passed",
      label: "[passed] inline: inlined helper",
      hover: ["[passed] inline: inlined helper"],
      count: 1,
    },
    {
      line: 8,
      kind: "analysis",
      label: "[analysis] regalloc: 2 spills",
      hover: ["[analysis] regalloc: 2 spills"],
      count: 1,
    },
    {
      line: 10,
      kind: "passed",
      label: "[passed] unroll: unrolled loop",
      hover: ["[passed] unroll: unrolled loop"],
      count: 1,
    },
  ];

  const composed = composeEolBadges(heat, remarks);
  assert.equal(composed.length, 4);

  // Heat-only -> neutral
  assert.deepEqual(composed[0], {
    line: 2,
    kind: "neutral",
    text: "[1 insn · 4B]",
    hover: ["vice source cost (cool): 1 insn, 4 bytes"],
  });

  // Heat + missed + passed -> missed wins over passed and neutral; all parts joined with " · "
  assert.equal(composed[1].line, 5);
  assert.equal(composed[1].kind, "missed");
  assert.equal(
    composed[1].text,
    "[12 insns · 9c] · [missed] loop-vectorize: loop not vectorized · [passed] inline: inlined helper",
  );
  assert.equal(composed[1].hover.length, 3);
  assert.ok(composed[1].hover[0].includes("12 insns"));
  assert.ok(composed[1].hover[1].includes("loop not vectorized"));
  assert.ok(composed[1].hover[2].includes("inlined helper"));

  // Remark-only analysis & passed
  assert.equal(composed[2].line, 8);
  assert.equal(composed[2].kind, "analysis");
  assert.equal(composed[2].text, "[analysis] regalloc: 2 spills");

  assert.equal(composed[3].line, 10);
  assert.equal(composed[3].kind, "passed");
  assert.equal(composed[3].text, "[passed] unroll: unrolled loop");

  // Passed outranks analysis on the same line
  const rankCheck = composeEolBadges(
    [],
    [
      { line: 1, kind: "analysis", label: "a", hover: ["a"], count: 1 },
      { line: 1, kind: "passed", label: "p", hover: ["p"], count: 1 },
    ],
  );
  assert.equal(rankCheck[0].kind, "passed");
  assert.equal(rankCheck[0].text, "a · p");
});

test("Heat-vs-Sync mutual exclusion suspends source sync fill and shows status bar indicator", () => {
  assert.equal(shouldSuspendSourceSyncFill(true, 3), true);
  assert.equal(shouldSuspendSourceSyncFill(true, 0), false);
  assert.equal(shouldSuspendSourceSyncFill(false, 5), false);

  assert.deepEqual(
    formatStatusBarSummary({ compilerId: "clang", extraArgs: ["-O2"], heatActive: true }),
    {
      text: "$(chip) clang · -O2 · $(flame) heat",
      isWarning: false,
      isError: false,
    },
  );
  assert.deepEqual(
    formatStatusBarSummary({
      compilerId: "clang",
      extraArgs: ["-O2"],
      heatActive: true,
      isStale: true,
    }),
    {
      text: "$(warning) clang · -O2 · $(flame) heat (stale)",
      isWarning: true,
      isError: false,
    },
  );
  assert.deepEqual(
    formatStatusBarSummary({
      compilerId: "clang",
      extraArgs: ["-O2"],
      heatActive: true,
      isFailed: true,
    }),
    {
      text: "$(error) clang failed",
      isWarning: false,
      isError: true,
    },
  );

  // Confirm heatTypes no longer attaches colliding `after` decorations directly.
  const decSrc = fs.readFileSync(DECORATIONS_TS, "utf8");
  const heatBlockStart = decSrc.indexOf("const heatType =");
  const heatBlockEnd = decSrc.indexOf("this.heatTypes =", heatBlockStart);
  assert.ok(heatBlockStart !== -1 && heatBlockEnd > heatBlockStart);
  const heatBlock = decSrc.slice(heatBlockStart, heatBlockEnd);
  assert.equal(heatBlock.includes("after:"), false, "heatTypes must not attach colliding after text");
  assert.ok(decSrc.includes("applyEolBadges("), "decorations.ts must expose unified applyEolBadges");
  assert.ok(decSrc.includes("syncBorderTypes"), "decorations.ts must demote sync to subtle left borders");
});

test("findRegisterOrSsaSpans scopes highlights strictly to enclosing function bounds", () => {
  const asm = [
    "func_a:", // 0
    "  mov rax, rdi", // 1
    ".LBB0_1:", // 2 (local)
    "  add eax, 1", // 3
    "LBB0_2:", // 4 (local)
    "$L1:", // 5 (local)
    "BB0_3:", // 6 (local)
    "1:", // 7 (numeric local)
    "LC0:", // 8 (local)
    "LPI0_0:", // 9 (local)
    "Lset0:", // 10 (local)
    "  xor rax, rax", // 11
    "  ret", // 12
    "func_b:", // 13
    "  mov eax, 42", // 14
    "  ret", // 15
  ];

  // Cursor on `eax` in line 3 inside func_a
  const bounds = inferEnclosingFunctionBounds(asm, 3);
  assert.deepEqual(bounds, { startLine0: 0, endLine0: 12 });

  const spansA = findRegisterOrSsaSpans(asm, 3, 7);
  assert.deepEqual(
    spansA.map((s) => s.line),
    [1, 3, 11, 11],
  );

  // Cursor on `eax` inside func_b only highlights func_b
  const spansB = findRegisterOrSsaSpans(asm, 14, 7);
  assert.deepEqual(
    spansB.map((s) => s.line),
    [14],
  );

  // Explicit functionBounds override works
  const custom = findRegisterOrSsaSpans(asm, 3, 7, { startLine0: 3, endLine0: 3 });
  assert.deepEqual(
    custom.map((s) => s.line),
    [3],
  );

  // Objdump header & LLVM IR define/closing brace boundaries
  const objdump = [
    "0000000000000000 <alpha>:",
    "  0: mov eax, edi",
    "0000000000000010 <beta>:",
    "  10: mov eax, esi",
  ];
  assert.deepEqual(inferEnclosingFunctionBounds(objdump, 1), { startLine0: 0, endLine0: 1 });
  assert.deepEqual(inferEnclosingFunctionBounds(objdump, 3), { startLine0: 2, endLine0: 3 });

  const ir = [
    "define i32 @f(i32 %0) {",
    "  %1 = add i32 %0, 1",
    "  ret i32 %1",
    "}",
    "define i32 @g(i32 %0) {",
    "  ret i32 %0",
    "}",
  ];
  const irSpans = findRegisterOrSsaSpans(ir, 0, 19);
  assert.deepEqual(
    irSpans.map((s) => s.line),
    [0, 1],
  );
});

test("findRegisterOrSsaSpans supports RISC-V ABI aliases, ARM64 separation, and x86 sp", () => {
  const rv = [
    "rv_fn:",
    "  addi sp, sp, -16",
    "  sd ra, 8(x2)",
    "  sd s0, 0(sp)",
    "  mv fp, x8",
    "  add a0, x10, zero",
    "  mv x1, x0",
    "  fadd.s fa0, f10, f0",
    "  mov w0, x0", // Should NOT match in RISC-V mode
  ];

  // a0 <-> x10
  assert.deepEqual(
    findRegisterOrSsaSpans(rv, 5, 6, undefined, "riscv-64").map((s) => [s.line, s.start, s.end]),
    [
      [5, 6, 8],
      [5, 10, 13],
    ],
  );
  // s0 <-> fp <-> x8
  assert.deepEqual(
    findRegisterOrSsaSpans(rv, 3, 5, undefined, "rv64gc").map((s) => s.line),
    [3, 4, 4],
  );
  // zero <-> x0 (does NOT match w0!)
  assert.deepEqual(
    findRegisterOrSsaSpans(rv, 5, 16, undefined, "riscv64").map((s) => s.line),
    [5, 6, 8],
  );
  // ra <-> x1
  assert.deepEqual(
    findRegisterOrSsaSpans(rv, 2, 5, undefined, "riscv").map((s) => s.line),
    [2, 6],
  );
  // sp <-> x2
  assert.deepEqual(
    findRegisterOrSsaSpans(rv, 1, 7, undefined, "riscv").map((s) => s.line),
    [1, 1, 2, 3],
  );
  // float fa0 <-> f10
  assert.deepEqual(
    findRegisterOrSsaSpans(rv, 7, 9, undefined, "riscv").map((s) => s.line),
    [7, 7],
  );

  // ARM64: x0 <-> w0, does NOT match zero
  const arm = ["arm_fn:", "  mov x0, w0", "  mov x1, zero"];
  assert.deepEqual(
    findRegisterOrSsaSpans(arm, 1, 6, undefined, "aarch64-linux-gnu").map((s) => s.line),
    [1, 1],
  );

  // x86: sp <-> rsp/esp/spl (both explicit x86 and auto fallback)
  const x86 = ["x86_fn:", "  sub rsp, 16", "  mov sp, 0", "  mov x2, 0"];
  assert.deepEqual(
    findRegisterOrSsaSpans(x86, 2, 6, undefined, "x86_64-pc-linux-gnu").map((s) => s.line),
    [1, 2],
  );
  assert.deepEqual(
    findRegisterOrSsaSpans(x86, 2, 6).map((s) => s.line),
    [1, 2],
  );
});

test("findRegisterOrSsaSpans supports AMDGPU VGPR/SGPR/AGPR and bracket ranges in linear time", () => {
  const amd = [
    "kernel:",
    "  global_load_dwordx4 v[0:3], v[4:5], off",
    "  v_add_f32 v2, v2, v12",
    "  s_load_dwordx4 s[4:7], s[0:1], 0x0",
    "  s_add_u32 s4, s4, 1",
    "  v_mfma_f32_4x4x1f32 a[0:3], v2, v3, a2",
  ];

  // Clicking `v2` matches `v[0:3]` and both `v2` tokens (not `v[4:5]`, not `v12`)
  const v2Spans = findRegisterOrSsaSpans(amd, 2, 12, undefined, "amdgcn-amd-amdhsa");
  assert.deepEqual(
    v2Spans.map((s) => amd[s.line].slice(s.start, s.end)),
    ["v[0:3]", "v2", "v2", "v2"],
  );

  // Clicking inside `v[0:3]` matches overlapping `v[0:3]`, `v2`, `v2`, `v2`, `v3`
  const vRangeSpans = findRegisterOrSsaSpans(amd, 1, 24, undefined, "amdgpu");
  assert.deepEqual(
    vRangeSpans.map((s) => amd[s.line].slice(s.start, s.end)),
    ["v[0:3]", "v2", "v2", "v2", "v3"],
  );

  // Clicking `v[0:3]` in auto mode also works
  const autoRangeSpans = findRegisterOrSsaSpans(amd, 1, 22);
  assert.equal(autoRangeSpans.length, 5);

  // SGPR `s4` matches `s[4:7]` and both `s4` tokens
  const s4Spans = findRegisterOrSsaSpans(amd, 4, 12, undefined, "amdgpu");
  assert.deepEqual(
    s4Spans.map((s) => amd[s.line].slice(s.start, s.end)),
    ["s[4:7]", "s4", "s4"],
  );

  // AGPR `a2` matches `a[0:3]` and `a2`
  const a2Spans = findRegisterOrSsaSpans(amd, 5, 39, undefined, "amdgpu");
  assert.deepEqual(
    a2Spans.map((s) => amd[s.line].slice(s.start, s.end)),
    ["a[0:3]", "a2"],
  );

  // Adversarial long line runs fast with zero backtracking
  const longLine = "  v_nop " + "v[0:3], ".repeat(5000) + "v1";
  const t0 = Date.now();
  const perfSpans = findRegisterOrSsaSpans([longLine], 0, 10, undefined, "amdgpu");
  const elapsedMs = Date.now() - t0;
  assert.equal(perfSpans.length, 5001);
  assert.ok(elapsedMs < 200, `expected linear scan <200ms, got ${elapsedMs}ms`);
});

test("resolveCompareViewColumns computes deterministic clamped adjacent columns", () => {
  assert.deepEqual(resolveCompareViewColumns(undefined), { mirror: 2, left: 2, right: 3 });
  assert.deepEqual(resolveCompareViewColumns(0), { mirror: 2, left: 2, right: 3 });
  assert.deepEqual(resolveCompareViewColumns(-3), { mirror: 2, left: 2, right: 3 });
  assert.deepEqual(resolveCompareViewColumns(Number.NaN), { mirror: 2, left: 2, right: 3 });
  assert.deepEqual(resolveCompareViewColumns(1), { mirror: 2, left: 2, right: 3 });
  assert.deepEqual(resolveCompareViewColumns(2), { mirror: 3, left: 3, right: 4 });
  assert.deepEqual(resolveCompareViewColumns(7), { mirror: 8, left: 8, right: 9 });
  assert.deepEqual(resolveCompareViewColumns(8), { mirror: 9, left: 9, right: 9 });
  assert.deepEqual(resolveCompareViewColumns(9), { mirror: 9, left: 9, right: 9 });
  assert.deepEqual(resolveCompareViewColumns(12), { mirror: 9, left: 9, right: 9 });
});

test("rename migration, untitled handoff, and persisted pane validation behave safely", () => {
  // migrateMapKey
  const m = new Map([["old", { id: 1 }]]);
  assert.equal(migrateMapKey(m, "missing", "new"), false);
  assert.equal(migrateMapKey(m, "old", "old"), false);
  assert.equal(migrateMapKey(m, "old", "new"), true);
  assert.equal(m.has("old"), false);
  assert.deepEqual(m.get("new"), { id: 1 });

  // remapRenamedUri
  assert.equal(remapRenamedUri("file:///repo/a.cpp", "file:///repo/a.cpp", "file:///repo/b.cpp"), "file:///repo/b.cpp");
  assert.equal(remapRenamedUri("file:///repo/src/a.cpp", "file:///repo/src", "file:///repo/core"), "file:///repo/core/a.cpp");
  assert.equal(remapRenamedUri("file:///repo/src2/a.cpp", "file:///repo/src", "file:///repo/core"), null);
  assert.equal(remapRenamedUri("file:///repo/a.cpp", "file:///repo/a.cpp", "file:///repo/a.cpp"), null);

  // untitled-to-saved handoff TTL & bounds
  let cache = [];
  cache = recordUntitledHandoff(
    cache,
    { oldUriStr: "untitled:Untitled-1", text: "int f(){return 1;}", languageId: "cpp", createdAtMs: 1000, payload: "p1" },
    1000,
    2,
    5000,
  );
  cache = recordUntitledHandoff(
    cache,
    { oldUriStr: "untitled:Untitled-2", text: "int g(){return 2;}", languageId: "cpp", createdAtMs: 2000, payload: "p2" },
    2000,
    2,
    5000,
  );
  // Third entry evicts oldest when maxEntries=2
  cache = recordUntitledHandoff(
    cache,
    { oldUriStr: "untitled:Untitled-3", text: "int f(){return 1;}", languageId: "cpp", createdAtMs: 3000, payload: "p3" },
    3000,
    2,
    5000,
  );
  assert.equal(cache.length, 2);

  // Wrong languageId does not match
  const mismatch = takeMatchingUntitledHandoff(cache, "int f(){return 1;}", "c", 4000, 5000);
  assert.equal(mismatch.matched, null);
  assert.equal(mismatch.remaining.length, 2);

  // Matching text + languageId consumes newest entry
  const hit = takeMatchingUntitledHandoff(cache, "int f(){return 1;}", "cpp", 4000, 5000);
  assert.equal(hit.matched?.payload, "p3");
  assert.equal(hit.remaining.length, 1);

  // Expired entry is pruned and rejected
  const expired = takeMatchingUntitledHandoff(hit.remaining, "int g(){return 2;}", "cpp", 10_000, 5000);
  assert.equal(expired.matched, null);
  assert.equal(expired.remaining.length, 0);

  // parsePersistedPanes validation & cap
  assert.equal(SESSION_STATE_STORAGE_KEY, "vice.openPanes");
  assert.equal(MAX_PERSISTED_PANES, 16);
  const raw = [
    // valid
    {
      asmUriStr: "vice://output/vscode_pane_1/a.cpp.clang.s",
      sourceUriStr: "file:///workspace/a.cpp",
      compilerId: "clang",
      extraArgs: ["-O2", "-Wall"],
      languageId: "cpp",
    },
    // duplicate asmUriStr -> dropped
    {
      asmUriStr: "vice://output/vscode_pane_1/a.cpp.clang.s",
      sourceUriStr: "file:///workspace/dup.cpp",
      compilerId: "gcc",
      extraArgs: [],
    },
    // invalid source scheme -> dropped
    {
      asmUriStr: "vice://output/vscode_pane_2/x.s",
      sourceUriStr: "javascript:alert(1)",
      compilerId: "clang",
      extraArgs: [],
    },
    // invalid asm scheme -> dropped
    {
      asmUriStr: "file:///etc/passwd",
      sourceUriStr: "file:///workspace/a.cpp",
      compilerId: "clang",
      extraArgs: [],
    },
    // control char in compilerId -> dropped
    {
      asmUriStr: "vice://output/vscode_pane_3/b.s",
      sourceUriStr: "file:///workspace/b.cpp",
      compilerId: "clang\n--evil",
      extraArgs: [],
    },
    // valid untitled & vscode-remote
    {
      asmUriStr: "vice://output/vscode_pane_4/u.s",
      sourceUriStr: "untitled:Untitled-1",
      compilerId: "auto",
      extraArgs: ["-O1", "bad\x00arg"],
    },
    {
      asmUriStr: "vice://output/vscode_pane_5/r.s",
      sourceUriStr: "vscode-remote://ssh-remote+host/work/r.rs",
      compilerId: "rustc",
      extraArgs: [],
    },
    ...Array.from({ length: 20 }, (_, i) => ({
      asmUriStr: `vice://output/vscode_pane_${i + 10}/f${i}.s`,
      sourceUriStr: `file:///workspace/f${i}.c`,
      compilerId: "gcc",
      extraArgs: [],
    })),
  ];

  const parsed = parsePersistedPanes(raw);
  assert.equal(parsed.length, 16);
  assert.equal(parsed[0].compilerId, "clang");
  assert.deepEqual(parsed[1].extraArgs, ["-O1"]); // NUL arg stripped
  assert.equal(parsed[2].sourceUriStr, "vscode-remote://ssh-remote+host/work/r.rs");
});

test("multi-block LLVM IR, MLIR, Mach-O local labels, and objdump hex offsets preserve function bounds", () => {
  // Multi-block LLVM IR: column-0 basic-block labels must NOT split enclosing `define`.
  const llvmIr = [
    "define i32 @foo(i32 %x) {", // 0
    "entry:", // 1
    "  %c = icmp sgt i32 %x, 0", // 2
    "  br i1 %c, label %if.then, label %exit", // 3
    "if.then:", // 4
    "  %r = add i32 %x, 1", // 5
    "  br label %exit", // 6
    "exit:", // 7
    "  ret i32 %x", // 8
    "}", // 9
    "define i32 @bar(i32 %x) {", // 10
    "entry:", // 11
    "  ret i32 %x", // 12
    "}", // 13
  ];
  assert.deepEqual(inferEnclosingFunctionBounds(llvmIr, 5), { startLine0: 0, endLine0: 9 });
  assert.deepEqual(
    findRegisterOrSsaSpans(llvmIr, 2, 21).map((s) => s.line),
    [0, 2, 5, 8],
  );
  assert.deepEqual(inferEnclosingFunctionBounds(llvmIr, 12), { startLine0: 10, endLine0: 13 });

  // Multi-block MLIR: `^bb0:` / `^bb1:` must NOT split enclosing `func.func`.
  const mlir = [
    "func.func @add(%arg0: i32) -> i32 {", // 0
    "^bb0:", // 1
    "  cf.br ^bb1", // 2
    "^bb1:", // 3
    "  return %arg0 : i32", // 4
    "}", // 5
    "func.func @other(%arg0: i32) -> i32 {", // 6
    "  return %arg0 : i32", // 7
    "}", // 8
  ];
  assert.deepEqual(inferEnclosingFunctionBounds(mlir, 4), { startLine0: 0, endLine0: 5 });
  assert.deepEqual(
    findRegisterOrSsaSpans(mlir, 4, 10).map((s) => s.line),
    [0, 4],
  );

  // Mach-O local labels (`Ltmp0:`, `Lfunc_begin0:`, `l_str:`, `lC0:`, `ltmp0:`).
  const macho = [
    "_my_func:", // 0
    "Lfunc_begin0:", // 1
    "  mov eax, edi", // 2
    "Ltmp0:", // 3
    "  add eax, 1", // 4
    "l_str:", // 5
    "lC0:", // 6
    "ltmp0:", // 7
    "  ret", // 8
    "_other:", // 9
    "  mov eax, 9", // 10
  ];
  assert.deepEqual(inferEnclosingFunctionBounds(macho, 4), { startLine0: 0, endLine0: 8 });
  assert.deepEqual(
    findRegisterOrSsaSpans(macho, 2, 7).map((s) => s.line),
    [2, 4],
  );

  // Unindented objdump hex offsets must NOT split function bounds.
  const objOffsets = [
    "0000000000000000 <alpha>:", // 0
    "0: 89 f8 mov eax, edi", // 1
    "1a4: mov eax, ebx", // 2
    "0000000000000010 <beta>:", // 3
    "10: mov eax, esi", // 4
  ];
  assert.deepEqual(inferEnclosingFunctionBounds(objOffsets, 2), { startLine0: 0, endLine0: 2 });
  assert.deepEqual(
    findRegisterOrSsaSpans(objOffsets, 2, 10).map((s) => s.line),
    [1, 2],
  );
  // Real hex-named function label `dead:` still acts as a boundary.
  const hexNameFn = ["dead:", "  mov eax, 1", "cafe:", "  mov eax, 2"];
  assert.deepEqual(inferEnclosingFunctionBounds(hexNameFn, 1), { startLine0: 0, endLine0: 1 });
  assert.deepEqual(inferEnclosingFunctionBounds(hexNameFn, 3), { startLine0: 2, endLine0: 3 });
});

test("remapRenamedUri normalizes Windows casing, %3A drive encoding, and separators", () => {
  assert.equal(remapRenamedUri("", "file:///a", "file:///b"), null);
  assert.equal(remapRenamedUri("file:///a", "", "file:///b"), null);
  assert.equal(remapRenamedUri("file:///a", "file:///a", ""), null);

  // Windows %3A vs :, drive letter casing, and destination casing preservation.
  assert.equal(
    remapRenamedUri(
      "file:///C%3A/Repo/src/Main.cpp",
      "file:///c:/repo/src",
      "file:///C:/Repo/core",
      "win32",
    ),
    "file:///C:/Repo/core/Main.cpp",
  );
  // Backslash separators
  assert.equal(
    remapRenamedUri(
      "C:\\Repo\\src\\sub\\file.cpp",
      "c:\\repo\\src",
      "C:\\Repo\\core",
      "win32",
    ),
    "C:/Repo/core/sub/file.cpp",
  );
  // Exact file rename case-insensitive
  assert.equal(
    remapRenamedUri(
      "file:///c%3A/Repo/Old.cpp",
      "file:///C:/repo/old.cpp",
      "file:///C:/Repo/New.cpp",
      "win32",
    ),
    "file:///C:/Repo/New.cpp",
  );
  // Segment boundary enforced on win32 (`src` must NOT match `src2`)
  assert.equal(
    remapRenamedUri(
      "file:///C:/Repo/src2/Main.cpp",
      "file:///c:/repo/src",
      "file:///C:/Repo/core",
      "win32",
    ),
    null,
  );
  // Case-only no-op on win32 returns null
  assert.equal(
    remapRenamedUri(
      "file:///c:/repo/a.cpp",
      "file:///C%3A/Repo/a.cpp",
      "file:///c:/repo/a.cpp",
      "win32",
    ),
    null,
  );
});

test("parsePersistedPanes rejects malformed types, prototype-polluted objects, oversized fields, and control chars", () => {
  assert.deepEqual(parsePersistedPanes(null), []);
  assert.deepEqual(parsePersistedPanes(undefined), []);
  assert.deepEqual(parsePersistedPanes({}), []);
  assert.deepEqual(parsePersistedPanes("not-an-array"), []);

  const inherited = Object.create({
    asmUriStr: "vice://output/vscode_pane_99/inh.s",
    sourceUriStr: "file:///workspace/inh.cpp",
    compilerId: "clang",
    extraArgs: ["-O2"],
    languageId: "cpp",
  });

  const manyArgs = Array.from({ length: 80 }, (_, i) => `-DARG_${i}=1`);
  const parsed = parsePersistedPanes([
    null,
    42,
    ["vice://output/vscode_pane_1/a.s", "file:///a.c", "clang"],
    inherited,
    // Oversized URIs (>2048)
    {
      asmUriStr: `vice://output/vscode_pane_2/${"a".repeat(2050)}.s`,
      sourceUriStr: "file:///workspace/a.c",
      compilerId: "clang",
    },
    {
      asmUriStr: "vice://output/vscode_pane_3/a.s",
      sourceUriStr: `file:///workspace/${"b".repeat(2050)}.c`,
      compilerId: "clang",
    },
    // Oversized compilerId (>128)
    {
      asmUriStr: "vice://output/vscode_pane_4/a.s",
      sourceUriStr: "file:///workspace/a.c",
      compilerId: "c".repeat(129),
    },
    // Control chars in extraArgs (\r, \n, ESC) and oversized args (>512 chars / >64 count)
    {
      asmUriStr: "vice://output/vscode_pane_5/ok.s",
      sourceUriStr: "file:///workspace/ok.c",
      compilerId: "clang",
      extraArgs: ["-O2", "bad\narg", "bad\rarg", "bad\x1barg", "x".repeat(513), ...manyArgs],
    },
  ]);

  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].asmUriStr, "vice://output/vscode_pane_5/ok.s");
  assert.equal(parsed[0].extraArgs.length, 64);
  assert.equal(parsed[0].extraArgs[0], "-O2");
  assert.equal(parsed[0].extraArgs[1], "-DARG_0=1");

  // composeEolBadges ignores prototype keys such as "toString" / "__proto__" via Object.hasOwn.
  const badges = composeEolBadges(
    [],
    [
      {
        line: 0,
        kind: "toString",
        label: "proto test",
        hover: ["proto hover"],
        count: 1,
      },
    ],
  );
  assert.equal(badges.length, 1);
  assert.equal(badges[0].kind, "neutral");
});

