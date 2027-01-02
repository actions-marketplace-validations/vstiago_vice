"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  EXTENSION_TO_FILETYPE,
  LANGUAGE_ID_MAP,
  OUTPUT_LANGUAGE_IDS,
  classifyOpenTargetUri,
  inferAutoOutputLanguageId,
  selectOutputLanguageId,
  withLanguageSwitchGuard,
} = require("../dist/protocol");

const VSCODE_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(VSCODE_DIR, "..", "..");
const REGISTRY_PY = path.join(REPO_ROOT, "src", "vice_core", "registry.py");
const PKG_PATH = path.join(VSCODE_DIR, "package.json");
const VSCODEIGNORE_PATH = path.join(VSCODE_DIR, ".vscodeignore");

function extractRegistryIdsAndAliases() {
  const src = fs.readFileSync(REGISTRY_PY, "utf8");
  const specBlockMatch = /_BUILTIN_ADAPTER_SPECS:[\s\S]*?=\s*\(([\s\S]*?)\n\)/.exec(src);
  assert.ok(specBlockMatch, "Could not locate _BUILTIN_ADAPTER_SPECS in registry.py");
  const specBlock = specBlockMatch[1];
  const ids = [...specBlock.matchAll(/_BuiltinAdapterSpec\(\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 28, `Expected >= 28 built-in adapters, found ${ids.length}`);

  const aliasBlockMatch = /_BUILTIN_ALIASES:[\s\S]*?=\s*\{([\s\S]*?)\n\}/.exec(src);
  assert.ok(aliasBlockMatch, "Could not locate _BUILTIN_ALIASES in registry.py");
  const aliases = {};
  for (const m of aliasBlockMatch[1].matchAll(/"([^"]+)"\s*:\s*"([^"]+)"/g)) {
    aliases[m[1]] = m[2];
  }
  return { ids, aliases };
}

function collectPatterns(node, out = []) {
  if (!node || typeof node !== "object") {
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectPatterns(item, out);
    }
    return out;
  }
  for (const key of ["match", "begin", "end"]) {
    if (typeof node[key] === "string") {
      out.push({ key, pattern: node[key], name: node.name ?? "" });
    }
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === "object") {
      collectPatterns(val, out);
    }
  }
  return out;
}

function collectIncludes(node, out = []) {
  if (!node || typeof node !== "object") {
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectIncludes(item, out);
    }
    return out;
  }
  if (typeof node.include === "string") {
    out.push(node.include);
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === "object") {
      collectIncludes(val, out);
    }
  }
  return out;
}

function extractLangIdsFromWhen(whenClause) {
  const matches = [
    ...whenClause.matchAll(/editorLangId\s*==\s*(?:'([^']+)'|"([^"]+)"|([^\s)&|]+))/g),
  ];
  return new Set(matches.map((m) => m[1] || m[2] || m[3]));
}

function extractExtnamesFromWhen(whenClause) {
  const matches = [...whenClause.matchAll(/resourceExtname\s*==\s*(\.[A-Za-z0-9]+)/g)];
  return new Set(matches.map((m) => m[1]));
}

