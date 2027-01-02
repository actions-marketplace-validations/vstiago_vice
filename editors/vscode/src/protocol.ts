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

const X86_REG_FAMILIES: readonly (readonly string[])[] = [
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
];

const ARM64_REG_FAMILIES: readonly (readonly string[])[] = Array.from({ length: 31 }, (_, i) => [
  `x${i}`,
  `w${i}`,
]);

const RISCV_REG_FAMILIES: readonly (readonly string[])[] = [
  ["zero", "x0"],
  ["ra", "x1"],
  ["sp", "x2"],
  ["gp", "x3"],
  ["tp", "x4"],
  ["t0", "x5"],
  ["t1", "x6"],
  ["t2", "x7"],
  ["s0", "fp", "x8"],
  ["s1", "x9"],
  ["a0", "x10"],
  ["a1", "x11"],
  ["a2", "x12"],
  ["a3", "x13"],
  ["a4", "x14"],
  ["a5", "x15"],
  ["a6", "x16"],
  ["a7", "x17"],
  ["s2", "x18"],
  ["s3", "x19"],
  ["s4", "x20"],
  ["s5", "x21"],
  ["s6", "x22"],
  ["s7", "x23"],
  ["s8", "x24"],
  ["s9", "x25"],
  ["s10", "x26"],
  ["s11", "x27"],
  ["t3", "x28"],
  ["t4", "x29"],
  ["t5", "x30"],
  ["t6", "x31"],
  ...Array.from({ length: 8 }, (_, i) => [`ft${i}`, `f${i}`]),
  ["fs0", "f8"],
  ["fs1", "f9"],
  ...Array.from({ length: 8 }, (_, i) => [`fa${i}`, `f${i + 10}`]),
  ...Array.from({ length: 10 }, (_, i) => [`fs${i + 2}`, `f${i + 18}`]),
  ...Array.from({ length: 4 }, (_, i) => [`ft${i + 8}`, `f${i + 28}`]),
];

function buildRegLookup(
  families: readonly (readonly string[])[],
): Map<string, readonly string[]> {
  const map = new Map<string, readonly string[]>();
  for (const group of families) {
    for (const reg of group) {
      map.set(reg, group);
    }
  }
  return map;
}

const X86_REG_LOOKUP = buildRegLookup(X86_REG_FAMILIES);
const ARM64_REG_LOOKUP = buildRegLookup(ARM64_REG_FAMILIES);
const RISCV_REG_LOOKUP = buildRegLookup(RISCV_REG_FAMILIES);

type RegisterArch = "x86" | "aarch64" | "riscv" | "amdgpu" | "auto";

function normalizeRegisterArch(arch?: string): RegisterArch {
  const norm = (arch ?? "").trim().toLowerCase();
  if (!norm) {
    return "auto";
  }
  if (norm.includes("riscv") || norm.includes("rv32") || norm.includes("rv64")) {
    return "riscv";
  }
  if (norm.includes("aarch64") || norm.includes("arm64")) {
    return "aarch64";
  }
  if (
    norm.includes("amdgpu") ||
    norm.includes("amdgcn") ||
    norm.includes("rocm") ||
    norm.includes("hip") ||
    norm.includes("gfx")
  ) {
    return "amdgpu";
  }
  if (
    norm.includes("x86") ||
    norm.includes("amd64") ||
    norm.includes("i386") ||
    norm.includes("i686") ||
    norm.includes("win64")
  ) {
    return "x86";
  }
  return "auto";
}

const AMDGPU_MAX_INDEX: Readonly<Record<"v" | "s" | "a", number>> = {
  v: 255,
  s: 105,
  a: 255,
};

interface AmdgpuTarget {
  bank: "v" | "s" | "a";
  start: number;
  end: number;
}

function parseAmdgpuToken(raw: string): AmdgpuTarget | null {
  if (raw.length < 2 || raw.length > 16) {
    return null;
  }
  const bank = raw[0].toLowerCase();
  if (bank !== "v" && bank !== "s" && bank !== "a") {
    return null;
  }
  const maxIdx = AMDGPU_MAX_INDEX[bank];
  const rest = raw.slice(1);
  if (rest[0] === "[" && rest[rest.length - 1] === "]") {
    const inner = rest.slice(1, -1);
    const colonIdx = inner.indexOf(":");
    if (colonIdx <= 0 || colonIdx >= inner.length - 1) {
      return null;
    }
    const leftStr = inner.slice(0, colonIdx);
    const rightStr = inner.slice(colonIdx + 1);
    if (!/^\d+$/.test(leftStr) || !/^\d+$/.test(rightStr)) {
      return null;
    }
    const lo = Number.parseInt(leftStr, 10);
    const hi = Number.parseInt(rightStr, 10);
    if (lo < 0 || hi < lo || hi > maxIdx) {
      return null;
    }
    return { bank, start: lo, end: hi };
  }
  if (!/^\d+$/.test(rest)) {
    return null;
  }
  const idx = Number.parseInt(rest, 10);
  if (idx < 0 || idx > maxIdx) {
    return null;
  }
  return { bank, start: idx, end: idx };
}

function isIdentChar(ch: string): boolean {
  if (!ch) {
    return false;
  }
  const c = ch.charCodeAt(0);
  return (
    (c >= 48 && c <= 57) || // 0-9
    (c >= 65 && c <= 90) || // A-Z
    (c >= 97 && c <= 122) || // a-z
    c === 95 || // _
    c === 46 || // .
    c === 36 || // $
    c === 64 // @
  );
}

