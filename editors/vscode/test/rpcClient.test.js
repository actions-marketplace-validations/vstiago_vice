"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { ViceRpcClient } = require("../dist/rpcClient");
const {
  mapLanguageIdToFiletype,
  computeInstructionCounts,
  computeRemarkDecorations,
  findRegisterOrSsaSpans,
  nextRemarksMode,
} = require("../dist/protocol");

const FAKE_SERVER_SCRIPT = path.join(__dirname, "fakeServer.js");

test("ViceRpcClient handles ping, concurrent requests, RPC errors, and clean shutdown", async () => {
  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
  });

  try {
    const [pong, echo] = await Promise.all([
      client.request("ping"),
      client.request("echo", { value: 42 }),
    ]);
    assert.deepEqual(pong, { pong: true });
    assert.deepEqual(echo, { value: 42 });

    await assert.rejects(
      () => client.request("fail_me"),
      /RPC error \(-32601\): Unknown method/,
    );
  } finally {
    await client.shutdown();
  }
  assert.equal(client.isRunning(), false);
});

test("protocol helpers map filetypes, count instructions, and highlight register families / SSA", () => {
  assert.equal(mapLanguageIdToFiletype("cuda-cpp", "kernel.cu"), "cuda");
  assert.equal(mapLanguageIdToFiletype("plaintext", "matmul.mlir"), "mlir");
  assert.equal(mapLanguageIdToFiletype("rust", "lib.rs"), "rust");

  const counts = computeInstructionCounts({
    schema_version: "1.0",
    ok: true,
    files: ["a.cpp"],
    lines: [
      { asm_line: 1, text: "f:", kind: "label", source_file_id: 0, source_line: 1 },
      { asm_line: 2, text: "  mov eax, edi", kind: "instruction", source_file_id: 0, source_line: 2 },
      { asm_line: 3, text: "  imul eax, eax", kind: "instruction", source_file_id: 0, source_line: 2 },
      { asm_line: 4, text: "  ret", kind: "instruction", source_file_id: 0, source_line: 3 },
      { asm_line: 5, text: "  nop", kind: "instruction", source_file_id: 1, source_line: 9 },
    ],
    mappings: { source_to_asm: {}, asm_to_source: {} },
    diagnostics: [],
    raw_stderr: "",
  });
  assert.equal(counts.get(2), 2);
  assert.equal(counts.get(3), 1);
  assert.equal(counts.get(9), undefined);

  // Register family matching: cursor on `eax` matches `rax` and `eax`
  const asm = ["  mov rax, rdi", "  add eax, 1", "  ret"];
  const regSpans = findRegisterOrSsaSpans(asm, 1, 7);
  assert.equal(regSpans.length, 2);
  assert.equal(regSpans[0].line, 0);
  assert.equal(regSpans[1].line, 1);

  // LLVM/MLIR SSA matching: cursor on `%0` matches `%0`
  const ir = ["  %0 = add i32 %a, 1", "  ret i32 %0"];
  const ssaSpans = findRegisterOrSsaSpans(ir, 0, 3);
  assert.equal(ssaSpans.length, 2);
});

test("remark decorations map mocked `vice serve` compile results onto source lines", async () => {
  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
  });
  try {
    const params = { pane_id: "p1", source_text: "int x;\n", compiler_id: "clang", buffer_tick: 3 };
    const missed = await client.request("compile", { ...params, remarks: "missed" });
    assert.ok(missed.remarks.length > 0);
    assert.ok(missed.remarks.every((r) => r.kind === "missed"));

    const decs = computeRemarkDecorations([missed], "missed");
    assert.deepEqual(
      decs.map((d) => [d.line, d.kind]),
      [
        [2, "missed"],
        [4, "missed"],
        [7, "missed"],
      ],
    );
    assert.equal(decs[1].label, "[missed] loop-vectorize: loop not vectorized");
    assert.ok(decs[1].hover[0].endsWith("(in sum)"));
    assert.equal(decs[2].count, 2);
    assert.match(decs[2].label, /\(\+1\)$/);

    // "all": missed outranks passed/analysis on the same line; analysis-only lines stay analysis.
    const all = await client.request("compile", { ...params, remarks: "all" });
    const allDecs = computeRemarkDecorations([all], "all");
    const byLine = new Map(allDecs.map((d) => [d.line, d]));
    assert.equal(byLine.get(4).kind, "missed");
    assert.equal(byLine.get(5).kind, "analysis");
    assert.ok(byLine.get(4).count > 1);
    // Client-side mode filter and "off" produce no foreign kinds.
    assert.ok(computeRemarkDecorations([all], "passed").every((d) => d.kind === "passed"));
    assert.deepEqual(computeRemarkDecorations([all], "off"), []);
    // Remarks without a primary-file location are never anchored.
    assert.deepEqual(
      computeRemarkDecorations(
        [{ ...all, remarks: [{ kind: "missed", pass_name: "x", message: "m", file_id: null, line: null }] }],
        "all",
      ),
      [],
    );
    // Long labels are truncated.
    const narrow = computeRemarkDecorations([missed], "missed", 12);
    assert.equal(narrow[1].label, "[missed] lo…");

    const off = await client.request("compile", { ...params, remarks: "off" });
    assert.deepEqual(off.remarks, []);
  } finally {
    await client.shutdown();
  }

  assert.equal(nextRemarksMode("off"), "missed");
  assert.equal(nextRemarksMode("off", "all"), "all");
  assert.equal(nextRemarksMode("all"), "off");
});

