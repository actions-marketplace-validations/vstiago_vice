"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  ACTION_HUB_COMMAND,
  FLAG_HISTORY_STORAGE_KEY,
  MAX_BANNER_UNTRUSTED_FILES,
  MAX_FLAG_HISTORY,
  MAX_FLAG_HISTORY_ENTRY_LENGTH,
  OPT_LEVEL_CHOICES,
  buildActionHubItems,
  buildComparePresets,
  buildTrustQuickPickItems,
  buildUntrustedBannerMessage,
  buildUntrustedBannerPlan,
  extractOptBadge,
  formatDisplayPath,
  formatFlagsForInput,
  formatStatusBarSummary,
  normalizePathKey,
  parseCompareSpec,
  parseCompilerListResponse,
  parseFlagHistory,
  parseGitSnapshotResponse,
  parseUntrustedDiscoveryResponse,
  planComparePaneReuse,
  pushFlagHistory,
  sanitizeSingleLineLabel,
  shiftDiffCueLines,
  sortCompilersForPicker,
  splitCompilerFlags,
  supportsOptLevelClient,
} = require("../dist/protocol");

const VSCODE_DIR = path.resolve(__dirname, "..");
const PKG_PATH = path.join(VSCODE_DIR, "package.json");
const PROTOCOL_TS = path.join(VSCODE_DIR, "src", "protocol.ts");

test("extractOptBadge handles Clang/GCC, MSVC, Rust, Zig, Swift, OCaml, Nim, Odin, SPIR-V, Python, and non-opt compilers", () => {
  assert.equal(extractOptBadge("clang", ["-std=c++20", "-O2", "-march=native"]), "-O2");
  assert.equal(extractOptBadge("gcc", ["-O0", "-O3"]), "-O3");
  assert.equal(extractOptBadge("clang", ["-Os"]), "-Os");
  assert.equal(extractOptBadge("clang", ["-Oz"]), "-Oz");
  assert.equal(extractOptBadge("gcc", ["-Og"]), "-Og");
  assert.equal(extractOptBadge("clang", ["-Ofast"]), "-Ofast");
  assert.equal(extractOptBadge("clang", ["-std=c++20", "--", "-O3"]), null);
  assert.equal(extractOptBadge("clang", []), null);

  assert.equal(extractOptBadge("msvc", ["/Od", "/W4"]), "/Od");
  assert.equal(extractOptBadge("cl", ["/W4", "/O2"]), "/O2");
  assert.equal(extractOptBadge("msvc", ["-Os"]), "-Os");

  assert.equal(extractOptBadge("zig", ["-OReleaseFast"]), "-OReleaseFast");
  assert.equal(extractOptBadge("zig", ["-O", "Debug"]), "-ODebug");
  assert.equal(extractOptBadge("zig", ["-O", "ReleaseSmall"]), "-OReleaseSmall");

  assert.equal(extractOptBadge("swift", ["-Onone"]), "-Onone");
  assert.equal(extractOptBadge("swiftc", ["-Osize"]), "-Osize");

  assert.equal(extractOptBadge("ocaml", ["-Oclassic"]), "-Oclassic");
  assert.equal(extractOptBadge("nim", ["--opt:speed"]), "--opt:speed");
  assert.equal(extractOptBadge("odin", ["-o:size"]), "-o:size");
  assert.equal(extractOptBadge("spirv", ["-Od"]), "-Od");

  assert.equal(extractOptBadge("rustc", ["-C", "opt-level=3"]), "opt-level=3");
  assert.equal(extractOptBadge("rust", ["-Copt-level=s"]), "opt-level=s");
  assert.equal(extractOptBadge("rustc", ["--codegen=opt-level=z"]), "opt-level=z");
  assert.equal(extractOptBadge("rustc", ["-O"]), "-O");

  assert.equal(extractOptBadge("python-dis", ["-O"]), "-O");
  assert.equal(extractOptBadge("python", ["-OO"]), "-OO");
  assert.equal(extractOptBadge("python-ast", ["--optimize=2"]), "--optimize=2");

  for (const id of ["go", "java", "node-v8", "sqlite", "mlir"]) {
    assert.equal(supportsOptLevelClient(id), false, `${id} should not support opt flags`);
    assert.equal(extractOptBadge(id, ["-O2"]), null, `${id} should ignore -O2`);
  }
});

