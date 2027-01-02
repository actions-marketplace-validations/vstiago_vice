"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  PYTHON_INFO_PROBE_ARGS,
  buildEnvWithPythonPath,
  buildMissingCompilerPrompt,
  buildMissingEngineMessage,
  buildSafePythonEnv,
  discoverRpcEngine,
  findBundledCoreDir,
  formatHealthReport,
  getViceInstallCommand,
  isSpawnNotFoundError,
  isSupportedPythonVersion,
  isUntrustedPythonPathIgnored,
  isWindowsStorePythonStub,
  parsePythonProbeOutput,
  resolveExecutableOnPath,
  resolveGlobalPythonPath,
} = require("../dist/protocol");

test("discoverRpcEngine enforces exact priority order and application-scope trust boundaries", () => {
  const calls = [];
  const bundled = "/ext/bundled";

  // 1. Global vice.pythonPath wins over `vice` and system Python (preinstalled vice_core).
  const resGlobalInstalled = discoverRpcEngine({
    globalPythonPath: "/opt/venv/bin/python",
    workspaceTrusted: true,
    platform: "linux",
    bundledDir: bundled,
    probe: (cmd, args) => {
      calls.push([cmd, args[0]]);
      return { status: 0, stdout: "3.12|1|/opt/venv/bin/python\n" };
    },
  });
  assert.equal(resGlobalInstalled.candidate.source, "pythonPath");
  assert.equal(resGlobalInstalled.candidate.command, "/opt/venv/bin/python");
  assert.deepEqual(resGlobalInstalled.candidate.args, ["-P", "-m", "vice_core", "serve"]);
  assert.equal(resGlobalInstalled.candidate.env.PYTHONSAFEPATH, "1");
  assert.equal(resGlobalInstalled.candidate.env.PYTHONPATH, undefined);
  assert.equal(calls.length, 1);
  assert.equal(PYTHON_INFO_PROBE_ARGS.includes("-P"), false);

  // 1b. Global vice.pythonPath without vice_core falls back to bundled core via PYTHONPATH.
  const baseEnv = { PATH: "/usr/bin" };
  const resGlobalBundled = discoverRpcEngine({
    globalPythonPath: "/opt/venv/bin/python",
    workspaceTrusted: true,
    platform: "linux",
    baseEnv,
    bundledDir: bundled,
    probe: () => ({ status: 0, stdout: "3.11|0|/opt/venv/bin/python\n" }),
  });
  assert.equal(resGlobalBundled.candidate.source, "pythonPath+bundled");
  assert.deepEqual(resGlobalBundled.candidate.args, ["-P", "-m", "vice_core", "serve"]);
  assert.equal(resGlobalBundled.candidate.env.PYTHONSAFEPATH, "1");
  assert.equal(resGlobalBundled.candidate.env.PYTHONPATH, bundled);
  assert.equal(baseEnv.PYTHONPATH, undefined, "baseEnv must never be mutated");
  assert.equal(baseEnv.PYTHONSAFEPATH, undefined, "baseEnv must never be mutated");

  // 1c. Invalid explicit vice.pythonPath does NOT fall through to `vice` or system Python.
  const triedAfterInvalid = [];
  const resGlobalBad = discoverRpcEngine({
    globalPythonPath: "/opt/broken/python",
    workspaceTrusted: true,
    platform: "linux",
    bundledDir: bundled,
    probe: (cmd) => {
      triedAfterInvalid.push(cmd);
      if (cmd === "/opt/broken/python") {
        return { status: 0, stdout: "3.10|1|/opt/broken/python\n" };
      }
      return { status: 0, stdout: "3.12|1|/usr/bin/python3\n" };
    },
  });
  assert.equal(resGlobalBad.candidate, null);
  assert.equal(resGlobalBad.reason, "configured_python_invalid");
  assert.deepEqual(triedAfterInvalid, ["/opt/broken/python"]);

  // 2. Workspace-only vice.pythonPath is ignored; `vice` on PATH beats system Python + bundled.
  const wsOnly = resolveGlobalPythonPath({ workspaceValue: "/evil/python" }, true);
  assert.equal(wsOnly, "");
  const resVice = discoverRpcEngine({
    globalPythonPath: wsOnly,
    workspaceTrusted: true,
    platform: "linux",
    bundledDir: bundled,
    probe: (cmd) => {
      if (cmd === "vice") {
        return { status: 0, stdout: "vice-core 0.9.2\n" };
      }
      return { status: 0, stdout: "3.12|1|/usr/bin/python3\n" };
    },
  });
  assert.equal(resVice.candidate.source, "vice-cli");
  assert.equal(resVice.candidate.command, "vice");
  assert.deepEqual(resVice.candidate.args, ["serve"]);

  // 3. Untrusted workspace ignores global vice.pythonPath and uses `vice` or bundled core.
  const resUntrusted = discoverRpcEngine({
    globalPythonPath: "/opt/custom/python",
    workspaceTrusted: false,
    platform: "linux",
    bundledDir: bundled,
    probe: (cmd) => {
      if (cmd === "/opt/custom/python") {
        throw new Error("must not probe vice.pythonPath in untrusted workspace");
      }
      if (cmd === "vice") {
        return { status: null, error: "ENOENT" };
      }
      if (cmd === "python3") {
        return { status: 0, stdout: "3.12|0|/usr/bin/python3\n" };
      }
      return { status: null };
    },
  });
  assert.equal(resUntrusted.candidate.source, "system-python+bundled");
  assert.equal(resUntrusted.candidate.command, "python3");
  assert.deepEqual(resUntrusted.candidate.args, ["-P", "-m", "vice_core", "serve"]);
  assert.equal(resUntrusted.candidate.env.PYTHONSAFEPATH, "1");
  assert.equal(resUntrusted.candidate.env.PYTHONPATH, bundled);
  assert.equal(isUntrustedPythonPathIgnored(resUntrusted), true);
  assert.ok(resUntrusted.notes.some((n) => n.includes("untrusted workspace")));
});