test("source heat decorations map mocked `vice serve` source_cost results onto primary lines", async () => {
  const { computeSourceHeatDecorations } = require("../dist/protocol");
  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
  });
  try {
    const report = await client.request("source_cost", { pane_id: "p1", file_id: 0 });
    const decs = computeSourceHeatDecorations(report);
    assert.deepEqual(
      decs.map((d) => [d.line, d.heat, d.badge]),
      [
        [2, "cool", "[1 insn · 4B · 1c]"],
        [4, "hot", "[6 insns · 16B · 9c · +2 inl]"],
      ],
    );
    assert.match(decs[1].hover, /2 inlined/);
    assert.deepEqual(computeSourceHeatDecorations(null), []);
    assert.deepEqual(computeSourceHeatDecorations({ ok: false, lines: [], total_instructions: 0 }), []);
  } finally {
    await client.shutdown();
  }
});

test("vice.pythonPath is restricted to application scope and untrustedWorkspaces", () => {
  const { resolveGlobalPythonPath } = require("../dist/protocol");
  const pkg = require("../package.json");

  assert.equal(pkg.dependencies, undefined, "VS Code extension must have zero runtime dependencies");
  assert.equal(
    pkg.contributes.configuration.properties["vice.pythonPath"].scope,
    "application",
  );
  assert.equal(pkg.capabilities.untrustedWorkspaces.supported, "limited");
  assert.ok(
    pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes("vice.pythonPath"),
  );

  assert.equal(
    resolveGlobalPythonPath({
      globalValue: "  /usr/bin/python3  ",
      workspaceValue: "/workspace/bin/python",
    }),
    "/usr/bin/python3",
  );
  assert.equal(
    resolveGlobalPythonPath(
      {
        globalValue: "/usr/bin/python3",
        workspaceValue: "/workspace/bin/python",
      },
      false,
    ),
    "",
  );
  assert.equal(
    resolveGlobalPythonPath({
      workspaceValue: "/workspace/bin/python",
      workspaceFolderValue: "/folder/bin/python",
      defaultValue: "python3",
    }),
    "",
  );
  assert.equal(resolveGlobalPythonPath({ globalValue: "   " }), "");
  assert.equal(resolveGlobalPythonPath(undefined), "");
  assert.equal(resolveGlobalPythonPath(null), "");
});

test("ViceRpcClient drains large stderr output without deadlocking", async () => {
  const expectedBytes = 1024 * 1024;
  let stderrBytes = 0;
  let resolveDrained;
  const stderrDrained = new Promise((resolve) => {
    resolveDrained = resolve;
  });
  const withCb = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
    onStderr: (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes >= expectedBytes) {
        resolveDrained();
      }
    },
  });
  const withoutCb = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
  });

  let drainTimer;
  try {
    const res1 = await withCb.request("spam_stderr", { bytes: expectedBytes });
    assert.equal(res1.ok, true);
    if (stderrBytes < expectedBytes) {
      await Promise.race([
        stderrDrained,
        new Promise((_, reject) => {
          drainTimer = setTimeout(
            () => reject(new Error(`timed out draining stderr: got ${stderrBytes}/${expectedBytes}`)),
            2000,
          );
        }),
      ]);
    }
    assert.ok(stderrBytes >= expectedBytes, `expected >= 1 MiB stderr, got ${stderrBytes}`);

    const res2 = await withoutCb.request("spam_stderr", { bytes: expectedBytes });
    assert.equal(res2.ok, true);
  } finally {
    if (drainTimer !== undefined) {
      clearTimeout(drainTimer);
    }
    await withCb.shutdown();
    await withoutCb.shutdown();
  }
});