test("formatStatusBarSummary produces crisp pill text and warning/error flags", () => {
  assert.deepEqual(formatStatusBarSummary({ compilerId: "clang", extraArgs: ["-O2"] }), {
    text: "$(chip) clang · -O2",
    isWarning: false,
    isError: false,
  });
  assert.deepEqual(formatStatusBarSummary({ compilerId: "go", extraArgs: ["-O2"] }), {
    text: "$(chip) go",
    isWarning: false,
    isError: false,
  });
  assert.deepEqual(
    formatStatusBarSummary({ compilerId: "clang", extraArgs: ["-O3"], isStale: true }),
    {
      text: "$(warning) clang · -O3 (stale)",
      isWarning: true,
      isError: false,
    },
  );
  assert.deepEqual(
    formatStatusBarSummary({ compilerId: "clang", extraArgs: ["-O3"], isFailed: true }),
    {
      text: "$(error) clang failed",
      isWarning: false,
      isError: true,
    },
  );
  assert.deepEqual(
    formatStatusBarSummary({ compilerId: "gcc", extraArgs: ["-Os"], isCompiling: true }),
    {
      text: "$(sync~spin) gcc · -Os",
      isWarning: false,
      isError: false,
    },
  );
});

test("splitCompilerFlags preserves Windows backslashes and quoted values linearly", () => {
  assert.deepEqual(splitCompilerFlags("-O3 -march=native"), ["-O3", "-march=native"]);
  assert.deepEqual(splitCompilerFlags('-I"C:\\Program Files\\SDK\\include" -DFOO=1'), [
    "-IC:\\Program Files\\SDK\\include",
    "-DFOO=1",
  ]);
  assert.deepEqual(splitCompilerFlags("'-DMSG=hello world' -O2"), ["-DMSG=hello world", "-O2"]);
  assert.deepEqual(splitCompilerFlags("   \t\n  "), []);
});

test("buildActionHubItems builds separated groups, hides opt levels when unsupported, and toggles showOutput", () => {
  const clangItems = buildActionHubItems({
    compilerId: "clang",
    compilerTarget: "x86_64-unknown-linux-gnu",
    extraArgs: ["-std=c++20", "-O2"],
    syntax: "intel",
    demangle: true,
    showMetrics: true,
    remarksMode: "missed",
    showSourceHeat: false,
    hasError: false,
  });
  const seps = clangItems.filter((i) => i.kind === "separator").map((i) => i.label);
  assert.deepEqual(seps, ["Optimization Level", "Compiler & Flags", "Toggles & View"]);
  const optItems = clangItems.filter((i) => i.kind === "action" && i.id === "optLevel");
  assert.equal(optItems.length, OPT_LEVEL_CHOICES.length);
  const o2 = optItems.find((i) => i.level === "2");
  assert.ok(o2 && o2.label.includes("$(check)") && o2.description === "current");
  assert.equal(
    clangItems.some((i) => i.kind === "action" && i.id === "showOutput"),
    false,
  );

  const msvcOd = buildActionHubItems({
    compilerId: "msvc",
    extraArgs: ["/Od"],
    syntax: "intel",
    demangle: true,
    showMetrics: false,
    remarksMode: "off",
    showSourceHeat: false,
    hasError: true,
  });
  const o0 = msvcOd.find((i) => i.kind === "action" && i.id === "optLevel" && i.level === "0");
  assert.ok(o0 && o0.label.includes("$(check)"));
  assert.equal(
    msvcOd.some((i) => i.kind === "action" && i.id === "showOutput"),
    true,
  );

  const goItems = buildActionHubItems({
    compilerId: "go",
    extraArgs: [],
    syntax: "att",
    demangle: false,
    showMetrics: false,
    remarksMode: "off",
    showSourceHeat: true,
  });
  assert.equal(
    goItems.some((i) => i.kind === "action" && i.id === "optLevel"),
    false,
  );
  const goSyntax = goItems.find((i) => i.kind === "action" && i.id === "toggleSyntax");
  assert.ok(goSyntax && goSyntax.label.includes("att → intel"));
});

