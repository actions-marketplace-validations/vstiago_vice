"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  COMPARE_VS_O0_COMMAND,
  MAX_HOVER_PREVIEW_LINES,
  REVEAL_ASM_COMMAND,
  TRUSTED_HOVER_COMMANDS,
  buildCommandUri,
  buildFunctionCodeLensItems,
  buildSourceHoverContent,
  computeBasicBlockCount,
  escapeMarkdownFence,
  escapeMarkdownText,
  isNonExecutableSourceLine,
  validateCompareVsO0Args,
  validateRevealAsmArgs,
} = require("../dist/protocol");

const VSCODE_DIR = path.resolve(__dirname, "..");
const PROVIDERS_TS = path.join(VSCODE_DIR, "src", "providers.ts");
const PKG_PATH = path.join(VSCODE_DIR, "package.json");

function makeResult(overrides = {}) {
  return {
    schema_version: "1",
    ok: true,
    compiler: {
      id: "clang",
      executable: "clang",
      version: "18.0",
      target: "x86_64-unknown-linux-gnu",
      args: ["-O2"],
    },
    files: ["demo.cpp"],
    lines: [],
    mappings: {
      source_to_asm: {},
      asm_to_source: {},
    },
    diagnostics: [],
    raw_stderr: "",
    ...overrides,
  };
}

test("computeBasicBlockCount handles straight-line, x86 implicit entry, and LLVM explicit entry", () => {
  const straight = {
    name: "square",
    asm_start: 1,
    asm_end: 4,
    source_line: 3,
    source_line_kind: "first_insn",
    insn_count: 3,
    byte_count: 0,
    labels: {},
  };
  assert.equal(computeBasicBlockCount(straight), 0);

  const emptyFn = {
    name: "empty",
    asm_start: 1,
    asm_end: 2,
    source_line: 1,
    source_line_kind: "header",
    insn_count: 0,
    byte_count: 0,
    labels: { ".L0": { def_line: 2, ref_lines: [] } },
  };
  assert.equal(computeBasicBlockCount(emptyFn), 0);

  const x86Fn = {
    name: "branchy",
    asm_start: 1,
    asm_end: 10,
    source_line: 2,
    source_line_kind: "first_insn",
    insn_count: 7,
    byte_count: 20,
    labels: {
      ".LBB0_1": { def_line: 5, ref_lines: [3] },
      ".LBB0_2": { def_line: 8, ref_lines: [4, 7] },
      ".L_out_of_range": { def_line: 99, ref_lines: [] },
    },
  };
  assert.equal(computeBasicBlockCount(x86Fn), 3);

  const x86Result = makeResult({
    lines: [
      { asm_line: 1, text: "branchy:", kind: "label", source_file_id: null, source_line: null },
      { asm_line: 2, text: "  cmp edi, 0", kind: "instruction", source_file_id: 0, source_line: 2 },
      { asm_line: 3, text: "  je .LBB0_1", kind: "instruction", source_file_id: 0, source_line: 2 },
      { asm_line: 5, text: ".LBB0_1:", kind: "label", source_file_id: null, source_line: null },
    ],
  });
  assert.equal(computeBasicBlockCount(x86Fn, x86Result), 3);

  const llvmFn = {
    name: "llvm_branch",
    asm_start: 1,
    asm_end: 8,
    source_line: 2,
    source_line_kind: "first_insn",
    insn_count: 5,
    byte_count: 0,
    labels: {
      entry: { def_line: 2, ref_lines: [] },
      done: { def_line: 6, ref_lines: [4] },
      alias_done: { def_line: 6, ref_lines: [] },
    },
  };
  const llvmResult = makeResult({
    compiler: { id: "llvm-ir", executable: "clang", version: "18", target: "x86_64", args: [] },
    lines: [
      { asm_line: 1, text: "define i32 @llvm_branch() {", kind: "label", source_file_id: null, source_line: null },
      { asm_line: 2, text: "entry:", kind: "label", source_file_id: null, source_line: null },
      { asm_line: 3, text: "  %c = icmp eq i32 0, 0", kind: "instruction", source_file_id: 0, source_line: 2 },
      { asm_line: 6, text: "done:", kind: "label", source_file_id: null, source_line: null },
    ],
  });
  assert.equal(computeBasicBlockCount(llvmFn), 2);
  assert.equal(computeBasicBlockCount(llvmFn, llvmResult), 2);
});