test("ViceRpcClient enforces 16 MiB RX line buffer cap and recovers cleanly", async () => {
  const { MAX_RX_BUFFER_BYTES } = require("../dist/rpcClient");
  assert.equal(MAX_RX_BUFFER_BYTES, 16 * 1024 * 1024);

  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 10_000,
  });
  try {
    await assert.rejects(
      () => client.request("oversize_response", { bytes: MAX_RX_BUFFER_BYTES + 1024 * 1024 }),
      /exceeded 16777216 byte buffer limit/,
    );
    assert.equal(client.isRunning(), false);

    // Next request spawns a clean worker without poison left in RX buffer.
    const pong = await client.request("ping");
    assert.deepEqual(pong, { pong: true });
  } finally {
    await client.shutdown();
  }

  // Verify UTF-8 byte length (not UTF-16 code unit count) is enforced.
  const utf8Client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
    maxRxBufferBytes: 100_000,
  });
  try {
    // 60k 'é' characters = 60k UTF-16 units but 120k UTF-8 bytes (> 100_000 cap).
    await assert.rejects(
      () => utf8Client.request("oversize_response", { bytes: 120_000, char: "é" }),
      /exceeded 100000 byte buffer limit/,
    );
  } finally {
    await utf8Client.shutdown();
  }
});

test("ViceRpcClient applies exponential crash backoff and resets on response", async () => {
  const {
    CRASH_BACKOFF_BASE_MS,
    CRASH_BACKOFF_MAX_MS,
    CRASH_BACKOFF_THRESHOLD,
    computeCrashBackoffMs,
  } = require("../dist/rpcClient");

  assert.equal(computeCrashBackoffMs(0), 0);
  assert.equal(computeCrashBackoffMs(CRASH_BACKOFF_THRESHOLD - 1), 0);
  assert.equal(computeCrashBackoffMs(CRASH_BACKOFF_THRESHOLD), CRASH_BACKOFF_BASE_MS);
  assert.equal(computeCrashBackoffMs(CRASH_BACKOFF_THRESHOLD + 1), CRASH_BACKOFF_BASE_MS * 2);
  assert.equal(computeCrashBackoffMs(CRASH_BACKOFF_THRESHOLD + 2), CRASH_BACKOFF_BASE_MS * 4);
  assert.equal(computeCrashBackoffMs(20), CRASH_BACKOFF_MAX_MS);

  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
    backoffBaseMs: 200,
    backoffMaxMs: 800,
    backoffThreshold: 3,
    stableUptimeMs: 5000,
  });
  try {
    for (let i = 1; i <= 2; i += 1) {
      await assert.rejects(
        () => client.request("crash_now", { message: `boom-${i}` }),
        new RegExp(`boom-${i}`),
      );
      assert.equal(client.getConsecutiveCrashes(), i);
      assert.equal(client.getBackoffRemainingMs(), 0);
    }

    await assert.rejects(
      () => client.request("crash_now", { message: "boom-3" }),
      /boom-3/,
    );
    assert.equal(client.getConsecutiveCrashes(), 3);
    assert.ok(client.getBackoffRemainingMs() > 0);

    // Immediate retry must fail fast while inside backoff window.
    await assert.rejects(() => client.request("ping"), /backing off/);

    // After backoff expires, a successful response resets consecutive crash count.
    await new Promise((r) => setTimeout(r, client.getBackoffRemainingMs() + 100));
    const pong = await client.request("ping");
    assert.deepEqual(pong, { pong: true });
    assert.equal(client.getConsecutiveCrashes(), 0);
    assert.equal(client.getBackoffRemainingMs(), 0);
  } finally {
    await client.shutdown();
  }
});