test("selectOutputLanguageId covers every registered adapter ID and alias in registry.py", () => {
  const { ids, aliases } = extractRegistryIdsAndAliases();
  const expectedIr = new Set(["llvm-ir", "mlir", "spirv", "wasm", "haskell-core"]);
  const expectedBytecode = new Set([
    "python-dis",
    "python-ast",
    "java",
    "node-v8",
    "luajit",
    "sqlite",
  ]);

  for (const id of ids) {
    const lang = selectOutputLanguageId(id);
    assert.ok(OUTPUT_LANGUAGE_IDS.includes(lang), `Invalid language ID for ${id}: ${lang}`);
    if (expectedIr.has(id)) {
      assert.equal(lang, "vice-ir", `Expected vice-ir for ${id}`);
    } else if (expectedBytecode.has(id)) {
      assert.equal(lang, "vice-bytecode", `Expected vice-bytecode for ${id}`);
    } else {
      assert.equal(lang, "vice-asm", `Expected vice-asm for ${id}`);
    }
  }

  for (const [alias, canonical] of Object.entries(aliases)) {
    assert.equal(
      selectOutputLanguageId(alias),
      selectOutputLanguageId(canonical),
      `Alias ${alias} must match canonical ${canonical}`,
    );
  }

  // Case-insensitive and trimmed IDs
  assert.equal(selectOutputLanguageId("  LLVM-IR  "), "vice-ir");
  assert.equal(selectOutputLanguageId("Python-Dis"), "vice-bytecode");
  assert.equal(selectOutputLanguageId("custom"), "vice-asm");

  // Explicit adapter ID takes precedence over target hint
  assert.equal(selectOutputLanguageId("clang", "wasm32-unknown-unknown"), "vice-asm");

  // Unknown/custom adapter falls back to target hints, then vice-asm
  assert.equal(selectOutputLanguageId("my-custom-ir", "mlir-linalg"), "vice-ir");
  assert.equal(selectOutputLanguageId("my-custom-ir", "spirv-1.5"), "vice-ir");
  assert.equal(selectOutputLanguageId("my-custom-ir", "wasm32"), "vice-ir");
  assert.equal(selectOutputLanguageId("my-custom-vm", "jvm-bytecode"), "vice-bytecode");
  assert.equal(selectOutputLanguageId("my-custom-vm", "cpython-3.12"), "vice-bytecode");
  assert.equal(selectOutputLanguageId("unknown-tool", "x86_64-linux-gnu"), "vice-asm");
  assert.equal(selectOutputLanguageId(undefined, undefined), "vice-asm");
});

test("classifyOpenTargetUri allows file/untitled/vscode-remote and rejects unsafe schemes", () => {
  assert.equal(classifyOpenTargetUri("file"), "file");
  assert.equal(classifyOpenTargetUri("FILE"), "file");
  assert.equal(classifyOpenTargetUri("untitled"), "untitled");
  assert.equal(classifyOpenTargetUri("vscode-remote"), "remote");
  assert.equal(classifyOpenTargetUri("VSCODE-REMOTE"), "remote");
  for (const bad of ["vice", "http", "https", "command", "data", "javascript", ""]) {
    assert.equal(classifyOpenTargetUri(bad), "reject", `Scheme '${bad}' must be rejected`);
  }
});

test("inferAutoOutputLanguageId picks the expected initial grammar tier for auto mode", () => {
  for (const ft of ["python", "java", "javascript", "lua", "sql"]) {
    assert.equal(inferAutoOutputLanguageId(ft), "vice-bytecode", ft);
  }
  for (const ft of ["mlir", "glsl", "hlsl", "opencl"]) {
    assert.equal(inferAutoOutputLanguageId(ft), "vice-ir", ft);
  }
  for (const ft of ["c", "cpp", "rust", "go", "zig", "cuda"]) {
    assert.equal(inferAutoOutputLanguageId(ft), "vice-asm", ft);
  }
});

test("withLanguageSwitchGuard ref-counts overlapping switches and clears on resolve or reject", async () => {
  const active = new Map();
  const uri = "vice://output/pane_1/main.cpp.auto.s";

  const value = await withLanguageSwitchGuard(uri, active, async () => {
    assert.equal(active.get(uri), 1);
    return "switched";
  });
  assert.equal(value, "switched");
  assert.equal(active.has(uri), false);

  // Overlapping concurrent switches keep the guard active until both unwind.
  let releaseFirst;
  let releaseSecond;
  const firstDone = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const secondDone = new Promise((resolve) => {
    releaseSecond = resolve;
  });

  const p1 = withLanguageSwitchGuard(uri, active, async () => {
    await firstDone;
    return "first";
  });
  assert.equal(active.get(uri), 1);

  const p2 = withLanguageSwitchGuard(uri, active, async () => {
    await secondDone;
    throw new Error("second failed");
  });
  assert.equal(active.get(uri), 2);

  releaseFirst();
  assert.equal(await p1, "first");
  assert.equal(active.get(uri), 1);

  releaseSecond();
  await assert.rejects(() => p2, /second failed/);
  assert.equal(active.has(uri), false);
});

