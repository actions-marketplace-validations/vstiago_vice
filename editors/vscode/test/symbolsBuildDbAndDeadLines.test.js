"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  ELIDED_LINE_HOVER_TEXT,
  MAX_ELIDED_SOURCE_BYTES,
  buildActionHubItems,
  buildCompileDbQuickPickItems,
  buildDocumentHighlights,
  buildDocumentSymbolNodes,
  buildFoldingRanges,
  buildLabelDefinitionTarget,
  buildLabelReferenceTargets,
  computeDeadLineDecorations,
  parseListCompileDbsResponse,
  resolveLabelAtPosition,
  utf8ByteLengthWithinLimit,
} = require("../dist/protocol");

const VSCODE_DIR = path.resolve(__dirname, "..");
const PKG_PATH = path.join(VSCODE_DIR, "package.json");
const PROTOCOL_TS = path.join(VSCODE_DIR, "src", "protocol.ts");

const SAMPLE_SYMBOLS = {
  ok: true,
  functions: [
    {
      name: "foo",
      asm_start: 1,
      asm_end: 8,
      source_line: 2,
      source_line_kind: "header",
      insn_count: 5,
      byte_count: 16,
      labels: {
        ".LBB0_1": { def_line: 4, ref_lines: [2, 6] },
        ".Lunique_foo": { def_line: 7, ref_lines: [3] },
      },
    },
    {
      name: "bar",
      asm_start: 10,
      asm_end: 15,
      source_line: 10,
      source_line_kind: "header",
      insn_count: 3,
      byte_count: 10,
      labels: {
        ".LBB0_1": { def_line: 13, ref_lines: [11] },
      },
    },
    {
      name: "single_line",
      asm_start: 20,
      asm_end: 20,
      source_line: 20,
      source_line_kind: "first_insn",
      insn_count: 1,
      byte_count: 1,
      labels: {},
    },
  ],
  labels: {
    ".Lunique_foo": { def_line: 7, ref_lines: [3], func_index: 0 },
    ".Lorphan": { def_line: 18, ref_lines: [17] },
  },
};

test("resolveLabelAtPosition prefers enclosing function scoped labels over colliding names", () => {
  const inFoo = resolveLabelAtPosition(SAMPLE_SYMBOLS, "  je .LBB0_1", 7, 2);
  assert.ok(inFoo);
  assert.equal(inFoo.scope, "function");
  assert.equal(inFoo.funcName, "foo");
  assert.equal(inFoo.label.def_line, 4);

  const inBar = resolveLabelAtPosition(SAMPLE_SYMBOLS, "  jmp .LBB0_1", 8, 11);
  assert.ok(inBar);
  assert.equal(inBar.scope, "function");
  assert.equal(inBar.funcName, "bar");
  assert.equal(inBar.label.def_line, 13);

  const orphan = resolveLabelAtPosition(SAMPLE_SYMBOLS, "  jmp .Lorphan", 8, 17);
  assert.ok(orphan);
  assert.equal(orphan.scope, "top");
  assert.equal(orphan.label.def_line, 18);

  // Prefix-stripped MLIR/LLVM block labels.
  const mlirSymbols = {
    ok: true,
    functions: [
      {
        name: "k",
        asm_start: 1,
        asm_end: 5,
        source_line: 1,
        source_line_kind: "header",
        insn_count: 2,
        byte_count: 0,
        labels: { bb1: { def_line: 3, ref_lines: [2] } },
      },
    ],
    labels: {},
  };
  assert.equal(resolveLabelAtPosition(mlirSymbols, "  cf.br ^bb1", 10, 2)?.label.def_line, 3);
  assert.equal(resolveLabelAtPosition(null, "  je .LBB0_1", 7, 2), null);
  assert.equal(resolveLabelAtPosition({ ok: false, functions: [], labels: {} }, "  je .LBB0_1", 7, 2), null);
});

test("definition, references, highlights, symbols, and folding helpers stay safe and exact", () => {
  assert.deepEqual(buildLabelDefinitionTarget(SAMPLE_SYMBOLS, "  je .LBB0_1", 7, 2, 25), {
    line0: 3,
    name: ".LBB0_1",
  });
  assert.equal(buildLabelDefinitionTarget(SAMPLE_SYMBOLS, "  je .LBB0_1", 7, 2, 2), null);

  assert.deepEqual(buildLabelReferenceTargets(SAMPLE_SYMBOLS, "  je .LBB0_1", 7, 2, true, 25), [
    { line0: 3, name: ".LBB0_1", isDef: true },
    { line0: 1, name: ".LBB0_1", isDef: false },
    { line0: 5, name: ".LBB0_1", isDef: false },
  ]);
  assert.deepEqual(buildLabelReferenceTargets(SAMPLE_SYMBOLS, "  je .LBB0_1", 7, 2, false, 25), [
    { line0: 1, name: ".LBB0_1", isDef: false },
    { line0: 5, name: ".LBB0_1", isDef: false },
  ]);

  assert.deepEqual(buildDocumentHighlights(SAMPLE_SYMBOLS, "  je .LBB0_1", 7, 2, 25), [
    { line0: 3, kind: "write" },
    { line0: 1, kind: "read" },
    { line0: 5, kind: "read" },
  ]);

  const outline = buildDocumentSymbolNodes(SAMPLE_SYMBOLS, 25);
  assert.equal(outline.length, 4); // 3 functions + 1 un-nested orphan label (no dup .Lunique_foo)
  assert.equal(outline[0].name, "foo");
  assert.equal(outline[0].detail, "5 insns · 16B");
  assert.equal(outline[0].children.length, 2);
  assert.deepEqual(
    outline[0].children.map((c) => c.name),
    [".LBB0_1", ".Lunique_foo"],
  );
  assert.equal(outline[3].name, ".Lorphan");

  const folds = buildFoldingRanges(SAMPLE_SYMBOLS, 25);
  assert.deepEqual(folds, [
    { startLine0: 0, endLine0: 7 },
    { startLine0: 9, endLine0: 14 },
  ]);

  // Malformed payloads never throw.
  assert.deepEqual(buildDocumentSymbolNodes({ ok: true, functions: [null, { name: "" }], labels: null }), []);
  assert.deepEqual(buildFoldingRanges({ ok: true, functions: [{ asm_start: -1, asm_end: 5 }], labels: {} }), []);
});