function isDigitChar(ch: string): boolean {
  if (!ch) {
    return false;
  }
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

/** Strictly O(n) scanner for single and bracket-range AMDGPU registers inside `[startLine0, endLine0]`. */
function scanAmdgpuSpans(
  lines: readonly string[],
  startLine0: number,
  endLine0: number,
  target: AmdgpuTarget,
): TextSpan[] {
  const spans: TextSpan[] = [];
  const maxIdx = AMDGPU_MAX_INDEX[target.bank];
  for (let lineIdx = startLine0; lineIdx <= endLine0; lineIdx += 1) {
    const text = lines[lineIdx];
    const len = text.length;
    let i = 0;
    while (i < len) {
      const ch = text[i].toLowerCase();
      if (ch !== target.bank || (i > 0 && isIdentChar(text[i - 1]))) {
        i += 1;
        continue;
      }
      const next = text[i + 1];
      if (next === "[") {
        let j = i + 2;
        const loStart = j;
        while (j < len && isDigitChar(text[j])) {
          j += 1;
        }
        if (j > loStart && text[j] === ":") {
          const loStr = text.slice(loStart, j);
          j += 1;
          const hiStart = j;
          while (j < len && isDigitChar(text[j])) {
            j += 1;
          }
          if (
            j > hiStart &&
            text[j] === "]" &&
            (j + 1 >= len || !isIdentChar(text[j + 1]))
          ) {
            const hiStr = text.slice(hiStart, j);
            const lo = Number.parseInt(loStr, 10);
            const hi = Number.parseInt(hiStr, 10);
            if (lo >= 0 && hi >= lo && hi <= maxIdx && lo <= target.end && hi >= target.start) {
              spans.push({ line: lineIdx, start: i, end: j + 1 });
            }
            i = j + 1;
            continue;
          }
        }
        i += 1;
        continue;
      }
      if (isDigitChar(next)) {
        let j = i + 1;
        while (j < len && isDigitChar(text[j])) {
          j += 1;
        }
        if (j >= len || !isIdentChar(text[j])) {
          const idx = Number.parseInt(text.slice(i + 1, j), 10);
          if (idx >= target.start && idx <= target.end) {
            spans.push({ line: lineIdx, start: i, end: j });
          }
        }
        i = j;
        continue;
      }
      i += 1;
    }
  }
  return spans;
}

export interface TextSpan {
  line: number; // 0-based
  start: number; // 0-based
  end: number; // 0-based exclusive
}

export interface FunctionBounds {
  startLine0: number; // 0-based inclusive
  endLine0: number; // 0-based inclusive
}

function isLocalAsmLabel(name: string): boolean {
  if (!name) {
    return true;
  }
  if (
    name.startsWith(".L") ||
    name.startsWith(".l") ||
    name.startsWith("$L") ||
    name.startsWith("$l") ||
    name.startsWith("Lfunc_") ||
    name.startsWith("l_") ||
    name.startsWith("lC") ||
    name.startsWith("ltmp") ||
    name.startsWith("^bb")
  ) {
    return true;
  }
  if (/^\d+$/.test(name)) {
    return true;
  }
  if (/^(?:LBB|BB|LC|LPI|Lset|Ltmp)\d/.test(name)) {
    return true;
  }
  return false;
}

function isBraceBlockHeader(line: string): boolean {
  return (
    line.startsWith("define ") ||
    line.startsWith("define\t") ||
    line.startsWith("func.func ") ||
    line.startsWith("func.func\t")
  );
}

/**
 * Extract a top-level function label name from a line in O(n) time, or `null` if the line
 * is not a top-level function header (ignores local `.L*`, `LBB*`, `.LBB*`, `$L*`, `BB\d*`,
 * numeric `1:`, `LC*`, `LPI*`, `Lset*`, Mach-O `Ltmp*`/`Lfunc_*`/`l_*`/`lC*`/`ltmp*`,
 * MLIR `^bb*` labels, and unindented objdump hex offset lines).
 */
function extractTopLevelFunctionLabel(line: string): string | null {
  if (!line) {
    return null;
  }
  // Objdump format: `0000000000000000 <symbol_name>:`
  const first = line[0];
  if (isDigitChar(first) || (first >= "a" && first <= "f") || (first >= "A" && first <= "F")) {
    const trimmedObj = line.trimEnd();
    const objMatch = /^[0-9a-fA-F]+[ \t]+<([^>\r\n]+)>:$/.exec(trimmedObj);
    if (objMatch) {
      return isLocalAsmLabel(objMatch[1]) ? null : objMatch[1];
    }
    // Reject unindented objdump instruction offset lines (e.g. `1a4: mov eax, edi` or `0: 89 f8`).
    if (/^[0-9][0-9a-fA-F]*:[ \t]+/.test(trimmedObj)) {
      return null;
    }
    if (/^[0-9a-fA-F]+:[ \t]+[0-9a-fA-F]{2}(?:[ \t]|$)/.test(trimmedObj)) {
      return null;
    }
  }
  // LLVM IR / MLIR / PTX top-level function headers
  if (isBraceBlockHeader(line)) {
    return line;
  }
  if (
    line.startsWith(".visible .entry ") ||
    line.startsWith(".visible .func ") ||
    line.startsWith(".entry ") ||
    line.startsWith(".func ")
  ) {
    return line;
  }
  // Assembly labels must start at column 0 (indented lines are instructions/directives).
  if (first === " " || first === "\t" || first === ";" || first === "#" || first === "/") {
    return null;
  }
  // Find trailing label colon without backtracking (skip colons inside C++ `ns::fn:` or quotes).
  const trimmed = line.trimEnd();
  if (trimmed.length < 2) {
    return null;
  }
  let colonIdx = -1;
  if (trimmed[0] === '"') {
    const closeQuote = trimmed.indexOf('"', 1);
    if (closeQuote > 0 && trimmed[closeQuote + 1] === ":") {
      colonIdx = closeQuote + 1;
    }
  } else {
    let i = 0;
    while (i < trimmed.length) {
      const ch = trimmed[i];
      if (ch === ":") {
        if (trimmed[i + 1] === ":") {
          i += 2;
          continue;
        }
        colonIdx = i;
        break;
      }
      if (ch === " " || ch === "\t" || ch === ";" || ch === "#") {
        break;
      }
      i += 1;
    }
  }
  if (colonIdx <= 0) {
    return null;
  }
  const after = trimmed[colonIdx + 1];
  if (after !== undefined && after !== " " && after !== "\t" && after !== ";" && after !== "#") {
    return null;
  }
  const label = trimmed.slice(0, colonIdx);
  return isLocalAsmLabel(label) ? null : label;
}

/**
 * Derive enclosing function bounds `[startLine0, endLine0]` directly from assembly/IR lines
 * in O(n) time. For brace-delimited LLVM IR / MLIR `define` / `func.func` blocks, ignores
 * column-0 basic-block labels (`entry:`, `if.then:`, `^bb1:`, etc.) so highlighting covers
 * the entire function. Falls back to `[0, lines.length - 1]` when no top-level label exists.
 */
export function inferEnclosingFunctionBounds(
  lines: readonly string[],
  cursorLine: number,
): FunctionBounds {
  if (lines.length === 0) {
    return { startLine0: 0, endLine0: -1 };
  }
  const clampedCursor = Math.min(Math.max(0, cursorLine), lines.length - 1);

  // First check whether cursor sits inside a brace-delimited LLVM IR / MLIR function block.
  for (let i = clampedCursor; i >= 0; i -= 1) {
    if (i < clampedCursor && lines[i].startsWith("}")) {
      break;
    }
    if (isBraceBlockHeader(lines[i])) {
      let endLine0 = lines.length - 1;
      for (let j = Math.max(i + 1, clampedCursor); j < lines.length; j += 1) {
        if (lines[j].startsWith("}")) {
          endLine0 = j;
          break;
        }
        if (j > i && isBraceBlockHeader(lines[j])) {
          endLine0 = j - 1;
          break;
        }
      }
      return { startLine0: i, endLine0 };
    }
  }

  let startLine0 = 0;
  for (let i = clampedCursor; i >= 0; i -= 1) {
    if (extractTopLevelFunctionLabel(lines[i]) !== null) {
      startLine0 = i;
      break;
    }
  }
  let endLine0 = lines.length - 1;
  for (let i = clampedCursor + 1; i < lines.length; i += 1) {
    if (extractTopLevelFunctionLabel(lines[i]) !== null) {
      endLine0 = i - 1;
      break;
    }
  }
  return { startLine0, endLine0 };
}

function lookupRegisterFamily(
  regLower: string,
  arch: RegisterArch,
): readonly string[] | undefined {
  if (arch === "riscv") {
    return RISCV_REG_LOOKUP.get(regLower);
  }
  if (arch === "aarch64") {
    return ARM64_REG_LOOKUP.get(regLower);
  }
  if (arch === "x86") {
    return X86_REG_LOOKUP.get(regLower);
  }
  if (arch === "amdgpu") {
    return undefined;
  }
  // "auto": keep legacy ARM64 (x0..x30/w0..w30) and x86 (sp/rsp) defaults; RISC-V ABI names are disjoint.
  return (
    ARM64_REG_LOOKUP.get(regLower) ??
    X86_REG_LOOKUP.get(regLower) ??
    RISCV_REG_LOOKUP.get(regLower)
  );
}

/**
 * Find all occurrences of the register family, AMDGPU register/range, or SSA token
 * under the cursor, strictly scoped to `functionBounds` (or inferred enclosing function).
 */
export function findRegisterOrSsaSpans(
  lines: readonly string[],
  cursorLine: number,
  cursorChar: number,
  functionBounds?: FunctionBounds,
  arch?: string,
): TextSpan[] {
  if (cursorLine < 0 || cursorLine >= lines.length) {
    return [];
  }
  const line = lines[cursorLine];
  if (!line) {
    return [];
  }

  const pos = Math.min(Math.max(0, cursorChar), Math.max(0, line.length - 1));
  // Check if cursor sits inside an AMDGPU bracket range like `v[0:3]` or `s[4:7]`.
  let token = "";
  const bracketOpen = line.lastIndexOf("[", pos);
  if (bracketOpen > 0) {
    const bracketClose = line.indexOf("]", bracketOpen);
    if (bracketClose >= pos && bracketClose - bracketOpen <= 12) {
      const candidate = line.slice(bracketOpen - 1, bracketClose + 1);
      if (parseAmdgpuToken(candidate) !== null) {
        const beforeOk = bracketOpen - 1 === 0 || !isIdentChar(line[bracketOpen - 2]);
        const afterOk = bracketClose + 1 >= line.length || !isIdentChar(line[bracketClose + 1]);
        if (beforeOk && afterOk) {
          token = candidate;
        }
      }
    }
  }
  if (!token) {
    // Also check if cursor sits directly on the bank letter (`v`, `s`, `a`) immediately before `[lo:hi]`.
    if (pos + 1 < line.length && line[pos + 1] === "[") {
      const bracketClose = line.indexOf("]", pos + 1);
      if (bracketClose > pos + 2 && bracketClose - pos <= 13) {
        const candidate = line.slice(pos, bracketClose + 1);
        if (parseAmdgpuToken(candidate) !== null) {
          const beforeOk = pos === 0 || !isIdentChar(line[pos - 1]);
          const afterOk = bracketClose + 1 >= line.length || !isIdentChar(line[bracketClose + 1]);
          if (beforeOk && afterOk) {
            token = candidate;
          }
        }
      }
    }
  }

  if (!token) {
    let s = pos;
    if (!/[%A-Za-z0-9_.$]/.test(line[s] ?? "")) {
      return [];
    }
    while (s > 0 && /[A-Za-z0-9_.$]/.test(line[s - 1])) {
      s -= 1;
    }
    if (s > 0 && line[s - 1] === "%") {
      s -= 1;
    }
    let e = pos;
    while (e + 1 < line.length && /[A-Za-z0-9_.$]/.test(line[e + 1])) {
      e += 1;
    }
    token = line.slice(s, e + 1);
  }
  if (!token) {
    return [];
  }

  const bounds = functionBounds ?? inferEnclosingFunctionBounds(lines, cursorLine);
  const startLine0 = Math.max(0, Math.min(bounds.startLine0, lines.length - 1));
  const endLine0 = Math.max(startLine0 - 1, Math.min(bounds.endLine0, lines.length - 1));
  if (endLine0 < startLine0) {
    return [];
  }

  const resolvedArch = normalizeRegisterArch(arch);
  const amdTarget = token.startsWith("%") ? null : parseAmdgpuToken(token);
  const isBracketRange = token.includes("[");
  if (
    amdTarget &&
    (resolvedArch === "amdgpu" ||
      isBracketRange ||
      (resolvedArch === "auto" &&
        (amdTarget.bank === "v" ||
          (amdTarget.bank === "s" && amdTarget.start >= 12) ||
          (amdTarget.bank === "a" && amdTarget.start >= 8))))
  ) {
    return scanAmdgpuSpans(lines, startLine0, endLine0, amdTarget);
  }

  let regex: RegExp;
  if (token.startsWith("%")) {
    const bare = token.slice(1).toLowerCase();
    const fam = lookupRegisterFamily(bare, resolvedArch);
    if (fam) {
      regex = new RegExp(`(?<![A-Za-z0-9_])%?(?:${fam.join("|")})(?![A-Za-z0-9_])`, "gi");
    } else {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      regex = new RegExp(`${escaped}(?![A-Za-z0-9_.$])`, "g");
    }
  } else {
    const fam = lookupRegisterFamily(token.toLowerCase(), resolvedArch);
    if (!fam) {
      return [];
    }
    regex = new RegExp(`(?<![A-Za-z0-9_.@$])(?:${fam.join("|")})(?![A-Za-z0-9_])`, "gi");
  }

  const spans: TextSpan[] = [];
  for (let i = startLine0; i <= endLine0; i += 1) {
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
    : ".";
  if (reason === "configured_python_invalid") {
    return `vice: Configured vice.pythonPath ('${configuredPythonPath.trim()}') could not launch vice-core (requires Python 3.11+). Update User settings or clear it to use auto-detection.`;
  }
  if (reason === "python_too_old") {
    return `vice: Found Python, but Python 3.11+ is required to run vice-core. Install Python 3.11+ or configure vice.pythonPath in User settings${trustSuffix}`;
  }
  if (reason === "vice_core_missing") {
    return `vice: Python 3.11+ was found, but vice-core is not installed and no bundled core is present. Install vice-core or configure vice.pythonPath in User settings${trustSuffix}`;
  }
  return `vice: Python 3.11+ or \`vice\` CLI was not found. Install Python 3.11+ or configure vice.pythonPath in User settings${trustSuffix}`;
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
  isStale?: boolean;
  maxPreviewLines?: number;
  getSourceContext?: () =>
    | { lines: readonly string[]; lineIndex0: number; languageId?: string }
    | undefined;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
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
  if (!Object.hasOwn(obj, "asmUriStr") || !Object.hasOwn(obj, "asmLine1")) {
    return null;
  }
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
  if (!Object.hasOwn(obj, "sourceUriStr")) {
    return null;
  }
  const sourceUriStr = obj.sourceUriStr;
  if (typeof sourceUriStr !== "string" || !sourceUriStr || !knownSourceUris.has(sourceUriStr)) {
    return null;
  }
  return { sourceUriStr };
}

/** Build a VS Code `command:` URI with RFC 3986 percent-encoding (including `[!'()*]`). */
export function buildCommandUri(
  command: typeof REVEAL_ASM_COMMAND | typeof COMPARE_VS_O0_COMMAND,
  args: RevealAsmArgs | CompareVsO0Args,
): string {
  const encoded = encodeURIComponent(JSON.stringify([args])).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `command:${command}?${encoded}`;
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

/** Escape Markdown control characters in untrusted prose segments and collapse line breaks. */
export function escapeMarkdownText(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, "\\$&");
}

/**
 * Find the first index in `lines` whose `asm_line >= targetAsmLine` in O(1) for
 * dense 1-based arrays, falling back to O(log L) binary search for sparse arrays.
 */
export function findAsmLineStartIndex(
  lines: readonly AsmLine[],
  targetAsmLine: number,
): number {
  const len = lines.length;
  if (len === 0) {
    return 0;
  }
  const guess = targetAsmLine - 1;
  if (guess >= 0 && guess < len && lines[guess].asm_line === targetAsmLine) {
    return guess;
  }
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].asm_line < targetAsmLine) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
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
    const startIdx = findAsmLineStartIndex(result.lines, fn.asm_start);
    for (let i = startIdx; i < result.lines.length; i += 1) {
      const ln = result.lines[i];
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

const GLUE_CTRL_RE = /^(?:\}\s*)?(?:else|do|try|finally)\s*[:{]?$/;
const GLUE_CATCH_RE = /^(?:\}\s*)?catch\s*(?:\([^)]*\)\s*)?\{?$/;
const GLUE_CASE_RE = /^(?:default|case\s+[^;\s][^;]*):$/;
const GLUE_AGGREGATE_RE = /^(?:struct|class|union|namespace|enum(?:\s+(?:class|struct))?)\b[^;=]*\{$/;
const GLUE_DECL_STMT_RE = /^(?:typedef|using|static_assert|_Static_assert)\b[^;]*;$/;
const GLUE_PY_RE = /^(?:pass\b|@[A-Za-z_][A-Za-z0-9_.]*(?:\([^)]*\))?$|import\s+\S|from\s+\S+\s+import\s+)/;
const PYTHON_LANG_IDS = new Set(["python", "py", "python3", "pyi", "pyw"]);
const RUST_LANG_IDS = new Set(["rust", "rs"]);
const MAX_ELIDED_SCAN_LOOKBACK = 200;

function isPythonLang(languageId?: string): boolean {
  return Boolean(languageId && PYTHON_LANG_IDS.has(languageId.trim().toLowerCase()));
}

function isRustLang(languageId?: string): boolean {
  return Boolean(languageId && RUST_LANG_IDS.has(languageId.trim().toLowerCase()));
}

/**
 * Conservative linear-time check for blank, punctuation/brace-only, comment, or
 * non-executable control/declaration glue lines that should not trigger an "elided" hover.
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
  if (
    (trimmed.startsWith('"""') && trimmed.length >= 6 && trimmed.endsWith('"""')) ||
    (trimmed.startsWith("'''") && trimmed.length >= 6 && trimmed.endsWith("'''"))
  ) {
    return true;
  }
  if (trimmed.startsWith("[[") && (trimmed.endsWith("]];") || trimmed.endsWith("]]"))) {
    return true;
  }
  if (
    GLUE_CTRL_RE.test(trimmed) ||
    GLUE_CATCH_RE.test(trimmed) ||
    GLUE_CASE_RE.test(trimmed) ||
    GLUE_AGGREGATE_RE.test(trimmed) ||
    GLUE_DECL_STMT_RE.test(trimmed) ||
    GLUE_PY_RE.test(trimmed)
  ) {
    return true;
  }
  return false;
}

/**
 * Bounded, strictly linear-time multi-line check for non-executable lines inside
 * block comments (`/* ... *\/`, nested for Rust) and Python triple-quoted docstrings.
 */
export function isNonExecutableSourceLineAt(
  lines: readonly string[],
  lineIndex0: number,
  languageId?: string,
): boolean {
  if (lineIndex0 < 0 || lineIndex0 >= lines.length) {
    return true;
  }
  const py = isPythonLang(languageId);
  const rust = isRustLang(languageId);
  const start = Math.max(0, lineIndex0 - MAX_ELIDED_SCAN_LOOKBACK);

  let blockCommentDepth = 0;
  let pyTriple: '"""' | "'''" | null = null;

  for (let row = start; row <= lineIndex0; row += 1) {
    const line = lines[row] ?? "";
    const isTarget = row === lineIndex0;
    const outside: string[] = [];
    let i = 0;
    const n = line.length;
    while (i < n) {
      if (py && pyTriple !== null) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line.startsWith(pyTriple, i)) {
          pyTriple = null;
          i += 3;
          continue;
        }
        i += 1;
        continue;
      }
      if (!py && blockCommentDepth > 0) {
        if (rust && line.startsWith("/*", i)) {
          blockCommentDepth += 1;
          i += 2;
          continue;
        }
        if (line.startsWith("*/", i)) {
          blockCommentDepth -= 1;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (py) {
        if (line[i] === "#") {
          break;
        }
        if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
          const quote = line.slice(i, i + 3) as '"""' | "'''";
          pyTriple = quote;
          i += 3;
          continue;
        }
        if (line[i] === '"' || line[i] === "'") {
          const q = line[i];
          const strStart = i;
          i += 1;
          while (i < n) {
            if (line[i] === "\\") {
              i += 2;
              continue;
            }
            if (line[i] === q) {
              i += 1;
              break;
            }
            i += 1;
          }
          if (isTarget) {
            outside.push(line.slice(strStart, i));
          }
          continue;
        }
        if (isTarget) {
          outside.push(line[i]);
        }
        i += 1;
        continue;
      }

      // C/C++/Rust/JS/Java/Go/etc.
      if (line.startsWith("//", i)) {
        break;
      }
      if (line.startsWith("/*", i)) {
        blockCommentDepth = 1;
        i += 2;
        continue;
      }
      if (line[i] === '"') {
        const strStart = i;
        i += 1;
        while (i < n) {
          if (line[i] === "\\") {
            i += 2;
            continue;
          }
          if (line[i] === '"') {
            i += 1;
            break;
          }
          i += 1;
        }
        if (isTarget) {
          outside.push(line.slice(strStart, i));
        }
        continue;
      }
      if (line[i] === "'" && i + 2 < n) {
        if (line[i + 1] !== "\\" && line[i + 2] === "'") {
          if (isTarget) {
            outside.push(line.slice(i, i + 3));
          }
          i += 3;
          continue;
        }
        if (line[i + 1] === "\\") {
          const end = line.indexOf("'", i + 3);
          if (end !== -1 && end - i <= 14) {
            if (isTarget) {
              outside.push(line.slice(i, end + 1));
            }
            i = end + 1;
            continue;
          }
        }
      }
      if (isTarget) {
        outside.push(line[i]);
      }
      i += 1;
    }

    if (isTarget) {
      const remainder = outside.join("");
      return isNonExecutableSourceLine(remainder);
    }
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
      const startIdx = findAsmLineStartIndex(lines, fn.asm_start);
      for (let i = startIdx; i < lines.length; i += 1) {
        const ln = lines[i];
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
    const found: AsmLine[] = [];
    for (const line0 of mapped0) {
      const target = line0 + 1;
      const idx = findAsmLineStartIndex(allLines, target);
      if (idx < allLines.length && allLines[idx].asm_line === target) {
        found.push(allLines[idx]);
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
  const {
    sourceUriStr,
    asmUriStr,
    line1,
    sourceLineText,
    result,
    costReport,
    symbols,
    isStale,
    getSourceContext,
  } = params;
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
    const insnLines = mappedLines.filter((ln) => ln.kind === "instruction");
    if (insnLines.length === 0) {
      return null;
    }
    const costEntry =
      costReport && costReport.ok && Array.isArray(costReport.lines)
        ? costReport.lines.find((item) => item.file_id === 0 && item.line === line1)
        : undefined;
    const insnCount =
      costEntry && costEntry.instruction_count > 0
        ? costEntry.instruction_count
        : insnLines.length;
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
    if (isStale) {
      detailParts.push("stale");
    }

    const previewSlice = insnLines.slice(0, maxPreview).map((ln) => ln.text);
    const truncatedCount = Math.max(0, insnLines.length - previewSlice.length);
    if (truncatedCount > 0) {
      previewSlice.push(`… (+${truncatedCount} more)`);
    }
    const preview = previewSlice.join("\n");
    const previewLanguage = selectOutputLanguageId(result.compiler?.id, result.compiler?.target);
    const firstAsmLine1 = insnLines[0].asm_line;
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
  if (!showElided) {
    const ctx = getSourceContext?.();
    const isNonExec = ctx
      ? isNonExecutableSourceLineAt(ctx.lines, ctx.lineIndex0, ctx.languageId)
      : isNonExecutableSourceLine(sourceLineText);
    if (!isNonExec) {
      const bounds = computeFunctionSourceBounds(result, symbols);
      for (const [lo, hi] of bounds) {
        if (lo < line1 && line1 < hi) {
          showElided = true;
          break;
        }
      }
    }
  }
  if (!showElided) {
    return null;
  }
  return {
    kind: "elided",
    headerText: "No direct emitted code (0 insns — possibly folded or elided)",
    detailText: isStale ? "stale" : undefined,
    links: [compareLink],
  };
}

export interface ComparePaneSummary {
  compilerId: string;
  resolvedCompilerId?: string | null;
  extraArgs: readonly string[];
}

export type CompareVsO0Plan =
  | { action: "focus"; index: number }
  | { action: "replace_secondary"; index: number }
  | { action: "open" };

function argsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Decide whether `[Compare vs -O0]` should focus an existing matching pane,
 * update the secondary compare pane (preserving 2-pane semantic diff), or open a new pane.
 */
export function planCompareVsO0Pane(
  panes: readonly ComparePaneSummary[],
  compilerId: string,
  nextArgs: readonly string[],
): CompareVsO0Plan {
  const target = compilerId.trim().toLowerCase();
  for (let i = 0; i < panes.length; i += 1) {
    const p = panes[i];
    const effective = (p.resolvedCompilerId || p.compilerId).trim().toLowerCase();
    if (effective === target && argsEqual(p.extraArgs, nextArgs)) {
      return { action: "focus", index: i };
    }
  }
  if (panes.length >= 2) {
    return { action: "replace_secondary", index: 1 };
  }
  return { action: "open" };
}

/** Produce a truthful user-facing label for a `rewrite_opt_level` result across toolchains. */
export function formatOptRewriteLabel(
  prevArgs: readonly string[],
  nextArgs: readonly string[],
): string {
  if (nextArgs.length === 0) {
    return "default (no -O flag)";
  }
  for (const tok of nextArgs) {
    if (!prevArgs.includes(tok)) {
      return tok;
    }
  }
  return nextArgs.join(" ");
}

export const ACTION_HUB_COMMAND = "vice.actionHub";
export const FLAG_HISTORY_STORAGE_KEY = "vice.flagHistory";
export const MAX_FLAG_HISTORY = 20;
export const MAX_FLAG_HISTORY_ENTRY_LENGTH = 1024;
export const MAX_BANNER_UNTRUSTED_FILES = 3;

export interface CompilerListResult {
  compilers: CompilerDescriptor[];
}

export interface UntrustedDiscoveryResult {
  untrusted: string[];
  candidates: string[];
}

export interface TrustResult {
  trusted: boolean;
  path: string;
  sha256?: string;
}

export interface GitSnapshotResult {
  ok: boolean;
  ref?: string;
  label?: string;
  lines?: string[];
  instruction_count?: number;
  line_count?: number;
  error?: string;
  raw_stderr?: string;
}

export interface OptLevelChoice {
  level: string;
  label: string;
  description: string;
}

export const OPT_LEVEL_CHOICES: readonly OptLevelChoice[] = [
  { level: "0", label: "-O0", description: "No optimization (debuggable baseline)" },
  { level: "1", label: "-O1", description: "Basic optimizations" },
  { level: "2", label: "-O2", description: "Standard release optimization" },
  { level: "3", label: "-O3", description: "Aggressive optimization" },
  { level: "s", label: "-Os", description: "Optimize for code size" },
  { level: "z", label: "-Oz", description: "Optimize aggressively for code size" },
];

const OPT_COMPILER_ALIASES: Readonly<Record<string, string>> = {
  "clang++": "clang",
  "g++": "gcc",
  cl: "msvc",
  rust: "rustc",
  py: "python-dis",
  python: "python-dis",
  dis: "python-dis",
  ast: "python-ast",
  cuda: "cuda-ptx",
  ptx: "cuda-ptx",
  nvcc: "cuda-ptx",
  sass: "cuda-sass",
  hip: "amdgpu",
  rocm: "amdgpu",
  amdgcn: "amdgpu",
  hipcc: "amdgpu",
  lua: "luajit",
  spv: "spirv",
  "spirv-dis": "spirv",
  glslang: "spirv",
  vulkan: "spirv",
  glsl: "spirv",
  hlsl: "spirv",
  opencl: "spirv",
  swiftc: "swift",
  ocamlopt: "ocaml",
  ghc: "haskell",
  hs: "haskell",
  "ghc-core": "haskell-core",
  "haskell-simpl": "haskell-core",
  nimc: "nim",
  odinc: "odin",
  "mlir-opt": "mlir",
  javac: "java",
  javap: "java",
  jvm: "java",
  js: "node-v8",
  v8: "node-v8",
  ignition: "node-v8",
  sql: "sqlite",
  "sqlite-vdbe": "sqlite",
  vdbe: "sqlite",
};

const NO_OPT_FLAG_COMPILERS: ReadonlySet<string> = new Set([
  "go",
  "java",
  "node-v8",
  "sqlite",
  "mlir",
]);

const GNU_OPT_RE = /^-O(?:[0-3sgz]|fast)?$/;
const SPIRV_OPT_RE = /^-O(?:[0-3dsgz]|fast)?$/;
const MSVC_OPT_RE = /^[/-]O(?:[0-3dszxgt]|fast)$/;
const PYTHON_OPT_RE = /^(?:-O(?:O|[0-3sgz]|fast)?|--optimize=[0-2])$/;
const ZIG_OPT_RE = /^-O(?:Debug|ReleaseSafe|ReleaseFast|ReleaseSmall|[0-3sgz]|fast)?$/;
const ZIG_MODES: ReadonlySet<string> = new Set([
  "Debug",
  "ReleaseSafe",
  "ReleaseFast",
  "ReleaseSmall",
]);
const SWIFT_OPT_RE = /^-O(?:none|size|unchecked|[0-3sgz]|fast)?$/;
const OCAML_OPT_RE = /^-O(?:classic|[0-3sgz]|fast)?$/;
const NIM_OPT_RE = /^--?opt:(?:none|speed|size)$/;
const ODIN_OPT_RE = /^--?o:(?:none|minimal|size|speed|aggressive)$/;

function canonicalOptCompilerId(compilerId: string): string {
  const raw = compilerId.trim().toLowerCase();
  return OPT_COMPILER_ALIASES[raw] ?? raw;
}

/** Return true when the compiler adapter accepts optimization-level flags. */
export function supportsOptLevelClient(compilerId: string): boolean {
  if (typeof compilerId !== "string" || !compilerId.trim()) {
    return false;
  }
  return !NO_OPT_FLAG_COMPILERS.has(canonicalOptCompilerId(compilerId));
}

/**
 * Extract the effective optimization badge token from compiler args (e.g. "-O2", "/Od",
 * "-OReleaseFast", "-Onone", "-O"). Stops at "--" and lets the last flag win.
 */
export function extractOptBadge(compilerId: string, args: readonly string[]): string | null {
  if (!supportsOptLevelClient(compilerId) || !Array.isArray(args)) {
    return null;
  }
  const canonical = canonicalOptCompilerId(compilerId);
  let found: string | null = null;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (typeof tok !== "string") {
      continue;
    }
    if (tok === "--") {
      break;
    }
    if (canonical === "msvc") {
      if (MSVC_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "rustc") {
      if ((tok === "-C" || tok === "--codegen") && i + 1 < args.length) {
        const next = args[i + 1];
        if (typeof next === "string" && next.startsWith("opt-level=")) {
          found = next;
          i += 1;
        }
        continue;
      }
      if (tok.startsWith("-Copt-level=")) {
        found = tok.slice(2);
        continue;
      }
      if (tok.startsWith("--codegen=opt-level=")) {
        found = tok.slice(10);
        continue;
      }
      if (tok === "-O") {
        found = "-O";
      }
      continue;
    }
    if (canonical === "python-dis" || canonical === "python-ast") {
      if (PYTHON_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "zig") {
      if (tok === "-O" && i + 1 < args.length && ZIG_MODES.has(args[i + 1] ?? "")) {
        found = `-O${args[i + 1]}`;
        i += 1;
        continue;
      }
      if (ZIG_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "spirv") {
      if (SPIRV_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "swift") {
      if (SWIFT_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "ocaml") {
      if (OCAML_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "nim") {
      if (NIM_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (canonical === "odin") {
      if (ODIN_OPT_RE.test(tok)) {
        found = tok;
      }
      continue;
    }
    if (GNU_OPT_RE.test(tok)) {
      found = tok;
    }
  }
  return found;
}

export interface StatusBarSummaryParams {
  compilerId: string;
  extraArgs: readonly string[];
  suffix?: string;
  isStale?: boolean;
  isFailed?: boolean;
  isCompiling?: boolean;
  heatActive?: boolean;
}

export interface StatusBarSummary {
  text: string;
  isWarning: boolean;
  isError: boolean;
}

/** Build a crisp status bar pill label like `$(chip) clang · -O2`. */
export function formatStatusBarSummary(params: StatusBarSummaryParams): StatusBarSummary {
  const compId = params.compilerId.trim() || "auto";
  const optBadge = extractOptBadge(compId, params.extraArgs);
  const displayComp = params.suffix ? `${compId}${params.suffix}` : compId;
  const baseCore = optBadge ? `${displayComp} · ${optBadge}` : displayComp;
  const core = params.heatActive ? `${baseCore} · $(flame) heat` : baseCore;
  if (params.isCompiling) {
    return { text: `$(sync~spin) ${core}`, isWarning: false, isError: false };
  }
  if (params.isFailed) {
    return { text: `$(error) ${displayComp} failed`, isWarning: false, isError: true };
  }
  if (params.isStale) {
    return { text: `$(warning) ${core} (stale)`, isWarning: true, isError: false };
  }
  return { text: `$(chip) ${core}`, isWarning: false, isError: false };
}

/** Sanitize a git snapshot label to a single line so comment headers cannot inject extra lines. */
export function sanitizeSingleLineLabel(raw: string | undefined, fallback = "HEAD"): string {
  if (typeof raw !== "string") {
    return fallback;
  }
  const cleaned = raw.replace(/[\r\n]+/g, " ").trim();
  return cleaned || fallback;
}

/**
 * Shift 1-based semantic diff cue line numbers by `lineOffset` (e.g. `1` for Git snapshot panes
 * whose editor buffer starts with a 1-line comment header) and return 0-based line entries.
 */
export function shiftDiffCueLines(
  cues: DiffResult["left_cues"],
  lineOffset = 0,
): Array<{ line0: number; kind: "added" | "removed" | "changed" }> {
  const safeOffset = Number.isSafeInteger(lineOffset) && lineOffset > 0 ? lineOffset : 0;
  const out: Array<{ line0: number; kind: "added" | "removed" | "changed" }> = [];
  for (const [lineStr, kind] of Object.entries(cues)) {
    const lnum = Number.parseInt(lineStr, 10);
    if (!Number.isSafeInteger(lnum) || lnum < 1) {
      continue;
    }
    out.push({ line0: lnum + safeOffset - 1, kind });
  }
  return out;
}

/** Re-quote compiler args containing whitespace so Edit Raw Flags round-trips cleanly. */
export function formatFlagsForInput(args: readonly string[]): string {
  if (!Array.isArray(args)) {
    return "";
  }
  return args
    .map((arg) => {
      if (typeof arg !== "string") {
        return "";
      }
      if (arg.length === 0) {
        return '""';
      }
      if (/[ \t\r\n]/.test(arg)) {
        if (!arg.includes('"')) {
          return `"${arg}"`;
        }
        if (!arg.includes("'")) {
          return `'${arg}'`;
        }
      }
      return arg;
    })
    .filter((tok) => tok.length > 0)
    .join(" ");
}

/**
 * Quote-aware compiler flag splitter that preserves backslashes (safe for Windows paths
 * like `-I"C:\Program Files\Include"` and POSIX paths alike). Strictly O(n), no regex.
 */
export function splitCompilerFlags(raw: string): string[] {
  if (typeof raw !== "string") {
    return [];
  }
  const args: string[] = [];
  let current = "";
  let inToken = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (inToken) {
        args.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (inToken) {
    args.push(current);
  }
  return args;
}

/** Defensively parse persisted MRU flag history from VS Code globalState (drops oversized items). */
export function parseFlagHistory(raw: unknown, maxItems = MAX_FLAG_HISTORY): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const limit = maxItems > 0 ? Math.floor(maxItems) : MAX_FLAG_HISTORY;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > MAX_FLAG_HISTORY_ENTRY_LENGTH || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= limit) {
      break;
    }
  }
  return out;
}

/** Push a flag string to the front of an MRU history list (deduplicated, bounded length & count). */
export function pushFlagHistory(
  history: readonly string[],
  entry: string,
  maxItems = MAX_FLAG_HISTORY,
): string[] {
  const limit = maxItems > 0 ? Math.floor(maxItems) : MAX_FLAG_HISTORY;
  const trimmed = typeof entry === "string" ? entry.trim() : "";
  const cleaned = parseFlagHistory(history, limit);
  if (!trimmed || trimmed.length > MAX_FLAG_HISTORY_ENTRY_LENGTH) {
    return cleaned;
  }
  return [trimmed, ...cleaned.filter((item) => item !== trimmed)].slice(0, limit);
}

export type ActionHubActionId =
  | "optLevel"
  | "switchCompiler"
  | "editFlags"
  | "selectBuildDb"
  | "toggleSyntax"
  | "toggleDemangle"
  | "toggleMetrics"
  | "toggleRemarks"
  | "toggleSourceHeat"
  | "toggleDimDeadLines"
  | "compare"
  | "trustConfig"
  | "showOutput";

export interface ActionHubState {
  compilerId: string;
  compilerTarget?: string;
  extraArgs: readonly string[];
  syntax: string;
  demangle: boolean;
  showMetrics: boolean;
  remarksMode: RemarksMode;
  showSourceHeat: boolean;
  dimDeadLines?: boolean;
  compileDbPath?: string | null;
  canSelectBuildDb?: boolean;
  hasError?: boolean;
}

export type ActionHubItem =
  | { kind: "separator"; label: string }
  | {
      kind: "action";
      id: ActionHubActionId;
      label: string;
      description?: string;
      detail?: string;
      level?: string;
    };

function optBadgeMatchesLevel(compilerId: string, badge: string | null, level: string): boolean {
  if (badge === null) {
    return false;
  }
  if (badge === `-O${level}` || badge === `opt-level=${level}`) {
    return true;
  }
  const canonical = canonicalOptCompilerId(compilerId);
  if (canonical === "msvc") {
    const map: Readonly<Record<string, string>> = {
      "/Od": "0",
      "-Od": "0",
      "/Og": "0",
      "-Og": "0",
      "/O1": "1",
      "-O1": "1",
      "/O2": "2",
      "-O2": "2",
      "/Os": "s",
      "-Os": "s",
      "/Oz": "z",
      "-Oz": "z",
    };
    return map[badge] === level;
  }
  if (canonical === "zig") {
    const map: Readonly<Record<string, string>> = {
      "-ODebug": "0",
      "-OReleaseSafe": "1",
      "-OReleaseFast": "2",
      "-OReleaseSmall": "s",
    };
    return map[badge] === level;
  }
  if (canonical === "swift") {
    const map: Readonly<Record<string, string>> = {
      "-Onone": "0",
      "-O": "2",
      "-Osize": "s",
    };
    return map[badge] === level;
  }
  if (canonical === "ocaml") {
    return badge === "-Oclassic" && level === "0";
  }
  if (canonical === "nim") {
    const map: Readonly<Record<string, string>> = {
      "--opt:none": "0",
      "-opt:none": "0",
      "--opt:speed": "2",
      "-opt:speed": "2",
      "--opt:size": "s",
      "-opt:size": "s",
    };
    return map[badge] === level;
  }
  if (canonical === "odin") {
    const map: Readonly<Record<string, string>> = {
      "-o:none": "0",
      "--o:none": "0",
      "-o:size": "s",
      "--o:size": "s",
      "-o:speed": "2",
      "--o:speed": "2",
      "-o:aggressive": "3",
      "--o:aggressive": "3",
    };
    return map[badge] === level;
  }
  if (canonical === "python-dis" || canonical === "python-ast") {
    const map: Readonly<Record<string, string>> = {
      "-O": "1",
      "--optimize=1": "1",
      "-OO": "2",
      "--optimize=2": "2",
    };
    return map[badge] === level;
  }
  if (canonical === "spirv") {
    return badge === "-Od" && level === "0";
  }
  return false;
}

/** Build structured QuickPick groups for the Status Bar Action Hub. */
export function buildActionHubItems(state: ActionHubState): ActionHubItem[] {
  const items: ActionHubItem[] = [];
  const currentOptBadge = extractOptBadge(state.compilerId, state.extraArgs);

  if (supportsOptLevelClient(state.compilerId)) {
    items.push({ kind: "separator", label: "Optimization Level" });
    for (const opt of OPT_LEVEL_CHOICES) {
      const isCurrent = optBadgeMatchesLevel(state.compilerId, currentOptBadge, opt.level);
      items.push({
        kind: "action",
        id: "optLevel",
        level: opt.level,
        label: isCurrent ? `$(check) ${opt.label}` : `$(dashboard) ${opt.label}`,
        description: isCurrent ? "current" : opt.description,
      });
    }
  }

  items.push({ kind: "separator", label: "Compiler & Flags" });
  items.push({
    kind: "action",
    id: "switchCompiler",
    label: "$(arrow-swap) Switch Compiler…",
    description: state.compilerTarget
      ? `${state.compilerId} [${state.compilerTarget}]`
      : state.compilerId,
  });
  items.push({
    kind: "action",
    id: "editFlags",
    label: "$(edit) Edit Raw Flags…",
    description: state.extraArgs.length > 0 ? state.extraArgs.join(" ") : "(none)",
  });
  if (state.canSelectBuildDb) {
    items.push({
      kind: "action",
      id: "selectBuildDb",
      label: "$(database) Select Build DB (compile_commands.json)…",
      description: state.compileDbPath ? sanitizeSingleLineLabel(state.compileDbPath, "custom") : "Auto",
    });
  }

  const nextSyntax = state.syntax === "att" ? "intel" : "att";
  items.push({ kind: "separator", label: "Toggles & View" });
  items.push({
    kind: "action",
    id: "toggleSyntax",
    label: `$(symbol-keyword) Syntax: ${state.syntax} → ${nextSyntax}`,
    description: "vice.syntax",
  });
  items.push({
    kind: "action",
    id: "toggleDemangle",
    label: `$(symbol-method) Demangle: ${state.demangle ? "on → off" : "off → on"}`,
    description: "vice.demangle",
  });
  items.push({
    kind: "action",
    id: "toggleMetrics",
    label: `$(list-tree) Toggle Function CodeLens`,
    description: state.showMetrics ? "on" : "off",
  });
  items.push({
    kind: "action",
    id: "toggleRemarks",
    label: `$(comment-discussion) Toggle Optimization Remarks`,
    description: state.remarksMode,
  });
  items.push({
    kind: "action",
    id: "toggleSourceHeat",
    label: `$(flame) Toggle Source Cost Heatmap`,
    description: state.showSourceHeat ? "on" : "off",
  });
  items.push({
    kind: "action",
    id: "toggleDimDeadLines",
    label: `$(eye-closed) Toggle Dim Elided Lines`,
    description: state.dimDeadLines ? "on" : "off",
  });
  items.push({
    kind: "action",
    id: "compare",
    label: "$(diff) Compare Two Compilers / Flags…",
  });
  items.push({
    kind: "action",
    id: "trustConfig",
    label: "$(shield) Trust Project Config…",
  });
  if (state.hasError) {
    items.push({
      kind: "action",
      id: "showOutput",
      label: "$(output) Show Output Log",
    });
  }

  return items;
}

/** Defensively parse a `list_compilers` RPC response. */
export function parseCompilerListResponse(raw: unknown): CompilerDescriptor[] {
  if (!raw || typeof raw !== "object") {
    return [];
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.compilers)) {
    return [];
  }
  const out: CompilerDescriptor[] = [];
  for (const item of obj.compilers) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const c = item as Record<string, unknown>;
    if (typeof c.id !== "string" || !c.id.trim()) {
      continue;
    }
    out.push({
      id: c.id,
      name: typeof c.name === "string" && c.name.trim() ? c.name : c.id,
      executable: typeof c.executable === "string" ? c.executable : "",
      languages: Array.isArray(c.languages)
        ? c.languages.filter((l): l is string => typeof l === "string")
        : [],
      available: c.available === true,
      version: typeof c.version === "string" ? c.version : "",
      target: typeof c.target === "string" ? c.target : "",
      source: typeof c.source === "string" ? c.source : "builtin",
    });
  }
  return out;
}

/** Partition compiler descriptors into language-matching available, other available, and unavailable. */
export function sortCompilersForPicker(
  compilers: readonly CompilerDescriptor[],
  filetype?: string,
): {
  matching: CompilerDescriptor[];
  otherAvailable: CompilerDescriptor[];
  unavailable: CompilerDescriptor[];
} {
  const ft = typeof filetype === "string" ? filetype.trim().toLowerCase() : "";
  const matching: CompilerDescriptor[] = [];
  const otherAvailable: CompilerDescriptor[] = [];
  const unavailable: CompilerDescriptor[] = [];

  for (const c of compilers) {
    if (!c.available) {
      unavailable.push(c);
      continue;
    }
    const matches =
      ft.length > 0 && c.languages.some((lang) => lang.trim().toLowerCase() === ft);
    if (matches) {
      matching.push(c);
    } else {
      otherAvailable.push(c);
    }
  }
  return { matching, otherAvailable, unavailable };
}

/** Defensively parse a `discover_untrusted` RPC response. */
export function parseUntrustedDiscoveryResponse(raw: unknown): UntrustedDiscoveryResult {
  if (!raw || typeof raw !== "object") {
    return { untrusted: [], candidates: [] };
  }
  const obj = raw as Record<string, unknown>;
  const cleanList = (val: unknown): string[] => {
    if (!Array.isArray(val)) {
      return [];
    }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of val) {
      if (typeof item === "string" && item.trim() && !item.includes("\x00") && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  };
  return {
    untrusted: cleanList(obj.untrusted),
    candidates: cleanList(obj.candidates),
  };
}

/** Normalize a filesystem path for session deduplication keys (case-folding on win32). */
export function normalizePathKey(filePath: string, platform = "linux"): string {
  const unified = filePath.replace(/\\/g, "/");
  return platform === "win32" ? unified.toLowerCase() : unified;
}

/** Strip trailing slashes in linear time without backtracking regexes. */
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && (value[end - 1] === "/" || value[end - 1] === "\\")) {
    end -= 1;
  }
  return value.slice(0, end);
}

/** Return basename of a POSIX or Windows path. */
function pathBasename(filePath: string): string {
  const trimmed = trimTrailingSlashes(filePath);
  const lastSlash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return lastSlash === -1 ? trimmed : trimmed.slice(lastSlash + 1);
}

/** Format a discovered config path compactly relative to `baseDir` (fallback: basename). */
export function formatDisplayPath(
  filePath: string,
  baseDir?: string,
  platform = "linux",
): string {
  const normFile = filePath.replace(/\\/g, "/");
  if (baseDir) {
    const normBase = trimTrailingSlashes(baseDir.replace(/\\/g, "/"));
    if (normBase) {
      if (normFile.startsWith(`${normBase}/`)) {
        return normFile.slice(normBase.length + 1);
      }
      if (
        platform === "win32" &&
        normFile.toLowerCase().startsWith(`${normBase.toLowerCase()}/`)
      ) {
        return normFile.slice(normBase.length + 1);
      }
    }
  }
  return pathBasename(filePath);
}

export interface UntrustedBannerPlan {
  message: string;
  requiresReview: boolean;
  primaryAction: "Trust & Use" | "Review & Trust…";
}

/**
 * Build the 1-time non-blocking warning banner plan for untrusted configs.
 * When more than `MAX_BANNER_UNTRUSTED_FILES` are discovered, forces review via QuickPick
 * instead of blind-trusting hidden truncated entries.
 */
export function buildUntrustedBannerPlan(
  untrustedPaths: readonly string[],
  baseDir?: string,
  platform = "linux",
): UntrustedBannerPlan {
  if (untrustedPaths.length === 0) {
    return { message: "", requiresReview: false, primaryAction: "Trust & Use" };
  }
  const labels = untrustedPaths.map((p) => formatDisplayPath(p, baseDir, platform));
  const shown = labels.slice(0, MAX_BANNER_UNTRUSTED_FILES).join(", ");
  const requiresReview = labels.length > MAX_BANNER_UNTRUSTED_FILES;
  const extra = requiresReview ? ` (+${labels.length - MAX_BANNER_UNTRUSTED_FILES} more)` : "";
  return {
    message: `vice: Untrusted project config detected (${shown}${extra}). Project flags are ignored until trusted.`,
    requiresReview,
    primaryAction: requiresReview ? "Review & Trust…" : "Trust & Use",
  };
}

/** Build the 1-time non-blocking warning banner message for untrusted configs. */
export function buildUntrustedBannerMessage(
  untrustedPaths: readonly string[],
  baseDir?: string,
  platform = "linux",
): string {
  return buildUntrustedBannerPlan(untrustedPaths, baseDir, platform).message;
}

export type TrustQuickPickItem =
  | { kind: "separator"; label: string }
  | {
      kind: "file";
      label: string;
      description: string;
      detail: string;
      filePath: string;
      untrusted: boolean;
    }
  | { kind: "browse"; label: string; description: string };

/** Build QuickPick entries for `vice.trustConfig` from `discover_untrusted` output. */
export function buildTrustQuickPickItems(
  discovery: UntrustedDiscoveryResult,
  baseDir?: string,
  platform = "linux",
): TrustQuickPickItem[] {
  const untrustedSet = new Set(discovery.untrusted.map((p) => normalizePathKey(p, platform)));
  const trustedCandidates = discovery.candidates.filter(
    (p) => !untrustedSet.has(normalizePathKey(p, platform)),
  );
  const items: TrustQuickPickItem[] = [];

  if (discovery.untrusted.length > 0) {
    items.push({ kind: "separator", label: "Untrusted Configs / Build DBs" });
    for (const filePath of discovery.untrusted) {
      items.push({
        kind: "file",
        label: `$(shield) ${pathBasename(filePath)}`,
        description: `${formatDisplayPath(filePath, baseDir, platform)} (untrusted)`,
        detail: filePath,
        filePath,
        untrusted: true,
      });
    }
  }

  if (trustedCandidates.length > 0) {
    items.push({ kind: "separator", label: "Detected (Already Trusted)" });
    for (const filePath of trustedCandidates) {
      items.push({
        kind: "file",
        label: `$(check) ${pathBasename(filePath)}`,
        description: `${formatDisplayPath(filePath, baseDir, platform)} (trusted)`,
        detail: filePath,
        filePath,
        untrusted: false,
      });
    }
  }

  items.push({ kind: "separator", label: "Other" });
  items.push({
    kind: "browse",
    label: "$(folder-opened) Browse file…",
    description: "Select a .vice.toml or compile_commands.json file",
  });

  return items;
}

export type ComparePresetId =
  | "preset:o0-o3"
  | "preset:o0-o2"
  | "preset:clang-gcc"
  | "preset:git-head"
  | "custom-2step"
  | "custom-input";

export interface ComparePresetItem {
  id: ComparePresetId;
  label: string;
  description?: string;
  detail?: string;
  disabled?: boolean;
}

const C_FAMILY_FILETYPES: ReadonlySet<string> = new Set([
  "c",
  "cpp",
  "objc",
  "objcpp",
  "objective-c",
  "objective-cpp",
]);

const NO_OPT_AUTO_FILETYPES: ReadonlySet<string> = new Set([
  "go",
  "java",
  "javascript",
  "sql",
  "mlir",
]);

/** Build Step 1 presets for `vice.compare`, gated by compiler and source filetype. */
export function buildComparePresets(opts: {
  compilerId: string;
  isSavedFile: boolean;
  filetype?: string;
  hasExtraArgs?: boolean;
  availableCompilers?: ReadonlySet<string>;
}): ComparePresetItem[] {
  const items: ComparePresetItem[] = [];
  const rawComp = opts.compilerId.trim().toLowerCase();
  const ft = typeof opts.filetype === "string" ? opts.filetype.trim().toLowerCase() : "";
  const optSupported =
    !rawComp || rawComp === "auto"
      ? !NO_OPT_AUTO_FILETYPES.has(ft)
      : supportsOptLevelClient(opts.compilerId);
  const compLabel = opts.compilerId || "auto";

  if (optSupported) {
    items.push({
      id: "preset:o0-o3",
      label: "$(diff) -O0 vs -O3",
      description: `${compLabel} (preserves non-opt flags)`,
    });
    items.push({
      id: "preset:o0-o2",
      label: "$(diff) -O0 vs -O2",
      description: `${compLabel} (preserves non-opt flags)`,
    });
  }

  const showClangGcc = !ft || C_FAMILY_FILETYPES.has(ft);
  if (showClangGcc) {
    const avail = opts.availableCompilers;
    const hasClang = !avail || avail.has("clang");
    const hasGcc = !avail || avail.has("gcc");
    const clangGccMissing: string[] = [];
    if (!hasClang) {
      clangGccMissing.push("clang");
    }
    if (!hasGcc) {
      clangGccMissing.push("gcc");
    }
    items.push({
      id: "preset:clang-gcc",
      label: "$(arrow-swap) clang vs gcc",
      description:
        clangGccMissing.length > 0
          ? `unavailable (${clangGccMissing.join(", ")} not installed)`
          : opts.hasExtraArgs
            ? "Compare LLVM Clang against GCC (preserves current flags)"
            : "Compare LLVM Clang against GCC",
      disabled: clangGccMissing.length > 0,
    });
  }

  items.push({
    id: "preset:git-head",
    label: "$(git-commit) Current vs Git HEAD",
    description: opts.isSavedFile
      ? "Compare live output against last committed version"
      : "(save file first)",
    disabled: !opts.isSavedFile,
  });

  items.push({
    id: "custom-2step",
    label: "$(list-selection) Pick two compilers / levels…",
    description: "Choose left and right sides step by step",
  });

  items.push({
    id: "custom-input",
    label: "$(edit) Custom expression…",
    description: "Enter <left> vs <right> flags manually",
  });

  return items;
}

export interface CompareSide {
  compiler: string;
  args: string[];
}

export type ParsedCompareSpec =
  | { ok: true; left: CompareSide; right: CompareSide }
  | { ok: false; error: string };

/** Parse a `<left> vs <right>` compare expression linearly with zero backtracking regexes. */
export function parseCompareSpec(raw: string): ParsedCompareSpec {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "Compare expression cannot be empty." };
  }
  const tokens = splitCompilerFlags(raw);
  const vsIndices: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].toLowerCase() === "vs") {
      vsIndices.push(i);
    }
  }
  if (vsIndices.length !== 1) {
    return { ok: false, error: "Use `<left> vs <right>` syntax with a single `vs` separator." };
  }
  const splitIdx = vsIndices[0];
  const leftTokens = tokens.slice(0, splitIdx);
  const rightTokens = tokens.slice(splitIdx + 1);
  if (leftTokens.length === 0 || rightTokens.length === 0) {
    return { ok: false, error: "Both left and right sides must be non-empty." };
  }
  const toSide = (toks: string[]): CompareSide => {
    if (toks[0].startsWith("-") || toks[0].startsWith("/")) {
      return { compiler: "auto", args: toks };
    }
    return { compiler: toks[0], args: toks.slice(1) };
  };
  return { ok: true, left: toSide(leftTokens), right: toSide(rightTokens) };
}

/** Decide how to reuse panes for a 2-side compare without spawning duplicate 3rd+ panes. */
export function planComparePaneReuse(
  paneCount: number,
): "open_both" | "reuse_left_open_right" | "reuse_both" {
  if (paneCount >= 2) {
    return "reuse_both";
  }
  if (paneCount === 1) {
    return "reuse_left_open_right";
  }
  return "open_both";
}

/** Defensively parse a `git_snapshot` RPC response. */
export function parseGitSnapshotResponse(raw: unknown): GitSnapshotResult {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid response from git_snapshot." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.ok !== true) {
    return {
      ok: false,
      label: typeof obj.label === "string" ? obj.label : undefined,
      error: typeof obj.error === "string" && obj.error.trim() ? obj.error : "git_snapshot failed.",
      raw_stderr: typeof obj.raw_stderr === "string" ? obj.raw_stderr : undefined,
    };
  }
  const lines = Array.isArray(obj.lines)
    ? obj.lines.filter((ln): ln is string => typeof ln === "string")
    : [];
  return {
    ok: true,
    ref: typeof obj.ref === "string" ? obj.ref : "HEAD",
    label: typeof obj.label === "string" ? obj.label : "HEAD",
    lines,
    instruction_count:
      typeof obj.instruction_count === "number" ? obj.instruction_count : undefined,
    line_count: typeof obj.line_count === "number" ? obj.line_count : lines.length,
  };
}

