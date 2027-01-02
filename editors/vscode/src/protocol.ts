/**
 * Typed Schema v1 protocol models and pure editor-agnostic helpers for vice-core.
 * Zero external runtime dependencies.
 */

export type LineKind = "label" | "instruction" | "directive" | "data" | "comment";

export interface AsmLine {
  asm_line: number;
  text: string;
  kind: LineKind;
  source_file_id: number | null;
  source_line: number | null;
  source_col?: number | null;
}

export interface Diagnostic {
  severity: "error" | "warning" | "note" | "remark";
  message: string;
  file?: string | null;
  line?: number | null;
  col?: number | null;
}

export interface SourceLocation {
  file_id: number;
  line: number;
}

export interface LineMappings {
  source_to_asm: Record<string, number[]>;
  asm_to_source: Record<string, SourceLocation>;
}

export interface CompilerInfo {
  id: string;
  executable: string;
  version: string;
  target: string;
  args: string[];
}

export type RemarkKind = "missed" | "passed" | "analysis";
export type RemarksMode = RemarkKind | "all" | "off";
export const REMARKS_MODES: readonly RemarksMode[] = ["missed", "passed", "analysis", "all", "off"];

/** Schema v1.x structured optimization remark (`CompilationResult.remarks`). */
export interface OptRemark {
  kind: RemarkKind;
  pass_name: string;
  message: string;
  file_id: number | null;
  line: number | null;
  column?: number | null;
  function?: string | null;
}

export interface CompilationResult {
  schema_version: string;
  ok: boolean;
  error_kind?: string | null;
  compiler?: CompilerInfo | null;
  files: string[];
  lines: AsmLine[];
  mappings: LineMappings;
  diagnostics: Diagnostic[];
  raw_stderr: string;
  truncated?: boolean;
  buffer_tick?: number | null;
  request_id?: number | string | null;
  remarks?: OptRemark[];
}

export interface DiffResult {
  left_cues: Record<string, "added" | "removed" | "changed">;
  right_cues: Record<string, "added" | "removed" | "changed">;
  summary: {
    added: number;
    removed: number;
    changed: number;
    unchanged: number;
  };
}

export interface ExplainOpcodeResult {
  found: boolean;
  query?: string;
  mnemonic?: string;
  arch?: string;
  category?: string;
  summary?: string;
  details?: string;
  effect?: string;
  lines?: string[];
}

export interface CompilerDescriptor {
  id: string;
  name: string;
  executable: string;
  languages: string[];
  available: boolean;
  version: string;
  target: string;
  source: string;
}

export const LANGUAGE_ID_MAP: Readonly<Record<string, string>> = {
  c: "c",
  cpp: "cpp",
  "objective-c": "c",
  "objective-cpp": "cpp",
  "cuda-cpp": "cuda",
  cuda: "cuda",
  hip: "hip",
  glsl: "glsl",
  hlsl: "hlsl",
  opencl: "opencl",
  mlir: "mlir",
  rust: "rust",
  go: "go",
  zig: "zig",
  swift: "swift",
  ocaml: "ocaml",
  haskell: "haskell",
  "literate haskell": "haskell",
  nim: "nim",
  odin: "odin",
  python: "python",
  java: "java",
  javascript: "javascript",
  lua: "lua",
  sql: "sql",
};

export const EXTENSION_TO_FILETYPE: Readonly<Record<string, string>> = {
  ".c": "c",
  ".m": "c",
  ".mm": "cpp",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".h": "cpp",
  ".hh": "cpp",
  ".hpp": "cpp",
  ".hxx": "cpp",
  ".cu": "cuda",
  ".cuh": "cuda",
  ".hip": "hip",
  ".glsl": "glsl",
  ".comp": "glsl",
  ".vert": "glsl",
  ".frag": "glsl",
  ".hlsl": "hlsl",
  ".cl": "opencl",
  ".mlir": "mlir",
  ".rs": "rust",
  ".go": "go",
  ".zig": "zig",
  ".swift": "swift",
  ".ml": "ocaml",
  ".mli": "ocaml",
  ".hs": "haskell",
  ".lhs": "haskell",
  ".nim": "nim",
  ".odin": "odin",
  ".py": "python",
  ".pyi": "python",
  ".java": "java",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".lua": "lua",
  ".sql": "sql",
};

/** Map a VS Code TextDocument.languageId (and optional filename) to a vice-core filetype tag. */
export function mapLanguageIdToFiletype(languageId: string, fileName?: string): string {
  const mapped = LANGUAGE_ID_MAP[languageId.toLowerCase()];
  if (mapped) {
    return mapped;
  }
  if (fileName) {
    const lower = fileName.toLowerCase();
    const dotIdx = lower.lastIndexOf(".");
    if (dotIdx !== -1) {
      const extMapped = EXTENSION_TO_FILETYPE[lower.slice(dotIdx)];
      if (extMapped) {
        return extMapped;
      }
    }
  }
  return languageId;
}

export type OutputLanguageId = "vice-asm" | "vice-ir" | "vice-bytecode";

export const OUTPUT_LANGUAGE_IDS: readonly OutputLanguageId[] = [
  "vice-asm",
  "vice-ir",
  "vice-bytecode",
];

const IR_COMPILER_IDS: ReadonlySet<string> = new Set([
  "llvm-ir",
  "ir",
  "clang-ir",
  "mlir",
  "mlir-opt",
  "spirv",
  "spv",
  "spirv-dis",
  "glslang",
  "vulkan",
  "glsl",
  "hlsl",
  "opencl",
  "wasm",
  "wat",
  "haskell-core",
  "ghc-core",
  "haskell-simpl",
]);

const BYTECODE_COMPILER_IDS: ReadonlySet<string> = new Set([
  "python-dis",
  "python",
  "py",
  "dis",
  "python-ast",
  "ast",
  "java",
  "javac",
  "javap",
  "jvm",
  "node-v8",
  "js",
  "v8",
  "ignition",
  "luajit",
  "lua",
  "sqlite",
  "sqlite-vdbe",
  "sql",
  "vdbe",
]);

const ASM_COMPILER_IDS: ReadonlySet<string> = new Set([
  "clang",
  "clang++",
  "gcc",
  "g++",
  "llvm-mca",
  "mca",
  "objdump",
  "disasm",
  "rustc",
  "rust",
  "msvc",
  "cl",
  "zig",
  "go",
  "preprocess",
  "pp",
  "cpp-e",
  "cuda-ptx",
  "cuda",
  "ptx",
  "nvcc",
  "cuda-sass",
  "sass",
  "amdgpu",
  "hip",
  "rocm",
  "amdgcn",
  "hipcc",
  "swift",
  "swiftc",
  "ocaml",
  "ocamlopt",
  "haskell",
  "ghc",
  "hs",
  "nim",
  "nimc",
  "odin",
  "odinc",
  "custom",
]);

/** Select the built-in TextMate grammar language ID for a compiler adapter or target. */
export function selectOutputLanguageId(
  compilerId?: string,
  target?: string,
): OutputLanguageId {
  const id = (compilerId ?? "").trim().toLowerCase();
  if (IR_COMPILER_IDS.has(id)) {
    return "vice-ir";
  }
  if (BYTECODE_COMPILER_IDS.has(id)) {
    return "vice-bytecode";
  }
  if (ASM_COMPILER_IDS.has(id)) {
    return "vice-asm";
  }
  const tgt = (target ?? "").trim().toLowerCase();
  if (tgt) {
    if (
      tgt.includes("wasm") ||
      tgt.includes("wat") ||
      tgt.includes("spirv") ||
      tgt.includes("spv") ||
      tgt.includes("mlir") ||
      tgt.includes("llvm-ir")
    ) {
      return "vice-ir";
    }
    if (
      tgt.includes("bytecode") ||
      tgt.includes("jvm") ||
      tgt.includes("vdbe") ||
      tgt.includes("cpython")
    ) {
      return "vice-bytecode";
    }
  }
  return "vice-asm";
}