test("buildFunctionCodeLensItems emits clickable function-header lenses only", () => {
  const asmUriStr = "vice://output/vscode_pane_1/demo.cpp.clang.s";
  const symbols = {
    ok: true,
    functions: [
      {
        name: "compute",
        asm_start: 10,
        asm_end: 25,
        source_line: 12,
        source_line_kind: "first_insn",
        insn_count: 12,
        byte_count: 42,
        labels: {
          ".LBB1_1": { def_line: 15, ref_lines: [12] },
          ".LBB1_2": { def_line: 20, ref_lines: [18] },
        },
      },
      {
        name: "square",
        asm_start: 1,
        asm_end: 4,
        source_line: 3,
        source_line_kind: "first_insn",
        insn_count: 1,
        byte_count: 4,
        labels: {},
      },
      {
        name: "no_source",
        asm_start: 30,
        asm_end: 35,
        source_line: null,
        source_line_kind: null,
        insn_count: 4,
        byte_count: 10,
        labels: {},
      },
      {
        name: "past_eof",
        asm_start: 40,
        asm_end: 45,
        source_line: 99,
        source_line_kind: "first_insn",
        insn_count: 4,
        byte_count: 10,
        labels: {},
      },
    ],
    labels: {},
  };

  const items = buildFunctionCodeLensItems(symbols, asmUriStr, 30);
  assert.equal(items.length, 2);
  assert.equal(items[0].sourceLine1, 3);
  assert.equal(items[0].title, "1 insn | Focus");
  assert.equal(items[0].command, REVEAL_ASM_COMMAND);
  assert.deepEqual(items[0].args, { asmUriStr, asmLine1: 1 });

  assert.equal(items[1].sourceLine1, 12);
  assert.equal(items[1].title, "12 insns · 3 BB | Focus");
  assert.equal(items[1].command, REVEAL_ASM_COMMAND);
  assert.deepEqual(items[1].args, { asmUriStr, asmLine1: 10 });

  assert.deepEqual(buildFunctionCodeLensItems({ ok: false, functions: [], labels: {} }, asmUriStr, 30), []);
  assert.deepEqual(buildFunctionCodeLensItems(null, asmUriStr, 30), []);
});

test("buildFunctionCodeLensItems disambiguates functions sharing a source line", () => {
  const asmUriStr = "vice://output/vscode_pane_1/tpl.cpp.clang.s";
  const symbols = {
    ok: true,
    functions: [
      {
        name: "identity<int>",
        asm_start: 1,
        asm_end: 3,
        source_line: 2,
        source_line_kind: "first_insn",
        insn_count: 2,
        byte_count: 0,
        labels: {},
      },
      {
        name: "very_long_template_instantiation_name<double>",
        asm_start: 4,
        asm_end: 6,
        source_line: 2,
        source_line_kind: "first_insn",
        insn_count: 2,
        byte_count: 0,
        labels: {},
      },
    ],
    labels: {},
  };

  const items = buildFunctionCodeLensItems(symbols, asmUriStr, 10);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "identity<int>: 2 insns | Focus");
  assert.match(items[1].title, /^very_long_template_inst…: 2 insns \| Focus$/);
});

test("buildSourceHoverContent handles mapped line, cost report, truncation, and fence escaping", () => {
  const sourceUriStr = "file:///tmp/demo.cpp";
  const asmUriStr = "vice://output/vscode_pane_1/demo.cpp.clang.s";
  const asmLines = [];
  const mappedIndices = [];
  for (let i = 1; i <= 15; i += 1) {
    asmLines.push({
      asm_line: i,
      text: i === 2 ? "  ; embedded ```fence``` check" : `  add eax, ${i}`,
      kind: "instruction",
      source_file_id: 0,
      source_line: 5,
    });
    mappedIndices.push(i);
  }
  const result = makeResult({
    lines: asmLines,
    mappings: {
      source_to_asm: { "5": mappedIndices },
      asm_to_source: {},
    },
  });
  const costReport = {
    ok: true,
    total_instructions: 15,
    lines: [
      {
        file_id: 0,
        line: 5,
        instruction_count: 15,
        byte_count: 45,
        mca_latency: 18,
        inlined_instruction_count: 3,
        heat: "hot",
        badge: "[15 insns · 45B · 18c · +3 inl]",
      },
    ],
  };

  const hover = buildSourceHoverContent({
    sourceUriStr,
    asmUriStr,
    line1: 5,
    sourceLineText: "  return acc;",
    result,
    costReport,
  });

  assert.ok(hover);
  assert.equal(hover.kind, "mapped");
  assert.equal(hover.headerText, "15 insns · 45B · 18c · +3 inl");
  assert.equal(hover.detailText, "clang · hot");
  assert.equal(hover.previewLanguage, "vice-asm");
  assert.equal(hover.previewTruncatedCount, 15 - MAX_HOVER_PREVIEW_LINES);
  assert.equal(hover.fence, "````");

  const previewLines = hover.preview.split("\n");
  assert.equal(previewLines.length, MAX_HOVER_PREVIEW_LINES + 1);
  assert.equal(previewLines[previewLines.length - 1], "… (+3 more)");

  assert.equal(hover.links.length, 2);
  assert.equal(hover.links[0].label, "Reveal in Assembly");
  assert.equal(hover.links[0].uri, buildCommandUri(REVEAL_ASM_COMMAND, { asmUriStr, asmLine1: 1 }));
  assert.equal(hover.links[1].label, "Compare vs -O0");
  assert.equal(hover.links[1].uri, buildCommandUri(COMPARE_VS_O0_COMMAND, { sourceUriStr }));
});