test("Windows Store WindowsApps stubs are filtered before and after probing", () => {
  assert.equal(
    isWindowsStorePythonStub("C:\\Mock\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe"),
    true,
  );
  assert.equal(
    isWindowsStorePythonStub("c:/mock/appdata/local/microsoft/windowsapps/python3.exe"),
    true,
  );
  assert.equal(
    isWindowsStorePythonStub("C:\\MOCK\\MICROSOFT\\WINDOWSAPPS\\Python3.12.exe"),
    true,
  );
  assert.equal(isWindowsStorePythonStub("C:\\Python312\\python.exe"), false);
  assert.equal(isWindowsStorePythonStub("/usr/bin/python3"), false);

  // Explicit WindowsApps stub in vice.pythonPath is rejected without probing.
  const stubPath = "C:\\Mock\\Local\\Microsoft\\WindowsApps\\python.exe";
  const resStubCfg = discoverRpcEngine({
    globalPythonPath: stubPath,
    platform: "win32",
    bundledDir: "C:\\Ext\\bundled",
    probe: () => {
      throw new Error("must not spawn WindowsApps stub");
    },
  });
  assert.equal(resStubCfg.candidate, null);
  assert.equal(resStubCfg.reason, "configured_python_invalid");

  // PATH scanner skips relative entries, .cmd/.bat scripts, and WindowsApps stubs.
  const existing = new Set([
    ".\\python.exe",
    "c:\\batch\\python.cmd",
    "c:\\batch\\python.bat",
    "c:\\mock\\local\\microsoft\\windowsapps\\python.exe",
    "c:\\python312\\python.exe",
  ]);
  const winEnv = {
    Path: ".;C:\\Batch;C:\\Mock\\Local\\Microsoft\\WindowsApps;C:\\Python312",
    pathext: ".CMD;.BAT;.EXE",
  };
  const resolved = resolveExecutableOnPath(
    "python",
    winEnv,
    "win32",
    (p) => existing.has(p.toLowerCase()),
  );
  assert.equal(resolved.toLowerCase(), "c:\\python312\\python.exe");
  assert.equal(
    resolveExecutableOnPath("python.cmd", winEnv, "win32", () => true),
    null,
  );
  assert.equal(
    resolveExecutableOnPath("python3", { PATH: ".:relative/bin:/usr/bin" }, "linux", (p) =>
      p === "/usr/bin/python3",
    ),
    "/usr/bin/python3",
  );

  // Windows candidate order tries `py -3`, skipping it if sys.executable is a WindowsApps stub.
  const probed = [];
  const resWin = discoverRpcEngine({
    globalPythonPath: "",
    platform: "win32",
    baseEnv: { pythonpath: "C:\\Extra", pythonsafepath: "0" },
    bundledDir: "C:\\Ext\\bundled",
    resolveOnPath: (cmd) => {
      if (cmd === "vice") {
        return null;
      }
      if (cmd === "py") {
        return "C:\\Windows\\py.exe";
      }
      if (cmd === "python") {
        return "C:\\Python312\\python.exe";
      }
      return null;
    },
    probe: (cmd, args) => {
      probed.push([cmd, args[0]]);
      if (cmd === "C:\\Windows\\py.exe") {
        return { status: 0, stdout: `3.12|0|${stubPath}\n` };
      }
      return { status: 0, stdout: "3.12|0|C:\\Python312\\python.exe\n" };
    },
  });
  assert.deepEqual(probed, [
    ["C:\\Windows\\py.exe", "-3"],
    ["C:\\Python312\\python.exe", "-c"],
  ]);
  assert.equal(resWin.candidate.source, "system-python+bundled");
  assert.equal(resWin.candidate.command, "C:\\Python312\\python.exe");
  assert.deepEqual(resWin.candidate.args, ["-P", "-m", "vice_core", "serve"]);
  assert.equal(resWin.candidate.env.PYTHONPATH, "C:\\Ext\\bundled;C:\\Extra");
  assert.equal(resWin.candidate.env.PYTHONSAFEPATH, "1");
  assert.equal(resWin.candidate.env.pythonpath, undefined);
  assert.equal(resWin.candidate.env.pythonsafepath, undefined);
});