export type EolBadgeKind = RemarkKind | "neutral";

export interface EolBadgeDecoration {
  line: number; // 0-based
  kind: EolBadgeKind;
  text: string;
  hover: string[];
}

const EOL_KIND_RANK: Readonly<Record<EolBadgeKind, number>> = {
  missed: 3,
  passed: 2,
  analysis: 1,
  neutral: 0,
};

/**
 * Merge per-line source-cost heat badges and optimization remark labels into a single
 * coordinated EOL annotation per 0-based line so `after` decorations never overlap.
 * Priority for styling: `missed` > `passed` > `analysis` > `neutral` (heat-only).
 */
export function composeEolBadges(
  heatItems: readonly SourceHeatDecoration[],
  remarkItems: readonly RemarkDecoration[],
): EolBadgeDecoration[] {
  const byLine = new Map<number, { parts: string[]; hover: string[]; kind: EolBadgeKind }>();

  const ensureEntry = (line: number) => {
    let entry = byLine.get(line);
    if (!entry) {
      entry = { parts: [], hover: [], kind: "neutral" };
      byLine.set(line, entry);
    }
    return entry;
  };

  for (const h of heatItems) {
    if (!Number.isSafeInteger(h.line) || h.line < 0) {
      continue;
    }
    const badge = typeof h.badge === "string" ? h.badge.trim() : "";
    const hover = typeof h.hover === "string" ? h.hover.trim() : "";
    if (!badge && !hover) {
      continue;
    }
    const entry = ensureEntry(h.line);
    if (badge) {
      entry.parts.push(badge);
    }
    if (hover) {
      entry.hover.push(hover);
    }
  }

  for (const r of remarkItems) {
    if (!Number.isSafeInteger(r.line) || r.line < 0) {
      continue;
    }
    const label = typeof r.label === "string" ? r.label.trim() : "";
    const hoverList = Array.isArray(r.hover)
      ? r.hover.filter((item) => typeof item === "string" && item.trim().length > 0)
      : [];
    if (!label && hoverList.length === 0) {
      continue;
    }
    const entry = ensureEntry(r.line);
    if (label) {
      entry.parts.push(label);
    }
    for (const h of hoverList) {
      entry.hover.push(h.trim());
    }
    if (Object.hasOwn(EOL_KIND_RANK, r.kind) && EOL_KIND_RANK[r.kind] > EOL_KIND_RANK[entry.kind]) {
      entry.kind = r.kind;
    }
  }

  const out: EolBadgeDecoration[] = [];
  for (const [line, entry] of byLine) {
    const text = entry.parts.join(" · ");
    if (!text) {
      continue;
    }
    out.push({ line, kind: entry.kind, text, hover: entry.hover });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Decide whether full-line 16-color sync fill on the source editor should yield to Source Heat. */
export function shouldSuspendSourceSyncFill(
  showSourceHeat: boolean,
  activeHeatCount: number,
): boolean {
  return showSourceHeat && activeHeatCount > 0;
}

export interface CompareViewColumns {
  mirror: number;
  left: number;
  right: number;
}

/**
 * Compute deterministic ViewColumn numbers (clamped to VS Code's `[1, 9]` range)
 * for single mirror and 2-pane compare splits relative to `sourceColumn`.
 */
export function resolveCompareViewColumns(sourceColumn?: number): CompareViewColumns {
  const base =
    typeof sourceColumn === "number" && Number.isFinite(sourceColumn) && sourceColumn >= 1
      ? Math.min(9, Math.floor(sourceColumn))
      : 1;
  const mirror = Math.min(9, base + 1);
  const left = mirror;
  const right = Math.min(9, left + 1);
  return { mirror, left, right };
}

/** Move a value from `oldKey` to `newKey` inside a Map without losing state. */
export function migrateMapKey<V>(map: Map<string, V>, oldKey: string, newKey: string): boolean {
  if (oldKey === newKey || !map.has(oldKey)) {
    return false;
  }
  const value = map.get(oldKey) as V;
  map.delete(oldKey);
  map.set(newKey, value);
  return true;
}

function canonicalizeWinUriForRemap(value: string): string {
  const slashes = value.replace(/\\/g, "/");
  return slashes.replace(/^(file:\/\/\/[a-zA-Z])%3[aA](?=\/|$)/, "$1:");
}

/**
 * Return the migrated URI string if `uriStr` matches `oldUriStr` or lies within the
 * renamed directory prefix `oldUriStr + "/"`; otherwise return `null`.
 * On `win32`, normalizes separators, drive-letter `%3A` encoding, and casing while
 * preserving the destination prefix's casing and enforcing segment boundaries.
 */
export function remapRenamedUri(
  uriStr: string,
  oldUriStr: string,
  newUriStr: string,
  platform = "linux",
): string | null {
  if (!uriStr || !oldUriStr || !newUriStr) {
    return null;
  }
  if (platform === "win32") {
    const canonUri = canonicalizeWinUriForRemap(uriStr);
    const canonOld = canonicalizeWinUriForRemap(oldUriStr);
    const canonNew = canonicalizeWinUriForRemap(newUriStr);
    const cmpUri = canonUri.toLowerCase();
    const cmpOld = canonOld.toLowerCase();
    const cmpNew = canonNew.toLowerCase();
    if (cmpOld === cmpNew) {
      return null;
    }
    if (cmpUri === cmpOld) {
      return newUriStr;
    }
    const cmpPrefix = cmpOld.endsWith("/") ? cmpOld : `${cmpOld}/`;
    if (cmpUri.startsWith(cmpPrefix)) {
      const baseNew = canonNew.endsWith("/") ? canonNew.slice(0, -1) : canonNew;
      return `${baseNew}${canonUri.slice(cmpPrefix.length - 1)}`;
    }
    return null;
  }
  if (oldUriStr === newUriStr) {
    return null;
  }
  if (uriStr === oldUriStr) {
    return newUriStr;
  }
  const prefix = oldUriStr.endsWith("/") ? oldUriStr : `${oldUriStr}/`;
  if (uriStr.startsWith(prefix)) {
    const baseNew = newUriStr.endsWith("/") ? newUriStr.slice(0, -1) : newUriStr;
    return `${baseNew}${uriStr.slice(prefix.length - 1)}`;
  }
  return null;
}

export const MAX_UNTITLED_HANDOFF_ENTRIES = 10;
export const UNTITLED_HANDOFF_TTL_MS = 10_000;

export interface UntitledHandoffEntry<T = unknown> {
  oldUriStr: string;
  text: string;
  languageId: string;
  createdAtMs: number;
  payload: T;
}

/** Add an untitled-to-saved snapshot to a bounded TTL list, pruning expired entries. */
export function recordUntitledHandoff<T>(
  entries: readonly UntitledHandoffEntry<T>[],
  entry: UntitledHandoffEntry<T>,
  nowMs: number,
  maxEntries = MAX_UNTITLED_HANDOFF_ENTRIES,
  ttlMs = UNTITLED_HANDOFF_TTL_MS,
): UntitledHandoffEntry<T>[] {
  const limit = maxEntries > 0 ? Math.floor(maxEntries) : MAX_UNTITLED_HANDOFF_ENTRIES;
  const fresh = entries.filter(
    (e) => nowMs - e.createdAtMs <= ttlMs && e.oldUriStr !== entry.oldUriStr,
  );
  fresh.push(entry);
  return fresh.length > limit ? fresh.slice(fresh.length - limit) : fresh;
}

/** Consume the newest non-expired untitled snapshot matching exact text and languageId. */
export function takeMatchingUntitledHandoff<T>(
  entries: readonly UntitledHandoffEntry<T>[],
  text: string,
  languageId: string,
  nowMs: number,
  ttlMs = UNTITLED_HANDOFF_TTL_MS,
): { matched: UntitledHandoffEntry<T> | null; remaining: UntitledHandoffEntry<T>[] } {
  const fresh = entries.filter((e) => nowMs - e.createdAtMs <= ttlMs);
  for (let i = fresh.length - 1; i >= 0; i -= 1) {
    const candidate = fresh[i];
    if (candidate.text === text && candidate.languageId === languageId) {
      return {
        matched: candidate,
        remaining: [...fresh.slice(0, i), ...fresh.slice(i + 1)],
      };
    }
  }
  return { matched: null, remaining: fresh };
}

export const SESSION_STATE_STORAGE_KEY = "vice.openPanes";
export const MAX_PERSISTED_PANES = 16;
const MAX_PERSISTED_URI_LENGTH = 2048;
const MAX_PERSISTED_ARGS = 64;
const MAX_PERSISTED_ARG_LENGTH = 512;

export interface PersistedPaneEntry {
  asmUriStr: string;
  sourceUriStr: string;
  compilerId: string;
  extraArgs: string[];
  languageId?: string;
}

function extractUriScheme(uriStr: string): string {
  const colonIdx = uriStr.indexOf(":");
  if (colonIdx <= 0) {
    return "";
  }
  return uriStr.slice(0, colonIdx).toLowerCase();
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Defensively parse and validate persisted open-pane session mappings from `workspaceState`.
 * Enforces `vice:` assembly URI scheme, allowed source schemes (`file`/`untitled`/`vscode-remote`),
 * bounded lengths/arg counts, deduplication by `asmUriStr`, and a hard cap of `maxEntries`.
 */
export function parsePersistedPanes(
  raw: unknown,
  maxEntries = MAX_PERSISTED_PANES,
): PersistedPaneEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const limit = maxEntries > 0 ? Math.floor(maxEntries) : MAX_PERSISTED_PANES;
  const seen = new Set<string>();
  const out: PersistedPaneEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const rawAsm = Object.hasOwn(obj, "asmUriStr") ? obj.asmUriStr : undefined;
    const rawSrc = Object.hasOwn(obj, "sourceUriStr") ? obj.sourceUriStr : undefined;
    const rawComp = Object.hasOwn(obj, "compilerId") ? obj.compilerId : undefined;
    const asmUriStr = typeof rawAsm === "string" ? rawAsm.trim() : "";
    const sourceUriStr = typeof rawSrc === "string" ? rawSrc.trim() : "";
    const compilerId = typeof rawComp === "string" ? rawComp.trim() : "";
    if (
      !asmUriStr ||
      !sourceUriStr ||
      !compilerId ||
      asmUriStr.length > MAX_PERSISTED_URI_LENGTH ||
      sourceUriStr.length > MAX_PERSISTED_URI_LENGTH ||
      compilerId.length > 128 ||
      hasControlChars(asmUriStr) ||
      hasControlChars(sourceUriStr) ||
      hasControlChars(compilerId)
    ) {
      continue;
    }
    if (extractUriScheme(asmUriStr) !== "vice" || !asmUriStr.toLowerCase().startsWith("vice://")) {
      continue;
    }
    if (classifyOpenTargetUri(extractUriScheme(sourceUriStr)) === "reject") {
      continue;
    }
    if (seen.has(asmUriStr)) {
      continue;
    }
    const extraArgs: string[] = [];
    const rawArgs = Object.hasOwn(obj, "extraArgs") ? obj.extraArgs : undefined;
    if (Array.isArray(rawArgs)) {
      for (const arg of rawArgs) {
        if (
          typeof arg === "string" &&
          arg.length <= MAX_PERSISTED_ARG_LENGTH &&
          !hasControlChars(arg)
        ) {
          extraArgs.push(arg);
          if (extraArgs.length >= MAX_PERSISTED_ARGS) {
            break;
          }
        }
      }
    }
    const rawLang = Object.hasOwn(obj, "languageId") ? obj.languageId : undefined;
    const languageId =
      typeof rawLang === "string" &&
      rawLang.trim().length > 0 &&
      rawLang.length <= 64 &&
      !hasControlChars(rawLang)
        ? rawLang.trim()
        : undefined;
    seen.add(asmUriStr);
    out.push({
      asmUriStr,
      sourceUriStr,
      compilerId,
      extraArgs,
      ...(languageId !== undefined ? { languageId } : {}),
    });
    if (out.length >= limit) {
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// M18 18.4.3: Elided-line dimming, Build-DB picker, and pane_symbols helpers
// ---------------------------------------------------------------------------

export const MAX_ELIDED_SOURCE_BYTES = 2 * 1024 * 1024;
export const ELIDED_LINE_HOVER_TEXT = "No directly attributed code — possibly folded or elided";

/**
 * Compute exact UTF-8 byte length linearly without platform-specific APIs, rejecting lone
 * UTF-16 surrogates so `source_cost` RPC never fails with `-32602`.
 */
export function utf8ByteLengthWithinLimit(
  text: string,
  maxBytes = MAX_ELIDED_SOURCE_BYTES,
): { ok: boolean; bytes: number } {
  if (typeof text !== "string") {
    return { ok: false, bytes: 0 };
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return { ok: false, bytes };
      }
      bytes += 4;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return { ok: false, bytes };
    } else if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else {
      bytes += 3;
    }
    if (bytes > maxBytes) {
      return { ok: false, bytes };
    }
  }
  return { ok: true, bytes };
}

/** Extract sorted unique 0-based line indices from `SourceCostReport.elided_lines`. */
export function computeDeadLineDecorations(
  report: SourceCostReport | null | undefined,
  lineCount?: number,
): number[] {
  if (!report || !report.ok || !Array.isArray(report.elided_lines)) {
    return [];
  }
  const seen = new Set<number>();
  for (const raw of report.elided_lines) {
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1) {
      continue;
    }
    if (typeof lineCount === "number" && raw > lineCount) {
      continue;
    }
    seen.add(raw - 1);
  }
  return Array.from(seen).sort((a, b) => a - b);
}

export interface CompileDbInfo {
  path: string;
  rel_path: string;
  trusted: boolean;
  has_entry_for_file: boolean | null;
  build_type_hint: string;
  error: string;
}

/** Defensively parse a `list_compile_dbs` RPC response, preserving exact `entry.path`. */
export function parseListCompileDbsResponse(raw: unknown): CompileDbInfo[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return [];
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.databases)) {
    return [];
  }
  const out: CompileDbInfo[] = [];
  for (const item of obj.databases) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.path !== "string" || !rec.path || rec.path.includes("\0")) {
      continue;
    }
    const relPath =
      typeof rec.rel_path === "string" && rec.rel_path.trim().length > 0
        ? rec.rel_path
        : rec.path;
    const hasEntry =
      rec.has_entry_for_file === true
        ? true
        : rec.has_entry_for_file === false
          ? false
          : null;
    out.push({
      path: rec.path,
      rel_path: relPath,
      trusted: rec.trusted === true,
      has_entry_for_file: hasEntry,
      build_type_hint: typeof rec.build_type_hint === "string" ? rec.build_type_hint : "",
      error: typeof rec.error === "string" ? rec.error : "",
    });
  }
  return out;
}