test("buildSourceHoverContent handles elided lines, conservative fallback, and silent lines", () => {
  const sourceUriStr = "file:///tmp/demo.cpp";
  const asmUriStr = "vice://output/vscode_pane_1/demo.cpp.clang.s";
  const result = makeResult({
    lines: [
      { asm_line: 1, text: "foo:", kind: "label", source_file_id: null, source_line: null },
      { asm_line: 2, text: "  mov eax, edi", kind: "instruction", source_file_id: 0, source_line: 2 },
      { asm_line: 3, text: "  ret", kind: "instruction", source_file_id: 0, source_line: 6 },
    ],
    mappings: {
      source_to_asm: { "2": [2], "6": [3] },
      asm_to_source: {},
    },
  });
  const symbols = {
    ok: true,
    functions: [
      {
        name: "foo",
        asm_start: 1,
        asm_end: 3,
        source_line: 2,
        source_line_kind: "first_insn",
        insn_count: 2,
        byte_count: 0,
        labels: {},
      },
    ],
    labels: {},
  };

  // Inactive / failed pane -> silent
  assert.equal(
    buildSourceHoverContent({
      sourceUriStr,
      asmUriStr,
      line1: 2,
      sourceLineText: "  int x = a;",
      result: null,
    }),
    null,
  );
  assert.equal(
    buildSourceHoverContent({
      sourceUriStr,
      asmUriStr,
      line1: 2,
      sourceLineText: "  int x = a;",
      result: makeResult({ ok: false }),
    }),
    null,
  );

  // Explicit server-reported elided line
  const serverElided = buildSourceHoverContent({
    sourceUriStr,
    asmUriStr,
    line1: 4,
    sourceLineText: "  int dead = 42;",
    result,
    costReport: { ok: true, lines: [], total_instructions: 2, elided_lines: [4] },
  });
  assert.ok(serverElided);
  assert.equal(serverElided.kind, "elided");
  assert.equal(
    serverElided.headerText,
    "No direct emitted code (0 insns — possibly folded or elided)",
  );
  assert.equal(serverElided.links.length, 1);
  assert.equal(serverElided.links[0].command, COMPARE_VS_O0_COMMAND);

  // Conservative fallback inside function bounds without source_cost
  const fallbackElided = buildSourceHoverContent({
    sourceUriStr,
    asmUriStr,
    line1: 4,
    sourceLineText: "  int folded = a * 0;",
    result,
    symbols,
  });
  assert.ok(fallbackElided);
  assert.equal(fallbackElided.kind, "elided");

  // Comment, blank, brace-only, preprocessor, and outside-function lines stay silent
  for (const [line1, text] of [
    [4, ""],
    [4, "   \t  "],
    [4, "  // comment inside function"],
    [4, "  /* inline comment */"],
    [4, "  };"],
    [4, "#pragma once"],
    [1, "int foo(int a) {"],
    [10, "int outside = 9;"],
  ]) {
    assert.equal(
      buildSourceHoverContent({
        sourceUriStr,
        asmUriStr,
        line1,
        sourceLineText: text,
        result,
        symbols,
      }),
      null,
      `Expected null hover for line ${line1}: ${JSON.stringify(text)}`,
    );
  }
});