test("parseFlagHistory and pushFlagHistory enforce MRU order, deduplication, and MAX_FLAG_HISTORY cap", () => {
  assert.equal(MAX_FLAG_HISTORY, 20);
  assert.equal(FLAG_HISTORY_STORAGE_KEY, "vice.flagHistory");
  assert.deepEqual(parseFlagHistory(null), []);
  assert.deepEqual(parseFlagHistory(["-O2", "  ", 42, "-O2", " -O3 "]), ["-O2", "-O3"]);

  let hist = [];
  for (let i = 1; i <= 25; i += 1) {
    hist = pushFlagHistory(hist, `-DFOO=${i}`);
  }
  assert.equal(hist.length, 20);
  assert.equal(hist[0], "-DFOO=25");
  assert.equal(hist[19], "-DFOO=6");

  // Re-entering an existing entry moves it to front without duplicates.
  hist = pushFlagHistory(hist, "-DFOO=10");
  assert.equal(hist.length, 20);
  assert.equal(hist[0], "-DFOO=10");
  assert.equal(hist.filter((item) => item === "-DFOO=10").length, 1);

  // Empty/whitespace entries are ignored.
  assert.deepEqual(pushFlagHistory(hist, "   "), hist);
});

test("parseCompilerListResponse and sortCompilersForPicker handle valid and malformed payloads", () => {
  assert.deepEqual(parseCompilerListResponse(null), []);
  assert.deepEqual(parseCompilerListResponse({ compilers: "nope" }), []);
  const parsed = parseCompilerListResponse({
    compilers: [
      { id: "", available: true },
      {
        id: "gcc",
        name: "GCC",
        executable: "gcc",
        languages: ["c", "cpp"],
        available: true,
        version: "13.2",
        target: "x86_64-linux-gnu",
        source: "builtin",
      },
      {
        id: "rustc",
        name: "rustc",
        executable: "rustc",
        languages: ["rust"],
        available: true,
        version: "1.80",
        target: "x86_64-linux-gnu",
        source: "builtin",
      },
      {
        id: "clang",
        name: "Clang",
        executable: "",
        languages: ["c", "cpp"],
        available: false,
        version: "",
        target: "",
        source: "builtin",
      },
      "invalid-entry",
    ],
  });
  assert.equal(parsed.length, 3);
  const grouped = sortCompilersForPicker(parsed, "cpp");
  assert.deepEqual(grouped.matching.map((c) => c.id), ["gcc"]);
  assert.deepEqual(grouped.otherAvailable.map((c) => c.id), ["rustc"]);
  assert.deepEqual(grouped.unavailable.map((c) => c.id), ["clang"]);
});

test("buildComparePresets, parseCompareSpec, and planComparePaneReuse cover presets, validation, and 2-pane reuse", () => {
  const savedPresets = buildComparePresets({
    compilerId: "clang",
    isSavedFile: true,
    availableCompilers: new Set(["clang", "gcc"]),
  });
  assert.deepEqual(
    savedPresets.map((p) => p.id),
    ["preset:o0-o3", "preset:o0-o2", "preset:clang-gcc", "preset:git-head", "custom-2step", "custom-input"],
  );
  assert.equal(savedPresets.find((p) => p.id === "preset:clang-gcc").disabled, false);
  assert.equal(savedPresets.find((p) => p.id === "preset:git-head").disabled, false);

  const unsavedNoGcc = buildComparePresets({
    compilerId: "go",
    isSavedFile: false,
    availableCompilers: new Set(["clang"]),
  });
  assert.equal(unsavedNoGcc.some((p) => p.id === "preset:o0-o3"), false);
  assert.equal(unsavedNoGcc.find((p) => p.id === "preset:clang-gcc").disabled, true);
  assert.match(unsavedNoGcc.find((p) => p.id === "preset:clang-gcc").description, /gcc not installed/);
  assert.equal(unsavedNoGcc.find((p) => p.id === "preset:git-head").disabled, true);
  assert.match(unsavedNoGcc.find((p) => p.id === "preset:git-head").description, /save file first/);

  assert.deepEqual(parseCompareSpec("-O0 vs -O3"), {
    ok: true,
    left: { compiler: "auto", args: ["-O0"] },
    right: { compiler: "auto", args: ["-O3"] },
  });
  assert.deepEqual(parseCompareSpec('clang -I"C:\\SDK\\inc" -O2 VS gcc -O3'), {
    ok: true,
    left: { compiler: "clang", args: ["-IC:\\SDK\\inc", "-O2"] },
    right: { compiler: "gcc", args: ["-O3"] },
  });
  assert.equal(parseCompareSpec("").ok, false);
  assert.equal(parseCompareSpec("-O0 -O3").ok, false);
  assert.equal(parseCompareSpec("vs -O3").ok, false);
  assert.equal(parseCompareSpec("-O0 vs").ok, false);
  assert.equal(parseCompareSpec("-O0 vs -O2 vs -O3").ok, false);

  assert.equal(planComparePaneReuse(0), "open_both");
  assert.equal(planComparePaneReuse(1), "reuse_left_open_right");
  assert.equal(planComparePaneReuse(2), "reuse_both");
  assert.equal(planComparePaneReuse(3), "reuse_both");
});