export interface CompileDbQuickPickItem {
  kind: "auto" | "db";
  label: string;
  description: string;
  detail?: string;
  dbPath: string | null;
  trusted: boolean;
}

/** Build QuickPick items for `list_compile_dbs` including `"Auto (default)"` reset. */
export function buildCompileDbQuickPickItems(
  dbs: readonly CompileDbInfo[],
  currentPath?: string | null,
): CompileDbQuickPickItem[] {
  const isAuto = !currentPath;
  const items: CompileDbQuickPickItem[] = [
    {
      kind: "auto",
      label: isAuto ? "$(check) Auto (default)" : "$(sparkle) Auto (default)",
      description: isAuto ? "current" : "Use nearest trusted compile_commands.json",
      dbPath: null,
      trusted: true,
    },
  ];
  for (const db of dbs) {
    const isCurrent = Boolean(currentPath) && currentPath === db.path;
    const safeRel = sanitizeSingleLineLabel(db.rel_path, "compile_commands.json");
    const trustTag = db.trusted ? "[trusted]" : "[untrusted]";
    const descParts = [trustTag];
    if (db.build_type_hint.trim()) {
      descParts.push(sanitizeSingleLineLabel(db.build_type_hint, ""));
    }
    if (db.has_entry_for_file === true) {
      descParts.push("has entry");
    } else if (db.has_entry_for_file === false) {
      descParts.push("no entry");
    }
    if (isCurrent) {
      descParts.push("current");
    }
    const detail = db.error.trim()
      ? `error: ${sanitizeSingleLineLabel(db.error, "error")}`
      : !db.trusted
        ? "Untrusted — confirmation required before trusting"
        : undefined;
    items.push({
      kind: "db",
      label: isCurrent
        ? `$(check) ${safeRel}`
        : db.trusted
          ? `$(database) ${safeRel}`
          : `$(warning) ${safeRel}`,
      description: descParts.filter(Boolean).join(" · "),
      ...(detail ? { detail } : {}),
      dbPath: db.path,
      trusted: db.trusted,
    });
  }
  return items;
}