test("buildSourceHoverContent falls back to result.lines when source_to_asm is empty", () => {
  const result = makeResult({
    compiler: { id: "llvm-ir", executable: "clang", version: "18", target: "x86_64", args: [] },
    lines: [
      {
        asm_line: 3,
        text: "  ret i32 %0",
        kind: "instruction",
        source_file_id: 0,
        source_line: 7,
      },
    ],
    mappings: { source_to_asm: {}, asm_to_source: {} },
  });
  const hover = buildSourceHoverContent({
    sourceUriStr: "file:///tmp/a.c",
    asmUriStr: "vice://output/p1/a.c.llvm-ir.s",
    line1: 7,
    sourceLineText: "  return x;",
    result,
  });
  assert.ok(hover);
  assert.equal(hover.kind, "mapped");
  assert.equal(hover.headerText, "1 insn");
  assert.equal(hover.previewLanguage, "vice-ir");
  assert.deepEqual(hover.links[0].args, { asmUriStr: "vice://output/p1/a.c.llvm-ir.s", asmLine1: 3 });
});

test("escapeMarkdownFence, escapeMarkdownText, and isNonExecutableSourceLine are linear and safe", () => {
  assert.equal(escapeMarkdownFence("mov eax, 1"), "```");
  assert.equal(escapeMarkdownFence("a `` b"), "```");
  assert.equal(escapeMarkdownFence("a ``` b"), "````");
  assert.equal(escapeMarkdownFence("a ```` b ``` c"), "`````");
  assert.equal(escapeMarkdownText("[evil](command:foo) *x*"), "\\[evil\\]\\(command:foo\\) \\*x\\*");

  assert.equal(isNonExecutableSourceLine("   "), true);
  assert.equal(isNonExecutableSourceLine("});"), true);
  assert.equal(isNonExecutableSourceLine("  // note"), true);
  assert.equal(isNonExecutableSourceLine("  -- sql"), true);
  assert.equal(isNonExecutableSourceLine("  *ptr = 1;"), false);
  assert.equal(isNonExecutableSourceLine("  return x + 1;"), false);
  assert.equal(isNonExecutableSourceLine("  " + "}".repeat(10000)), true);
});

test("validateRevealAsmArgs and validateCompareVsO0Args reject malformed or unknown inputs", () => {
  const knownAsm = new Set(["vice://output/p1/a.cpp.clang.s"]);
  const knownSrc = new Set(["file:///tmp/a.cpp"]);

  assert.deepEqual(
    validateRevealAsmArgs({ asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: 7 }, knownAsm),
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: 7 },
  );
  for (const bad of [
    null,
    undefined,
    "str",
    42,
    [],
    { asmUriStr: "vice://output/evil/x.s", asmLine1: 1 },
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: 0 },
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: -3 },
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: 1.5 },
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: Number.NaN },
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: Number.POSITIVE_INFINITY },
    { asmUriStr: "vice://output/p1/a.cpp.clang.s", asmLine1: "5" },
  ]) {
    assert.equal(validateRevealAsmArgs(bad, knownAsm), null);
  }

  assert.deepEqual(
    validateCompareVsO0Args({ sourceUriStr: "file:///tmp/a.cpp" }, knownSrc),
    { sourceUriStr: "file:///tmp/a.cpp" },
  );
  for (const bad of [
    null,
    [],
    { sourceUriStr: "file:///etc/passwd" },
    { sourceUriStr: "" },
    { sourceUriStr: 123 },
  ]) {
    assert.equal(validateCompareVsO0Args(bad, knownSrc), null);
  }
});

test("providers.ts uses scoped enabledCommands trust and zero RPC in source hover", () => {
  const src = fs.readFileSync(PROVIDERS_TS, "utf8");
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(codeOnly, /isTrusted\s*=\s*true\b/);
  assert.match(codeOnly, /md\.isTrusted\s*=\s*\{\s*enabledCommands:\s*\[\.\.\.TRUSTED_HOVER_COMMANDS\]\s*\}/);
  assert.deepEqual(TRUSTED_HOVER_COMMANDS, [REVEAL_ASM_COMMAND, COMPARE_VS_O0_COMMAND]);

  const sourceHoverBlock = src.slice(
    src.indexOf("class ViceSourceHoverProvider"),
    src.indexOf("class ViceCodeLensProvider"),
  );
  assert.ok(sourceHoverBlock.length > 0);
  assert.doesNotMatch(sourceHoverBlock, /\.request\s*</);
  assert.doesNotMatch(sourceHoverBlock, /getRpc/);
});

test("package.json keeps zero runtime dependencies, application-scoped pythonPath, and updated CodeLens copy", () => {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.contributes.configuration.properties["vice.pythonPath"].scope, "application");
  const toggleCmd = pkg.contributes.commands.find((c) => c.command === "vice.toggleMetrics");
  assert.ok(toggleCmd);
  assert.match(toggleCmd.title, /Function CodeLens/i);
  assert.match(pkg.contributes.configuration.properties["vice.showMetrics"].description, /function-level/i);
});