test("parseGitSnapshotResponse handles success, failure, and malformed payloads", () => {
  assert.equal(parseGitSnapshotResponse(null).ok, false);
  assert.deepEqual(
    parseGitSnapshotResponse({ ok: false, error: "not a git repo", raw_stderr: "fatal: ..." }),
    { ok: false, label: undefined, error: "not a git repo", raw_stderr: "fatal: ..." },
  );
  assert.deepEqual(
    parseGitSnapshotResponse({
      ok: true,
      ref: "HEAD",
      label: "HEAD:demo.cpp",
      lines: ["main:", "  ret", 99],
      instruction_count: 1,
      line_count: 2,
    }),
    {
      ok: true,
      ref: "HEAD",
      label: "HEAD:demo.cpp",
      lines: ["main:", "  ret"],
      instruction_count: 1,
      line_count: 2,
    },
  );
});

test("discover_untrusted helpers format banners, build QuickPick items, and handle edge cases", () => {
  assert.deepEqual(parseUntrustedDiscoveryResponse(null), { untrusted: [], candidates: [] });
  const parsed = parseUntrustedDiscoveryResponse({
    untrusted: [
      "/repo/.vice.toml",
      "/repo/.vice.toml",
      "/bad\x00path",
      "/repo/build/compile_commands.json",
    ],
    candidates: [
      "/repo/.vice.toml",
      "/repo/build/compile_commands.json",
      "/repo/build-rel/compile_commands.json",
    ],
  });
  assert.deepEqual(parsed.untrusted, ["/repo/.vice.toml", "/repo/build/compile_commands.json"]);
  assert.equal(parsed.candidates.length, 3);

  assert.equal(normalizePathKey("C:\\Repo\\Build\\compile_commands.json", "win32"), "c:/repo/build/compile_commands.json");
  assert.equal(normalizePathKey("/Repo/Build/compile_commands.json", "linux"), "/Repo/Build/compile_commands.json");
  assert.equal(formatDisplayPath("/repo/build/compile_commands.json", "/repo/"), "build/compile_commands.json");
  assert.equal(formatDisplayPath("C:\\other\\dir\\.vice.toml", "C:\\repo"), ".vice.toml");

  assert.equal(buildUntrustedBannerMessage([], "/repo"), "");
  const msg = buildUntrustedBannerMessage(parsed.untrusted, "/repo");
  assert.match(msg, /\.vice\.toml/);
  assert.match(msg, /build\/compile_commands\.json/);
  const manyMsg = buildUntrustedBannerMessage(["/r/a", "/r/b", "/r/c", "/r/d", "/r/e"], "/r");
  assert.match(manyMsg, /\(\+2 more\)/);

  const items = buildTrustQuickPickItems(parsed, "/repo");
  const seps = items.filter((i) => i.kind === "separator").map((i) => i.label);
  assert.deepEqual(seps, ["Untrusted Configs / Build DBs", "Detected (Already Trusted)", "Other"]);
  const fileItems = items.filter((i) => i.kind === "file");
  assert.equal(fileItems.length, 3);
  assert.equal(fileItems[0].untrusted, true);
  assert.equal(fileItems[2].untrusted, false);
  assert.equal(items[items.length - 1].kind, "browse");

  const emptyItems = buildTrustQuickPickItems({ untrusted: [], candidates: [] }, "/repo");
  assert.equal(emptyItems.filter((i) => i.kind === "file").length, 0);
  assert.equal(emptyItems[emptyItems.length - 1].kind, "browse");
});