test("TextMate grammars are valid JSON, compile cleanly, avoid nested quantifiers, and match fixtures", () => {
  const grammars = [
    { file: "vice-asm.tmLanguage.json", scope: "source.vice-asm" },
    { file: "vice-ir.tmLanguage.json", scope: "source.vice-ir" },
    { file: "vice-bytecode.tmLanguage.json", scope: "source.vice-bytecode" },
  ];

  // Detect obvious nested quantifiers like (a+)+, (a*)+, (a+)*, (a*)*
  const nestedQuantifierRe = /\([^()]*(?:[+*]|\{\d+,?\d*\})[^()]*\)(?:[+*]|\{\d+,?\d*\})/;

  for (const { file, scope } of grammars) {
    const fullPath = path.join(VSCODE_DIR, "syntaxes", file);
    const raw = fs.readFileSync(fullPath, "utf8");
    const parsed = JSON.parse(raw);

    assert.equal(parsed.scopeName, scope);
    assert.ok(typeof parsed.name === "string" && parsed.name.length > 0);
    assert.ok(Array.isArray(parsed.patterns) && parsed.patterns.length > 0);
    assert.ok(parsed.repository && typeof parsed.repository === "object");

    for (const inc of collectIncludes(parsed)) {
      if (inc.startsWith("#")) {
        const key = inc.slice(1);
        assert.ok(key in parsed.repository, `${file}: missing repository entry #${key}`);
      }
    }

    const patterns = collectPatterns(parsed);
    assert.ok(patterns.length > 0);
    for (const { key, pattern, name } of patterns) {
      assert.doesNotThrow(
        () => new RegExp(pattern),
        `${file} (${name || key}) failed RegExp compile: ${pattern}`,
      );
      assert.equal(
        nestedQuantifierRe.test(pattern),
        false,
        `${file} (${name || key}) contains nested quantifier: ${pattern}`,
      );
    }
  }

  // Targeted match checks against representative real parser output shapes
  const asm = JSON.parse(
    fs.readFileSync(path.join(VSCODE_DIR, "syntaxes", "vice-asm.tmLanguage.json"), "utf8"),
  );
  const hashComment = asm.repository.comments.patterns.find(
    (p) => p.name === "comment.line.number-sign.vice-asm",
  );
  assert.ok(new RegExp(hashComment.match).test("# x86 comment"));
  assert.equal(new RegExp(hashComment.match).test("\tmov\tw0, #42"), false);
  assert.equal(new RegExp(hashComment.match).test("\tadd\tx0, x0, #0x10"), false);

  const objdumpTab = asm.repository["objdump-header"].patterns.find(
    (p) => p.name === "meta.instruction.objdump.vice-asm",
  );
  const tabMatch = new RegExp(objdumpTab.match).exec("       2: 0f af c7                     \timul\teax, edi");
  assert.ok(tabMatch);
  assert.equal(tabMatch[1], "2:");
  assert.equal(tabMatch[2], "imul");

  // Real parsers/objdump.py output uses spaces after bytes while keeping internal operand tabs.
  const x86ObjdumpLine = "     2: 0f af c7                 imul\teax, edi";
  const arm64ObjdumpLine = "     0: 0b010000                 add\tw0, w0, w1";
  assert.equal(new RegExp(objdumpTab.match).test(x86ObjdumpLine), false);
  assert.equal(new RegExp(objdumpTab.match).test(arm64ObjdumpLine), false);

  const objdumpSpaced = asm.repository["objdump-header"].patterns.find(
    (p) => p.name === "meta.instruction.objdump.spaced.vice-asm",
  );
  const spacedMatch = new RegExp(objdumpSpaced.match).exec("     0: 89 f8                    mov eax, edi");
  assert.ok(spacedMatch);
  assert.equal(spacedMatch[1], "0:");
  assert.equal(spacedMatch[2], "mov");
  const x86SpacedMatch = new RegExp(objdumpSpaced.match).exec(x86ObjdumpLine);
  assert.ok(x86SpacedMatch);
  assert.equal(x86SpacedMatch[1], "2:");
  assert.equal(x86SpacedMatch[2], "imul");
  const arm64SpacedMatch = new RegExp(objdumpSpaced.match).exec(arm64ObjdumpLine);
  assert.ok(arm64SpacedMatch);
  assert.equal(arm64SpacedMatch[1], "0:");
  assert.equal(arm64SpacedMatch[2], "add");

  const objdumpLong = asm.repository["objdump-header"].patterns.find(
    (p) => p.name === "meta.instruction.objdump.long.vice-asm",
  );
  const longMatch = new RegExp(objdumpLong.match).exec(
    "     6: 66 2e 0f 1f 84 00 00 00 00 00 add eax, edi",
  );
  assert.ok(longMatch);
  assert.equal(longMatch[1], "6:");
  assert.equal(longMatch[2], "add");

  const demangledLabel = asm.repository.labels.patterns.find(
    (p) => p.name === "entity.name.function.label.demangled.vice-asm",
  );
  assert.ok(new RegExp(demangledLabel.match).test("vice_demo::square(int):"));
  assert.equal(new RegExp(demangledLabel.match).test("  mov eax, ebx ; foo:"), false);

  const asmHex = asm.repository.numbers.patterns.find((p) => p.name === "constant.numeric.hex.vice-asm");
  assert.equal(new RegExp(asmHex.match).exec("\tadd\tx0, x0, #0x10")?.[0], "#0x10");
  assert.equal(new RegExp(asmHex.match).exec("\tmovq\t$0x10, %rax")?.[0], "$0x10");
  assert.equal(new RegExp(asmHex.match).exec("\tmov\tx0, -0x10")?.[0], "-0x10");

  const asmBin = asm.repository.numbers.patterns.find((p) => p.name === "constant.numeric.binary.vice-asm");
  assert.equal(new RegExp(asmBin.match).exec("\tand\tw0, w0, #0b101")?.[0], "#0b101");

  const asmInt = asm.repository.numbers.patterns.find((p) => p.name === "constant.numeric.integer.vice-asm");
  assert.equal(new RegExp(asmInt.match).exec("\tmov\tw0, #-1")?.[0], "#-1");
  assert.equal(new RegExp(asmInt.match).test("#0x10"), false);

  const asmReg = asm.repository.registers.patterns.find(
    (p) => p.name === "variable.other.register.att.vice-asm",
  );
  assert.ok(new RegExp(asmReg.match).test("movq %rax, %rdi"));

  const asmGpu = asm.repository.registers.patterns.find(
    (p) => p.name === "variable.other.register.arm-rv-gpu.vice-asm",
  );
  assert.equal(new RegExp(asmGpu.match).exec("s_load_b128 s[0:3], s[4:5], 0x0")?.[0], "s[0:3]");
  assert.ok(new RegExp(asmGpu.match).test("IMAD.MOV.U32 R1, RZ, RZ, c[0x0][0x28]"));

  const ir = JSON.parse(
    fs.readFileSync(path.join(VSCODE_DIR, "syntaxes", "vice-ir.tmLanguage.json"), "utf8"),
  );
  const irIncludes = ir.patterns.map((p) => p.include);
  assert.ok(irIncludes.indexOf("#opcodes") < irIncludes.indexOf("#keywords"));
  const irSsa = ir.repository.identifiers.patterns.find(
    (p) => p.name === "variable.other.ssa.vice-ir",
  );
  assert.ok(new RegExp(irSsa.match).test("  %2 = mul nsw i32 %0, %0, !dbg !17"));
  const irDialect = ir.repository.opcodes.patterns.find(
    (p) => p.name === "support.function.dialect.vice-ir",
  );
  assert.equal(new RegExp(irDialect.match).exec("  func.func @main()")?.[0], "func.func");
  assert.ok(new RegExp(irDialect.match).test("    %0 = memref.load %arg0[%iv] : memref<4xf32>"));
  const irSpirv = ir.repository.opcodes.patterns.find(
    (p) => p.name === "support.function.spirv.vice-ir",
  );
  assert.ok(new RegExp(irSpirv.match).test("               OpCapability Shader"));
  const irPunct = ir.repository.punctuation.patterns.find(
    (p) => p.name === "punctuation.separator.vice-ir",
  );
  assert.ok(new RegExp(irPunct.match).test("-"));

  const bc = JSON.parse(
    fs.readFileSync(path.join(VSCODE_DIR, "syntaxes", "vice-bytecode.tmLanguage.json"), "utf8"),
  );
  const bcIncludes = bc.patterns.map((p) => p.include);
  assert.ok(bcIncludes.indexOf("#headers") < bcIncludes.indexOf("#comments"));
  assert.ok(bcIncludes.indexOf("#comments") < bcIncludes.indexOf("#ast-nodes"));
  const bcHdr = bc.repository.headers.patterns.find(
    (p) => p.name === "meta.section.header.vice-bytecode",
  );
  assert.ok(new RegExp(bcHdr.match).test("-- BYTECODE -- math.lua:1-3"));
  const bcJavap = bc.repository.headers.patterns.find(
    (p) => p.name === "meta.section.header.javap.vice-bytecode",
  );
  assert.ok(new RegExp(bcJavap.match).test("    Code:"));
  assert.ok(new RegExp(bcJavap.match).test("    LineNumberTable:"));

  const bcOffset = bc.repository.offsets.patterns.find(
    (p) => p.name === "constant.numeric.offset.vice-bytecode",
  );
  assert.ok(new RegExp(bcOffset.match).test("  4 | >>   14  RETURN_VALUE"));
  assert.ok(new RegExp(bcOffset.match).test("  4:1 |    2  LOAD_CONST  1"));
  const bcLuajit = bc.repository.offsets.patterns.find(
    (p) => p.name === "storage.modifier.line-tag.vice-bytecode",
  );
  assert.ok(new RegExp(bcLuajit.match).test("  0001  ADDVV    2   0   1"));
  assert.ok(new RegExp(bcLuajit.match).test("  0002 [2] RET1     2   2"));

  const bcUpper = bc.repository.opcodes.patterns.find(
    (p) => p.name === "support.function.opcode.upper.vice-bytecode",
  );
  assert.ok(new RegExp(bcUpper.match).test("  4:1 |    2  LOAD_CONST  1"));
  assert.ok(new RegExp(bcUpper.match).test("  0001  ADDVV    2   0   1"));
  const bcJvm = bc.repository.opcodes.patterns.find(
    (p) => p.name === "support.function.opcode.jvm.vice-bytecode",
  );
  assert.ok(new RegExp(bcJvm.match).test("       1: invokespecial #1"));
  assert.ok(new RegExp(bcJvm.match).test("       2: baload"));
  assert.ok(new RegExp(bcJvm.match).test("       3: castore"));
  const bcV8 = bc.repository.opcodes.patterns.find(
    (p) => p.name === "support.function.opcode.v8.vice-bytecode",
  );
  assert.ok(new RegExp(bcV8.match).test("   18 S> 0x481e6c88390 @    0 : 0b 04  Ldar a1"));
  const bcVdbe = bc.repository.opcodes.patterns.find(
    (p) => p.name === "support.function.opcode.vdbe.vice-bytecode",
  );
  assert.ok(new RegExp(bcVdbe.match).test("0 | OpenRead 0 2 0 3"));
  assert.ok(new RegExp(bcVdbe.match).test("4 | ResultRow 1 2 0"));
});