test("parseListCompileDbsResponse and buildCompileDbQuickPickItems preserve exact path and trust status", () => {
  const raw = {
    ok: true,
    databases: [
      {
        path: "/repo/build-release/compile_commands.json",
        rel_path: "build-release/compile_commands.json",
        trusted: true,
        has_entry_for_file: true,
        build_type_hint: "Release",
        error: "",
      },
      {
        path: "/repo/build-debug/compile_commands.json",
        rel_path: "build-debug/compile_commands.json",
        trusted: false,
        has_entry_for_file: null,
        build_type_hint: "Debug",
        error: "",
      },
      {
        path: "/repo/build-broken/compile_commands.json",
        rel_path: "build-broken/compile_commands.json",
        trusted: true,
        has_entry_for_file: null,
        build_type_hint: "",
        error: "invalid_json",
      },
      { path: "", trusted: true },
      null,
    ],
  };
  const dbs = parseListCompileDbsResponse(raw);
  assert.equal(dbs.length, 3);
  assert.equal(dbs[1].has_entry_for_file, null);

  const items = buildCompileDbQuickPickItems(dbs, "/repo/build-release/compile_commands.json");
  assert.equal(items.length, 4);
  assert.equal(items[0].kind, "auto");
  assert.equal(items[0].dbPath, null);
  assert.ok(items[1].description.includes("[trusted]"));
  assert.ok(items[1].description.includes("Release"));
  assert.ok(items[1].description.includes("has entry"));
  assert.ok(items[1].description.includes("current"));
  assert.equal(items[1].dbPath, "/repo/build-release/compile_commands.json");
  assert.ok(items[2].description.includes("[untrusted]"));
  assert.ok(items[2].description.includes("Debug"));
  assert.equal(items[2].trusted, false);
  assert.equal(items[2].detail, "Untrusted — confirmation required before trusting");
  assert.equal(items[3].detail, "error: invalid_json");
});

test("utf8ByteLengthWithinLimit handles multibyte UTF-8, cap, and lone surrogates", () => {
  assert.equal(MAX_ELIDED_SOURCE_BYTES, 2 * 1024 * 1024);
  assert.deepEqual(utf8ByteLengthWithinLimit("abc"), { ok: true, bytes: 3 });
  assert.deepEqual(utf8ByteLengthWithinLimit("é"), { ok: true, bytes: 2 });
  assert.deepEqual(utf8ByteLengthWithinLimit("中"), { ok: true, bytes: 3 });
  assert.deepEqual(utf8ByteLengthWithinLimit("😀"), { ok: true, bytes: 4 });
  assert.equal(utf8ByteLengthWithinLimit("a".repeat(10), 10).ok, true);
  assert.equal(utf8ByteLengthWithinLimit("a".repeat(11), 10).ok, false);
  assert.equal(utf8ByteLengthWithinLimit("é".repeat(6), 10).ok, false);
  assert.equal(utf8ByteLengthWithinLimit("bad\ud800text").ok, false);
  assert.equal(utf8ByteLengthWithinLimit("bad\udc00text").ok, false);
});

test("computeDeadLineDecorations, hover copy, Action Hub, package.json, and protocol purity", () => {
  assert.equal(ELIDED_LINE_HOVER_TEXT, "No directly attributed code — possibly folded or elided");
  assert.deepEqual(
    computeDeadLineDecorations({ ok: true, lines: [], total_instructions: 0, elided_lines: [5, 2, 5, 0, -1, 99, 3.5] }, 10),
    [1, 4],
  );
  assert.deepEqual(computeDeadLineDecorations({ ok: false, lines: [], total_instructions: 0, elided_lines: [2] }), []);

  const hubItems = buildActionHubItems({
    compilerId: "clang",
    extraArgs: ["-O2"],
    syntax: "intel",
    demangle: true,
    showMetrics: false,
    remarksMode: "off",
    showSourceHeat: false,
    dimDeadLines: true,
    canSelectBuildDb: true,
    compileDbPath: null,
  });
  assert.ok(hubItems.some((i) => i.kind === "action" && i.id === "selectBuildDb"));
  const dimItem = hubItems.find((i) => i.kind === "action" && i.id === "toggleDimDeadLines");
  assert.ok(dimItem && dimItem.description === "on");

  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  assert.equal(pkg.contributes.configuration.properties["vice.dimDeadLines"].type, "boolean");
  assert.equal(pkg.contributes.configuration.properties["vice.dimDeadLines"].default, false);
  assert.equal(pkg.contributes.configuration.properties["vice.pythonPath"].scope, "application");

  const protocolSrc = fs.readFileSync(PROTOCOL_TS, "utf8");
  assert.equal(/from\s+["']node:/.test(protocolSrc), false);
});