export type OpenTargetKind = "file" | "untitled" | "remote" | "reject";

/** Classify a URI scheme passed to `vice.open` (from toolbar, context menu, or Explorer). */
export function classifyOpenTargetUri(scheme: string): OpenTargetKind {
  switch (scheme.toLowerCase()) {
    case "file":
      return "file";
    case "untitled":
      return "untitled";
    case "vscode-remote":
      return "remote";
    default:
      return "reject";
  }
}

const BYTECODE_FILETYPES: ReadonlySet<string> = new Set([
  "python",
  "java",
  "javascript",
  "lua",
  "sql",
]);

const IR_FILETYPES: ReadonlySet<string> = new Set(["mlir", "glsl", "hlsl", "opencl"]);

/** Infer an initial output grammar for `compilerId === "auto"` from the source filetype. */
export function inferAutoOutputLanguageId(filetype: string): OutputLanguageId {
  const ft = filetype.trim().toLowerCase();
  if (BYTECODE_FILETYPES.has(ft)) {
    return "vice-bytecode";
  }
  if (IR_FILETYPES.has(ft)) {
    return "vice-ir";
  }
  return "vice-asm";
}

/**
 * Ref-count a URI while `setTextDocumentLanguage` may emit transient close+open events.
 * Callers should re-check whether the document is still open once the count reaches 0.
 */
export async function withLanguageSwitchGuard<T>(
  uriStr: string,
  switchingCounts: Map<string, number>,
  action: () => Promise<T>,
): Promise<T> {
  switchingCounts.set(uriStr, (switchingCounts.get(uriStr) ?? 0) + 1);
  try {
    return await action();
  } finally {
    const next = (switchingCounts.get(uriStr) ?? 1) - 1;
    if (next <= 0) {
      switchingCounts.delete(uriStr);
    } else {
      switchingCounts.set(uriStr, next);
    }
  }
}

/** Count emitted assembly instructions per 1-based primary source line. */
export function computeInstructionCounts(result: CompilationResult): Map<number, number> {
  const counts = new Map<number, number>();
  for (const line of result.lines) {
    if (
      line.kind === "instruction" &&
      line.source_file_id === 0 &&
      typeof line.source_line === "number" &&
      line.source_line >= 1
    ) {
      counts.set(line.source_line, (counts.get(line.source_line) ?? 0) + 1);
    }
  }
  return counts;
}

const REG_FAMILIES: readonly (readonly string[])[] = [
  ["rax", "eax", "ax", "al", "ah"],
  ["rbx", "ebx", "bx", "bl", "bh"],
  ["rcx", "ecx", "cx", "cl", "ch"],
  ["rdx", "edx", "dx", "dl", "dh"],
  ["rsi", "esi", "si", "sil"],
  ["rdi", "edi", "di", "dil"],
  ["rbp", "ebp", "bp", "bpl"],
  ["rsp", "esp", "sp", "spl"],
  ...Array.from({ length: 8 }, (_, i) => {
    const n = i + 8;
    return [`r${n}`, `r${n}d`, `r${n}w`, `r${n}b`];
  }),
  ...Array.from({ length: 32 }, (_, i) => [`xmm${i}`, `ymm${i}`, `zmm${i}`]),
  ...Array.from({ length: 31 }, (_, i) => [`x${i}`, `w${i}`]),
];

const REG_LOOKUP = new Map<string, readonly string[]>();
for (const group of REG_FAMILIES) {
  for (const reg of group) {
    REG_LOOKUP.set(reg, group);
  }
}

export interface TextSpan {
  line: number; // 0-based
  start: number; // 0-based
  end: number; // 0-based exclusive
}

/** Find all occurrences of the register family or SSA token under the cursor. */
export function findRegisterOrSsaSpans(
  lines: readonly string[],
  cursorLine: number,
  cursorChar: number,
): TextSpan[] {
  if (cursorLine < 0 || cursorLine >= lines.length) {
    return [];
  }
  const line = lines[cursorLine];
  if (!line) {
    return [];
  }

  let s = Math.min(cursorChar, Math.max(0, line.length - 1));
  if (!/[%A-Za-z0-9_.$]/.test(line[s] ?? "")) {
    return [];
  }
  while (s > 0 && /[A-Za-z0-9_.$]/.test(line[s - 1])) {
    s -= 1;
  }
  if (s > 0 && line[s - 1] === "%") {
    s -= 1;
  }
  let e = Math.min(cursorChar, line.length - 1);
  while (e + 1 < line.length && /[A-Za-z0-9_.$]/.test(line[e + 1])) {
    e += 1;
  }
  const token = line.slice(s, e + 1);
  if (!token) {
    return [];
  }

  let regex: RegExp;
  if (token.startsWith("%")) {
    const bare = token.slice(1).toLowerCase();
    const fam = REG_LOOKUP.get(bare);
    if (fam) {
      regex = new RegExp(`(?<![A-Za-z0-9_])%?(?:${fam.join("|")})(?![A-Za-z0-9_])`, "gi");
    } else {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      regex = new RegExp(`${escaped}(?![A-Za-z0-9_.$])`, "g");
    }
  } else {
    const fam = REG_LOOKUP.get(token.toLowerCase());
    if (!fam) {
      return [];
    }
    regex = new RegExp(`(?<![A-Za-z0-9_.@$])(?:${fam.join("|")})(?![A-Za-z0-9_])`, "gi");
  }

  const spans: TextSpan[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i];
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      spans.push({ line: i, start: m.index, end: m.index + m[0].length });
    }
  }
  return spans;
}

const REMARK_RANK: Record<RemarkKind, number> = { missed: 3, passed: 2, analysis: 1 };

/** One after-line decoration per primary-source line (0-based `line`). */
export interface RemarkDecoration {
  line: number;
  kind: RemarkKind;
  label: string;
  hover: string[];
  count: number;
}

export function isRemarksMode(value: unknown): value is RemarksMode {
  return typeof value === "string" && (REMARKS_MODES as readonly string[]).includes(value);
}

/** `Vice: Toggle Remarks` cycle: off -> `onMode` (default "missed") -> off. */
export function nextRemarksMode(current: RemarksMode, onMode: RemarksMode = "missed"): RemarksMode {
  if (current !== "off") {
    return "off";
  }
  return onMode === "off" ? "missed" : onMode;
}

function remarkText(r: OptRemark): string {
  return `[${r.kind}] ${r.pass_name ? `${r.pass_name}: ` : ""}${r.message}`;
}

/**
 * Map remarks from one or more pane results onto primary-file source lines,
 * mirroring the Vim/Neovim `:ViceRemarks` rendering: the most important kind
 * (missed > passed > analysis) labels the line and the rest count as "(+N)".
 */