test("ViceRpcClient handles notify after worker exit/stdin close and fast-fails spawn shutdown", async () => {
  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
  });
  try {
    await client.request("ping");
    await assert.rejects(() => client.request("crash_now", { message: "bye" }), /bye/);
    // Must not throw or trigger an unhandled 'error' (EPIPE) event on stdin.
    assert.equal(client.notify("cancel", { pane_id: "p1" }), false);
  } finally {
    await client.shutdown();
  }

  // Spawn error shutdown must return immediately rather than waiting 1500ms.
  const bad = new ViceRpcClient({
    command: "nonexistent-vice-binary-xyz-999",
    args: [],
    requestTimeoutMs: 2000,
  });
  const t0 = Date.now();
  await assert.rejects(() => bad.request("ping"), /spawn error/);
  await bad.shutdown();
  assert.ok(Date.now() - t0 < 1000, "spawn-failed shutdown should not wait 1500ms");
});

test("ViceRpcClient sends cancel notification on request timeout", async () => {
  const client = new ViceRpcClient({
    command: process.execPath,
    args: [FAKE_SERVER_SCRIPT],
    requestTimeoutMs: 5000,
  });
  try {
    // Warm up worker spawn so the 50ms timeout measures RPC latency, not Node startup.
    await client.request("ping");
    await assert.rejects(() => client.request("slow", { delayMs: 400 }, 50), /RPC timeout/);
    const { notifications } = await client.request("get_notifications");
    assert.ok(notifications.some((n) => n.method === "cancel" && typeof n.params.request_id === "number"));
  } finally {
    await client.shutdown();
  }
});

test("buildRpcCommandCandidates and selectRpcCommandCandidate handle platform fallback", () => {
  const { buildRpcCommandCandidates, selectRpcCommandCandidate } = require("../dist/protocol");

  const explicit = buildRpcCommandCandidates("  /opt/venv/bin/python  ", "linux");
  assert.deepEqual(explicit, [
    { command: "/opt/venv/bin/python", args: ["-m", "vice_core", "serve"], probeArgs: [] },
  ]);

  const posix = buildRpcCommandCandidates("", "linux");
  assert.deepEqual(
    posix.map((c) => c.command),
    ["vice", "python3", "python"],
  );
  const darwin = buildRpcCommandCandidates("", "darwin");
  assert.deepEqual(
    darwin.map((c) => c.command),
    ["vice", "python3", "python"],
  );
  const win = buildRpcCommandCandidates("", "win32");
  assert.deepEqual(
    win.map((c) => c.command),
    ["vice", "py", "python", "python3"],
  );
  assert.deepEqual(win[1].args, ["-3", "-m", "vice_core", "serve"]);

  const picked = selectRpcCommandCandidate(posix, (c) => c.command === "python3");
  assert.equal(picked.command, "python3");
  assert.deepEqual(picked.args, ["-m", "vice_core", "serve"]);

  const fallback = selectRpcCommandCandidate(posix, () => false);
  assert.equal(fallback.command, "vice");
});

test("shouldApplyCompileResult gates out-of-order and regressed buffer_tick responses", () => {
  const { shouldApplyCompileResult } = require("../dist/protocol");

  const gate = { latestSeq: 3, lastAppliedSeq: 1, lastAppliedTick: 10 };
  assert.equal(shouldApplyCompileResult(gate, 2, 11), false); // older than latestSeq
  assert.equal(shouldApplyCompileResult(gate, 1, 12), false); // already applied seq
  assert.equal(shouldApplyCompileResult(gate, 3, 9), false); // regressed buffer_tick
  assert.equal(shouldApplyCompileResult(gate, 3, 10), true); // same tick, newer seq (e.g. flag change)
  assert.equal(shouldApplyCompileResult(gate, 3, 12), true); // newer tick and seq
  assert.equal(shouldApplyCompileResult(gate, 3, null), true); // missing tick still gated by seq
});