test("new protocol regexes are linear-time and package.json invariants hold", () => {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.contributes.configuration.properties["vice.pythonPath"].scope, "application");
  assert.equal(
    pkg.contributes.commands.some((c) => c.command === ACTION_HUB_COMMAND),
    false,
    "vice.actionHub should remain an internal command without Command Palette clutter",
  );

  // Quick sanity check that long pathological inputs stay fast for opt badge and compare parsing.
  const start = performance.now();
  extractOptBadge("clang", ["-O".repeat(2000), "-std=c++20"]);
  extractOptBadge("zig", ["-O" + "Debug".repeat(500)]);
  parseCompareSpec(`${"a".repeat(2000)} vs ${"b".repeat(2000)}`);
  formatDisplayPath("/" + "x".repeat(5000) + "/".repeat(5000), "/y");
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 100, `Expected linear-time parsing (<100ms), got ${elapsedMs.toFixed(1)}ms`);

  const src = fs.readFileSync(PROTOCOL_TS, "utf8");
  assert.ok(!src.includes("node:"), "protocol.ts must remain free of node:* imports");
});

test("shiftDiffCueLines and sanitizeSingleLineLabel align Git snapshot header and block header injection", () => {
  assert.equal(sanitizeSingleLineLabel("HEAD:demo.cpp\n; injected\r\nline"), "HEAD:demo.cpp ; injected line");
  assert.equal(sanitizeSingleLineLabel("  \r\n ", "HEAD"), "HEAD");

  assert.deepEqual(
    shiftDiffCueLines({ "1": "added", "4": "changed", "0": "removed", bad: "added" }, 0),
    [
      { line0: 0, kind: "added" },
      { line0: 3, kind: "changed" },
    ],
  );
  // With a 1-line comment header at line 0, cue line 1 lands on editor line0=1.
  assert.deepEqual(shiftDiffCueLines({ "1": "added", "4": "removed" }, 1), [
    { line0: 1, kind: "added" },
    { line0: 4, kind: "removed" },
  ]);
  assert.deepEqual(shiftDiffCueLines({ "2": "changed" }, -5), [{ line0: 1, kind: "changed" }]);
});

test("formatFlagsForInput round-trips paths with spaces cleanly through splitCompilerFlags", () => {
  const args = [
    "-O2",
    "-IC:\\Program Files\\SDK\\include",
    "-DMSG=hello world",
    '-DQUOTED="hi there"',
    "-Wall",
  ];
  const formatted = formatFlagsForInput(args);
  assert.equal(
    formatted,
    `-O2 "-IC:\\Program Files\\SDK\\include" "-DMSG=hello world" '-DQUOTED="hi there"' -Wall`,
  );
  assert.deepEqual(splitCompilerFlags(formatted), args);
  assert.equal(formatFlagsForInput([]), "");
});

test("parseFlagHistory and pushFlagHistory reject entries exceeding MAX_FLAG_HISTORY_ENTRY_LENGTH", () => {
  assert.equal(MAX_FLAG_HISTORY_ENTRY_LENGTH, 1024);
  const exact = "a".repeat(MAX_FLAG_HISTORY_ENTRY_LENGTH);
  const tooLong = "b".repeat(MAX_FLAG_HISTORY_ENTRY_LENGTH + 1);
  assert.deepEqual(parseFlagHistory([exact, tooLong, "-O2"]), [exact, "-O2"]);
  assert.deepEqual(pushFlagHistory(["-O2"], tooLong), ["-O2"]);
  assert.deepEqual(pushFlagHistory(["-O2"], exact), [exact, "-O2"]);
});

test("formatStatusBarSummary suffix keeps opt-flag extraction accurate for go/msvc/rustc", () => {
  assert.deepEqual(
    formatStatusBarSummary({ compilerId: "go", suffix: " (HEAD)", extraArgs: ["-O2"] }),
    { text: "$(chip) go (HEAD)", isWarning: false, isError: false },
  );
  assert.deepEqual(
    formatStatusBarSummary({ compilerId: "msvc", suffix: " (HEAD)", extraArgs: ["/Od"] }),
    { text: "$(chip) msvc (HEAD) · /Od", isWarning: false, isError: false },
  );
  assert.deepEqual(
    formatStatusBarSummary({
      compilerId: "rustc",
      suffix: " (HEAD)",
      extraArgs: ["-C", "opt-level=3"],
      isStale: true,
    }),
    { text: "$(warning) rustc (HEAD) · opt-level=3 (stale)", isWarning: true, isError: false },
  );
});