test("Python version gating rejects 3.10 and accepts 3.11+ and reports vice_core_missing", () => {
  assert.equal(isSupportedPythonVersion(3, 10), false);
  assert.equal(isSupportedPythonVersion(2, 7), false);
  assert.equal(isSupportedPythonVersion(3, 11), true);
  assert.equal(isSupportedPythonVersion(3, 12), true);
  assert.equal(isSupportedPythonVersion(4, 0), true);

  const resTooOld = discoverRpcEngine({
    globalPythonPath: "",
    platform: "linux",
    bundledDir: "/ext/bundled",
    probe: (cmd) => {
      if (cmd === "vice") {
        return { status: null };
      }
      return { status: 0, stdout: "3.10|1|/usr/bin/python3\n" };
    },
  });
  assert.equal(resTooOld.candidate, null);
  assert.equal(resTooOld.reason, "python_too_old");

  const resNoCore = discoverRpcEngine({
    globalPythonPath: "",
    platform: "linux",
    bundledDir: null,
    probe: (cmd) => {
      if (cmd === "vice") {
        return { status: null };
      }
      if (cmd === "python3") {
        return { status: 0, stdout: "3.11|0|/usr/bin/python3\n" };
      }
      return { status: null };
    },
  });
  assert.equal(resNoCore.candidate, null);
  assert.equal(resNoCore.reason, "vice_core_missing");

  const resMissingAll = discoverRpcEngine({
    globalPythonPath: "",
    platform: "linux",
    bundledDir: "/ext/bundled",
    probe: () => ({ status: null }),
  });
  assert.equal(resMissingAll.candidate, null);
  assert.equal(resMissingAll.reason, "python_missing");
});