test("bidirectional line mapping handles primary files, headers, and unmapped lines", () => {
  const { mapSourceLineToAsmLines, mapAsmLineToSourceLine } = require("../dist/protocol");

  const result = {
    schema_version: "1.0",
    ok: true,
    files: ["main.c", "header.h"],
    lines: [
      { asm_line: 1, text: "f:", kind: "label", source_file_id: null, source_line: null },
      { asm_line: 2, text: "  mov eax, 1", kind: "instruction", source_file_id: 0, source_line: 3 },
      { asm_line: 3, text: "  add eax, 2", kind: "instruction", source_file_id: 0, source_line: 3 },
      { asm_line: 4, text: "  nop", kind: "instruction", source_file_id: 1, source_line: 7 },
    ],
    mappings: {
      source_to_asm: { "3": [3, 2, 2] },
      asm_to_source: {
        "2": { file_id: 0, line: 3 },
        "4": { file_id: 1, line: 7 },
      },
    },
    diagnostics: [],
    raw_stderr: "",
  };

  assert.deepEqual(mapSourceLineToAsmLines(result, 2), [1, 2]);
  assert.deepEqual(mapSourceLineToAsmLines(result, 9), []);
  assert.deepEqual(mapSourceLineToAsmLines({ ...result, ok: false }, 2), []);

  assert.equal(mapAsmLineToSourceLine(result, 1), 2);
  // Falls back to `result.lines` when `asm_to_source` omits a line.
  assert.equal(mapAsmLineToSourceLine(result, 2), 2);
  // Header-mapped lines (file_id !== 0) never jump primary source.
  assert.equal(mapAsmLineToSourceLine(result, 3), null);
  assert.equal(mapAsmLineToSourceLine(result, 0), null);
});

function parseRegistryDict(src, name) {
  const re = new RegExp(`${name}\\s*:\\s*dict\\[str,\\s*str\\]\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`);
  const match = re.exec(src);
  assert.ok(match, `failed to locate ${name} in registry.py`);
  const map = new Map();
  const entryRe = /"([^"]+)"\s*:\s*"([^"]+)"/g;
  let m;
  while ((m = entryRe.exec(match[1])) !== null) {
    map.set(m[1], m[2]);
  }
  assert.ok(map.size > 0, `parsed empty ${name} from registry.py`);
  return map;
}

test("LANGUAGE_ID_MAP and EXTENSION_TO_FILETYPE match vice-core registry.py", () => {
  const { LANGUAGE_ID_MAP, EXTENSION_TO_FILETYPE } = require("../dist/protocol");
  const registrySrc = fs.readFileSync(
    path.join(__dirname, "..", "..", "..", "src", "vice_core", "registry.py"),
    "utf8",
  );
  const filetypeToLang = parseRegistryDict(registrySrc, "_FILETYPE_TO_LANG");
  const extToLang = parseRegistryDict(registrySrc, "_EXT_TO_LANG");
  const validLangs = new Set(filetypeToLang.values());

  for (const [langId, target] of Object.entries(LANGUAGE_ID_MAP)) {
    assert.ok(
      validLangs.has(target),
      `LANGUAGE_ID_MAP[${langId}]='${target}' is not in registry.py _FILETYPE_TO_LANG values`,
    );
  }
  for (const [ext, target] of Object.entries(EXTENSION_TO_FILETYPE)) {
    assert.ok(
      validLangs.has(target),
      `EXTENSION_TO_FILETYPE[${ext}]='${target}' is not in registry.py _FILETYPE_TO_LANG values`,
    );
    if (extToLang.has(ext)) {
      assert.equal(
        target,
        extToLang.get(ext),
        `EXTENSION_TO_FILETYPE[${ext}] mismatch vs registry.py _EXT_TO_LANG`,
      );
    }
  }

  for (const unsupported of [
    "wgsl",
    "spirv",
    "llvm",
    "llvm-ir",
    "wat",
    "wast",
    "typescript",
    "typescriptreact",
    "javascriptreact",
  ]) {
    assert.equal(LANGUAGE_ID_MAP[unsupported], undefined, `must not map ${unsupported}`);
  }
  for (const unsupportedExt of [".wgsl", ".spv", ".ll", ".wat", ".wast", ".ts", ".tsx", ".jsx"]) {
    assert.equal(EXTENSION_TO_FILETYPE[unsupportedExt], undefined, `must not map ${unsupportedExt}`);
  }

  assert.equal(mapLanguageIdToFiletype("plaintext", "kernel.hip"), "hip");
  assert.equal(mapLanguageIdToFiletype("plaintext", "app.odin"), "odin");
  assert.equal(mapLanguageIdToFiletype("plaintext", "app.nim"), "nim");
  assert.equal(mapLanguageIdToFiletype("plaintext", "script.lua"), "lua");
  assert.equal(mapLanguageIdToFiletype("plaintext", "app.js"), "javascript");
});