export interface ResolvedLabelTarget {
  name: string;
  label: LabelSymbol;
  scope: "function" | "top";
  funcName?: string;
}

function isLabelTokenChar(ch: string | undefined): boolean {
  if (!ch) {
    return false;
  }
  const c = ch.charCodeAt(0);
  return (
    (c >= 48 && c <= 57) || // 0-9
    (c >= 65 && c <= 90) || // A-Z
    (c >= 97 && c <= 122) || // a-z
    c === 95 || // _
    c === 46 || // .
    c === 36 || // $
    c === 64 || // @
    c === 94 || // ^
    c === 37 || // %
    c === 45 // -
  );
}

function extractLabelTokenCandidates(lineText: string, char0: number): string[] {
  if (!lineText) {
    return [];
  }
  const clamped = Math.max(0, Math.min(char0, lineText.length));
  let start = clamped;
  while (start > 0 && isLabelTokenChar(lineText[start - 1])) {
    start -= 1;
  }
  let end = clamped;
  while (end < lineText.length && isLabelTokenChar(lineText[end])) {
    end += 1;
  }
  // If cursor sits right after a token (e.g. before ':' or whitespace), shift left once.
  if (start === end && clamped > 0 && isLabelTokenChar(lineText[clamped - 1])) {
    end = clamped;
    start = clamped - 1;
    while (start > 0 && isLabelTokenChar(lineText[start - 1])) {
      start -= 1;
    }
  }
  const raw = lineText.slice(start, end);
  if (!raw) {
    return [];
  }
  const candidates: string[] = [raw];
  if (raw.startsWith("^") || raw.startsWith("%")) {
    candidates.push(raw.slice(1));
  }
  return candidates;
}