test("buildComparePresets gates clang vs gcc and auto opt presets by filetype and notes preserved flags", () => {
  const pyPresets = buildComparePresets({
    compilerId: "auto",
    isSavedFile: true,
    filetype: "python",
    availableCompilers: new Set(["clang", "gcc"]),
  });
  assert.equal(pyPresets.some((p) => p.id === "preset:clang-gcc"), false);
  assert.equal(pyPresets.some((p) => p.id === "preset:o0-o3"), true);

  const goPresets = buildComparePresets({
    compilerId: "auto",
    isSavedFile: true,
    filetype: "go",
    availableCompilers: new Set(["clang", "gcc"]),
  });
  assert.equal(goPresets.some((p) => p.id === "preset:clang-gcc"), false);
  assert.equal(goPresets.some((p) => p.id === "preset:o0-o3"), false);

  const cppPresets = buildComparePresets({
    compilerId: "clang",
    isSavedFile: true,
    filetype: "cpp",
    hasExtraArgs: true,
    availableCompilers: new Set(["clang", "gcc"]),
  });
  const clangGcc = cppPresets.find((p) => p.id === "preset:clang-gcc");
  assert.ok(clangGcc);
  assert.match(clangGcc.description, /preserves current flags/);
});

test("formatDisplayPath is case-sensitive on POSIX and case-insensitive on Windows", () => {
  assert.equal(formatDisplayPath("/Repo/build/compile_commands.json", "/repo", "linux"), "compile_commands.json");
  assert.equal(formatDisplayPath("/repo/build/compile_commands.json", "/repo", "linux"), "build/compile_commands.json");
  assert.equal(
    formatDisplayPath("C:\\Repo\\Build\\compile_commands.json", "c:\\repo", "win32"),
    "Build/compile_commands.json",
  );
});

test("buildUntrustedBannerPlan requires Review & Trust when truncated past MAX_BANNER_UNTRUSTED_FILES", () => {
  assert.equal(MAX_BANNER_UNTRUSTED_FILES, 3);
  const three = buildUntrustedBannerPlan(["/r/a", "/r/b", "/r/c"], "/r", "linux");
  assert.equal(three.requiresReview, false);
  assert.equal(three.primaryAction, "Trust & Use");

  const four = buildUntrustedBannerPlan(["/r/a", "/r/b", "/r/c", "/r/d"], "/r", "linux");
  assert.equal(four.requiresReview, true);
  assert.equal(four.primaryAction, "Review & Trust…");
  assert.match(four.message, /\(\+1 more\)/);
});

test("buildTrustQuickPickItems deduplicates untrusted vs trusted using platform path normalization", () => {
  const winItems = buildTrustQuickPickItems(
    {
      untrusted: ["C:\\Repo\\build\\compile_commands.json"],
      candidates: ["c:\\repo\\build\\compile_commands.json", "C:\\Repo\\.vice.toml"],
    },
    "C:\\Repo",
    "win32",
  );
  const fileItems = winItems.filter((i) => i.kind === "file");
  assert.equal(fileItems.length, 2);
  assert.equal(fileItems[0].untrusted, true);
  assert.equal(fileItems[1].untrusted, false);
});

test("buildActionHubItems checks non-GNU optimization aliases accurately", () => {
  const cases = [
    ["msvc", ["/O2"], "2"],
    ["msvc", ["/O1"], "1"],
    ["zig", ["-OReleaseFast"], "2"],
    ["zig", ["-OReleaseSafe"], "1"],
    ["zig", ["-OReleaseSmall"], "s"],
    ["swift", ["-O"], "2"],
    ["swift", ["-Osize"], "s"],
    ["python-dis", ["-OO"], "2"],
    ["odin", ["-o:size"], "s"],
    ["odin", ["-o:aggressive"], "3"],
    ["nim", ["--opt:speed"], "2"],
    ["nim", ["--opt:size"], "s"],
  ];
  for (const [compilerId, extraArgs, expectedLevel] of cases) {
    const items = buildActionHubItems({
      compilerId,
      extraArgs,
      syntax: "intel",
      demangle: true,
      showMetrics: false,
      remarksMode: "off",
      showSourceHeat: false,
    });
    const checked = items.filter(
      (i) => i.kind === "action" && i.id === "optLevel" && i.label.includes("$(check)"),
    );
    assert.equal(checked.length, 1, `${compilerId} ${extraArgs.join(" ")} should check one level`);
    assert.equal(checked[0].level, expectedLevel, `${compilerId} ${extraArgs.join(" ")}`);
  }
});