export function computeRemarkDecorations(
  results: readonly (CompilationResult | null | undefined)[],
  mode: RemarksMode,
  maxWidth = 100,
): RemarkDecoration[] {
  if (mode === "off") {
    return [];
  }
  const byLine = new Map<number, RemarkDecoration>();
  const seen = new Set<string>();
  for (const result of results) {
    for (const r of result?.remarks ?? []) {
      if (mode !== "all" && r.kind !== mode) {
        continue;
      }
      if (!(r.kind in REMARK_RANK) || r.file_id !== 0 || typeof r.line !== "number" || r.line < 1) {
        continue;
      }
      const text = remarkText(r);
      const key = `${r.line}|${text}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const line0 = r.line - 1;
      const hover = r.function ? `${text} (in ${r.function})` : text;
      const existing = byLine.get(line0);
      if (!existing) {
        byLine.set(line0, { line: line0, kind: r.kind, label: text, hover: [hover], count: 1 });
        continue;
      }
      existing.count += 1;
      existing.hover.push(hover);
      if (REMARK_RANK[r.kind] > REMARK_RANK[existing.kind]) {
        existing.kind = r.kind;
        existing.label = text;
      }
    }
  }
  const out = [...byLine.values()].sort((a, b) => a.line - b.line);
  for (const dec of out) {
    let label = dec.label;
    if (maxWidth > 0 && label.length > maxWidth) {
      label = `${label.slice(0, maxWidth - 1)}…`;
    }
    if (dec.count > 1) {
      label += ` (+${dec.count - 1})`;
    }
    dec.label = label;
  }
  return out;
}

export type HeatLevel = "cool" | "warm" | "hot";

export interface SourceLineCost {
  file_id: number;
  line: number; // 1-based
  instruction_count: number;
  byte_count?: number;
  mca_latency?: number;
  mca_rthroughput?: number;
  inlined_instruction_count?: number;
  heat: HeatLevel;
  badge: string;
}

export interface SourceCostReport {
  ok: boolean;
  lines: SourceLineCost[];
  total_instructions: number;
  total_bytes?: number;
  total_mca_latency?: number;
  has_bytes?: boolean;
  has_mca?: boolean;
  files?: string[];
  error?: string | null;
  elided_lines?: number[];
}

export interface SourceHeatDecoration {
  line: number; // 0-based
  heat: HeatLevel;
  badge: string;
  hover: string;
}

/** Map a `source_cost` RPC payload onto primary-file (file_id 0) decorations. */
export function computeSourceHeatDecorations(
  report: SourceCostReport | null | undefined,
): SourceHeatDecoration[] {
  if (!report || !report.ok || !Array.isArray(report.lines)) {
    return [];
  }
  const out: SourceHeatDecoration[] = [];
  for (const item of report.lines) {
    if (item.file_id !== 0 || typeof item.line !== "number" || item.line < 1) {
      continue;
    }
    const heat: HeatLevel = item.heat === "hot" || item.heat === "warm" ? item.heat : "cool";
    const unit = item.instruction_count === 1 ? "insn" : "insns";
    const parts = [`${item.instruction_count} ${unit}`];
    if (item.byte_count) {
      parts.push(`${item.byte_count} bytes`);
    }
    if (item.mca_latency) {
      parts.push(`${item.mca_latency} cycles`);
    }
    if (item.inlined_instruction_count) {
      parts.push(`${item.inlined_instruction_count} inlined`);
    }
    out.push({
      line: item.line - 1,
      heat,
      badge: item.badge || `[${item.instruction_count} insns]`,
      hover: `vice source cost (${heat}): ${parts.join(", ")}`,
    });
  }
  return out.sort((a, b) => a.line - b.line);
}

export interface ScopedSettingInspection<T> {
  globalValue?: T;
  workspaceValue?: T;
  workspaceFolderValue?: T;
  defaultValue?: T;
}

/** Return only the user/application-scoped pythonPath, ignoring workspace overrides and untrusted workspaces. */
export function resolveGlobalPythonPath(
  inspected: ScopedSettingInspection<string> | null | undefined,
  workspaceTrusted: boolean = true,
): string {
  if (!workspaceTrusted) {
    return "";
  }
  const value = inspected?.globalValue;
  return typeof value === "string" ? value.trim() : "";
}

export interface RpcCommandCandidate {
  command: string;
  args: string[];
  probeArgs: string[];
}

export const PYTHON_PROBE_ARGS: readonly string[] = [
  "-c",
  "import sys, vice_core; sys.exit(0 if sys.version_info >= (3, 11) else 1)",
];

/** Probe Python version, vice_core availability, and resolved sys.executable with no interpolated paths. */
export const PYTHON_INFO_PROBE_ARGS: readonly string[] = [
  "-c",
  "import importlib.util, sys; print(f'{sys.version_info[0]}.{sys.version_info[1]}|{int(importlib.util.find_spec(\"vice_core\") is not None)}|{sys.executable}')",
];

export type EngineSource =
  | "pythonPath"
  | "pythonPath+bundled"
  | "vice-cli"
  | "system-python"
  | "system-python+bundled";

export type EngineFailureReason =
  | "configured_python_invalid"
  | "python_missing"
  | "python_too_old"
  | "vice_core_missing";

export interface ResolvedRpcCommand {
  command: string;
  args: string[];
  env?: Record<string, string | undefined>;
  source: EngineSource;
  pythonVersion?: string;
}

export interface EngineProbeResult {
  status: number | null;
  stdout?: string;
  error?: string;
}

export interface EngineDiscoveryResult {
  candidate: ResolvedRpcCommand | null;
  reason: EngineFailureReason | null;
  notes: string[];
}

export interface ParsedPythonProbe {
  major: number;
  minor: number;
  hasViceCore: boolean;
  executable: string;
}

export interface EngineDiscoveryOptions {
  globalPythonPath: string;
  workspaceTrusted?: boolean;
  platform?: string;
  baseEnv?: Readonly<Record<string, string | undefined>>;
  bundledDir?: string | null;
  probe: (command: string, args: string[]) => EngineProbeResult;
  resolveOnPath?: (command: string) => string | null;
}

export interface HealthResult {
  version: string;
  schema_version: number;
  python: string;
  platform: string;
  compilers: CompilerDescriptor[];
  demanglers?: Record<string, string | null>;
  plugin_errors?: Array<{ plugin?: string; error?: string }>;
  config_errors?: string[];
}

const WINDOWS_APPS_STUB_RE = /[\\/]Microsoft[\\/]WindowsApps[\\/]/i;

/** Return true if a path points inside Microsoft\WindowsApps (Windows Store Python alias stubs). */
export function isWindowsStorePythonStub(exePath: string): boolean {
  return exePath.length > 0 && WINDOWS_APPS_STUB_RE.test(exePath);
}

/** Return true if Python version is 3.11 or newer. */
export function isSupportedPythonVersion(major: number, minor: number): boolean {
  return major > 3 || (major === 3 && minor >= 11);
}

/** Parse stdout from `PYTHON_INFO_PROBE_ARGS` (`major.minor|0/1|executable`). */
export function parsePythonProbeOutput(stdout: string | undefined): ParsedPythonProbe | null {
  if (!stdout) {
    return null;
  }
  const lines = stdout
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter((ln) => ln.length > 0);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const match = /^(\d+)\.(\d+)\|([01])\|(.+)$/.exec(lines[i]);
    if (match) {
      return {
        major: Number(match[1]),
        minor: Number(match[2]),
        hasViceCore: match[3] === "1",
        executable: match[4].trim(),
      };
    }
  }
  return null;
}

function getEnvCaseInsensitive(
  env: Readonly<Record<string, string | undefined>>,
  target: string,
  platform: string,
): string | undefined {
  if (platform !== "win32") {
    return env[target];
  }
  const upper = target.toUpperCase();
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === upper) {
      return env[key];
    }
  }
  return undefined;
}

function isAbsolutePathEntry(dir: string, isWin: boolean): boolean {
  if (isWin) {
    return /^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("\\\\");
  }
  return dir.startsWith("/");
}

/**
 * Resolve a bare command name on PATH while skipping non-absolute entries, Windows Store
 * `WindowsApps` stubs, and shell-only `.cmd`/`.bat` scripts on Windows (`shell: false`).
 * Returns the first matching non-stub regular file, or null if not found.
 */
export function resolveExecutableOnPath(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
  isRegularFile: (filePath: string) => boolean,
): string | null {
  if (!command) {
    return null;
  }
  if (command.includes("/") || command.includes("\\")) {
    return isWindowsStorePythonStub(command) ? null : command;
  }
  const pathVal = getEnvCaseInsensitive(env, "PATH", platform);
  if (!pathVal) {
    return null;
  }
  const isWin = platform === "win32";
  const sep = isWin ? "\\" : "/";
  const delimiter = isWin ? ";" : ":";
  const rawExts = isWin
    ? (getEnvCaseInsensitive(env, "PATHEXT", platform) || ".EXE;.COM")
        .split(";")
        .map((ext) => ext.trim())
        .filter((ext) => {
          const lower = ext.toLowerCase();
          return lower.length > 0 && lower !== ".cmd" && lower !== ".bat";
        })
    : [""];
  const lowerCmd = command.toLowerCase();
  if (isWin && (lowerCmd.endsWith(".cmd") || lowerCmd.endsWith(".bat"))) {
    return null;
  }
  const hasKnownExt = isWin && rawExts.some((ext) => lowerCmd.endsWith(ext.toLowerCase()));
  const candidatesForDir = hasKnownExt ? [""] : rawExts;

  for (const rawDir of pathVal.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir || !isAbsolutePathEntry(dir, isWin)) {
      continue;
    }
    const baseDir = dir.endsWith("/") || dir.endsWith("\\") ? dir.slice(0, -1) : dir;
    for (const ext of candidatesForDir) {
      const fullPath = `${baseDir}${sep}${command}${ext}`;
      if (isWindowsStorePythonStub(fullPath)) {
        continue;
      }
      if (isRegularFile(fullPath)) {
        return fullPath;
      }
    }
  }
  return null;
}

/**
 * Return a shallow-cloned env map with `PYTHONSAFEPATH=1` set to avoid CWD `sys.path[0]` hijacking.
 * Never mutates `baseEnv` and folds case-insensitive `PYTHONSAFEPATH` keys on Windows.
 */
export function buildSafePythonEnv(
  baseEnv: Readonly<Record<string, string | undefined>>,
  platform: string = "linux",
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...baseEnv };
  if (platform === "win32") {
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === "PYTHONSAFEPATH" && key !== "PYTHONSAFEPATH") {
        delete env[key];
      }
    }
  }
  env.PYTHONSAFEPATH = "1";
  return env;
}

/**
 * Return a shallow-cloned env map with `PYTHONSAFEPATH=1` and `bundledDir` prepended to `PYTHONPATH`.
 * Never mutates `baseEnv`, folds case-insensitive keys on Windows, and deduplicates entries
 * (case-insensitively on Windows).
 */
export function buildEnvWithPythonPath(
  baseEnv: Readonly<Record<string, string | undefined>>,
  bundledDir: string,
  platform: string = "linux",
): Record<string, string | undefined> {
  const env = buildSafePythonEnv(baseEnv, platform);
  const isWin = platform === "win32";
  const delimiter = isWin ? ";" : ":";
  const existingVal = getEnvCaseInsensitive(env, "PYTHONPATH", platform) ?? "";
  if (isWin) {
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === "PYTHONPATH" && key !== "PYTHONPATH") {
        delete env[key];
      }
    }
  }
  const seen = new Set<string>([isWin ? bundledDir.toLowerCase() : bundledDir]);
  const deduped: string[] = [bundledDir];
  for (const rawPart of existingVal.split(delimiter)) {
    const part = rawPart.trim();
    if (!part) {
      continue;
    }
    const key = isWin ? part.toLowerCase() : part;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(part);
  }
  env.PYTHONPATH = deduped.join(delimiter);
  return env;
}

/** Return `<extensionPath>/bundled` iff `bundled/vice_core/__main__.py` is a regular file. */
export function findBundledCoreDir(
  extensionPath: string,
  isRegularFile: (filePath: string) => boolean,
  platform: string = "linux",
): string | null {
  if (!extensionPath) {
    return null;
  }
  const sep = platform === "win32" ? "\\" : "/";
  let end = extensionPath.length;
  while (end > 0 && (extensionPath[end - 1] === "/" || extensionPath[end - 1] === "\\")) {
    end -= 1;
  }
  const trimmed = extensionPath.slice(0, end);
  const bundledDir = `${trimmed}${sep}bundled`;
  const entry = `${bundledDir}${sep}vice_core${sep}__main__.py`;
  return isRegularFile(entry) ? bundledDir : null;
}

/**
 * Discover the `vice serve` command using strict priority:
 * 1. Application-scoped `vice.pythonPath` (ignored in untrusted workspaces; authoritative if set).
 * 2. `vice` CLI on `PATH`.
 * 3. System Python 3.11+ (skipping Windows Store `WindowsApps` stubs) running bundled `vice_core`
 *    via `PYTHONPATH` (or directly if `vice_core` is already importable).
 */
export function discoverRpcEngine(options: EngineDiscoveryOptions): EngineDiscoveryResult {
  const platform = options.platform ?? "linux";
  const workspaceTrusted = options.workspaceTrusted ?? true;
  const baseEnv = options.baseEnv ?? {};
  const bundledDir = options.bundledDir ?? null;
  const notes: string[] = [];

  const configured = workspaceTrusted ? options.globalPythonPath.trim() : "";
  if (!workspaceTrusted && options.globalPythonPath.trim()) {
    notes.push("ignored vice.pythonPath in untrusted workspace");
  }

  // 1. User/application-scoped vice.pythonPath (never falls through to other engines if set).
  if (configured) {
    if (isWindowsStorePythonStub(configured)) {
      notes.push(`rejected vice.pythonPath Windows Store stub: ${configured}`);
      return { candidate: null, reason: "configured_python_invalid", notes };
    }
    const res = options.probe(configured, [...PYTHON_INFO_PROBE_ARGS]);
    if (res.status !== 0) {
      notes.push(
        `vice.pythonPath '${configured}' probe failed (status=${String(res.status)}${res.error ? `, ${res.error}` : ""})`,
      );
      return { candidate: null, reason: "configured_python_invalid", notes };
    }
    const parsed = parsePythonProbeOutput(res.stdout);
    if (!parsed) {
      notes.push(`vice.pythonPath '${configured}' returned unparseable probe output`);
      return { candidate: null, reason: "configured_python_invalid", notes };
    }
    if (isWindowsStorePythonStub(parsed.executable)) {
      notes.push(`rejected vice.pythonPath resolved Windows Store stub: ${parsed.executable}`);
      return { candidate: null, reason: "configured_python_invalid", notes };
    }
    if (!isSupportedPythonVersion(parsed.major, parsed.minor)) {
      notes.push(
        `vice.pythonPath '${configured}' is Python ${parsed.major}.${parsed.minor} (< 3.11)`,
      );
      return { candidate: null, reason: "configured_python_invalid", notes };
    }
    const version = `${parsed.major}.${parsed.minor}`;
    if (parsed.hasViceCore) {
      return {
        candidate: {
          command: configured,
          args: ["-P", "-m", "vice_core", "serve"],
          env: buildSafePythonEnv(baseEnv, platform),
          source: "pythonPath",
          pythonVersion: version,
        },
        reason: null,
        notes,
      };
    }
    if (bundledDir) {
      return {
        candidate: {
          command: configured,
          args: ["-P", "-m", "vice_core", "serve"],
          env: buildEnvWithPythonPath(baseEnv, bundledDir, platform),
          source: "pythonPath+bundled",
          pythonVersion: version,
        },
        reason: null,
        notes,
      };
    }
    notes.push(`vice.pythonPath '${configured}' does not have vice_core installed and no bundled core was found`);
    return { candidate: null, reason: "configured_python_invalid", notes };
  }

  // 2. `vice` CLI on PATH
  const viceCmd = options.resolveOnPath ? options.resolveOnPath("vice") : "vice";
  if (viceCmd) {
    const res = options.probe(viceCmd, ["--version"]);
    if (res.status === 0) {
      return {
        candidate: {
          command: viceCmd,
          args: ["serve"],
          source: "vice-cli",
        },
        reason: null,
        notes,
      };
    }
    notes.push(
      `skipped 'vice' (status=${String(res.status)}${res.error ? `, ${res.error}` : ""})`,
    );
  } else {
    notes.push("skipped 'vice' (not found on PATH)");
  }

  // 3. System Python 3.11+ running bundled vice_core via PYTHONPATH (or preinstalled vice_core).
  const pythonSpecs: ReadonlyArray<{ command: string; prefixArgs: string[] }> =
    platform === "win32"
      ? [
          { command: "py", prefixArgs: ["-3"] },
          { command: "python", prefixArgs: [] },
          { command: "python3", prefixArgs: [] },
        ]
      : [
          { command: "python3", prefixArgs: [] },
          { command: "python", prefixArgs: [] },
        ];

  let sawTooOld = false;
  let sawMissingCore = false;

  for (const spec of pythonSpecs) {
    const label = [spec.command, ...spec.prefixArgs].join(" ");
    let resolvedCmd: string | null = spec.command;
    if (options.resolveOnPath) {
      resolvedCmd = options.resolveOnPath(spec.command);
      if (!resolvedCmd) {
        notes.push(`skipped '${label}' (not found on PATH or Windows Store stub)`);
        continue;
      }
    }
    if (isWindowsStorePythonStub(resolvedCmd)) {
      notes.push(`skipped '${label}' (Windows Store stub: ${resolvedCmd})`);
      continue;
    }
    const res = options.probe(resolvedCmd, [...spec.prefixArgs, ...PYTHON_INFO_PROBE_ARGS]);
    if (res.status !== 0) {
      notes.push(
        `skipped '${label}' (status=${String(res.status)}${res.error ? `, ${res.error}` : ""})`,
      );
      continue;
    }
    const parsed = parsePythonProbeOutput(res.stdout);
    if (!parsed) {
      notes.push(`skipped '${label}' (unparseable probe output)`);
      continue;
    }
    if (isWindowsStorePythonStub(parsed.executable)) {
      notes.push(`skipped '${label}' (resolved to Windows Store stub: ${parsed.executable})`);
      continue;
    }
    if (!isSupportedPythonVersion(parsed.major, parsed.minor)) {
      sawTooOld = true;
      notes.push(`skipped '${label}' (Python ${parsed.major}.${parsed.minor} < 3.11)`);
      continue;
    }
    const version = `${parsed.major}.${parsed.minor}`;
    if (parsed.hasViceCore) {
      return {
        candidate: {
          command: resolvedCmd,
          args: [...spec.prefixArgs, "-P", "-m", "vice_core", "serve"],
          env: buildSafePythonEnv(baseEnv, platform),
          source: "system-python",
          pythonVersion: version,
        },
        reason: null,
        notes,
      };
    }
    if (bundledDir) {
      return {
        candidate: {
          command: resolvedCmd,
          args: [...spec.prefixArgs, "-P", "-m", "vice_core", "serve"],
          env: buildEnvWithPythonPath(baseEnv, bundledDir, platform),
          source: "system-python+bundled",
          pythonVersion: version,
        },
        reason: null,
        notes,
      };
    }
    sawMissingCore = true;
    notes.push(`skipped '${label}' (Python ${version} found, but vice_core is not installed and no bundled core was found)`);
  }

  const reason: EngineFailureReason = sawMissingCore
    ? "vice_core_missing"
    : sawTooOld
      ? "python_too_old"
      : "python_missing";
  return { candidate: null, reason, notes };
}

export const VICE_EDITORS_DOCS_URL = "https://vstiago.github.io/vice/editors.html#vscode";
export const PYTHON_DOWNLOAD_URL = "https://www.python.org/downloads/";

/** Return true when discovery ignored a configured global `vice.pythonPath` due to untrusted workspace. */
export function isUntrustedPythonPathIgnored(
  discovery: EngineDiscoveryResult | null | undefined,
): boolean {
  return discovery?.notes.some((n) => n.includes("untrusted workspace")) ?? false;
}

/** Return the platform-appropriate pip install command to pre-type (never auto-execute). */
export function getViceInstallCommand(platform: string = "linux"): string {
  return platform === "win32" ? "py -3 -m pip install vice-core" : "python3 -m pip install vice-core";
}

/** Build an actionable notification message when no `vice serve` engine can be launched. */
export function buildMissingEngineMessage(
  reason: EngineFailureReason | null,
  configuredPythonPath: string = "",
  untrustedIgnored: boolean = false,
): string {
  const trustSuffix = untrustedIgnored
    ? " (configured vice.pythonPath is ignored in untrusted workspaces)."
    : "";
  if (reason === "configured_python_invalid") {
    return `vice: Configured vice.pythonPath ('${configuredPythonPath.trim()}') could not launch vice-core (requires Python 3.11+). Update User settings or clear it to use auto-detection.`;
  }
  if (reason === "python_too_old") {
    return `vice: Found Python, but Python 3.11+ is required to run vice-core. Install Python 3.11+ or configure vice.pythonPath in User settings.${trustSuffix}`;
  }
  if (reason === "vice_core_missing") {
    return `vice: Python 3.11+ was found, but vice-core is not installed and no bundled core is present. Install vice-core or configure vice.pythonPath in User settings.${trustSuffix}`;
  }
  return `vice: Python 3.11+ or \`vice\` CLI was not found. Install Python 3.11+ or configure vice.pythonPath in User settings.${trustSuffix}`;
}

export interface MissingCompilerPrompt {
  key: string;
  message: string;
  docsUrl: string;
}

/** Build a deduplicated warning prompt when a compiler toolchain is unavailable. */
export function buildMissingCompilerPrompt(
  compilerId: string,
  filetype: string,
  rawStderr?: string,
): MissingCompilerPrompt {
  const comp = compilerId.trim() || "auto";
  const lang = filetype.trim() || "unknown";
  const detail = (rawStderr ?? "")
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .find((ln) => ln.length > 0);
  const clipped = detail ? (detail.length > 200 ? `${detail.slice(0, 199)}…` : detail) : "";
  const message = clipped
    ? `vice: ${clipped}`
    : `vice: No available compiler found for '${lang}' (${comp}). Install the toolchain on PATH or pick another compiler.`;
  return {
    key: `${comp}|${lang}`,
    message,
    docsUrl: VICE_EDITORS_DOCS_URL,
  };
}

/** Return true iff an RPC error message represents a missing executable spawn failure (`ENOENT`). */
export function isSpawnNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\bENOENT\b/i.test(msg);
}

/** Format a readable health-check report for the VS Code `vice` Output channel. */
export function formatHealthReport(
  discovery: EngineDiscoveryResult,
  rpcHealth: HealthResult | null,
  rpcError?: string,
): string[] {
  const lines: string[] = ["=== vice Health Check ==="];
  if (discovery.candidate) {
    const c = discovery.candidate;
    const pyVer = c.pythonVersion ? ` (Python ${c.pythonVersion})` : "";
    const pp = c.env?.PYTHONPATH ? ` [PYTHONPATH=${c.env.PYTHONPATH}]` : "";
    lines.push(`Engine:   OK [${c.source}] -> ${c.command} ${c.args.join(" ")}${pyVer}${pp}`);
  } else {
    lines.push(`Engine:   MISSING (${discovery.reason ?? "unknown"})`);
  }
  if (discovery.notes.length > 0) {
    lines.push("Discovery notes:");
    for (const note of discovery.notes) {
      lines.push(`  - ${note}`);
    }
  }
  if (rpcError) {
    lines.push(`RPC error: ${rpcError}`);
  }
  if (rpcHealth) {
    lines.push(`Core:     vice-core ${rpcHealth.version} (schema v${rpcHealth.schema_version})`);
    lines.push(`Runtime:  Python ${rpcHealth.python} (${rpcHealth.platform})`);
    lines.push("Compilers:");
    if (rpcHealth.compilers.length === 0) {
      lines.push("  (none detected)");
    } else {
      for (const comp of rpcHealth.compilers) {
        const status = comp.available ? "OK     " : "MISSING";
        const target = comp.target ? ` [${comp.target}]` : "";
        lines.push(`  ${status} ${comp.id}${target}${comp.executable ? ` -> ${comp.executable}` : ""}`);
      }
    }
    if (rpcHealth.demanglers) {
      lines.push("Demanglers:");
      for (const [name, toolPath] of Object.entries(rpcHealth.demanglers)) {
        lines.push(`  ${name}: ${toolPath ? `OK -> ${toolPath}` : "MISSING"}`);
      }
    }
    for (const cerr of rpcHealth.config_errors ?? []) {
      lines.push(`Config warning: ${cerr}`);
    }
    for (const perr of rpcHealth.plugin_errors ?? []) {
      lines.push(`Plugin warning: ${perr.plugin ?? ""}: ${perr.error ?? ""}`);
    }
  }
  return lines;
}

/**
 * Build ordered spawn candidates for `vice serve`.
 * When `globalPythonPath` is configured (application scope only), only that interpreter is used.
 * Otherwise tries `vice` on PATH, then platform-ordered Python interpreters (`py -3`, `python`,
 * `python3` on Windows; `python3`, `python` on POSIX).
 */
export function buildRpcCommandCandidates(
  globalPythonPath: string,
  platform: string = "linux",
): RpcCommandCandidate[] {
  const trimmed = globalPythonPath.trim();
  if (trimmed) {
    return [{ command: trimmed, args: ["-m", "vice_core", "serve"], probeArgs: [] }];
  }
  if (platform === "win32") {
    return [
      { command: "vice", args: ["serve"], probeArgs: ["--version"] },
      { command: "py", args: ["-3", "-m", "vice_core", "serve"], probeArgs: ["-3", ...PYTHON_PROBE_ARGS] },
      { command: "python", args: ["-m", "vice_core", "serve"], probeArgs: [...PYTHON_PROBE_ARGS] },
      { command: "python3", args: ["-m", "vice_core", "serve"], probeArgs: [...PYTHON_PROBE_ARGS] },
    ];
  }
  return [
    { command: "vice", args: ["serve"], probeArgs: ["--version"] },
    { command: "python3", args: ["-m", "vice_core", "serve"], probeArgs: [...PYTHON_PROBE_ARGS] },
    { command: "python", args: ["-m", "vice_core", "serve"], probeArgs: [...PYTHON_PROBE_ARGS] },
  ];
}

/** Pick the first candidate whose probe succeeds (or has no probeArgs); falls back to index 0. */
export function selectRpcCommandCandidate(
  candidates: readonly RpcCommandCandidate[],
  probe: (candidate: RpcCommandCandidate) => boolean,
): RpcCommandCandidate {
  for (const candidate of candidates) {
    if (candidate.probeArgs.length === 0 || probe(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

export interface CompileResponseGate {
  latestSeq: number;
  lastAppliedSeq: number;
  lastAppliedTick: number;
}

/**
 * Return true iff an async compile response is still the newest request for its pane
 * and does not regress `buffer_tick` behind an already-applied response.
 */
export function shouldApplyCompileResult(
  gate: CompileResponseGate,
  requestSeq: number,
  resultBufferTick: number | null | undefined,
): boolean {
  if (requestSeq < gate.latestSeq || requestSeq <= gate.lastAppliedSeq) {
    return false;
  }
  if (typeof resultBufferTick === "number" && resultBufferTick < gate.lastAppliedTick) {
    return false;
  }
  return true;
}

/** Map a 0-based primary source line to sorted 0-based assembly line numbers. */
export function mapSourceLineToAsmLines(
  result: CompilationResult | null | undefined,
  sourceLine0: number,
): number[] {
  if (!result || !result.ok || sourceLine0 < 0) {
    return [];
  }
  const raw = result.mappings?.source_to_asm?.[String(sourceLine0 + 1)];
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }
  const seen = new Set<number>();
  for (const line1 of raw) {
    if (typeof line1 === "number" && Number.isFinite(line1) && line1 >= 1) {
      seen.add(line1 - 1);
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/** Map a 0-based assembly line to its 0-based primary source line (`file_id === 0`), or null. */
export function mapAsmLineToSourceLine(
  result: CompilationResult | null | undefined,
  asmLine0: number,
): number | null {
  if (!result || !result.ok || asmLine0 < 0) {
    return null;
  }
  const line1 = asmLine0 + 1;
  const loc = result.mappings?.asm_to_source?.[String(line1)];
  if (loc) {
    if (loc.file_id === 0 && typeof loc.line === "number" && loc.line >= 1) {
      return loc.line - 1;
    }
    return null;
  }
  const asmLine = result.lines?.find((l) => l.asm_line === line1);
  if (
    asmLine &&
    asmLine.source_file_id === 0 &&
    typeof asmLine.source_line === "number" &&
    asmLine.source_line >= 1
  ) {
    return asmLine.source_line - 1;
  }
  return null;
}

/** Label definition and intra-function reference lines (1-based) from `pane_symbols`. */
export interface LabelSymbol {
  def_line: number;
  ref_lines: number[];
  func_index?: number;
}

export type SourceLineKind = "header" | "first_insn";

/** Single function/method/kernel span inside a pane buffer (`pane_symbols`). */
export interface FunctionSymbol {
  name: string;
  asm_start: number;
  asm_end: number;
  source_line: number | null;
  source_line_kind: SourceLineKind | null;
  insn_count: number;
  byte_count: number;
  labels: Record<string, LabelSymbol>;
}

/** Response payload for the `pane_symbols` JSON-RPC method. */
export interface PaneSymbolsResult {
  ok: boolean;
  functions: FunctionSymbol[];
  labels: Record<string, LabelSymbol>;
}

/** Response payload for the `rewrite_opt_level` JSON-RPC method. */
export interface RewriteOptLevelResult {
  ok: boolean;
  args: string[];
  changed: boolean;
  supported: boolean;
}

export const REVEAL_ASM_COMMAND = "vice.revealAsm";
export const COMPARE_VS_O0_COMMAND = "vice.compareVsO0";
export const TRUSTED_HOVER_COMMANDS: readonly [
  typeof REVEAL_ASM_COMMAND,
  typeof COMPARE_VS_O0_COMMAND,
] = [REVEAL_ASM_COMMAND, COMPARE_VS_O0_COMMAND];

export const MAX_HOVER_PREVIEW_LINES = 12;

export interface RevealAsmArgs {
  asmUriStr: string;
  asmLine1: number;
}

export interface CompareVsO0Args {
  sourceUriStr: string;
}

export interface FunctionCodeLensItem {
  sourceLine1: number;
  title: string;
  tooltip: string;
  command: typeof REVEAL_ASM_COMMAND;
  args: RevealAsmArgs;
}

export interface SourceHoverLink {
  label: string;
  command: typeof REVEAL_ASM_COMMAND | typeof COMPARE_VS_O0_COMMAND;
  args: RevealAsmArgs | CompareVsO0Args;
  uri: string;
}

export interface SourceHoverContent {
  kind: "mapped" | "elided";
  headerText: string;
  detailText?: string;
  preview?: string;
  previewLanguage?: OutputLanguageId;
  previewTruncatedCount?: number;
  fence?: string;
  links: SourceHoverLink[];
}

export interface BuildSourceHoverParams {
  sourceUriStr: string;
  asmUriStr: string;
  line1: number;
  sourceLineText: string;
  result: CompilationResult | null | undefined;
  costReport?: SourceCostReport | null;
  symbols?: PaneSymbolsResult | null;
  maxPreviewLines?: number;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 1;
}

/** Validate arguments passed to the internal `vice.revealAsm` command. */
export function validateRevealAsmArgs(
  raw: unknown,
  knownAsmUris: { has(key: string): boolean },
): RevealAsmArgs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const asmUriStr = obj.asmUriStr;
  const asmLine1 = obj.asmLine1;
  if (typeof asmUriStr !== "string" || !asmUriStr || !knownAsmUris.has(asmUriStr)) {
    return null;
  }
  if (!isPositiveInt(asmLine1)) {
    return null;
  }
  return { asmUriStr, asmLine1 };
}

/** Validate arguments passed to the internal `vice.compareVsO0` command. */
export function validateCompareVsO0Args(
  raw: unknown,
  knownSourceUris: { has(key: string): boolean },
): CompareVsO0Args | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const sourceUriStr = obj.sourceUriStr;
  if (typeof sourceUriStr !== "string" || !sourceUriStr || !knownSourceUris.has(sourceUriStr)) {
    return null;
  }
  return { sourceUriStr };
}

/** Build a VS Code `command:` URI with JSON-encoded single-object argument array. */
export function buildCommandUri(
  command: typeof REVEAL_ASM_COMMAND | typeof COMPARE_VS_O0_COMMAND,
  args: RevealAsmArgs | CompareVsO0Args,
): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify([args]))}`;
}

/**
 * Compute a safe backtick fence string strictly longer than any contiguous backtick
 * run in `code` (minimum 3 backticks). Strictly linear-time.
 */
export function escapeMarkdownFence(code: string): string {
  let maxRun = 0;
  let cur = 0;
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 96) {
      cur += 1;
      if (cur > maxRun) {
        maxRun = cur;
      }
    } else {
      cur = 0;
    }
  }
  return "`".repeat(Math.max(3, maxRun + 1));
}

/** Escape Markdown control characters in untrusted prose segments. */
export function escapeMarkdownText(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");
}

/**
 * Estimate basic-block count from a `FunctionSymbol`'s intra-function local labels.
 * Returns 0 when the function has no emitted instructions or no local labels so callers
 * can omit `· N BB` cleanly.
 */
export function computeBasicBlockCount(
  fn: FunctionSymbol,
  result?: CompilationResult | null,
): number {
  if (!fn || typeof fn.insn_count !== "number" || fn.insn_count <= 0) {
    return 0;
  }
  const labels = fn.labels;
  if (!labels || typeof labels !== "object") {
    return 0;
  }
  const uniqueDefLines = new Set<number>();
  let minDefLine = Infinity;
  for (const info of Object.values(labels)) {
    const defLine = info?.def_line;
    if (isPositiveInt(defLine) && defLine >= fn.asm_start && defLine <= fn.asm_end) {
      uniqueDefLines.add(defLine);
      if (defLine < minDefLine) {
        minDefLine = defLine;
      }
    }
  }
  if (uniqueDefLines.size === 0) {
    return 0;
  }
  let hasImplicitEntry = false;
  if (result && Array.isArray(result.lines)) {
    for (const ln of result.lines) {
      if (ln.asm_line >= minDefLine) {
        break;
      }
      if (ln.asm_line >= fn.asm_start && ln.kind === "instruction") {
        hasImplicitEntry = true;
        break;
      }
    }
  } else {
    // Explicit entry labels in LLVM IR / MLIR / SPIR-V typically appear at `asm_start + 1`.
    hasImplicitEntry = minDefLine > fn.asm_start + 1;
  }
  return hasImplicitEntry ? uniqueDefLines.size + 1 : uniqueDefLines.size;
}

function truncateLabelName(name: string, maxLen = 24): string {
  const clean = name.trim();
  if (clean.length <= maxLen) {
    return clean;
  }
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Build clickable function-level CodeLens descriptors from a `pane_symbols` response.
 * Emits lenses strictly on valid function `source_line` anchors (never per-line).
 */
export function buildFunctionCodeLensItems(
  symbols: PaneSymbolsResult | null | undefined,
  asmUriStr: string,
  maxLine: number,
  result?: CompilationResult | null,
): FunctionCodeLensItem[] {
  if (!symbols || !symbols.ok || !Array.isArray(symbols.functions) || !asmUriStr || maxLine < 1) {
    return [];
  }
  const validFns: FunctionSymbol[] = [];
  const lineCounts = new Map<number, number>();
  for (const fn of symbols.functions) {
    if (
      !fn ||
      !isPositiveInt(fn.source_line) ||
      fn.source_line > maxLine ||
      !isPositiveInt(fn.asm_start)
    ) {
      continue;
    }
    validFns.push(fn);
    lineCounts.set(fn.source_line, (lineCounts.get(fn.source_line) ?? 0) + 1);
  }
  validFns.sort((a, b) => (a.source_line ?? 0) - (b.source_line ?? 0) || a.asm_start - b.asm_start);

  const items: FunctionCodeLensItem[] = [];
  for (const fn of validFns) {
    const srcLine1 = fn.source_line as number;
    const insnCount = typeof fn.insn_count === "number" && fn.insn_count >= 0 ? fn.insn_count : 0;
    const insnLabel = insnCount === 1 ? "1 insn" : `${insnCount} insns`;
    const bbCount = computeBasicBlockCount(fn, result);
    const metrics = bbCount > 0 ? `${insnLabel} · ${bbCount} BB` : insnLabel;
    const sharedLine = (lineCounts.get(srcLine1) ?? 0) > 1;
    const title = sharedLine
      ? `${truncateLabelName(fn.name)}: ${metrics} | Focus`
      : `${metrics} | Focus`;
    const args: RevealAsmArgs = { asmUriStr, asmLine1: fn.asm_start };
    items.push({
      sourceLine1: srcLine1,
      title,
      tooltip: `Reveal ${fn.name} in assembly pane (line ${fn.asm_start})`,
      command: REVEAL_ASM_COMMAND,
      args,
    });
  }
  return items;
}

const PUNCT_ONLY_CHARS = new Set(["{", "}", "[", "]", "(", ")", ";", ",", ":", " ", "\t"]);

/**
 * Conservative linear-time check for blank, punctuation/brace-only, or comment lines
 * that should never trigger an "elided" source hover card.
 */
export function isNonExecutableSourceLine(lineText: string): boolean {
  const trimmed = lineText.trim();
  if (!trimmed) {
    return true;
  }
  let allPunct = true;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (!PUNCT_ONLY_CHARS.has(trimmed[i])) {
      allPunct = false;
      break;
    }
  }
  if (allPunct) {
    return true;
  }
  if (
    trimmed.startsWith("//") ||
    trimmed.startsWith("--") ||
    trimmed.startsWith(";") ||
    trimmed.startsWith("#")
  ) {
    return true;
  }
  if (trimmed === "/*" || trimmed === "*/" || (trimmed.startsWith("/*") && trimmed.endsWith("*/"))) {
    return true;
  }
  if (trimmed === '"""' || trimmed === "'''") {
    return true;
  }
  return false;
}

const LOCAL_LABEL_PREFIX_RE =
  /^\s*(?:\.[A-Za-z0-9_.$@-]*|\$(?:L|LN|BB)[A-Za-z0-9_.$@-]*|BB\d[A-Za-z0-9_.$@-]*|[Ll](?:BB|tmp|func_|JTI|CPI|set|_\.|C\d|PI\d|\d)[A-Za-z0-9_.$@-]*|\^[A-Za-z0-9_.$@-]*|\d+)\s*:/;

function computeFunctionSourceBounds(
  result: CompilationResult,
  symbols?: PaneSymbolsResult | null,
): Array<[number, number]> {
  const bounds: Array<[number, number]> = [];
  if (symbols && symbols.ok && Array.isArray(symbols.functions) && symbols.functions.length > 0) {
    const lines = result.lines ?? [];
    for (const fn of symbols.functions) {
      if (!isPositiveInt(fn.asm_start) || !isPositiveInt(fn.asm_end)) {
        continue;
      }
      let lo = Infinity;
      let hi = -Infinity;
      if (fn.source_line_kind === "header" && isPositiveInt(fn.source_line)) {
        lo = Math.min(lo, fn.source_line);
        hi = Math.max(hi, fn.source_line);
      }
      for (const ln of lines) {
        if (ln.asm_line < fn.asm_start) {
          continue;
        }
        if (ln.asm_line > fn.asm_end) {
          break;
        }
        if (
          ln.kind === "instruction" &&
          ln.source_file_id === 0 &&
          isPositiveInt(ln.source_line)
        ) {
          if (ln.source_line < lo) {
            lo = ln.source_line;
          }
          if (ln.source_line > hi) {
            hi = ln.source_line;
          }
        }
      }
      if (lo < hi) {
        bounds.push([lo, hi]);
      }
    }
    return bounds;
  }

  let lo = Infinity;
  let hi = -Infinity;
  const flush = () => {
    if (lo < hi) {
      bounds.push([lo, hi]);
    }
    lo = Infinity;
    hi = -Infinity;
  };
  for (const ln of result.lines ?? []) {
    if (ln.kind === "label") {
      if (!LOCAL_LABEL_PREFIX_RE.test(ln.text)) {
        flush();
      }
      continue;
    }
    if (ln.kind === "instruction" && ln.source_file_id === 0 && isPositiveInt(ln.source_line)) {
      if (ln.source_line < lo) {
        lo = ln.source_line;
      }
      if (ln.source_line > hi) {
        hi = ln.source_line;
      }
    }
  }
  flush();
  return bounds;
}

function collectMappedAsmLines(result: CompilationResult, line1: number): AsmLine[] {
  const mapped0 = mapSourceLineToAsmLines(result, line1 - 1);
  const allLines = result.lines ?? [];
  if (mapped0.length > 0) {
    const byLineNo = new Map<number, AsmLine>();
    for (const ln of allLines) {
      byLineNo.set(ln.asm_line, ln);
    }
    const found: AsmLine[] = [];
    for (const line0 of mapped0) {
      const asmLine = byLineNo.get(line0 + 1);
      if (asmLine) {
        found.push(asmLine);
      }
    }
    if (found.length > 0) {
      return found;
    }
  }
  const fallback: AsmLine[] = [];
  for (const ln of allLines) {
    if (ln.kind === "instruction" && ln.source_file_id === 0 && ln.source_line === line1) {
      fallback.push(ln);
    }
  }
  return fallback;
}

/**
 * Build structured 0 ms source-line hover content strictly from cached compilation state.
 * Returns `null` when the pane is inactive/failed or the line is unmapped outside elided code.
 */
export function buildSourceHoverContent(params: BuildSourceHoverParams): SourceHoverContent | null {
  const { sourceUriStr, asmUriStr, line1, sourceLineText, result, costReport, symbols } = params;
  if (!result || !result.ok || !isPositiveInt(line1) || !sourceUriStr || !asmUriStr) {
    return null;
  }
  const maxPreview =
    typeof params.maxPreviewLines === "number" && params.maxPreviewLines > 0
      ? Math.floor(params.maxPreviewLines)
      : MAX_HOVER_PREVIEW_LINES;

  const compareArgs: CompareVsO0Args = { sourceUriStr };
  const compareLink: SourceHoverLink = {
    label: "Compare vs -O0",
    command: COMPARE_VS_O0_COMMAND,
    args: compareArgs,
    uri: buildCommandUri(COMPARE_VS_O0_COMMAND, compareArgs),
  };

  const mappedLines = collectMappedAsmLines(result, line1);
  if (mappedLines.length > 0) {
    const costEntry =
      costReport && costReport.ok && Array.isArray(costReport.lines)
        ? costReport.lines.find((item) => item.file_id === 0 && item.line === line1)
        : undefined;
    const rawInsnCount = mappedLines.filter((ln) => ln.kind === "instruction").length;
    const insnCount =
      costEntry && costEntry.instruction_count > 0
        ? costEntry.instruction_count
        : rawInsnCount > 0
          ? rawInsnCount
          : mappedLines.length;
    const unit = insnCount === 1 ? "insn" : "insns";
    const headerParts = [`${insnCount} ${unit}`];
    if (costEntry?.byte_count && costEntry.byte_count > 0) {
      headerParts.push(`${costEntry.byte_count}B`);
    }
    if (costEntry?.mca_latency && costEntry.mca_latency > 0) {
      headerParts.push(`${costEntry.mca_latency}c`);
    }
    if (costEntry?.inlined_instruction_count && costEntry.inlined_instruction_count > 0) {
      headerParts.push(`+${costEntry.inlined_instruction_count} inl`);
    }
    const detailParts: string[] = [];
    if (result.compiler?.id) {
      detailParts.push(result.compiler.id);
    }
    if (costEntry?.heat) {
      detailParts.push(costEntry.heat);
    }

    const previewSlice = mappedLines.slice(0, maxPreview).map((ln) => ln.text);
    const truncatedCount = Math.max(0, mappedLines.length - previewSlice.length);
    if (truncatedCount > 0) {
      previewSlice.push(`… (+${truncatedCount} more)`);
    }
    const preview = previewSlice.join("\n");
    const previewLanguage = selectOutputLanguageId(result.compiler?.id, result.compiler?.target);
    const firstAsmLine1 = mappedLines[0].asm_line;
    const revealArgs: RevealAsmArgs = { asmUriStr, asmLine1: firstAsmLine1 };
    const revealLink: SourceHoverLink = {
      label: "Reveal in Assembly",
      command: REVEAL_ASM_COMMAND,
      args: revealArgs,
      uri: buildCommandUri(REVEAL_ASM_COMMAND, revealArgs),
    };

    return {
      kind: "mapped",
      headerText: headerParts.join(" · "),
      detailText: detailParts.length > 0 ? detailParts.join(" · ") : undefined,
      preview,
      previewLanguage,
      previewTruncatedCount: truncatedCount,
      fence: escapeMarkdownFence(preview),
      links: [revealLink, compareLink],
    };
  }

  // Unmapped line: check server-reported `elided_lines` first, then conservative function bounds.
  const serverElided =
    costReport &&
    costReport.ok &&
    Array.isArray(costReport.elided_lines) &&
    costReport.elided_lines.includes(line1);
  let showElided = Boolean(serverElided);
  if (!showElided && !isNonExecutableSourceLine(sourceLineText)) {
    const bounds = computeFunctionSourceBounds(result, symbols);
    for (const [lo, hi] of bounds) {
      if (lo < line1 && line1 < hi) {
        showElided = true;
        break;
      }
    }
  }
  if (!showElided) {
    return null;
  }
  return {
    kind: "elided",
    headerText: "No direct emitted code (0 insns — possibly folded or elided)",
    links: [compareLink],
  };
}