test("buildEnvWithPythonPath, parsePythonProbeOutput, and findBundledCoreDir handle edge cases", () => {
  const safeWin = buildSafePythonEnv({ pythonsafepath: "0", PATH: "C:\\Bin" }, "win32");
  assert.equal(safeWin.PYTHONSAFEPATH, "1");
  assert.equal(safeWin.pythonsafepath, undefined);

  const posixBase = { PYTHONPATH: "/a:/ext/bundled:/b:/a" };
  const posixEnv = buildEnvWithPythonPath(posixBase, "/ext/bundled", "linux");
  assert.equal(posixEnv.PYTHONPATH, "/ext/bundled:/a:/b");
  assert.equal(posixEnv.PYTHONSAFEPATH, "1");
  assert.equal(posixBase.PYTHONPATH, "/a:/ext/bundled:/b:/a");

  const winBase = {
    pythonpath: "C:\\ext\\bundled;C:\\Existing;c:\\existing",
    PythonPath: "C:\\Dup",
    pythonsafepath: "0",
  };
  const winEnv = buildEnvWithPythonPath(winBase, "C:\\Ext\\bundled", "win32");
  assert.equal(winEnv.PYTHONPATH, "C:\\Ext\\bundled;C:\\Existing");
  assert.equal(winEnv.PYTHONSAFEPATH, "1");
  assert.equal(winEnv.pythonpath, undefined);
  assert.equal(winEnv.PythonPath, undefined);
  assert.equal(winEnv.pythonsafepath, undefined);
  assert.equal(winBase.pythonpath, "C:\\ext\\bundled;C:\\Existing;c:\\existing");

  assert.deepEqual(parsePythonProbeOutput("warning noise\n3.12|0|/usr/bin/python3\n"), {
    major: 3,
    minor: 12,
    hasViceCore: false,
    executable: "/usr/bin/python3",
  });
  assert.equal(parsePythonProbeOutput("not valid"), null);
  assert.equal(parsePythonProbeOutput(""), null);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vice-bundled-dir-"));
  try {
    const ext = path.join(tmp, "ext");
    const entry = path.join(ext, "bundled", "vice_core", "__main__.py");
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, "", "utf8");

    const isReg = (p) => {
      try {
        const s = fs.lstatSync(p);
        return s.isFile() && !s.isSymbolicLink();
      } catch {
        return false;
      }
    };
    assert.equal(findBundledCoreDir(ext, isReg, process.platform), path.join(ext, "bundled"));
    assert.equal(findBundledCoreDir(path.join(tmp, "missing"), isReg, process.platform), null);

    // Symlinked __main__.py must be rejected by no-follow check.
    const symExt = path.join(tmp, "sym-ext");
    const symEntry = path.join(symExt, "bundled", "vice_core", "__main__.py");
    fs.mkdirSync(path.dirname(symEntry), { recursive: true });
    let madeSym = false;
    try {
      fs.symlinkSync(entry, symEntry);
      madeSym = true;
    } catch {
      // Ignore on restricted Windows environments.
    }
    if (madeSym) {
      assert.equal(findBundledCoreDir(symExt, isReg, process.platform), null);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("recovery helpers format platform install commands, prompts, ENOENT detection, and health reports", () => {
  assert.equal(getViceInstallCommand("linux"), "python3 -m pip install vice-core");
  assert.equal(getViceInstallCommand("darwin"), "python3 -m pip install vice-core");
  assert.equal(getViceInstallCommand("win32"), "py -3 -m pip install vice-core");

  assert.match(buildMissingEngineMessage("configured_python_invalid", "/bad/py"), /\/bad\/py/);
  assert.match(buildMissingEngineMessage("python_too_old"), /3\.11\+/);
  assert.match(buildMissingEngineMessage("vice_core_missing"), /vice-core/);
  assert.match(buildMissingEngineMessage("python_missing"), /Python 3\.11\+/);
  assert.match(buildMissingEngineMessage("python_missing", "", true), /untrusted workspaces/);
  assert.match(buildMissingEngineMessage("vice_core_missing", "", true), /untrusted workspaces/);
  assert.doesNotMatch(buildMissingEngineMessage("python_missing", "", true), /\.\s*\(/);
  assert.doesNotMatch(buildMissingEngineMessage("vice_core_missing"), /\.\./);

  const p1 = buildMissingCompilerPrompt("auto", "rust", "No available compiler for 'rust'");
  assert.equal(p1.key, "auto|rust");
  assert.equal(p1.message, "vice: No available compiler for 'rust'");
  const p2 = buildMissingCompilerPrompt("", "", "");
  assert.equal(p2.key, "auto|unknown");
  assert.match(p2.message, /No available compiler/);

  assert.equal(isSpawnNotFoundError(new Error("vice serve spawn error: spawn vice ENOENT")), true);
  assert.equal(isSpawnNotFoundError(new Error("RPC timeout after 15000ms")), false);

  const report = formatHealthReport(
    {
      candidate: {
        command: "python3",
        args: ["-P", "-m", "vice_core", "serve"],
        env: { PYTHONPATH: "/ext/bundled" },
        source: "system-python+bundled",
        pythonVersion: "3.12",
      },
      reason: null,
      notes: ["skipped 'vice' (not found on PATH)"],
    },
    {
      version: "0.9.2",
      schema_version: 1,
      python: "3.12.0",
      platform: "linux",
      compilers: [
        {
          id: "clang",
          name: "Clang",
          executable: "/usr/bin/clang",
          languages: ["c", "cpp"],
          available: true,
          version: "18.0",
          target: "x86_64-linux-gnu",
          source: "builtin",
        },
      ],
      demanglers: { "llvm-cxxfilt": "/usr/bin/llvm-cxxfilt" },
    },
  );
  assert.ok(report.some((ln) => ln.includes("[system-python+bundled]")));
  assert.ok(report.some((ln) => ln.includes("clang")));
  assert.ok(report.some((ln) => ln.includes("llvm-cxxfilt")));
});