function isValidLabelSymbol(value: unknown): value is LabelSymbol {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return typeof rec.def_line === "number" && Number.isSafeInteger(rec.def_line) && rec.def_line >= 1;
}

function cleanRefLines(label: LabelSymbol): number[] {
  if (!Array.isArray(label.ref_lines)) {
    return [];
  }
  const seen = new Set<number>();
  for (const r of label.ref_lines) {
    if (typeof r === "number" && Number.isSafeInteger(r) && r >= 1) {
      seen.add(r);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

/**
 * Resolve a label symbol under `(line1, char0)` strictly from cached `pane_symbols`,
 * checking the enclosing function's scoped `labels` before top-level `labels`.
 */
export function resolveLabelAtPosition(
  symbols: PaneSymbolsResult | null | undefined,
  lineText: string,
  char0: number,
  line1: number,
): ResolvedLabelTarget | null {
  if (!symbols || !symbols.ok || typeof lineText !== "string") {
    return null;
  }
  const candidates = extractLabelTokenCandidates(lineText, char0);
  if (candidates.length === 0) {
    return null;
  }
  const funcs = Array.isArray(symbols.functions) ? symbols.functions : [];
  for (const fn of funcs) {
    if (
      !fn ||
      typeof fn.asm_start !== "number" ||
      typeof fn.asm_end !== "number" ||
      line1 < fn.asm_start ||
      line1 > fn.asm_end ||
      !fn.labels ||
      typeof fn.labels !== "object"
    ) {
      continue;
    }
    for (const cand of candidates) {
      if (Object.hasOwn(fn.labels, cand) && isValidLabelSymbol(fn.labels[cand])) {
        return { name: cand, label: fn.labels[cand], scope: "function", funcName: fn.name };
      }
    }
  }
  if (symbols.labels && typeof symbols.labels === "object") {
    for (const cand of candidates) {
      if (Object.hasOwn(symbols.labels, cand) && isValidLabelSymbol(symbols.labels[cand])) {
        return { name: cand, label: symbols.labels[cand], scope: "top" };
      }
    }
  }
  return null;
}

export function buildLabelDefinitionTarget(
  symbols: PaneSymbolsResult | null | undefined,
  lineText: string,
  char0: number,
  line1: number,
  lineCount?: number,
): { line0: number; name: string } | null {
  const target = resolveLabelAtPosition(symbols, lineText, char0, line1);
  if (!target) {
    return null;
  }
  const defLine1 = target.label.def_line;
  if (typeof lineCount === "number" && defLine1 > lineCount) {
    return null;
  }
  return { line0: defLine1 - 1, name: target.name };
}

export interface LabelReferenceTarget {
  line0: number;
  name: string;
  isDef: boolean;
}

export function buildLabelReferenceTargets(
  symbols: PaneSymbolsResult | null | undefined,
  lineText: string,
  char0: number,
  line1: number,
  includeDeclaration: boolean,
  lineCount?: number,
): LabelReferenceTarget[] {
  const target = resolveLabelAtPosition(symbols, lineText, char0, line1);
  if (!target) {
    return [];
  }
  const out: LabelReferenceTarget[] = [];
  const defLine1 = target.label.def_line;
  const inBounds = (ln1: number) => typeof lineCount !== "number" || ln1 <= lineCount;
  if (includeDeclaration && inBounds(defLine1)) {
    out.push({ line0: defLine1 - 1, name: target.name, isDef: true });
  }
  for (const refLine1 of cleanRefLines(target.label)) {
    if (refLine1 === defLine1 && includeDeclaration) {
      continue;
    }
    if (inBounds(refLine1)) {
      out.push({ line0: refLine1 - 1, name: target.name, isDef: false });
    }
  }
  return out;
}

export interface LabelHighlightTarget {
  line0: number;
  kind: "write" | "read";
}

export function buildDocumentHighlights(
  symbols: PaneSymbolsResult | null | undefined,
  lineText: string,
  char0: number,
  line1: number,
  lineCount?: number,
): LabelHighlightTarget[] {
  const target = resolveLabelAtPosition(symbols, lineText, char0, line1);
  if (!target) {
    return [];
  }
  const out: LabelHighlightTarget[] = [];
  const defLine1 = target.label.def_line;
  const inBounds = (ln1: number) => typeof lineCount !== "number" || ln1 <= lineCount;
  if (inBounds(defLine1)) {
    out.push({ line0: defLine1 - 1, kind: "write" });
  }
  for (const refLine1 of cleanRefLines(target.label)) {
    if (refLine1 === defLine1) {
      continue;
    }
    if (inBounds(refLine1)) {
      out.push({ line0: refLine1 - 1, kind: "read" });
    }
  }
  return out;
}

export interface SymbolOutlineNode {
  name: string;
  detail: string;
  kind: "function" | "label";
  line0: number;
  endLine0: number;
  children: SymbolOutlineNode[];
}

export function buildDocumentSymbolNodes(
  symbols: PaneSymbolsResult | null | undefined,
  lineCount?: number,
): SymbolOutlineNode[] {
  if (!symbols || !symbols.ok) {
    return [];
  }
  const clampLine1 = (ln: number): number => {
    const safe = Math.max(1, Math.floor(ln));
    if (typeof lineCount === "number" && lineCount >= 1) {
      return Math.min(safe, lineCount);
    }
    return safe;
  };
  const out: SymbolOutlineNode[] = [];
  const nestedKeys = new Set<string>();
  const funcs = Array.isArray(symbols.functions) ? symbols.functions : [];
  for (let i = 0; i < funcs.length; i += 1) {
    const fn = funcs[i];
    if (
      !fn ||
      typeof fn.name !== "string" ||
      !fn.name.trim() ||
      typeof fn.asm_start !== "number" ||
      !Number.isSafeInteger(fn.asm_start) ||
      fn.asm_start < 1
    ) {
      continue;
    }
    const start1 = clampLine1(fn.asm_start);
    const rawEnd =
      typeof fn.asm_end === "number" && Number.isSafeInteger(fn.asm_end) && fn.asm_end >= fn.asm_start
        ? fn.asm_end
        : fn.asm_start;
    const end1 = Math.max(start1, clampLine1(rawEnd));
    const detailParts: string[] = [];
    if (typeof fn.insn_count === "number" && fn.insn_count >= 0) {
      detailParts.push(`${fn.insn_count} insns`);
    }
    if (typeof fn.byte_count === "number" && fn.byte_count > 0) {
      detailParts.push(`${fn.byte_count}B`);
    }
    const children: SymbolOutlineNode[] = [];
    if (fn.labels && typeof fn.labels === "object") {
      for (const [labelName, info] of Object.entries(fn.labels)) {
        if (!labelName || !isValidLabelSymbol(info)) {
          continue;
        }
        const lblLine1 = clampLine1(info.def_line);
        const refsCount = cleanRefLines(info).length;
        children.push({
          name: labelName,
          detail: refsCount > 0 ? `${refsCount} ref${refsCount === 1 ? "" : "s"}` : "",
          kind: "label",
          line0: lblLine1 - 1,
          endLine0: lblLine1 - 1,
          children: [],
        });
        nestedKeys.add(`${i}:${labelName}`);
      }
      children.sort((a, b) => a.line0 - b.line0 || a.name.localeCompare(b.name));
    }
    out.push({
      name: fn.name,
      detail: detailParts.join(" · "),
      kind: "function",
      line0: start1 - 1,
      endLine0: end1 - 1,
      children,
    });
  }
  if (symbols.labels && typeof symbols.labels === "object") {
    for (const [labelName, info] of Object.entries(symbols.labels)) {
      if (!labelName || !isValidLabelSymbol(info)) {
        continue;
      }
      const fIdx = info.func_index;
      if (typeof fIdx === "number" && nestedKeys.has(`${fIdx}:${labelName}`)) {
        continue;
      }
      const lblLine1 = clampLine1(info.def_line);
      const refsCount = cleanRefLines(info).length;
      out.push({
        name: labelName,
        detail: refsCount > 0 ? `${refsCount} ref${refsCount === 1 ? "" : "s"}` : "",
        kind: "label",
        line0: lblLine1 - 1,
        endLine0: lblLine1 - 1,
        children: [],
      });
    }
  }
  return out;
}

export function buildFoldingRanges(
  symbols: PaneSymbolsResult | null | undefined,
  lineCount?: number,
): Array<{ startLine0: number; endLine0: number }> {
  if (!symbols || !symbols.ok || !Array.isArray(symbols.functions)) {
    return [];
  }
  const out: Array<{ startLine0: number; endLine0: number }> = [];
  for (const fn of symbols.functions) {
    if (
      !fn ||
      typeof fn.asm_start !== "number" ||
      typeof fn.asm_end !== "number" ||
      !Number.isSafeInteger(fn.asm_start) ||
      !Number.isSafeInteger(fn.asm_end) ||
      fn.asm_start < 1 ||
      fn.asm_end <= fn.asm_start
    ) {
      continue;
    }
    const end1 = typeof lineCount === "number" && lineCount >= 1 ? Math.min(fn.asm_end, lineCount) : fn.asm_end;
    if (end1 <= fn.asm_start) {
      continue;
    }
    out.push({ startLine0: fn.asm_start - 1, endLine0: end1 - 1 });
  }
  return out;
}