test("package.json contributes chrome, non-conflicting keybindings, walkthrough, and grammars safely", () => {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  assert.equal(pkg.dependencies, undefined, "Extension must have zero runtime npm dependencies");
  assert.equal(
    pkg.contributes.configuration.properties["vice.pythonPath"].scope,
    "application",
  );

  // Zero eager activation events
  assert.ok(Array.isArray(pkg.activationEvents) && pkg.activationEvents.length > 0);
  for (const ev of pkg.activationEvents) {
    assert.ok(ev.startsWith("onCommand:"), `Unexpected eager activationEvent: ${ev}`);
  }

  const commandIds = new Set(pkg.contributes.commands.map((c) => c.command));
  const supportedLangs = Object.keys(LANGUAGE_ID_MAP);
  const supportedExts = Object.keys(EXTENSION_TO_FILETYPE);

  // Submenus & menus
  assert.deepEqual(pkg.contributes.submenus, [{ id: "vice.contextMenu", label: "vice" }]);
  const titleMenu = pkg.contributes.menus["editor/title"];
  assert.ok(Array.isArray(titleMenu));
  const titleOpen = titleMenu.find((item) => item.command === "vice.open");
  assert.ok(titleOpen);
  assert.ok(titleOpen.when.includes("resourceScheme != vice"));
  assert.deepEqual(extractLangIdsFromWhen(titleOpen.when), new Set(supportedLangs));
  assert.ok(titleMenu.some((item) => item.command === "vice.setFlags" && item.when === "resourceScheme == vice"));
  assert.ok(titleMenu.some((item) => item.command === "vice.close" && item.when === "resourceScheme == vice"));

  const editorCtx = pkg.contributes.menus["editor/context"];
  assert.ok(Array.isArray(editorCtx) && editorCtx.length === 1);
  assert.equal(editorCtx[0].submenu, "vice.contextMenu");
  assert.ok(editorCtx[0].when.includes("resourceScheme != vice"));
  assert.deepEqual(extractLangIdsFromWhen(editorCtx[0].when), new Set(supportedLangs));

  const viceCtx = pkg.contributes.menus["vice.contextMenu"];
  assert.deepEqual(
    viceCtx.map((i) => i.command),
    ["vice.open", "vice.compare", "vice.setFlags"],
  );

  const explorerCtx = pkg.contributes.menus["explorer/context"];
  assert.ok(Array.isArray(explorerCtx) && explorerCtx.length === 1);
  assert.equal(explorerCtx[0].command, "vice.open");
  assert.ok(explorerCtx[0].when.includes("resourceScheme == file"));
  assert.ok(explorerCtx[0].when.includes("!explorerResourceIsFolder"));
  assert.deepEqual(extractExtnamesFromWhen(explorerCtx[0].when), new Set(supportedExts));

  // Keybindings must not steal Ctrl+K V from Markdown Preview
  const kb = pkg.contributes.keybindings;
  assert.ok(Array.isArray(kb) && kb.length === 3);
  for (const binding of kb) {
    assert.ok(commandIds.has(binding.command));
    assert.ok(binding.when.includes("editorTextFocus"));
    const langs = extractLangIdsFromWhen(binding.when);
    assert.equal(langs.has("markdown"), false, `${binding.command} must not bind in markdown`);
    assert.deepEqual(langs, new Set(supportedLangs));
  }
  const openKb = kb.find((b) => b.command === "vice.open");
  assert.equal(openKb.key, "ctrl+k v");
  assert.equal(openKb.mac, "cmd+k v");

  // Walkthrough: 3 steps with existing markdown media and valid completion commands
  assert.ok(Array.isArray(pkg.contributes.walkthroughs) && pkg.contributes.walkthroughs.length === 1);
  const wt = pkg.contributes.walkthroughs[0];
  assert.equal(wt.id, "vice.gettingStarted");
  assert.equal(wt.steps.length, 3);
  for (const step of wt.steps) {
    assert.ok(step.description.includes("\n\n["), `Walkthrough step ${step.id} should separate command button with blank line`);
    assert.ok(step.media && typeof step.media.markdown === "string");
    const mdPath = path.join(VSCODE_DIR, step.media.markdown);
    assert.ok(fs.existsSync(mdPath), `Missing walkthrough markdown: ${step.media.markdown}`);
    for (const ev of step.completionEvents) {
      assert.ok(ev.startsWith("onCommand:"));
      assert.ok(commandIds.has(ev.slice("onCommand:".length)));
    }
  }

  // Languages & grammars: do not hijack standard source/asm extensions
  const forbiddenExts = new Set([".s", ".asm", ".ll", ".mlir", ".wat", ".py", ".java", ".js", ".lua", ".sql"]);
  const langs = pkg.contributes.languages;
  assert.deepEqual(
    langs.map((l) => l.id),
    [...OUTPUT_LANGUAGE_IDS],
  );
  for (const lang of langs) {
    for (const ext of lang.extensions || []) {
      assert.equal(forbiddenExts.has(ext), false, `Must not hijack extension ${ext}`);
    }
  }
  const grammars = pkg.contributes.grammars;
  assert.equal(grammars.length, 3);
  for (const g of grammars) {
    const gPath = path.join(VSCODE_DIR, g.path);
    assert.ok(fs.existsSync(gPath), `Missing grammar file: ${g.path}`);
    const gJson = JSON.parse(fs.readFileSync(gPath, "utf8"));
    assert.equal(gJson.scopeName, g.scopeName);
  }

  // .vscodeignore must keep syntaxes and walkthrough directories
  const ignore = fs.readFileSync(VSCODEIGNORE_PATH, "utf8");
  assert.ok(ignore.includes("!syntaxes/**"));
  assert.ok(ignore.includes("!walkthrough/**"));
});
