/**
 * Thin VS Code extension entry point for `vice`.
 * Communicates directly with `vice serve` over NDJSON JSON-RPC 2.0 (no LSP).
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { ViceDecorationManager } from "./decorations";
import {
  ACTION_HUB_COMMAND,
  ActionHubActionId,
  COMPARE_VS_O0_COMMAND,
  CompilationResult,
  CompileResponseGate,
  CompilerDescriptor,
  DiffResult,
  EngineDiscoveryResult,
  FLAG_HISTORY_STORAGE_KEY,
  GitSnapshotResult,
  HealthResult,
  PYTHON_DOWNLOAD_URL,
  PaneSymbolsResult,
  REVEAL_ASM_COMMAND,
  RemarkDecoration,
  RemarksMode,
  ResolvedRpcCommand,
  RewriteOptLevelResult,
  SESSION_STATE_STORAGE_KEY,
  SourceCostReport,
  SourceHeatDecoration,
  UntitledHandoffEntry,
  buildActionHubItems,
  buildComparePresets,
  buildCompileDbQuickPickItems,
  buildMissingCompilerPrompt,
  buildMissingEngineMessage,
  buildSafePythonEnv,
  buildTrustQuickPickItems,
  buildUntrustedBannerPlan,
  classifyOpenTargetUri,
  composeEolBadges,
  computeDeadLineDecorations,
  computeRemarkDecorations,
  computeSourceHeatDecorations,
  discoverRpcEngine,
  findBundledCoreDir,
  findRegisterOrSsaSpans,
  formatFlagsForInput,
  formatHealthReport,
  formatOptRewriteLabel,
  formatStatusBarSummary,
  getViceInstallCommand,
  inferAutoOutputLanguageId,
  isRemarksMode,
  isSpawnNotFoundError,
  isUntrustedPythonPathIgnored,
  mapAsmLineToSourceLine,
  mapLanguageIdToFiletype,
  mapSourceLineToAsmLines,
  migrateMapKey,
  nextRemarksMode,
  normalizePathKey,
  parseCompareSpec,
  parseCompilerListResponse,
  parseFlagHistory,
  parseGitSnapshotResponse,
  parseListCompileDbsResponse,
  parsePersistedPanes,
  parseUntrustedDiscoveryResponse,
  planComparePaneReuse,
  planCompareVsO0Pane,
  pushFlagHistory,
  recordUntitledHandoff,
  remapRenamedUri,
  resolveCompareViewColumns,
  resolveExecutableOnPath,
  resolveGlobalPythonPath,
  sanitizeSingleLineLabel,
  selectOutputLanguageId,
  shouldApplyCompileResult,
  shouldSuspendSourceSyncFill,
  sortCompilersForPicker,
  splitCompilerFlags,
  takeMatchingUntitledHandoff,
  utf8ByteLengthWithinLimit,
  validateCompareVsO0Args,
  validateRevealAsmArgs,
  withLanguageSwitchGuard,
} from "./protocol";
import {
  VICE_SCHEME,
  ViceCodeLensProvider,
  ViceContentProvider,
  ViceDefinitionProvider,
  ViceDocumentHighlightProvider,
  ViceDocumentSymbolProvider,
  ViceFoldingRangeProvider,
  ViceHoverProvider,
  ViceReferenceProvider,
  ViceSourceHoverProvider,
} from "./providers";
import { ViceRpcClient } from "./rpcClient";

interface PaneState {
  paneId: string;
  sourceUri: vscode.Uri;
  asmUri: vscode.Uri;
  compilerId: string;
  extraArgs: string[];
  lastResult: CompilationResult | null;
  lastError: string | null;
  isStale: boolean;
  gate: CompileResponseGate;
  gitRef?: string;
  gitLabel?: string;
  gitLines?: string[];
  compileDbPath?: string | null;
}

let rpcClient: ViceRpcClient | null = null;
let outputChannel: vscode.OutputChannel | null = null;
let decorations: ViceDecorationManager | null = null;
let contentProvider: ViceContentProvider | null = null;
let codeLensProvider: ViceCodeLensProvider | null = null;
let diagCollection: vscode.DiagnosticCollection | null = null;
let statusBar: vscode.StatusBarItem | null = null;

const panesByAsmUri = new Map<string, PaneState>();
const panesBySourceUri = new Map<string, PaneState[]>();
interface CachedSourceCostEntry {
  paneId: string;
  result: CompilationResult;
  report: SourceCostReport;
  attemptedSourceText: boolean;
}

interface CachedPaneSymbolsEntry {
  paneId: string;
  result: CompilationResult;
  symbols: PaneSymbolsResult;
}

const lastSourceCostByUri = new Map<string, CachedSourceCostEntry>();
const sourceCostSeqByUri = new Map<string, number>();
const lastHeatDecorationsByUri = new Map<string, SourceHeatDecoration[]>();
const lastDeadLinesByUri = new Map<string, number[]>();
const lastRemarkDecorationsByUri = new Map<string, RemarkDecoration[]>();
const paneSymbolsBySourceUri = new Map<string, CachedPaneSymbolsEntry>();
const paneSymbolsSeqBySourceUri = new Map<string, number>();
const lastDiffBySourceUri = new Map<string, DiffResult>();
const diffSeqBySourceUri = new Map<string, number>();
const compareSeqBySourceUri = new Map<string, number>();
const colorBucketsBySourceUri = new Map<string, Map<number, number>>();
const asmLinesCache = new Map<string, { version: number; lines: string[] }>();
const debounceTimers = new Map<string, NodeJS.Timeout>();
const handoffCleanupTimers = new Map<string, NodeJS.Timeout>();
const handoffTokens = new Map<string, number>();
let untitledHandoffs: UntitledHandoffEntry<PaneState[]>[] = [];
let nextHandoffToken = 1;
const shownMissingCompilers = new Set<string>();
const switchingLanguageUris = new Map<string, number>();
const HANDOFF_CLEANUP_DELAY_MS = 1500;
const checkedUntrustedSources = new Set<string>();
const inFlightUntrustedSources = new Set<string>();
const notifiedUntrustedPaths = new Set<string>();
const dismissedUntrustedPaths = new Set<string>();
let extensionContext: vscode.ExtensionContext | null = null;
let extensionPath = "";
let paneSeq = 1;
let nextCompareSeq = 1;
let rpcRestartSeq = 0;
let cachedRpcCommand: ResolvedRpcCommand | null = null;
let lastDiscoveryResult: EngineDiscoveryResult | null = null;
let shownEngineMissingKey: string | null = null;
let remarksMode: RemarksMode = "off";
let showSourceHeat = false;
let dimDeadLines = false;
let activeGlobalPythonPath = "";
let activeWorkspaceTrusted = true;
let isSyncingReveal = false;

const SHOW_OUTPUT_COMMAND = "vice.showOutput";
const HEALTH_CHECK_COMMAND = "vice.healthCheck";
const SETUP_TERMINAL_NAME = "vice setup";

class EngineUnavailableError extends Error {
  public readonly discovery: EngineDiscoveryResult;

  constructor(message: string, discovery: EngineDiscoveryResult) {
    super(message);
    this.name = "EngineUnavailableError";
    this.discovery = discovery;
  }
}

function isRegularFileNoFollow(filePath: string): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function isExistingFile(filePath: string): boolean {
  try {
    if (!fs.statSync(filePath).isFile()) {
      return false;
    }
    if (process.platform !== "win32") {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function openSetupTerminalWithCommand(cmd: string): void {
  const existing = vscode.window.terminals.find(
    (t) => t.name === SETUP_TERMINAL_NAME && t.exitStatus === undefined,
  );
  const term = existing ?? vscode.window.createTerminal(SETUP_TERMINAL_NAME);
  term.show(false);
  // Pre-type only; never auto-execute commands in the user's terminal.
  term.sendText(cmd, false);
}

function notifyMissingEngine(
  discovery: EngineDiscoveryResult | null,
  configuredPythonPath: string,
  force = false,
): void {
  const reason = discovery?.reason ?? "python_missing";
  const untrustedIgnored = isUntrustedPythonPathIgnored(discovery);
  const key = `${reason}|${configuredPythonPath}|${untrustedIgnored ? "1" : "0"}`;
  if (!force && shownEngineMissingKey === key) {
    return;
  }
  shownEngineMissingKey = key;
  const message = buildMissingEngineMessage(reason, configuredPythonPath, untrustedIgnored);
  const pipBtn = "Open Terminal with Install Command";
  const pythonBtn = "Install Python 3.11+";
  const configureBtn = "Configure vice.pythonPath";
  const outputBtn = "Show Output";

  let buttons: string[];
  if (reason === "vice_core_missing") {
    buttons = [pipBtn, configureBtn, outputBtn];
  } else if (reason === "configured_python_invalid") {
    buttons = [configureBtn, outputBtn];
  } else {
    buttons = [pythonBtn, configureBtn, outputBtn];
  }

  void vscode.window.showErrorMessage(message, ...buttons).then((choice) => {
    if (choice === pipBtn) {
      openSetupTerminalWithCommand(getViceInstallCommand(process.platform));
    } else if (choice === pythonBtn) {
      void vscode.env.openExternal(vscode.Uri.parse(PYTHON_DOWNLOAD_URL));
    } else if (choice === configureBtn) {
      void vscode.commands.executeCommand("workbench.action.openSettings", "@id:vice.pythonPath");
    } else if (choice === outputBtn) {
      outputChannel?.show(true);
    }
  });
}

function notifyMissingCompiler(compilerId: string, filetype: string, rawStderr?: string): void {
  const prompt = buildMissingCompilerPrompt(compilerId, filetype, rawStderr);
  if (shownMissingCompilers.has(prompt.key)) {
    return;
  }
  shownMissingCompilers.add(prompt.key);
  const docsBtn = "Open Install Guide";
  const healthBtn = "Check Health";
  const outputBtn = "Show Output";
  void vscode.window
    .showWarningMessage(prompt.message, docsBtn, healthBtn, outputBtn)
    .then((choice) => {
      if (choice === docsBtn) {
        void vscode.env.openExternal(vscode.Uri.parse(prompt.docsUrl));
      } else if (choice === healthBtn) {
        void vscode.commands.executeCommand(HEALTH_CHECK_COMMAND);
      } else if (choice === outputBtn) {
        outputChannel?.show(true);
      }
    });
}

function findVisibleEditor(uriStr: string): vscode.TextEditor | undefined {
  return vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uriStr);
}

function configuredRemarksMode(key: "remarks" | "remarksDefault", fallback: RemarksMode): RemarksMode {
  const raw = vscode.workspace.getConfiguration("vice").get<string>(key, fallback);
  return isRemarksMode(raw) ? raw : fallback;
}

function updateStatusBar(
  text: string,
  tooltip: string,
  command: string,
  backgroundColor?: vscode.ThemeColor,
): void {
  if (!statusBar) {
    return;
  }
  statusBar.text = text;
  statusBar.tooltip = tooltip;
  statusBar.command = command;
  statusBar.backgroundColor = backgroundColor;
  statusBar.show();
}

function resetStatusBar(): void {
  if (!statusBar) {
    return;
  }
  statusBar.text = "$(chip) vice";
  statusBar.tooltip = "vice: Open Compiler Output";
  statusBar.command = "vice.open";
  statusBar.backgroundColor = undefined;
  statusBar.hide();
}

function isSourceHeatActiveForKey(srcKey: string): boolean {
  const heatItems = lastHeatDecorationsByUri.get(srcKey) ?? [];
  return shouldSuspendSourceSyncFill(showSourceHeat, heatItems.length);
}

function renderEolBadges(srcKey: string): void {
  if (!decorations) {
    return;
  }
  const heatItems = lastHeatDecorationsByUri.get(srcKey) ?? [];
  const remarkItems = lastRemarkDecorationsByUri.get(srcKey) ?? [];
  decorations.applyEolBadges(findVisibleEditor(srcKey), composeEolBadges(heatItems, remarkItems));
}

function updateHeatAndSync(srcKey: string, nextHeat: SourceHeatDecoration[]): void {
  if (!decorations) {
    return;
  }
  const wasSuspended = isSourceHeatActiveForKey(srcKey);
  if (nextHeat.length > 0) {
    lastHeatDecorationsByUri.set(srcKey, nextHeat);
  } else {
    lastHeatDecorationsByUri.delete(srcKey);
  }
  decorations.applySourceHeat(findVisibleEditor(srcKey), nextHeat);
  renderEolBadges(srcKey);
  const nowSuspended = isSourceHeatActiveForKey(srcKey);
  const panes = panesBySourceUri.get(srcKey) ?? [];
  const primary = panes[0];
  if (primary && (wasSuspended !== nowSuspended || nowSuspended)) {
    applyPaneHighlights(primary);
  }
  const active = vscode.window.activeTextEditor;
  const isActiveTarget =
    !active ||
    active.document.uri.toString() === srcKey ||
    panes.some((p) => p.asmUri.toString() === active.document.uri.toString());
  if (primary && wasSuspended !== nowSuspended && isActiveTarget) {
    refreshStatusBarForPane(primary);
  }
}

/** Re-render unified EOL annotations after remarks update for a source document. */
function refreshRemarks(sourceUri: vscode.Uri): void {
  if (!decorations) {
    return;
  }
  const srcKey = sourceUri.toString();
  const panes = panesBySourceUri.get(srcKey) ?? [];
  const nextRemarks = computeRemarkDecorations(
    panes.map((p) => p.lastResult),
    remarksMode,
  );
  if (nextRemarks.length > 0) {
    lastRemarkDecorationsByUri.set(srcKey, nextRemarks);
  } else {
    lastRemarkDecorationsByUri.delete(srcKey);
  }
  renderEolBadges(srcKey);
}

function updateDeadLines(srcKey: string, lines0: number[]): void {
  if (!decorations) {
    return;
  }
  if (lines0.length > 0) {
    lastDeadLinesByUri.set(srcKey, lines0);
  } else {
    lastDeadLinesByUri.delete(srcKey);
  }
  decorations.applyDeadLines(findVisibleEditor(srcKey), lines0);
}

/** Fetch and render source-side cost heatmap and/or opt-in elided-line dimming. */
async function refreshSourceHeat(sourceUri: vscode.Uri, fetchFresh = true): Promise<void> {
  if (!decorations) {
    return;
  }
  const key = sourceUri.toString();
  const seq = (sourceCostSeqByUri.get(key) ?? 0) + 1;
  sourceCostSeqByUri.set(key, seq);
  if (!showSourceHeat && !dimDeadLines) {
    lastSourceCostByUri.delete(key);
    updateHeatAndSync(key, []);
    updateDeadLines(key, []);
    return;
  }
  const panes = panesBySourceUri.get(key) ?? [];
  const okPane = panes.find((p) => p.lastResult?.ok);
  if (!okPane || !okPane.lastResult) {
    lastSourceCostByUri.delete(key);
    updateHeatAndSync(key, []);
    updateDeadLines(key, []);
    return;
  }
  const targetResult = okPane.lastResult;
  const cached = lastSourceCostByUri.get(key);
  const needSourceText = dimDeadLines;
  let report: SourceCostReport | undefined =
    cached &&
    cached.paneId === okPane.paneId &&
    cached.result === targetResult &&
    (!needSourceText || cached.attemptedSourceText)
      ? cached.report
      : undefined;
  let attemptedSourceText = cached?.attemptedSourceText ?? false;
  if (fetchFresh || !report) {
    const reqParams: Record<string, unknown> = {
      pane_id: okPane.paneId,
      file_id: 0,
    };
    attemptedSourceText = false;
    if (needSourceText) {
      const srcDoc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
      if (srcDoc && !srcDoc.isClosed) {
        attemptedSourceText = true;
        const text = srcDoc.getText();
        if (utf8ByteLengthWithinLimit(text).ok) {
          reqParams.source_text = text;
          reqParams.language = mapLanguageIdToFiletype(srcDoc.languageId, srcDoc.fileName);
        }
      }
    }
    try {
      const fresh = await getOrCreateRpc().request<SourceCostReport>("source_cost", reqParams);
      if (
        (!showSourceHeat && !dimDeadLines) ||
        !panesBySourceUri.has(key) ||
        sourceCostSeqByUri.get(key) !== seq ||
        okPane.lastResult !== targetResult
      ) {
        return;
      }
      report = fresh;
      lastSourceCostByUri.set(key, {
        paneId: okPane.paneId,
        result: targetResult,
        report,
        attemptedSourceText,
      });
    } catch {
      if (sourceCostSeqByUri.get(key) === seq) {
        lastSourceCostByUri.delete(key);
        updateHeatAndSync(key, []);
        updateDeadLines(key, []);
      }
      return;
    }
  }
  if (
    (!showSourceHeat && !dimDeadLines) ||
    !panesBySourceUri.has(key) ||
    sourceCostSeqByUri.get(key) !== seq
  ) {
    return;
  }
  updateHeatAndSync(key, showSourceHeat ? computeSourceHeatDecorations(report) : []);
  if (dimDeadLines) {
    const srcDoc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
    updateDeadLines(key, computeDeadLineDecorations(report, srcDoc?.lineCount));
  } else {
    updateDeadLines(key, []);
  }
}

function applyPaneHighlights(pane: PaneState, syncSiblings = false): void {
  if (!decorations) {
    return;
  }
  const srcKey = pane.sourceUri.toString();
  const panes = panesBySourceUri.get(srcKey) ?? [];
  const asmEditor = findVisibleEditor(pane.asmUri.toString());
  const isPrimary = panes[0] === pane;
  if (!pane.lastResult?.ok) {
    decorations.applyStaleDim(asmEditor, false);
    if (isPrimary) {
      colorBucketsBySourceUri.delete(srcKey);
      lastHeatDecorationsByUri.delete(srcKey);
      lastDeadLinesByUri.delete(srcKey);
      lastRemarkDecorationsByUri.delete(srcKey);
      const srcEditor = findVisibleEditor(srcKey);
      decorations.clearEditor(srcEditor);
    }
    return;
  }
  if (isPrimary) {
    const heatItems = lastHeatDecorationsByUri.get(srcKey) ?? [];
    const suspendSourceFill = shouldSuspendSourceSyncFill(showSourceHeat, heatItems.length);
    const sourceHeatLines = suspendSourceFill ? new Set(heatItems.map((h) => h.line)) : undefined;
    const buckets = decorations.applySyncHighlights(
      findVisibleEditor(srcKey),
      asmEditor,
      pane.lastResult,
      undefined,
      { suspendSourceFill, sourceHeatLines },
    );
    colorBucketsBySourceUri.set(srcKey, buckets);
    if (syncSiblings) {
      for (const sibling of panes.slice(1)) {
        if (sibling.lastResult?.ok) {
          const sibEditor = findVisibleEditor(sibling.asmUri.toString());
          decorations.applySyncHighlights(undefined, sibEditor, sibling.lastResult, buckets);
          decorations.applyStaleDim(sibEditor, sibling.isStale);
        }
      }
    }
  } else {
    // Secondary compare pane must not clobber the primary pane's source highlights.
    decorations.applySyncHighlights(
      undefined,
      asmEditor,
      pane.lastResult,
      colorBucketsBySourceUri.get(srcKey),
    );
  }
  decorations.applyStaleDim(asmEditor, pane.isStale);
}

function refreshStatusBarForPane(pane: PaneState): void {
  const heatActive = isSourceHeatActiveForKey(pane.sourceUri.toString());
  if (pane.gitRef && pane.gitLines) {
    const compId = pane.compilerId;
    const summary = formatStatusBarSummary({
      compilerId: compId,
      suffix: ` (${pane.gitRef})`,
      extraArgs: pane.extraArgs,
      isStale: pane.isStale,
      heatActive,
    });
    updateStatusBar(
      summary.text,
      `vice: Git snapshot ${pane.gitLabel ?? pane.gitRef} (${pane.gitLines.length} lines)${pane.isStale ? " — stale" : ""}${heatActive ? "\nSource heat active (sync tint yielded)" : ""}\nClick to open Action Hub`,
      ACTION_HUB_COMMAND,
      summary.isWarning ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined,
    );
    return;
  }
  if (pane.lastResult?.ok) {
    const compId = pane.lastResult.compiler?.id ?? pane.compilerId;
    const summary = formatStatusBarSummary({
      compilerId: compId,
      extraArgs: pane.extraArgs,
      isStale: pane.isStale,
      heatActive,
    });
    const heatNote = heatActive ? "\nSource heat active (sync tint yielded)" : "";
    if (pane.isStale) {
      updateStatusBar(
        summary.text,
        `Showing previous output (latest compile failed: ${pane.lastError ?? "error"})${heatNote}\nClick to open Action Hub`,
        ACTION_HUB_COMMAND,
        new vscode.ThemeColor("statusBarItem.warningBackground"),
      );
      return;
    }
    const target = pane.lastResult.compiler?.target ? ` [${pane.lastResult.compiler.target}]` : "";
    const insns = pane.lastResult.lines.filter((l) => l.kind === "instruction").length;
    const flags = pane.extraArgs.length > 0 ? `\nFlags: ${pane.extraArgs.join(" ")}` : "";
    updateStatusBar(
      summary.text,
      `vice: ${compId}${target} — ${insns} instructions${flags}${heatNote}\nClick to open Action Hub`,
      ACTION_HUB_COMMAND,
    );
    return;
  }
  if (pane.lastError) {
    const summary = formatStatusBarSummary({
      compilerId: pane.compilerId,
      extraArgs: pane.extraArgs,
      isFailed: true,
    });
    updateStatusBar(
      summary.text,
      `Compilation failed: ${pane.lastError}\nClick to open Action Hub`,
      ACTION_HUB_COMMAND,
      new vscode.ThemeColor("statusBarItem.errorBackground"),
    );
    return;
  }
  resetStatusBar();
}

function applyCachedDiff(sourceUri: vscode.Uri): void {
  if (!decorations) {
    return;
  }
  const srcKey = sourceUri.toString();
  const panes = panesBySourceUri.get(srcKey) ?? [];
  const diff = lastDiffBySourceUri.get(srcKey);
  if (panes.length !== 2 || !diff) {
    return;
  }
  const leftOffset = panes[0].gitRef && panes[0].gitLines ? 1 : 0;
  const rightOffset = panes[1].gitRef && panes[1].gitLines ? 1 : 0;
  decorations.applyDiffCues(
    findVisibleEditor(panes[0].asmUri.toString()),
    diff.left_cues,
    leftOffset,
  );
  decorations.applyDiffCues(
    findVisibleEditor(panes[1].asmUri.toString()),
    diff.right_cues,
    rightOffset,
  );
}

function reapplyVisibleDecorations(): void {
  for (const [srcKey, panes] of panesBySourceUri) {
    const uri = vscode.Uri.parse(srcKey);
    for (const pane of panes) {
      applyPaneHighlights(pane);
    }
    if (panes.length === 2) {
      applyCachedDiff(uri);
    }
    refreshRemarks(uri);
    void refreshSourceHeat(uri, false);
  }
}

function runEngineDiscovery(bundledDir?: string | null): EngineDiscoveryResult {
  const cfg = vscode.workspace.getConfiguration("vice");
  const inspected = cfg.inspect<string>("pythonPath");
  const rawGlobal = resolveGlobalPythonPath(inspected, true);
  const isTrusted = vscode.workspace.isTrusted;
  const resolvedBundledDir =
    bundledDir !== undefined
      ? bundledDir
      : findBundledCoreDir(extensionPath, isRegularFileNoFollow, process.platform);
  const safeCwd = resolvedBundledDir ?? os.tmpdir();
  const safeEnv = buildSafePythonEnv(process.env, process.platform);

  const discovery = discoverRpcEngine({
    globalPythonPath: rawGlobal,
    workspaceTrusted: isTrusted,
    platform: process.platform,
    baseEnv: process.env,
    bundledDir: resolvedBundledDir,
    resolveOnPath: (cmd) => resolveExecutableOnPath(cmd, process.env, process.platform, isExistingFile),
    probe: (command, args) => {
      try {
        const probe = spawnSync(command, args, {
          cwd: safeCwd,
          env: safeEnv,
          shell: false,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
          timeout: 3000,
        });
        return {
          status: probe.status,
          stdout: typeof probe.stdout === "string" ? probe.stdout : "",
          error: probe.error ? probe.error.message : undefined,
        };
      } catch (err) {
        return {
          status: null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  });

  for (const note of discovery.notes) {
    outputChannel?.appendLine(`[probe] ${note}`);
  }
  if (discovery.candidate) {
    const c = discovery.candidate;
    const pyInfo = c.pythonVersion ? ` (Python ${c.pythonVersion})` : "";
    const ppInfo = c.env?.PYTHONPATH ? " [bundled PYTHONPATH]" : "";
    outputChannel?.appendLine(
      `[rpc] selected [${c.source}] '${c.command} ${c.args.join(" ")}'${pyInfo}${ppInfo}`,
    );
  } else {
    outputChannel?.appendLine(`[rpc] no engine available (${discovery.reason ?? "unknown"})`);
  }
  lastDiscoveryResult = discovery;
  return discovery;
}

function createRpcClient(): ViceRpcClient {
  const cfg = vscode.workspace.getConfiguration("vice");
  const isTrusted = vscode.workspace.isTrusted;
  const pythonPath = resolveGlobalPythonPath(cfg.inspect<string>("pythonPath"), isTrusted);
  if (pythonPath !== activeGlobalPythonPath || isTrusted !== activeWorkspaceTrusted) {
    cachedRpcCommand = null;
    lastDiscoveryResult = null;
    shownEngineMissingKey = null;
  }
  activeGlobalPythonPath = pythonPath;
  activeWorkspaceTrusted = isTrusted;
  const bundledDir = findBundledCoreDir(extensionPath, isRegularFileNoFollow, process.platform);
  if (!cachedRpcCommand) {
    const discovery = runEngineDiscovery(bundledDir);
    if (!discovery.candidate) {
      notifyMissingEngine(discovery, pythonPath);
      throw new EngineUnavailableError(
        buildMissingEngineMessage(
          discovery.reason,
          pythonPath,
          isUntrustedPythonPathIgnored(discovery),
        ),
        discovery,
      );
    }
    cachedRpcCommand = discovery.candidate;
  }
  const safeCwd = bundledDir ?? os.tmpdir();
  return new ViceRpcClient({
    command: cachedRpcCommand.command,
    args: cachedRpcCommand.args,
    cwd: safeCwd,
    env: cachedRpcCommand.env,
    onStderr: (chunk) => {
      outputChannel?.append(chunk);
    },
  });
}

function getOrCreateRpc(): ViceRpcClient {
  if (!rpcClient) {
    rpcClient = createRpcClient();
  }
  return rpcClient;
}

function invalidateInFlightRequests(): number {
  const myRestartSeq = ++rpcRestartSeq;
  cachedRpcCommand = null;
  lastDiscoveryResult = null;
  shownEngineMissingKey = null;
  shownMissingCompilers.clear();
  // Invalidate in-flight requests BEFORE shutdown so expected shutdown errors never flash stale/error.
  for (const [srcKey, panes] of panesBySourceUri) {
    diffSeqBySourceUri.set(srcKey, (diffSeqBySourceUri.get(srcKey) ?? 0) + 1);
    sourceCostSeqByUri.set(srcKey, (sourceCostSeqByUri.get(srcKey) ?? 0) + 1);
    paneSymbolsSeqBySourceUri.set(srcKey, (paneSymbolsSeqBySourceUri.get(srcKey) ?? 0) + 1);
    for (const pane of panes) {
      pane.gate.latestSeq += 1;
    }
  }
  return myRestartSeq;
}

async function restartRpcClient(): Promise<void> {
  const myRestartSeq = invalidateInFlightRequests();
  const old = rpcClient;
  rpcClient = null;
  if (old) {
    try {
      await old.shutdown();
    } catch {
      // Proceed to clear stale state even if worker shutdown errored.
    }
  }
  if (myRestartSeq !== rpcRestartSeq) {
    return;
  }
  for (const [srcKey, panes] of panesBySourceUri) {
    const primary = panes[0];
    if (!primary?.lastResult?.ok) {
      paneSymbolsBySourceUri.delete(srcKey);
      codeLensProvider?.setSymbols(vscode.Uri.parse(srcKey), null);
    }
    for (const pane of panes) {
      void compilePane(pane);
    }
  }
}

function buildAsmUri(sourceUri: vscode.Uri, paneId: string, compilerId: string): vscode.Uri {
  const base = path.basename(sourceUri.fsPath || "untitled");
  return vscode.Uri.parse(
    `${VICE_SCHEME}://output/${encodeURIComponent(paneId)}/${encodeURIComponent(base)}.${encodeURIComponent(compilerId)}.s`,
  );
}

function updateDiagnostics(sourceUri: vscode.Uri, result: CompilationResult): void {
  if (!diagCollection) {
    return;
  }
  const items: vscode.Diagnostic[] = [];
  for (const d of result.diagnostics) {
    const line0 = Math.max(0, (d.line ?? 1) - 1);
    const col0 = Math.max(0, (d.col ?? 1) - 1);
    const range = new vscode.Range(line0, col0, line0, col0 + 1);
    const sev =
      d.severity === "error"
        ? vscode.DiagnosticSeverity.Error
        : d.severity === "warning"
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Information;
    const item = new vscode.Diagnostic(range, d.message, sev);
    item.source = "vice";
    items.push(item);
  }
  diagCollection.set(sourceUri, items);
}

function cancelPaneRpc(paneId: string): void {
  if (rpcClient?.isRunning()) {
    rpcClient.notify("cancel", { pane_id: paneId });
  }
}

function closeTabsForUris(uriStrings: ReadonlySet<string>, closeAllViceTabs = false): void {
  const toClose: vscode.Tab[] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText) {
        const uri = tab.input.uri;
        if (uriStrings.has(uri.toString()) || (closeAllViceTabs && uri.scheme === VICE_SCHEME)) {
          toClose.push(tab);
        }
      }
    }
  }
  if (toClose.length > 0) {
    void vscode.window.tabGroups.close(toClose, true);
  }
}

function persistOpenPanes(): void {
  if (!extensionContext) {
    return;
  }
  const raw = [];
  for (const pane of panesByAsmUri.values()) {
    if (pane.gitRef) {
      continue;
    }
    const srcDoc = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === pane.sourceUri.toString(),
    );
    raw.push({
      asmUriStr: pane.asmUri.toString(),
      sourceUriStr: pane.sourceUri.toString(),
      compilerId: pane.compilerId,
      extraArgs: [...pane.extraArgs],
      ...(srcDoc?.languageId ? { languageId: srcDoc.languageId } : {}),
    });
  }
  const validated = parsePersistedPanes(raw);
  void extensionContext.workspaceState.update(SESSION_STATE_STORAGE_KEY, validated);
}

function migrateSourceSession(oldKey: string, newUri: vscode.Uri): boolean {
  const newKey = newUri.toString();
  if (oldKey === newKey) {
    return false;
  }
  const panes = panesBySourceUri.get(oldKey);
  if (!panes || panes.length === 0) {
    return false;
  }
  // If destination already tracks an active session, close it cleanly before migrating.
  const overwritten = panesBySourceUri.get(newKey);
  if (overwritten && overwritten !== panes) {
    const asmUris = new Set<string>();
    for (const oldPane of overwritten) {
      const asmKey = oldPane.asmUri.toString();
      asmUris.add(asmKey);
      panesByAsmUri.delete(asmKey);
      asmLinesCache.delete(asmKey);
      cancelPaneRpc(oldPane.paneId);
      contentProvider?.delete(oldPane.asmUri);
    }
    clearSourceSession(newKey, newUri);
    closeTabsForUris(asmUris);
  }

  const oldUri = panes[0].sourceUri;
  for (const ed of vscode.window.visibleTextEditors) {
    if (ed.document.uri.toString() === oldKey) {
      decorations?.clearEditor(ed);
    }
  }
  migrateMapKey(panesBySourceUri, oldKey, newKey);
  migrateMapKey(lastSourceCostByUri, oldKey, newKey);
  migrateMapKey(sourceCostSeqByUri, oldKey, newKey);
  migrateMapKey(lastHeatDecorationsByUri, oldKey, newKey);
  migrateMapKey(lastDeadLinesByUri, oldKey, newKey);
  migrateMapKey(lastRemarkDecorationsByUri, oldKey, newKey);
  migrateMapKey(paneSymbolsBySourceUri, oldKey, newKey);
  migrateMapKey(paneSymbolsSeqBySourceUri, oldKey, newKey);
  migrateMapKey(lastDiffBySourceUri, oldKey, newKey);
  migrateMapKey(diffSeqBySourceUri, oldKey, newKey);
  migrateMapKey(compareSeqBySourceUri, oldKey, newKey);
  migrateMapKey(colorBucketsBySourceUri, oldKey, newKey);
  const oldTimer = debounceTimers.get(oldKey);
  if (oldTimer) {
    clearTimeout(oldTimer);
    debounceTimers.delete(oldKey);
  }
  const oldHandoffTimer = handoffCleanupTimers.get(oldKey);
  if (oldHandoffTimer) {
    clearTimeout(oldHandoffTimer);
    handoffCleanupTimers.delete(oldKey);
  }
  handoffTokens.delete(oldKey);
  untitledHandoffs = untitledHandoffs.filter((entry) => entry.oldUriStr !== oldKey);

  for (const pane of panes) {
    pane.sourceUri = newUri;
  }
  diagCollection?.delete(oldUri);
  codeLensProvider?.setSymbols(oldUri, null);
  const symEntry = paneSymbolsBySourceUri.get(newKey);
  if (symEntry && panes[0].lastResult?.ok && symEntry.result === panes[0].lastResult) {
    codeLensProvider?.setSymbols(newUri, {
      asmUriStr: panes[0].asmUri.toString(),
      symbols: symEntry.symbols,
      result: panes[0].lastResult,
    });
  }
  persistOpenPanes();
  applyPaneHighlights(panes[0], true);
  if (panes.length === 2) {
    applyCachedDiff(newUri);
  }
  renderEolBadges(newKey);
  for (const pane of panes) {
    if (pane.gitRef) {
      pane.gate.latestSeq += 1;
    } else {
      void compilePane(pane);
    }
  }
  return true;
}

function safeParseUri(raw: string): vscode.Uri | undefined {
  try {
    return vscode.Uri.parse(raw);
  } catch {
    return undefined;
  }
}

function handleRenamedFiles(e: vscode.FileRenameEvent): void {
  for (const item of e.files) {
    const oldKey = item.oldUri.toString();
    const newKey = item.newUri.toString();
    const matches: Array<{ srcKey: string; destUri: vscode.Uri }> = [];
    for (const srcKey of panesBySourceUri.keys()) {
      const remapped = remapRenamedUri(srcKey, oldKey, newKey, process.platform);
      if (!remapped) {
        continue;
      }
      const destUri = safeParseUri(remapped);
      if (destUri) {
        matches.push({ srcKey, destUri });
      }
    }
    for (const { srcKey, destUri } of matches) {
      migrateSourceSession(srcKey, destUri);
    }
  }
}

function tryConsumeUntitledHandoff(doc: vscode.TextDocument): boolean {
  if (doc.uri.scheme !== "file" || doc.isClosed) {
    return false;
  }
  const destKey = doc.uri.toString();
  if (panesBySourceUri.has(destKey)) {
    return false;
  }
  const text = doc.getText();
  if (text.length === 0) {
    return false;
  }
  const nowMs = Date.now();
  const { matched, remaining } = takeMatchingUntitledHandoff(
    untitledHandoffs,
    text,
    doc.languageId,
    nowMs,
  );
  untitledHandoffs = remaining;
  if (matched) {
    const cleanupTimer = handoffCleanupTimers.get(matched.oldUriStr);
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      handoffCleanupTimers.delete(matched.oldUriStr);
    }
    handoffTokens.delete(matched.oldUriStr);
    if (panesBySourceUri.has(matched.oldUriStr)) {
      return migrateSourceSession(matched.oldUriStr, doc.uri);
    }
  }
  return false;
}

function restoreOpenPanes(): void {
  if (!extensionContext) {
    return;
  }
  const persisted = parsePersistedPanes(
    extensionContext.workspaceState.get(SESSION_STATE_STORAGE_KEY),
  );
  if (persisted.length === 0) {
    return;
  }
  const openTabAsmUris = new Set<string>();
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === VICE_SCHEME) {
        openTabAsmUris.add(tab.input.uri.toString());
      }
    }
  }
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.uri.scheme === VICE_SCHEME && !doc.isClosed) {
      openTabAsmUris.add(doc.uri.toString());
    }
  }
  if (openTabAsmUris.size === 0) {
    return;
  }
  const usedPaneIds = new Set<string>();
  for (const existingPane of panesByAsmUri.values()) {
    usedPaneIds.add(existingPane.paneId);
  }
  let restoredAny = false;
  for (const entry of persisted) {
    if (!openTabAsmUris.has(entry.asmUriStr) || panesByAsmUri.has(entry.asmUriStr)) {
      continue;
    }
    const sourceUri = safeParseUri(entry.sourceUriStr);
    const asmUri = safeParseUri(entry.asmUriStr);
    if (!sourceUri || !asmUri) {
      continue;
    }
    const seqMatch = /\/vscode_pane_(\d+)\//.exec(entry.asmUriStr);
    let paneId = "";
    if (seqMatch) {
      const seqNum = Number.parseInt(seqMatch[1], 10);
      const candidateId = `vscode_pane_${seqMatch[1]}`;
      if (Number.isSafeInteger(seqNum) && seqNum >= paneSeq) {
        paneSeq = seqNum + 1;
      }
      if (!usedPaneIds.has(candidateId)) {
        paneId = candidateId;
      }
    }
    if (!paneId) {
      do {
        paneId = `vscode_pane_${paneSeq++}`;
      } while (usedPaneIds.has(paneId));
    }
    usedPaneIds.add(paneId);
    const pane: PaneState = {
      paneId,
      sourceUri,
      asmUri,
      compilerId: entry.compilerId,
      extraArgs: [...entry.extraArgs],
      lastResult: null,
      lastError: null,
      isStale: false,
      gate: { latestSeq: 0, lastAppliedSeq: 0, lastAppliedTick: -1 },
    };
    panesByAsmUri.set(entry.asmUriStr, pane);
    const list = panesBySourceUri.get(entry.sourceUriStr) ?? [];
    list.push(pane);
    panesBySourceUri.set(entry.sourceUriStr, list);
    restoredAny = true;

    const outLang =
      entry.compilerId === "auto" && entry.languageId
        ? inferAutoOutputLanguageId(mapLanguageIdToFiletype(entry.languageId))
        : selectOutputLanguageId(entry.compilerId);
    void applyOutputLanguage(asmUri, entry.compilerId, undefined, outLang);

    const srcDoc = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === entry.sourceUriStr && !d.isClosed,
    );
    if (srcDoc) {
      contentProvider?.update(asmUri, `; Restoring ${entry.compilerId} pane...\n`);
      void compilePane(pane);
    } else if (sourceUri.scheme === "file" && !fs.existsSync(sourceUri.fsPath)) {
      pane.lastError = "Source file unavailable";
      contentProvider?.update(
        asmUri,
        `; Source file unavailable — reopen ${path.basename(sourceUri.fsPath)} or run Vice: Open\n`,
      );
    } else {
      contentProvider?.update(asmUri, `; Restoring ${entry.compilerId} pane...\n`);
    }
  }
  if (restoredAny) {
    persistOpenPanes();
  }
}

function finalizeClosedSourcePanes(uriStr: string, sourceUri: vscode.Uri): void {
  const panes = panesBySourceUri.get(uriStr);
  if (!panes) {
    return;
  }
  const asmUris = new Set<string>();
  for (const pane of panes) {
    const asmKey = pane.asmUri.toString();
    asmUris.add(asmKey);
    panesByAsmUri.delete(asmKey);
    asmLinesCache.delete(asmKey);
    cancelPaneRpc(pane.paneId);
    contentProvider?.delete(pane.asmUri);
  }
  clearSourceSession(uriStr, sourceUri);
  closeTabsForUris(asmUris);
}

function clearSourceSession(srcKey: string, sourceUri: vscode.Uri): void {
  const timer = debounceTimers.get(srcKey);
  if (timer) {
    clearTimeout(timer);
    debounceTimers.delete(srcKey);
  }
  const handoffTimer = handoffCleanupTimers.get(srcKey);
  if (handoffTimer) {
    clearTimeout(handoffTimer);
    handoffCleanupTimers.delete(srcKey);
  }
  handoffTokens.delete(srcKey);
  untitledHandoffs = untitledHandoffs.filter((entry) => entry.oldUriStr !== srcKey);
  panesBySourceUri.delete(srcKey);
  lastSourceCostByUri.delete(srcKey);
  sourceCostSeqByUri.delete(srcKey);
  lastHeatDecorationsByUri.delete(srcKey);
  lastDeadLinesByUri.delete(srcKey);
  lastRemarkDecorationsByUri.delete(srcKey);
  paneSymbolsBySourceUri.delete(srcKey);
  paneSymbolsSeqBySourceUri.delete(srcKey);
  lastDiffBySourceUri.delete(srcKey);
  diffSeqBySourceUri.delete(srcKey);
  compareSeqBySourceUri.delete(srcKey);
  colorBucketsBySourceUri.delete(srcKey);
  diagCollection?.delete(sourceUri);
  codeLensProvider?.setSymbols(sourceUri, null);
  decorations?.clearEditor(findVisibleEditor(srcKey));
  if (panesBySourceUri.size === 0) {
    resetStatusBar();
  }
  persistOpenPanes();
}

function closeAsmPane(uriStr: string): void {
  const pane = panesByAsmUri.get(uriStr);
  if (!pane) {
    return;
  }
  panesByAsmUri.delete(uriStr);
  asmLinesCache.delete(uriStr);
  cancelPaneRpc(pane.paneId);
  contentProvider?.delete(pane.asmUri);

  const srcKey = pane.sourceUri.toString();
  const prevPanes = panesBySourceUri.get(srcKey) ?? [];
  const closedPrimary = prevPanes[0] === pane;
  const remaining = prevPanes.filter((p) => p !== pane);
  if (remaining.length === 0) {
    clearSourceSession(srcKey, pane.sourceUri);
    return;
  }
  panesBySourceUri.set(srcKey, remaining);
  lastDiffBySourceUri.delete(srcKey);
  diffSeqBySourceUri.set(srcKey, (diffSeqBySourceUri.get(srcKey) ?? 0) + 1);
  const remainingEditor = findVisibleEditor(remaining[0].asmUri.toString());
  decorations?.applyDiffCues(remainingEditor, {});
  applyPaneHighlights(remaining[0], true);
  if (closedPrimary) {
    lastSourceCostByUri.delete(srcKey);
    lastDeadLinesByUri.delete(srcKey);
    decorations?.applyDeadLines(findVisibleEditor(srcKey), []);
    paneSymbolsBySourceUri.delete(srcKey);
    paneSymbolsSeqBySourceUri.set(srcKey, (paneSymbolsSeqBySourceUri.get(srcKey) ?? 0) + 1);
    codeLensProvider?.setSymbols(pane.sourceUri, null);
    if (remaining[0].lastResult) {
      updateDiagnostics(pane.sourceUri, remaining[0].lastResult);
      if (remaining[0].lastResult.ok) {
        void fetchPaneSymbols(remaining[0], remaining[0].gate.latestSeq);
      }
    } else {
      diagCollection?.delete(pane.sourceUri);
    }
    void refreshSourceHeat(pane.sourceUri, true);
  } else {
    void refreshSourceHeat(pane.sourceUri, false);
  }
  refreshRemarks(pane.sourceUri);
  refreshStatusBarForPane(remaining[0]);
  persistOpenPanes();
}

function handleDocumentClosed(doc: vscode.TextDocument): void {
  const uriStr = doc.uri.toString();
  if (doc.uri.scheme === VICE_SCHEME) {
    // VS Code may emit close+open while changing a virtual document's language ID.
    if (switchingLanguageUris.has(uriStr)) {
      return;
    }
    closeAsmPane(uriStr);
    return;
  }

  const panes = panesBySourceUri.get(uriStr);
  if (!panes) {
    return;
  }
  // Give untitled-to-saved transitions a brief window to hand off panes seamlessly.
  if (doc.uri.scheme === "untitled") {
    untitledHandoffs = recordUntitledHandoff(
      untitledHandoffs,
      {
        oldUriStr: uriStr,
        text: doc.getText(),
        languageId: doc.languageId,
        createdAtMs: Date.now(),
        payload: panes,
      },
      Date.now(),
    );
    const token = nextHandoffToken++;
    handoffTokens.set(uriStr, token);
    const prevTimer = handoffCleanupTimers.get(uriStr);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }
    const timer = setTimeout(() => {
      handoffCleanupTimers.delete(uriStr);
      if (handoffTokens.get(uriStr) !== token) {
        return;
      }
      handoffTokens.delete(uriStr);
      untitledHandoffs = untitledHandoffs.filter((entry) => entry.oldUriStr !== uriStr);
      if (panesBySourceUri.has(uriStr)) {
        finalizeClosedSourcePanes(uriStr, doc.uri);
      }
    }, HANDOFF_CLEANUP_DELAY_MS);
    handoffCleanupTimers.set(uriStr, timer);
    return;
  }
  finalizeClosedSourcePanes(uriStr, doc.uri);
}

/** Fetch and cache function symbols for the primary pane, stale-guarded by seq and pane identity. */
async function fetchPaneSymbols(pane: PaneState, compileSeq: number): Promise<void> {
  const srcKey = pane.sourceUri.toString();
  const asmKey = pane.asmUri.toString();
  const targetResult = pane.lastResult;
  if (!targetResult?.ok) {
    paneSymbolsBySourceUri.delete(srcKey);
    codeLensProvider?.setSymbols(pane.sourceUri, null);
    return;
  }
  const seq = (paneSymbolsSeqBySourceUri.get(srcKey) ?? 0) + 1;
  paneSymbolsSeqBySourceUri.set(srcKey, seq);
  try {
    const symbols = await getOrCreateRpc().request<PaneSymbolsResult>("pane_symbols", {
      pane_id: pane.paneId,
    });
    const panes = panesBySourceUri.get(srcKey) ?? [];
    if (
      panesByAsmUri.get(asmKey) !== pane ||
      panes[0] !== pane ||
      pane.gate.latestSeq !== compileSeq ||
      pane.lastResult !== targetResult ||
      paneSymbolsSeqBySourceUri.get(srcKey) !== seq
    ) {
      return;
    }
    if (!symbols || !symbols.ok || !Array.isArray(symbols.functions)) {
      paneSymbolsBySourceUri.delete(srcKey);
      codeLensProvider?.setSymbols(pane.sourceUri, null);
      return;
    }
    paneSymbolsBySourceUri.set(srcKey, {
      paneId: pane.paneId,
      result: targetResult,
      symbols,
    });
    codeLensProvider?.setSymbols(pane.sourceUri, {
      asmUriStr: asmKey,
      symbols,
      result: targetResult,
    });
  } catch {
    const panes = panesBySourceUri.get(srcKey) ?? [];
    if (
      panesByAsmUri.get(asmKey) === pane &&
      panes[0] === pane &&
      pane.gate.latestSeq === compileSeq &&
      paneSymbolsSeqBySourceUri.get(srcKey) === seq
    ) {
      paneSymbolsBySourceUri.delete(srcKey);
      codeLensProvider?.setSymbols(pane.sourceUri, null);
    }
  }
}

async function compilePane(pane: PaneState): Promise<void> {
  const srcKey = pane.sourceUri.toString();
  const asmKey = pane.asmUri.toString();
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === srcKey);
  if (!doc || !contentProvider || !decorations || panesByAsmUri.get(asmKey) !== pane) {
    return;
  }
  if (pane.gitRef) {
    await refreshGitSnapshotPane(pane, doc);
    return;
  }
  const cfg = vscode.workspace.getConfiguration("vice");
  const syntax = cfg.get<string>("syntax", "intel");
  const demangle = cfg.get<boolean>("demangle", true);
  const filetype = mapLanguageIdToFiletype(doc.languageId, doc.fileName);
  const requestSeq = ++pane.gate.latestSeq;

  const compilingSummary = formatStatusBarSummary({
    compilerId: pane.compilerId,
    extraArgs: pane.extraArgs,
    isCompiling: true,
    heatActive: isSourceHeatActiveForKey(srcKey),
  });
  updateStatusBar(
    compilingSummary.text,
    `Compiling with ${pane.compilerId}… (click to open Action Hub)`,
    ACTION_HUB_COMMAND,
  );

  try {
    const rpc = getOrCreateRpc();
    const compileParams: Record<string, unknown> = {
      pane_id: pane.paneId,
      source_text: doc.getText(),
      source_path: doc.isUntitled ? null : doc.fileName,
      filetype,
      compiler_id: pane.compilerId,
      extra_args: pane.extraArgs,
      syntax,
      demangle,
      buffer_tick: doc.version,
      remarks: remarksMode,
    };
    if (typeof pane.compileDbPath === "string" && pane.compileDbPath.trim().length > 0) {
      compileParams.compile_db_path = pane.compileDbPath;
    }
    const result = await rpc.request<CompilationResult>("compile", compileParams);

    if (
      panesByAsmUri.get(asmKey) !== pane ||
      !shouldApplyCompileResult(pane.gate, requestSeq, result.buffer_tick)
    ) {
      return;
    }
    pane.gate.lastAppliedSeq = requestSeq;
    if (typeof result.buffer_tick === "number") {
      pane.gate.lastAppliedTick = result.buffer_tick;
    }

    updateDiagnostics(pane.sourceUri, result);

    if (result.ok) {
      pane.lastResult = result;
      pane.lastError = null;
      pane.isStale = false;
      const text = result.lines.map((ln) => ln.text).join("\n");
      contentProvider.update(pane.asmUri, text || "; (empty assembly output)");
      await applyOutputLanguage(
        pane.asmUri,
        result.compiler?.id ?? pane.compilerId,
        result.compiler?.target,
      );
      if (panesByAsmUri.get(asmKey) !== pane || requestSeq !== pane.gate.latestSeq) {
        return;
      }
      const panes = panesBySourceUri.get(srcKey) ?? [];
      if (panes[0] === pane) {
        void fetchPaneSymbols(pane, requestSeq);
      }
      applyPaneHighlights(pane, panes[0] === pane);
      refreshRemarks(pane.sourceUri);
      void refreshSourceHeat(pane.sourceUri, true);
      refreshStatusBarForPane(pane);
    } else {
      const errKind = result.error_kind ?? "compile_error";
      const firstDiag = result.diagnostics.find((d) => d.severity === "error") ?? result.diagnostics[0];
      const errDetail = firstDiag?.message ?? errKind;
      pane.lastError = errDetail;

      if (pane.lastResult?.ok) {
        // Retain previous good output dimmed rather than blanking the mirror on transient errors.
        pane.isStale = true;
        decorations.applyStaleDim(findVisibleEditor(asmKey), true);
        refreshStatusBarForPane(pane);
        void refreshSourceHeat(pane.sourceUri, false);
      } else {
        pane.isStale = false;
        const panes = panesBySourceUri.get(srcKey) ?? [];
        if (panes[0] === pane) {
          paneSymbolsBySourceUri.delete(srcKey);
          paneSymbolsSeqBySourceUri.set(srcKey, (paneSymbolsSeqBySourceUri.get(srcKey) ?? 0) + 1);
          codeLensProvider?.setSymbols(pane.sourceUri, null);
        }
        const errLines = [`; Compilation failed (${errKind})`];
        for (const d of result.diagnostics) {
          errLines.push(`; ${d.severity}: ${d.message}`);
        }
        if (result.diagnostics.length === 0 && result.raw_stderr) {
          for (const raw of result.raw_stderr.split("\n").slice(0, 20)) {
            errLines.push(`; ${raw}`);
          }
        }
        contentProvider.update(pane.asmUri, errLines.join("\n"));
        decorations.applyStaleDim(findVisibleEditor(asmKey), false);
        refreshStatusBarForPane(pane);
        void refreshSourceHeat(pane.sourceUri, false);
      }
      if (errKind === "compiler_not_found") {
        notifyMissingCompiler(pane.compilerId, filetype, result.raw_stderr);
      }
    }

    await refreshCompareDiff(pane.sourceUri);
  } catch (err) {
    if (panesByAsmUri.get(asmKey) !== pane || requestSeq !== pane.gate.latestSeq) {
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof EngineUnavailableError) {
      notifyMissingEngine(err.discovery, activeGlobalPythonPath);
    } else if (isSpawnNotFoundError(err)) {
      const dead = rpcClient;
      rpcClient = null;
      void dead?.shutdown();
      const prevDiscovery = lastDiscoveryResult;
      cachedRpcCommand = null;
      lastDiscoveryResult = null;
      const fallbackReason = activeGlobalPythonPath
        ? "configured_python_invalid"
        : (prevDiscovery?.reason ?? "python_missing");
      notifyMissingEngine(
        { candidate: null, reason: fallbackReason, notes: prevDiscovery?.notes ?? [] },
        activeGlobalPythonPath,
      );
    }
    pane.lastError = message;
    if (pane.lastResult?.ok) {
      pane.isStale = true;
      decorations.applyStaleDim(findVisibleEditor(asmKey), true);
      const compId = pane.lastResult.compiler?.id ?? pane.compilerId;
      const staleSummary = formatStatusBarSummary({
        compilerId: compId,
        extraArgs: pane.extraArgs,
        isStale: true,
        heatActive: isSourceHeatActiveForKey(srcKey),
      });
      updateStatusBar(
        staleSummary.text,
        `Showing previous output (RPC error: ${message})\nClick to open Action Hub`,
        ACTION_HUB_COMMAND,
        new vscode.ThemeColor("statusBarItem.warningBackground"),
      );
    } else {
      pane.isStale = false;
      const panes = panesBySourceUri.get(srcKey) ?? [];
      if (panes[0] === pane) {
        paneSymbolsBySourceUri.delete(srcKey);
        paneSymbolsSeqBySourceUri.set(srcKey, (paneSymbolsSeqBySourceUri.get(srcKey) ?? 0) + 1);
        codeLensProvider?.setSymbols(pane.sourceUri, null);
      }
      contentProvider.update(pane.asmUri, `; vice RPC error: ${message}`);
      const errSummary = formatStatusBarSummary({
        compilerId: pane.compilerId,
        extraArgs: pane.extraArgs,
        isFailed: true,
      });
      updateStatusBar(
        errSummary.text,
        `vice RPC error: ${message}\nClick to open Action Hub`,
        ACTION_HUB_COMMAND,
        new vscode.ThemeColor("statusBarItem.errorBackground"),
      );
    }
  }
}

async function refreshCompareDiff(sourceUri: vscode.Uri): Promise<void> {
  const srcKey = sourceUri.toString();
  const panes = panesBySourceUri.get(srcKey) ?? [];
  if (panes.length !== 2 || !decorations) {
    return;
  }
  const [left, right] = panes;
  const leftReady = (left.gitLines !== undefined || Boolean(left.lastResult?.ok)) && !left.isStale;
  const rightReady = (right.gitLines !== undefined || Boolean(right.lastResult?.ok)) && !right.isStale;
  if (!leftReady || !rightReady) {
    return;
  }
  const seq = (diffSeqBySourceUri.get(srcKey) ?? 0) + 1;
  diffSeqBySourceUri.set(srcKey, seq);
  const params: Record<string, unknown> = {
    ...(left.gitLines !== undefined ? { left_lines: left.gitLines } : { left_pane: left.paneId }),
    ...(right.gitLines !== undefined
      ? { right_lines: right.gitLines }
      : { right_pane: right.paneId }),
  };
  try {
    const diff = await getOrCreateRpc().request<DiffResult>("diff", params);
    const current = panesBySourceUri.get(srcKey) ?? [];
    if (
      diffSeqBySourceUri.get(srcKey) !== seq ||
      current.length !== 2 ||
      current[0] !== left ||
      current[1] !== right
    ) {
      return;
    }
    lastDiffBySourceUri.set(srcKey, diff);
    applyCachedDiff(sourceUri);
  } catch {
    // Ignore diff errors if cache evicted
  }
}

function scheduleCompile(sourceUri: vscode.Uri): void {
  const key = sourceUri.toString();
  const panes = panesBySourceUri.get(key);
  if (!panes || panes.length === 0) {
    return;
  }
  const existing = debounceTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }
  const debounceMs = vscode.workspace.getConfiguration("vice").get<number>("debounceMs", 400);
  const timer = setTimeout(() => {
    debounceTimers.delete(key);
    const currentPanes = panesBySourceUri.get(key) ?? [];
    for (const pane of currentPanes) {
      // Skip pinned git snapshots on plain buffer edits to avoid re-spawning git show.
      if (pane.gitRef) {
        continue;
      }
      void compilePane(pane);
    }
  }, Math.max(50, debounceMs));
  debounceTimers.set(key, timer);
}

async function applyRemarksMode(next: RemarksMode): Promise<void> {
  remarksMode = next;
  for (const [key, panes] of panesBySourceUri) {
    if (remarksMode === "off") {
      for (const pane of panes) {
        if (pane.lastResult) {
          pane.lastResult = { ...pane.lastResult, remarks: [] };
        }
      }
      refreshRemarks(vscode.Uri.parse(key));
    }
    for (const pane of panes) {
      await compilePane(pane);
    }
  }
}

function revealLinesGuarded(editor: vscode.TextEditor, line0: number): void {
  if (line0 < 0 || line0 >= editor.document.lineCount) {
    return;
  }
  isSyncingReveal = true;
  try {
    const range = new vscode.Range(line0, 0, line0, 0);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  } finally {
    isSyncingReveal = false;
  }
}

function findTabColumnForUri(uriStr: string): vscode.ViewColumn | undefined {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uriStr) {
        return group.viewColumn;
      }
    }
  }
  return undefined;
}

async function revealPaneEditor(
  pane: PaneState,
  asmLine1?: number,
): Promise<vscode.TextEditor | undefined> {
  const asmUriStr = pane.asmUri.toString();
  isSyncingReveal = true;
  try {
    let editor = findVisibleEditor(asmUriStr);
    if (editor) {
      editor = await vscode.window.showTextDocument(editor.document, {
        viewColumn: editor.viewColumn,
        preserveFocus: false,
        preview: false,
      });
    } else {
      const existingCol = findTabColumnForUri(asmUriStr);
      const asmDoc = await vscode.workspace.openTextDocument(pane.asmUri);
      editor = await vscode.window.showTextDocument(asmDoc, {
        viewColumn: existingCol ?? vscode.ViewColumn.Beside,
        preserveFocus: false,
        preview: false,
      });
    }
    if (panesByAsmUri.get(asmUriStr) !== pane) {
      return undefined;
    }
    if (typeof asmLine1 === "number" && Number.isSafeInteger(asmLine1) && asmLine1 >= 1) {
      const clampedLine1 = Math.min(Math.max(1, asmLine1), Math.max(1, editor.document.lineCount));
      const pos = new vscode.Position(clampedLine1 - 1, 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    }
    return editor;
  } catch {
    return undefined;
  } finally {
    isSyncingReveal = false;
  }
}

function handleCursorSelection(e: vscode.TextEditorSelectionChangeEvent): void {
  if (!decorations || isSyncingReveal || e.textEditor !== vscode.window.activeTextEditor) {
    return;
  }
  const pos = e.selections[0]?.active;
  if (!pos) {
    return;
  }
  const uriStr = e.textEditor.document.uri.toString();

  if (e.textEditor.document.uri.scheme === VICE_SCHEME) {
    const cached = asmLinesCache.get(uriStr);
    const lines =
      cached && cached.version === e.textEditor.document.version
        ? cached.lines
        : e.textEditor.document.getText().split("\n");
    if (!cached || cached.version !== e.textEditor.document.version) {
      asmLinesCache.set(uriStr, { version: e.textEditor.document.version, lines });
    }
    const pane = panesByAsmUri.get(uriStr);
    const archHint = pane?.lastResult?.compiler?.target || pane?.compilerId;
    decorations.applyRegisterSpans(
      e.textEditor,
      findRegisterOrSsaSpans(lines, pos.line, pos.character, undefined, archHint),
    );

    if (!pane?.lastResult?.ok) {
      decorations.applyCursorSyncLines(e.textEditor, []);
      return;
    }
    const srcLine0 = mapAsmLineToSourceLine(pane.lastResult, pos.line);
    const srcKey = pane.sourceUri.toString();
    const srcEditor = findVisibleEditor(srcKey);
    const allPanes = panesBySourceUri.get(srcKey) ?? [];
    if (srcLine0 === null) {
      decorations.applyCursorSyncLines(e.textEditor, []);
      decorations.applyCursorSyncLines(srcEditor, []);
      for (const sibling of allPanes) {
        if (sibling !== pane) {
          decorations.applyCursorSyncLines(findVisibleEditor(sibling.asmUri.toString()), []);
        }
      }
      return;
    }
    const siblingAsmLines = mapSourceLineToAsmLines(pane.lastResult, srcLine0);
    decorations.applyCursorSyncLines(e.textEditor, siblingAsmLines);
    decorations.applyCursorSyncLines(srcEditor, [srcLine0]);
    if (srcEditor) {
      revealLinesGuarded(srcEditor, srcLine0);
    }
    for (const sibling of allPanes) {
      if (sibling !== pane) {
        const sibEditor = findVisibleEditor(sibling.asmUri.toString());
        const sibLines = mapSourceLineToAsmLines(sibling.lastResult, srcLine0);
        decorations.applyCursorSyncLines(sibEditor, sibLines);
      }
    }
    return;
  }

  const panes = panesBySourceUri.get(uriStr);
  if (!panes || panes.length === 0) {
    return;
  }
  let anyMapped = false;
  for (const pane of panes) {
    const asmEditor = findVisibleEditor(pane.asmUri.toString());
    const asmLines = mapSourceLineToAsmLines(pane.lastResult, pos.line);
    decorations.applyCursorSyncLines(asmEditor, asmLines);
    if (asmLines.length > 0) {
      anyMapped = true;
      if (asmEditor) {
        revealLinesGuarded(asmEditor, asmLines[0]);
      }
    }
  }
  decorations.applyCursorSyncLines(e.textEditor, anyMapped ? [pos.line] : []);
}

async function applyOutputLanguage(
  asmUri: vscode.Uri,
  compilerId?: string,
  target?: string,
  explicitLangId?: string,
): Promise<vscode.TextDocument | undefined> {
  const asmKey = asmUri.toString();
  const asmDoc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === asmKey);
  if (!asmDoc || asmDoc.isClosed) {
    return undefined;
  }
  const nextLang = explicitLangId ?? selectOutputLanguageId(compilerId, target);
  if (asmDoc.languageId === nextLang) {
    return asmDoc;
  }
  let switched: vscode.TextDocument | undefined;
  try {
    switched = await withLanguageSwitchGuard(asmKey, switchingLanguageUris, () =>
      Promise.resolve(vscode.languages.setTextDocumentLanguage(asmDoc, nextLang)),
    );
  } catch {
    // Document may have closed concurrently while switching grammar.
    switched = undefined;
  }
  if (!switchingLanguageUris.has(asmKey)) {
    const stillOpen = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === asmKey && !d.isClosed,
    );
    if (!stillOpen) {
      // A genuine close fired while switching was suppressed; clean up the pane now.
      closeAsmPane(asmKey);
      return undefined;
    }
    return switched ?? stillOpen;
  }
  return switched;
}

async function openPane(
  sourceEditor: vscode.TextEditor,
  compilerId: string,
  extraArgs: string[],
  column: vscode.ViewColumn,
): Promise<PaneState> {
  const paneId = `vscode_pane_${paneSeq++}`;
  const asmUri = buildAsmUri(sourceEditor.document.uri, paneId, compilerId);
  const asmKey = asmUri.toString();
  const pane: PaneState = {
    paneId,
    sourceUri: sourceEditor.document.uri,
    asmUri,
    compilerId,
    extraArgs,
    lastResult: null,
    lastError: null,
    isStale: false,
    gate: { latestSeq: 0, lastAppliedSeq: 0, lastAppliedTick: -1 },
  };
  panesByAsmUri.set(asmKey, pane);
  const key = sourceEditor.document.uri.toString();
  const list = panesBySourceUri.get(key) ?? [];
  list.push(pane);
  panesBySourceUri.set(key, list);

  contentProvider?.update(asmUri, `; Compiling with ${compilerId}...\n`);
  await vscode.workspace.openTextDocument(asmUri);
  const initialLang =
    compilerId === "auto"
      ? inferAutoOutputLanguageId(
          mapLanguageIdToFiletype(sourceEditor.document.languageId, sourceEditor.document.fileName),
        )
      : undefined;
  const styledDoc = await applyOutputLanguage(asmUri, compilerId, undefined, initialLang);
  if (!styledDoc || styledDoc.isClosed || panesByAsmUri.get(asmKey) !== pane) {
    closeAsmPane(asmKey);
    return pane;
  }
  await vscode.window.showTextDocument(styledDoc, {
    viewColumn: column,
    preserveFocus: true,
    preview: false,
  });
  persistOpenPanes();
  await compilePane(pane);
  if (!sourceEditor.document.isUntitled && sourceEditor.document.fileName) {
    void checkUntrustedConfigsForSource(sourceEditor.document.uri, sourceEditor.document.fileName);
  }
  return pane;
}

function clearGitSnapshot(pane: PaneState): void {
  pane.gitRef = undefined;
  pane.gitLabel = undefined;
  pane.gitLines = undefined;
}

async function fetchGitSnapshot(
  doc: vscode.TextDocument,
  compilerId: string,
  extraArgs: readonly string[],
  ref = "HEAD",
): Promise<GitSnapshotResult> {
  if (doc.isUntitled || !doc.fileName) {
    return { ok: false, error: "Save the file before comparing with Git HEAD." };
  }
  const cfg = vscode.workspace.getConfiguration("vice");
  const syntax = cfg.get<string>("syntax", "intel");
  const demangle = cfg.get<boolean>("demangle", true);
  const filetype = mapLanguageIdToFiletype(doc.languageId, doc.fileName);
  try {
    const raw = await getOrCreateRpc().request<unknown>("git_snapshot", {
      source_path: doc.fileName,
      ref,
      filetype,
      compiler_id: compilerId,
      extra_args: [...extraArgs],
      syntax,
      demangle,
    });
    return parseGitSnapshotResponse(raw);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function applyGitSnapshotToPane(pane: PaneState, ref: string, snap: GitSnapshotResult): void {
  const lines = snap.lines ?? [];
  pane.gitRef = snap.ref ?? ref;
  pane.gitLabel = sanitizeSingleLineLabel(snap.label, sanitizeSingleLineLabel(ref, "HEAD"));
  pane.gitLines = lines;
  pane.lastResult = null;
  pane.lastError = null;
  pane.isStale = false;
  const safeCompiler = sanitizeSingleLineLabel(pane.compilerId, "auto");
  const header = `; Git snapshot: ${pane.gitLabel} (${safeCompiler})`;
  const body = lines.length > 0 ? lines.join("\n") : "; (empty assembly output)";
  contentProvider?.update(pane.asmUri, `${header}\n${body}`);
}

async function refreshGitSnapshotPane(pane: PaneState, doc: vscode.TextDocument): Promise<void> {
  const asmKey = pane.asmUri.toString();
  const srcKey = pane.sourceUri.toString();
  const ref = pane.gitRef ?? "HEAD";
  const requestSeq = ++pane.gate.latestSeq;
  const snap = await fetchGitSnapshot(doc, pane.compilerId, pane.extraArgs, ref);
  if (
    panesByAsmUri.get(asmKey) !== pane ||
    requestSeq !== pane.gate.latestSeq ||
    pane.gitRef !== ref
  ) {
    return;
  }
  const panes = panesBySourceUri.get(srcKey) ?? [];
  if (!snap.ok) {
    const detail = snap.error ?? "git_snapshot failed";
    pane.lastError = detail;
    pane.isStale = Boolean(pane.gitLines);
    const asmEditor = findVisibleEditor(asmKey);
    if (!pane.gitLines) {
      contentProvider?.update(pane.asmUri, `; Git snapshot failed: ${detail}`);
      decorations?.applyStaleDim(asmEditor, false);
    } else {
      decorations?.applyStaleDim(asmEditor, true);
    }
    if (panes[0] === pane) {
      refreshStatusBarForPane(pane);
    }
    void vscode.window.showWarningMessage(`vice: Git snapshot failed: ${detail}`);
    return;
  }
  applyGitSnapshotToPane(pane, ref, snap);
  const appliedRef = pane.gitRef;
  decorations?.applyStaleDim(findVisibleEditor(asmKey), false);
  await applyOutputLanguage(pane.asmUri, pane.compilerId);
  if (
    panesByAsmUri.get(asmKey) !== pane ||
    requestSeq !== pane.gate.latestSeq ||
    pane.gitRef !== appliedRef
  ) {
    return;
  }
  const currentPanes = panesBySourceUri.get(srcKey) ?? [];
  if (currentPanes[0] === pane) {
    refreshStatusBarForPane(pane);
  }
  await refreshCompareDiff(pane.sourceUri);
}

async function fetchAvailableCompilers(): Promise<CompilerDescriptor[] | null> {
  try {
    const raw = await getOrCreateRpc().request<unknown>("list_compilers");
    return parseCompilerListResponse(raw);
  } catch (err) {
    void vscode.window.showWarningMessage(
      `vice: Unable to list compilers: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

function configUpdateTargetForKey(key: string): vscode.ConfigurationTarget {
  const inspected = vscode.workspace.getConfiguration("vice").inspect(key);
  if (inspected?.workspaceValue !== undefined) {
    return vscode.ConfigurationTarget.Workspace;
  }
  return vscode.ConfigurationTarget.Global;
}

function recompileActiveSourcePanes(): void {
  for (const panes of panesBySourceUri.values()) {
    for (const pane of panes) {
      if (!pane.gitRef) {
        void compilePane(pane);
      }
    }
  }
}

async function trustFilePath(filePath: string, silentSuccess = false): Promise<boolean> {
  try {
    await getOrCreateRpc().request("trust", { path: filePath });
    const key = normalizePathKey(filePath, process.platform);
    dismissedUntrustedPaths.delete(key);
    notifiedUntrustedPaths.delete(key);
    if (!silentSuccess) {
      void vscode.window.showInformationMessage(`vice: Trusted ${path.basename(filePath)}`);
    }
    return true;
  } catch (err) {
    void vscode.window.showErrorMessage(
      `vice: Trust failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}

async function openTrustFileDialog(): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: "Trust with vice",
    filters: { "vice / compile DB": ["toml", "json"] },
  });
  if (!picked || picked.length === 0) {
    return;
  }
  const ok = await trustFilePath(picked[0].fsPath);
  if (ok) {
    recompileActiveSourcePanes();
  }
}

async function checkUntrustedConfigsForSource(
  sourceUri: vscode.Uri,
  sourcePath: string,
): Promise<void> {
  const sourceKey = normalizePathKey(sourcePath, process.platform);
  if (checkedUntrustedSources.has(sourceKey) || inFlightUntrustedSources.has(sourceKey)) {
    return;
  }
  inFlightUntrustedSources.add(sourceKey);
  let raw: unknown;
  try {
    raw = await getOrCreateRpc().request<unknown>("discover_untrusted", { path: sourcePath });
    checkedUntrustedSources.add(sourceKey);
  } catch {
    return;
  } finally {
    inFlightUntrustedSources.delete(sourceKey);
  }
  const discovery = parseUntrustedDiscoveryResponse(raw);
  const freshUntrusted = discovery.untrusted.filter((p) => {
    const key = normalizePathKey(p, process.platform);
    return !dismissedUntrustedPaths.has(key) && !notifiedUntrustedPaths.has(key);
  });
  if (freshUntrusted.length === 0) {
    return;
  }
  for (const p of freshUntrusted) {
    notifiedUntrustedPaths.add(normalizePathKey(p, process.platform));
  }
  const baseDir =
    vscode.workspace.getWorkspaceFolder(sourceUri)?.uri.fsPath ?? path.dirname(sourcePath);
  const plan = buildUntrustedBannerPlan(freshUntrusted, baseDir, process.platform);
  const ignoreBtn = "Ignore";

  if (plan.requiresReview) {
    void vscode.window
      .showWarningMessage(plan.message, plan.primaryAction, ignoreBtn)
      .then((choice) => {
        if (choice === plan.primaryAction) {
          void vscode.commands.executeCommand("vice.trustConfig");
        } else {
          for (const p of freshUntrusted) {
            dismissedUntrustedPaths.add(normalizePathKey(p, process.platform));
          }
        }
      });
    return;
  }

  const pickBtn = "Pick Different Build";
  void vscode.window
    .showWarningMessage(plan.message, plan.primaryAction, pickBtn, ignoreBtn)
    .then(async (choice) => {
      if (choice === plan.primaryAction) {
        let trustedCount = 0;
        for (const filePath of freshUntrusted) {
          if (await trustFilePath(filePath, true)) {
            trustedCount += 1;
          }
        }
        if (trustedCount > 0) {
          void vscode.window.showInformationMessage(
            `vice: Trusted ${trustedCount} project config file${trustedCount === 1 ? "" : "s"}.`,
          );
          recompileActiveSourcePanes();
        }
      } else if (choice === pickBtn) {
        void vscode.commands.executeCommand("vice.trustConfig");
      } else {
        for (const p of freshUntrusted) {
          dismissedUntrustedPaths.add(normalizePathKey(p, process.platform));
        }
      }
    });
}

function getFlagHistory(): string[] {
  return parseFlagHistory(extensionContext?.globalState.get(FLAG_HISTORY_STORAGE_KEY));
}

async function saveFlagHistoryEntry(rawFlags: string): Promise<void> {
  if (!extensionContext) {
    return;
  }
  const next = pushFlagHistory(getFlagHistory(), rawFlags);
  await extensionContext.globalState.update(FLAG_HISTORY_STORAGE_KEY, next);
}

async function promptAndSetFlags(panes: readonly PaneState[]): Promise<void> {
  if (panes.length === 0) {
    return;
  }
  const current = formatFlagsForInput(panes[0].extraArgs);
  const history = getFlagHistory();
  let rawFlags: string | undefined;

  if (history.length > 0) {
    type FlagPick = vscode.QuickPickItem & { action: "custom" | "clear" | "history"; value?: string };
    const picks: FlagPick[] = [
      {
        action: "custom",
        label: "$(edit) Custom flags…",
        description: current || "(none)",
      },
    ];
    if (current) {
      picks.push({
        action: "clear",
        label: "$(close) Clear all flags",
        description: "Reset extra compiler flags to empty",
      });
    }
    picks.push({
      action: "custom",
      kind: vscode.QuickPickItemKind.Separator,
      label: "Recent Flag Sets",
    });
    for (const entry of history) {
      picks.push({
        action: "history",
        label: entry,
        description: entry === current ? "current" : undefined,
        value: entry,
      });
    }
    const picked = await vscode.window.showQuickPick(picks, {
      title: "vice: Set Compiler Flags",
      placeHolder: "Pick a recent flag set or enter custom flags",
    });
    if (!picked) {
      return;
    }
    if (picked.action === "clear") {
      rawFlags = "";
    } else if (picked.action === "history") {
      rawFlags = picked.value ?? "";
    } else {
      rawFlags = await vscode.window.showInputBox({
        prompt: "Compiler flags (space-separated, e.g. -O3 -march=native)",
        value: current,
      });
    }
  } else {
    rawFlags = await vscode.window.showInputBox({
      prompt: "Compiler flags (space-separated, e.g. -O3 -march=native)",
      value: current,
    });
  }

  if (rawFlags === undefined) {
    return;
  }
  const livePanes = panes.filter((pane) => panesByAsmUri.get(pane.asmUri.toString()) === pane);
  if (livePanes.length === 0) {
    return;
  }
  const nextArgs = splitCompilerFlags(rawFlags);
  if (rawFlags.trim()) {
    await saveFlagHistoryEntry(rawFlags);
  }
  for (const pane of livePanes) {
    if (panesByAsmUri.get(pane.asmUri.toString()) !== pane) {
      continue;
    }
    clearGitSnapshot(pane);
    pane.extraArgs = [...nextArgs];
    persistOpenPanes();
    await compilePane(pane);
  }
}

async function pickCompilerQuickPick(
  title: string,
  filetype: string,
  currentCompilerId?: string,
): Promise<CompilerDescriptor | null> {
  const compilers = await fetchAvailableCompilers();
  if (!compilers) {
    return null;
  }
  const { matching, otherAvailable, unavailable } = sortCompilersForPicker(compilers, filetype);
  type CompPick = vscode.QuickPickItem & { compiler?: CompilerDescriptor };
  const items: CompPick[] = [];
  const toPick = (c: CompilerDescriptor): CompPick => {
    const isCurrent =
      currentCompilerId !== undefined &&
      c.id.toLowerCase() === currentCompilerId.trim().toLowerCase();
    const tags: string[] = [];
    if (isCurrent) {
      tags.push("current");
    }
    if (!c.available) {
      tags.push("not installed");
    }
    return {
      label: `${c.available ? (isCurrent ? "$(check)" : "$(chip)") : "$(circle-slash)"} ${c.name}`,
      description: tags.length > 0 ? `${c.id} (${tags.join(", ")})` : c.id,
      detail: c.target || c.version || undefined,
      compiler: c,
    };
  };

  if (matching.length > 0) {
    items.push({ kind: vscode.QuickPickItemKind.Separator, label: `Matching ${filetype} (Available)` });
    items.push(...matching.map(toPick));
  }
  if (otherAvailable.length > 0) {
    items.push({ kind: vscode.QuickPickItemKind.Separator, label: "Other Available Compilers" });
    items.push(...otherAvailable.map(toPick));
  }
  if (unavailable.length > 0) {
    items.push({ kind: vscode.QuickPickItemKind.Separator, label: "Not Installed" });
    items.push(...unavailable.map(toPick));
  }
  if (items.length === 0) {
    void vscode.window.showWarningMessage("vice: No compiler adapters were returned.");
    return null;
  }

  const picked = await vscode.window.showQuickPick(items, {
    title,
    placeHolder: "Select a compiler adapter",
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!picked?.compiler) {
    return null;
  }
  if (!picked.compiler.available) {
    notifyMissingCompiler(picked.compiler.id, filetype);
    return null;
  }
  return picked.compiler;
}

async function applyCompareSides(
  editor: vscode.TextEditor,
  left: { compiler: string; args: string[] },
  right: { compiler: string; args: string[] },
): Promise<void> {
  const srcKey = editor.document.uri.toString();
  const existing = panesBySourceUri.get(srcKey) ?? [];
  const plan = planComparePaneReuse(existing.length);

  const cols = resolveCompareViewColumns(editor.viewColumn);
  if (plan === "reuse_both") {
    const [pLeft, pRight] = existing;
    clearGitSnapshot(pLeft);
    clearGitSnapshot(pRight);
    pLeft.compilerId = left.compiler;
    pLeft.extraArgs = [...left.args];
    pRight.compilerId = right.compiler;
    pRight.extraArgs = [...right.args];
    persistOpenPanes();
    await Promise.all([compilePane(pLeft), compilePane(pRight)]);
    return;
  }
  if (plan === "reuse_left_open_right") {
    const pLeft = existing[0];
    clearGitSnapshot(pLeft);
    pLeft.compilerId = left.compiler;
    pLeft.extraArgs = [...left.args];
    persistOpenPanes();
    const leftEditor = findVisibleEditor(pLeft.asmUri.toString());
    const rightCol = leftEditor?.viewColumn
      ? resolveCompareViewColumns(leftEditor.viewColumn).mirror
      : cols.right;
    await Promise.all([
      compilePane(pLeft),
      openPane(editor, right.compiler, [...right.args], rightCol),
    ]);
    return;
  }
  await openPane(editor, left.compiler, [...left.args], cols.left);
  await openPane(editor, right.compiler, [...right.args], cols.right);
}

async function rewriteArgsForLevel(
  compilerId: string,
  baseArgs: readonly string[],
  level: string,
): Promise<{ ok: boolean; args: string[]; supported: boolean }> {
  const raw = await getOrCreateRpc().request<RewriteOptLevelResult>("rewrite_opt_level", {
    compiler_id: compilerId,
    args: [...baseArgs],
    level,
  });
  if (!raw || !raw.ok || !Array.isArray(raw.args)) {
    throw new Error(`Invalid response from rewrite_opt_level for ${compilerId}.`);
  }
  return { ok: true, args: raw.args, supported: raw.supported !== false };
}

function resolveActionHubTargetPane(): PaneState | undefined {
  const active = vscode.window.activeTextEditor;
  if (active) {
    if (active.document.uri.scheme === VICE_SCHEME) {
      return panesByAsmUri.get(active.document.uri.toString());
    }
    const panes = panesBySourceUri.get(active.document.uri.toString());
    if (panes && panes.length > 0) {
      return panes[0];
    }
  }
  if (panesBySourceUri.size === 1) {
    const only = panesBySourceUri.values().next().value;
    if (only && only.length > 0) {
      return only[0];
    }
  }
  return undefined;
}

async function openActionHub(): Promise<void> {
  const targetPane = resolveActionHubTargetPane();
  if (!targetPane) {
    void vscode.commands.executeCommand("vice.open");
    return;
  }
  const cfg = vscode.workspace.getConfiguration("vice");
  const syntax = cfg.get<string>("syntax", "intel");
  const demangle = cfg.get<boolean>("demangle", true);
  const showMetrics = codeLensProvider?.isEnabled() ?? cfg.get<boolean>("showMetrics", false);
  const effectiveCompilerId = targetPane.lastResult?.compiler?.id ?? targetPane.compilerId;
  const srcDoc = vscode.workspace.textDocuments.find(
    (d) => d.uri.toString() === targetPane.sourceUri.toString(),
  );
  const filetype = srcDoc ? mapLanguageIdToFiletype(srcDoc.languageId, srcDoc.fileName) : "";

  const canSelectBuildDb = Boolean(srcDoc && srcDoc.uri.scheme === "file" && !srcDoc.isUntitled && srcDoc.fileName);
  const rawItems = buildActionHubItems({
    compilerId: effectiveCompilerId,
    compilerTarget: targetPane.lastResult?.compiler?.target,
    extraArgs: targetPane.extraArgs,
    syntax,
    demangle,
    showMetrics,
    remarksMode,
    showSourceHeat,
    dimDeadLines,
    compileDbPath: targetPane.compileDbPath,
    canSelectBuildDb,
    hasError: Boolean(targetPane.lastError),
  });

  type HubPick = vscode.QuickPickItem & { actionId?: ActionHubActionId; level?: string };
  const picks: HubPick[] = rawItems.map((item) => {
    if (item.kind === "separator") {
      return { kind: vscode.QuickPickItemKind.Separator, label: item.label };
    }
    return {
      label: item.label,
      description: item.description,
      detail: item.detail,
      actionId: item.id,
      level: item.level,
    };
  });

  const fileLabel = srcDoc ? path.basename(srcDoc.fileName || "untitled") : "buffer";
  const picked = await vscode.window.showQuickPick(picks, {
    title: `vice Action Hub — ${fileLabel}`,
    placeHolder: `Configure ${effectiveCompilerId}, optimization level, flags, or overlays`,
  });
  if (!picked?.actionId) {
    return;
  }

  switch (picked.actionId) {
    case "optLevel": {
      if (!picked.level) {
        return;
      }
      try {
        const rewrite = await rewriteArgsForLevel(
          effectiveCompilerId,
          targetPane.extraArgs,
          picked.level,
        );
        if (panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane) {
          return;
        }
        if (!rewrite.supported) {
          void vscode.window.showInformationMessage(
            `vice: ${effectiveCompilerId} does not support optimization-level flags.`,
          );
          return;
        }
        clearGitSnapshot(targetPane);
        targetPane.extraArgs = rewrite.args;
        persistOpenPanes();
        await compilePane(targetPane);
      } catch (err) {
        void vscode.window.showWarningMessage(
          `vice: Unable to rewrite optimization level: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return;
    }
    case "switchCompiler": {
      const selected = await pickCompilerQuickPick(
        `vice: Switch Compiler — ${fileLabel}`,
        filetype,
        effectiveCompilerId,
      );
      if (!selected || panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane) {
        return;
      }
      clearGitSnapshot(targetPane);
      targetPane.compilerId = selected.id;
      persistOpenPanes();
      await compilePane(targetPane);
      return;
    }
    case "editFlags":
      await promptAndSetFlags([targetPane]);
      return;
    case "selectBuildDb": {
      if (panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane) {
        return;
      }
      if (!srcDoc || srcDoc.isUntitled || !srcDoc.fileName) {
        void vscode.window.showWarningMessage("vice: Save the file before selecting a build DB.");
        return;
      }
      const wsRoot = vscode.workspace.getWorkspaceFolder(srcDoc.uri)?.uri.fsPath;
      const reqParams: Record<string, unknown> = { source_path: srcDoc.fileName };
      if (wsRoot) {
        reqParams.workspace_root = wsRoot;
      }
      let dbs;
      try {
        const raw = await getOrCreateRpc().request<unknown>("list_compile_dbs", reqParams);
        dbs = parseListCompileDbsResponse(raw);
      } catch (err) {
        void vscode.window.showWarningMessage(
          `vice: Unable to list compile_commands.json databases: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      if (panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane) {
        return;
      }
      const dbErrorByPath = new Map<string, string>();
      for (const db of dbs) {
        if (db.error.trim()) {
          dbErrorByPath.set(db.path, db.error.trim());
        }
      }
      const dbPicks = buildCompileDbQuickPickItems(dbs, targetPane.compileDbPath).map((item) => ({
        label: item.label,
        description: item.description,
        detail: item.detail,
        entryKind: item.kind,
        dbPath: item.dbPath,
        trusted: item.trusted,
        error: item.dbPath ? (dbErrorByPath.get(item.dbPath) ?? "") : "",
      }));
      const dbChosen = await vscode.window.showQuickPick(dbPicks, {
        title: `vice: Select Build DB — ${fileLabel}`,
        placeHolder: "Choose a compile_commands.json database or Auto (default)",
        matchOnDescription: true,
        matchOnDetail: true,
      });
      if (!dbChosen || panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane) {
        return;
      }
      if (dbChosen.entryKind === "auto" || dbChosen.dbPath === null) {
        targetPane.compileDbPath = null;
        clearGitSnapshot(targetPane);
        await compilePane(targetPane);
        return;
      }
      if (!dbChosen.trusted) {
        if (dbChosen.error) {
          void vscode.window.showWarningMessage(
            `vice: Cannot trust '${dbChosen.dbPath}' (error: ${dbChosen.error}).`,
          );
          return;
        }
        const confirm = await vscode.window.showWarningMessage(
          `Trust and use '${dbChosen.dbPath}'? Only trust compile_commands.json files from projects you control.`,
          { modal: true },
          "Trust & Use",
          "Cancel",
        );
        if (
          confirm !== "Trust & Use" ||
          panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane
        ) {
          return;
        }
        const trustedOk = await trustFilePath(dbChosen.dbPath);
        if (!trustedOk || panesByAsmUri.get(targetPane.asmUri.toString()) !== targetPane) {
          return;
        }
      }
      targetPane.compileDbPath = dbChosen.dbPath;
      clearGitSnapshot(targetPane);
      await compilePane(targetPane);
      return;
    }
    case "toggleSyntax": {
      const next = syntax === "att" ? "intel" : "att";
      await cfg.update("syntax", next, configUpdateTargetForKey("syntax"));
      return;
    }
    case "toggleDemangle":
      await cfg.update("demangle", !demangle, configUpdateTargetForKey("demangle"));
      return;
    case "toggleMetrics":
      await vscode.commands.executeCommand("vice.toggleMetrics");
      return;
    case "toggleRemarks":
      await vscode.commands.executeCommand("vice.toggleRemarks");
      return;
    case "toggleSourceHeat":
      await vscode.commands.executeCommand("vice.toggleSourceHeat");
      return;
    case "toggleDimDeadLines":
      await cfg.update("dimDeadLines", !dimDeadLines, configUpdateTargetForKey("dimDeadLines"));
      return;
    case "compare":
      await vscode.commands.executeCommand("vice.compare");
      return;
    case "trustConfig":
      await vscode.commands.executeCommand("vice.trustConfig");
      return;
    case "showOutput":
      await vscode.commands.executeCommand(SHOW_OUTPUT_COMMAND);
      return;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  extensionContext = context;
  extensionPath = context.extensionPath;
  outputChannel = vscode.window.createOutputChannel("vice");
  decorations = new ViceDecorationManager();
  contentProvider = new ViceContentProvider();
  codeLensProvider = new ViceCodeLensProvider();
  diagCollection = vscode.languages.createDiagnosticCollection("vice");
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "vice.open";
  statusBar.tooltip = "vice: Open Compiler Output";

  remarksMode = configuredRemarksMode("remarks", "off");
  showSourceHeat = vscode.workspace.getConfiguration("vice").get<boolean>("showSourceHeat", false);
  dimDeadLines = vscode.workspace.getConfiguration("vice").get<boolean>("dimDeadLines", false);
  activeWorkspaceTrusted = vscode.workspace.isTrusted;
  activeGlobalPythonPath = resolveGlobalPythonPath(
    vscode.workspace.getConfiguration("vice").inspect<string>("pythonPath"),
    activeWorkspaceTrusted,
  );
  const showMetrics = vscode.workspace.getConfiguration("vice").get<boolean>("showMetrics", false);
  codeLensProvider.setEnabled(showMetrics);

  const hoverProvider = new ViceHoverProvider(
    () => getOrCreateRpc(),
    (uri) => {
      const pane = panesByAsmUri.get(uri.toString());
      if (!pane) {
        return undefined;
      }
      return {
        compilerId: pane.lastResult?.compiler?.id ?? pane.compilerId,
        target: pane.lastResult?.compiler?.target,
      };
    },
  );

  const sourceHoverProvider = new ViceSourceHoverProvider((sourceUri) => {
    const srcKey = sourceUri.toString();
    const pane = panesBySourceUri.get(srcKey)?.[0];
    if (!pane?.lastResult?.ok) {
      return undefined;
    }
    const costEntry = lastSourceCostByUri.get(srcKey);
    const symEntry = paneSymbolsBySourceUri.get(srcKey);
    return {
      asmUriStr: pane.asmUri.toString(),
      result: pane.lastResult,
      isStale: pane.isStale,
      costReport:
        costEntry && costEntry.paneId === pane.paneId && costEntry.result === pane.lastResult
          ? costEntry.report
          : undefined,
      symbols:
        symEntry && symEntry.paneId === pane.paneId && symEntry.result === pane.lastResult
          ? symEntry.symbols
          : undefined,
    };
  });

  const getAsmSymbols = (asmUri: vscode.Uri): PaneSymbolsResult | undefined => {
    const pane = panesByAsmUri.get(asmUri.toString());
    if (!pane || !pane.lastResult?.ok) {
      return undefined;
    }
    const srcKey = pane.sourceUri.toString();
    const entry = paneSymbolsBySourceUri.get(srcKey);
    if (!entry || entry.paneId !== pane.paneId || entry.result !== pane.lastResult) {
      return undefined;
    }
    return entry.symbols;
  };
  const definitionProvider = new ViceDefinitionProvider(getAsmSymbols);
  const referenceProvider = new ViceReferenceProvider(getAsmSymbols);
  const documentSymbolProvider = new ViceDocumentSymbolProvider(getAsmSymbols);
  const documentHighlightProvider = new ViceDocumentHighlightProvider(getAsmSymbols);
  const foldingRangeProvider = new ViceFoldingRangeProvider(getAsmSymbols);

  context.subscriptions.push(
    outputChannel,
    decorations,
    contentProvider,
    codeLensProvider,
    diagCollection,
    statusBar,
    vscode.workspace.registerTextDocumentContentProvider(VICE_SCHEME, contentProvider),
    vscode.languages.registerHoverProvider({ scheme: VICE_SCHEME }, hoverProvider),
    vscode.languages.registerDefinitionProvider({ scheme: VICE_SCHEME }, definitionProvider),
    vscode.languages.registerReferenceProvider({ scheme: VICE_SCHEME }, referenceProvider),
    vscode.languages.registerDocumentSymbolProvider({ scheme: VICE_SCHEME }, documentSymbolProvider),
    vscode.languages.registerDocumentHighlightProvider(
      { scheme: VICE_SCHEME },
      documentHighlightProvider,
    ),
    vscode.languages.registerFoldingRangeProvider({ scheme: VICE_SCHEME }, foldingRangeProvider),
    vscode.languages.registerHoverProvider(
      [{ scheme: "file" }, { scheme: "untitled" }],
      sourceHoverProvider,
    ),
    vscode.languages.registerCodeLensProvider(
      [{ scheme: "file" }, { scheme: "untitled" }],
      codeLensProvider,
    ),
    vscode.workspace.onDidChangeTextDocument((e) => scheduleCompile(e.document.uri)),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (!tryConsumeUntitledHandoff(doc)) {
        const existing = panesBySourceUri.get(doc.uri.toString());
        if (existing) {
          for (const pane of existing) {
            if (
              !pane.gitRef &&
              !pane.lastResult &&
              (!pane.lastError || pane.lastError === "Source file unavailable")
            ) {
              void compilePane(pane);
            }
          }
        }
      }
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      tryConsumeUntitledHandoff(doc);
    }),
    vscode.workspace.onDidRenameFiles((e) => handleRenamedFiles(e)),
    vscode.workspace.onDidCloseTextDocument((doc) => handleDocumentClosed(doc)),
    vscode.window.onDidChangeVisibleTextEditors(() => reapplyVisibleDecorations()),
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      const nextTrusted = vscode.workspace.isTrusted;
      const nextPython = resolveGlobalPythonPath(
        vscode.workspace.getConfiguration("vice").inspect<string>("pythonPath"),
        nextTrusted,
      );
      if (nextTrusted !== activeWorkspaceTrusted || nextPython !== activeGlobalPythonPath) {
        activeWorkspaceTrusted = nextTrusted;
        activeGlobalPythonPath = nextPython;
        void restartRpcClient();
      }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      const cfg = vscode.workspace.getConfiguration("vice");
      if (e.affectsConfiguration("vice.pythonPath")) {
        const nextPython = resolveGlobalPythonPath(
          cfg.inspect<string>("pythonPath"),
          vscode.workspace.isTrusted,
        );
        if (nextPython !== activeGlobalPythonPath) {
          activeGlobalPythonPath = nextPython;
          void restartRpcClient();
        }
      }
      if (e.affectsConfiguration("vice.syntax") || e.affectsConfiguration("vice.demangle")) {
        for (const panes of panesBySourceUri.values()) {
          for (const pane of panes) {
            void compilePane(pane);
          }
        }
      }
      if (e.affectsConfiguration("vice.showMetrics")) {
        codeLensProvider?.setEnabled(cfg.get<boolean>("showMetrics", false));
      }
      if (e.affectsConfiguration("vice.remarks")) {
        void applyRemarksMode(configuredRemarksMode("remarks", "off"));
      }
      if (e.affectsConfiguration("vice.showSourceHeat")) {
        showSourceHeat = cfg.get<boolean>("showSourceHeat", false);
        for (const [key] of panesBySourceUri) {
          void refreshSourceHeat(vscode.Uri.parse(key), true);
        }
      }
      if (e.affectsConfiguration("vice.dimDeadLines")) {
        dimDeadLines = cfg.get<boolean>("dimDeadLines", false);
        for (const [key] of panesBySourceUri) {
          void refreshSourceHeat(vscode.Uri.parse(key), true);
        }
      }
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => handleCursorSelection(e)),
    vscode.commands.registerCommand("vice.open", async (targetUri?: unknown) => {
      let editor: vscode.TextEditor | undefined;
      let targetColumn = vscode.ViewColumn.Beside;
      if (targetUri instanceof vscode.Uri) {
        const kind = classifyOpenTargetUri(targetUri.scheme);
        if (kind === "reject") {
          void vscode.window.showWarningMessage(
            `vice: Unsupported URI scheme '${targetUri.scheme}:' for Vice: Open.`,
          );
          return;
        }
        const existing = findVisibleEditor(targetUri.toString());
        if (existing) {
          editor = existing;
        } else if (kind === "untitled") {
          const openDoc = vscode.workspace.textDocuments.find(
            (d) => d.uri.toString() === targetUri.toString() && !d.isClosed,
          );
          if (!openDoc) {
            void vscode.window.showWarningMessage("vice: Open a source file before running Vice: Open.");
            return;
          }
          try {
            editor = await vscode.window.showTextDocument(openDoc, {
              viewColumn: vscode.ViewColumn.Active,
              preview: false,
            });
          } catch (err) {
            void vscode.window.showWarningMessage(
              `vice: Unable to open document: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
        } else {
          try {
            const doc = await vscode.workspace.openTextDocument(targetUri);
            editor = await vscode.window.showTextDocument(doc, {
              viewColumn: vscode.ViewColumn.Active,
              preview: false,
            });
          } catch (err) {
            void vscode.window.showWarningMessage(
              `vice: Unable to open file: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
        }
      } else {
        editor = vscode.window.activeTextEditor;
      }
      if (!editor || editor.document.uri.scheme === VICE_SCHEME) {
        void vscode.window.showWarningMessage("vice: Open a source file before running Vice: Open.");
        return;
      }
      targetColumn = resolveCompareViewColumns(editor.viewColumn).mirror;
      shownEngineMissingKey = null;
      const defaultCompiler = vscode.workspace
        .getConfiguration("vice")
        .get<string>("defaultCompiler", "auto");
      await openPane(editor, defaultCompiler, [], targetColumn);
    }),
    vscode.commands.registerCommand(ACTION_HUB_COMMAND, async () => {
      await openActionHub();
    }),
    vscode.commands.registerCommand("vice.compare", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.uri.scheme === VICE_SCHEME) {
        void vscode.window.showWarningMessage("vice: Open a source file first.");
        return;
      }
      const doc = editor.document;
      const srcKey = doc.uri.toString();
      const myCompareSeq = nextCompareSeq++;
      compareSeqBySourceUri.set(srcKey, myCompareSeq);
      const isCurrentCompare = () =>
        !doc.isClosed && compareSeqBySourceUri.get(srcKey) === myCompareSeq;

      const isSavedFile = !doc.isUntitled && Boolean(doc.fileName);
      const filetype = mapLanguageIdToFiletype(doc.languageId, doc.fileName);

      const compilers = await fetchAvailableCompilers();
      if (!isCurrentCompare()) {
        return;
      }
      const existingBeforePick = panesBySourceUri.get(srcKey) ?? [];
      const primaryBeforePick = existingBeforePick[0];
      const primaryCompilerBeforePick =
        primaryBeforePick?.lastResult?.compiler?.id ??
        primaryBeforePick?.compilerId ??
        vscode.workspace.getConfiguration("vice").get<string>("defaultCompiler", "auto");
      const primaryExtraArgsBeforePick = primaryBeforePick?.extraArgs ?? [];

      const availableSet = compilers
        ? new Set(compilers.filter((c) => c.available).map((c) => c.id.toLowerCase()))
        : undefined;
      const presets = buildComparePresets({
        compilerId: primaryCompilerBeforePick,
        isSavedFile,
        filetype,
        hasExtraArgs: primaryExtraArgsBeforePick.length > 0,
        availableCompilers: availableSet,
      });

      const picked = await vscode.window.showQuickPick(
        presets.map((p) => ({
          label: p.label,
          description: p.description,
          detail: p.detail,
          presetId: p.id,
        })),
        {
          title: "vice: Compare Two Compilers / Flags",
          placeHolder: "Choose a comparison preset or custom compare",
        },
      );
      if (!picked || !isCurrentCompare()) {
        return;
      }

      // Re-read pane state after awaiting compiler discovery and QuickPick.
      const existing = panesBySourceUri.get(srcKey) ?? [];
      const primary = existing[0];
      const primaryCompilerId =
        primary?.lastResult?.compiler?.id ??
        primary?.compilerId ??
        vscode.workspace.getConfiguration("vice").get<string>("defaultCompiler", "auto");
      const primaryExtraArgs = primary?.extraArgs ?? [];

      if (picked.presetId === "preset:o0-o3" || picked.presetId === "preset:o0-o2") {
        const rightLevel = picked.presetId === "preset:o0-o3" ? "3" : "2";
        try {
          const [leftRewrite, rightRewrite] = await Promise.all([
            rewriteArgsForLevel(primaryCompilerId, primaryExtraArgs, "0"),
            rewriteArgsForLevel(primaryCompilerId, primaryExtraArgs, rightLevel),
          ]);
          if (!isCurrentCompare()) {
            return;
          }
          if (!leftRewrite.supported || !rightRewrite.supported) {
            void vscode.window.showInformationMessage(
              `vice: ${primaryCompilerId} does not support optimization-level flags.`,
            );
            return;
          }
          await applyCompareSides(
            editor,
            { compiler: primaryCompilerId, args: leftRewrite.args },
            { compiler: primaryCompilerId, args: rightRewrite.args },
          );
        } catch (err) {
          void vscode.window.showWarningMessage(
            `vice: Unable to rewrite optimization level: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        return;
      }

      if (picked.presetId === "preset:clang-gcc") {
        if (availableSet && (!availableSet.has("clang") || !availableSet.has("gcc"))) {
          const missing = ["clang", "gcc"].filter((id) => !availableSet.has(id));
          void vscode.window.showWarningMessage(
            `vice: Cannot compare clang vs gcc (${missing.join(", ")} not installed).`,
          );
          return;
        }
        await applyCompareSides(
          editor,
          { compiler: "clang", args: [...primaryExtraArgs] },
          { compiler: "gcc", args: [...primaryExtraArgs] },
        );
        return;
      }

      if (picked.presetId === "preset:git-head") {
        if (!isSavedFile) {
          void vscode.window.showWarningMessage("vice: Save the file before comparing with Git HEAD.");
          return;
        }
        let primaryPane = existing[0];
        if (!primaryPane) {
          primaryPane = await openPane(
            editor,
            primaryCompilerId,
            [...primaryExtraArgs],
            resolveCompareViewColumns(editor.viewColumn).left,
          );
          if (!isCurrentCompare()) {
            return;
          }
        }
        if (panesByAsmUri.get(primaryPane.asmUri.toString()) !== primaryPane) {
          return;
        }
        const snapCompiler = primaryPane.lastResult?.compiler?.id ?? primaryPane.compilerId;
        const snapArgs = [...primaryPane.extraArgs];
        const snap = await fetchGitSnapshot(doc, snapCompiler, snapArgs, "HEAD");
        if (
          !isCurrentCompare() ||
          panesByAsmUri.get(primaryPane.asmUri.toString()) !== primaryPane
        ) {
          return;
        }
        if (!snap.ok) {
          const stderrFirst = snap.raw_stderr?.split(/\r?\n/)[0]?.trim();
          const detail = stderrFirst ? `${snap.error ?? "failed"} (${stderrFirst})` : (snap.error ?? "failed");
          void vscode.window.showWarningMessage(`vice: Git HEAD snapshot unavailable: ${detail}`);
          return;
        }
        const currentPanes = panesBySourceUri.get(srcKey) ?? [];
        if (currentPanes[0] !== primaryPane) {
          return;
        }
        let snapPane: PaneState;
        if (currentPanes.length >= 2) {
          snapPane = currentPanes[1];
          cancelPaneRpc(snapPane.paneId);
          snapPane.gate.latestSeq += 1;
          decorations?.clearEditor(findVisibleEditor(snapPane.asmUri.toString()));
          snapPane.compilerId = snapCompiler;
          snapPane.extraArgs = snapArgs;
          applyGitSnapshotToPane(snapPane, "HEAD", snap);
          await applyOutputLanguage(snapPane.asmUri, snapCompiler);
          if (
            !isCurrentCompare() ||
            panesByAsmUri.get(snapPane.asmUri.toString()) !== snapPane
          ) {
            return;
          }
          await refreshCompareDiff(doc.uri);
          refreshStatusBarForPane(primaryPane);
          return;
        }
        const leftEditor = findVisibleEditor(primaryPane.asmUri.toString());
        const rightCol = leftEditor?.viewColumn
          ? resolveCompareViewColumns(leftEditor.viewColumn).mirror
          : resolveCompareViewColumns(editor.viewColumn).right;
        const paneId = `vscode_pane_${paneSeq++}`;
        const asmUri = buildAsmUri(doc.uri, paneId, `${snapCompiler}.HEAD`);
        const asmKey = asmUri.toString();
        snapPane = {
          paneId,
          sourceUri: doc.uri,
          asmUri,
          compilerId: snapCompiler,
          extraArgs: snapArgs,
          lastResult: null,
          lastError: null,
          isStale: false,
          gate: { latestSeq: 0, lastAppliedSeq: 0, lastAppliedTick: -1 },
        };
        panesByAsmUri.set(asmKey, snapPane);
        currentPanes.push(snapPane);
        panesBySourceUri.set(srcKey, currentPanes);
        applyGitSnapshotToPane(snapPane, "HEAD", snap);
        await vscode.workspace.openTextDocument(asmUri);
        if (!isCurrentCompare() || panesByAsmUri.get(asmKey) !== snapPane) {
          if (panesByAsmUri.get(asmKey) === snapPane) {
            closeAsmPane(asmKey);
          }
          return;
        }
        const styledDoc = await applyOutputLanguage(asmUri, snapCompiler);
        if (
          !isCurrentCompare() ||
          panesByAsmUri.get(asmKey) !== snapPane ||
          !styledDoc ||
          styledDoc.isClosed
        ) {
          if (panesByAsmUri.get(asmKey) === snapPane) {
            closeAsmPane(asmKey);
          }
          return;
        }
        await vscode.window.showTextDocument(styledDoc, {
          viewColumn: rightCol,
          preserveFocus: true,
          preview: false,
        });
        if (!isCurrentCompare() || panesByAsmUri.get(asmKey) !== snapPane) {
          if (panesByAsmUri.get(asmKey) === snapPane) {
            closeAsmPane(asmKey);
            closeTabsForUris(new Set([asmKey]));
          }
          return;
        }
        await refreshCompareDiff(doc.uri);
        refreshStatusBarForPane(primaryPane);
        return;
      }

      if (picked.presetId === "custom-2step") {
        const leftComp = await pickCompilerQuickPick("vice: Compare — Step 1: Left Compiler", filetype);
        if (!leftComp || !isCurrentCompare()) {
          return;
        }
        const rightComp = await pickCompilerQuickPick("vice: Compare — Step 2: Right Compiler", filetype);
        if (!rightComp || !isCurrentCompare()) {
          return;
        }
        await applyCompareSides(
          editor,
          { compiler: leftComp.id, args: [] },
          { compiler: rightComp.id, args: [] },
        );
        return;
      }

      const spec = await vscode.window.showInputBox({
        prompt: "Compare two compilers/flags (e.g. `clang -O2 vs gcc -O3` or `-O0 vs -O3`)",
        value: "-O0 vs -O2",
      });
      if (!spec || !isCurrentCompare()) {
        return;
      }
      const parsed = parseCompareSpec(spec);
      if (!parsed.ok) {
        void vscode.window.showWarningMessage(`vice: ${parsed.error}`);
        return;
      }
      await applyCompareSides(editor, parsed.left, parsed.right);
    }),
    vscode.commands.registerCommand("vice.setFlags", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const panes =
        editor.document.uri.scheme === VICE_SCHEME
          ? [panesByAsmUri.get(editor.document.uri.toString())].filter(
              (p): p is PaneState => p !== undefined,
            )
          : panesBySourceUri.get(editor.document.uri.toString()) ?? [];
      if (panes.length === 0) {
        void vscode.window.showWarningMessage("vice: No active compiler pane.");
        return;
      }
      await promptAndSetFlags(panes);
    }),
    vscode.commands.registerCommand("vice.trustConfig", async () => {
      const activeDoc = vscode.window.activeTextEditor?.document;
      const sourceUri =
        activeDoc?.uri.scheme === VICE_SCHEME
          ? panesByAsmUri.get(activeDoc.uri.toString())?.sourceUri
          : activeDoc?.uri;
      const sourceDoc =
        sourceUri && sourceUri.toString() !== activeDoc?.uri.toString()
          ? vscode.workspace.textDocuments.find((d) => d.uri.toString() === sourceUri.toString())
          : activeDoc;
      const folderUri = sourceUri ? vscode.workspace.getWorkspaceFolder(sourceUri)?.uri : undefined;
      const targetPath =
        sourceDoc &&
        sourceDoc.uri.scheme === "file" &&
        !sourceDoc.isUntitled &&
        sourceDoc.fileName
          ? sourceDoc.fileName
          : folderUri?.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!targetPath) {
        await openTrustFileDialog();
        return;
      }
      let discovery = { untrusted: [] as string[], candidates: [] as string[] };
      try {
        const raw = await getOrCreateRpc().request<unknown>("discover_untrusted", {
          path: targetPath,
        });
        discovery = parseUntrustedDiscoveryResponse(raw);
      } catch {
        // Fall through cleanly to browse dialog.
      }
      if (discovery.untrusted.length === 0 && discovery.candidates.length === 0) {
        await openTrustFileDialog();
        return;
      }
      const baseDir = folderUri?.fsPath ?? path.dirname(targetPath);
      const quickItems = buildTrustQuickPickItems(discovery, baseDir, process.platform);
      type TrustPick = vscode.QuickPickItem & { filePath?: string; browse?: boolean };
      const picks: TrustPick[] = quickItems.map((item) => {
        if (item.kind === "separator") {
          return { kind: vscode.QuickPickItemKind.Separator, label: item.label };
        }
        if (item.kind === "browse") {
          return { label: item.label, description: item.description, browse: true };
        }
        return {
          label: item.label,
          description: item.description,
          detail: item.detail,
          filePath: item.filePath,
        };
      });
      const picked = await vscode.window.showQuickPick(picks, {
        title: "vice: Trust Project Config",
        placeHolder: "Select a .vice.toml or compile_commands.json file to trust",
      });
      if (!picked) {
        return;
      }
      if (picked.browse || !picked.filePath) {
        await openTrustFileDialog();
        return;
      }
      const ok = await trustFilePath(picked.filePath);
      if (ok) {
        recompileActiveSourcePanes();
      }
    }),
    vscode.commands.registerCommand("vice.toggleMetrics", () => {
      if (!codeLensProvider) {
        return;
      }
      const next = !codeLensProvider.isEnabled();
      codeLensProvider.setEnabled(next);
      void vscode.window.showInformationMessage(
        `vice: Function CodeLens ${next ? "enabled" : "disabled"}.`,
      );
    }),
    vscode.commands.registerCommand(REVEAL_ASM_COMMAND, async (rawArgs?: unknown) => {
      const args = validateRevealAsmArgs(rawArgs, panesByAsmUri);
      if (!args) {
        return;
      }
      const pane = panesByAsmUri.get(args.asmUriStr);
      if (!pane) {
        return;
      }
      await revealPaneEditor(pane, args.asmLine1);
    }),
    vscode.commands.registerCommand(COMPARE_VS_O0_COMMAND, async (rawArgs?: unknown) => {
      const args = validateCompareVsO0Args(rawArgs, panesBySourceUri);
      if (!args) {
        return;
      }
      const panes = panesBySourceUri.get(args.sourceUriStr);
      const primaryPane = panes?.[0];
      if (!primaryPane) {
        return;
      }
      const compilerId = primaryPane.lastResult?.compiler?.id ?? primaryPane.compilerId;
      let rewrite: RewriteOptLevelResult;
      try {
        rewrite = await getOrCreateRpc().request<RewriteOptLevelResult>("rewrite_opt_level", {
          compiler_id: compilerId,
          args: primaryPane.extraArgs,
          level: "-O0",
        });
      } catch (err) {
        void vscode.window.showWarningMessage(
          `vice: Unable to rewrite optimization level: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      if (!rewrite || !rewrite.ok || !Array.isArray(rewrite.args)) {
        void vscode.window.showWarningMessage(
          `vice: Invalid response from rewrite_opt_level for ${compilerId}.`,
        );
        return;
      }
      if (!rewrite.supported) {
        void vscode.window.showInformationMessage(
          `vice: ${compilerId} does not support optimization-level flags.`,
        );
        return;
      }
      const targetLabel = formatOptRewriteLabel(primaryPane.extraArgs, rewrite.args);
      if (!rewrite.changed) {
        void vscode.window.showInformationMessage(
          `vice: Active pane is already at ${targetLabel}.`,
        );
        return;
      }
      const currentPanes = panesBySourceUri.get(args.sourceUriStr);
      if (!currentPanes || currentPanes[0] !== primaryPane) {
        return;
      }
      const plan = planCompareVsO0Pane(
        currentPanes.map((p) => ({
          compilerId: p.compilerId,
          resolvedCompilerId: p.lastResult?.compiler?.id ?? null,
          extraArgs: p.extraArgs,
        })),
        compilerId,
        rewrite.args,
      );
      if (plan.action === "focus") {
        await revealPaneEditor(currentPanes[plan.index]);
        return;
      }
      if (plan.action === "replace_secondary") {
        const secondary = currentPanes[plan.index];
        secondary.compilerId = compilerId;
        secondary.extraArgs = rewrite.args;
        persistOpenPanes();
        void compilePane(secondary);
        await revealPaneEditor(secondary);
        return;
      }
      let srcEditor = findVisibleEditor(args.sourceUriStr);
      if (!srcEditor) {
        const openDoc = vscode.workspace.textDocuments.find(
          (d) => d.uri.toString() === args.sourceUriStr && !d.isClosed,
        );
        if (!openDoc) {
          return;
        }
        try {
          srcEditor = await vscode.window.showTextDocument(openDoc, {
            viewColumn: vscode.ViewColumn.Active,
            preserveFocus: true,
            preview: false,
          });
        } catch {
          return;
        }
      }
      const afterAwaitPanes = panesBySourceUri.get(args.sourceUriStr);
      if (!afterAwaitPanes || afterAwaitPanes[0] !== primaryPane) {
        return;
      }
      const primaryEditor = findVisibleEditor(primaryPane.asmUri.toString());
      const targetColumn = resolveCompareViewColumns(
        primaryEditor?.viewColumn ?? srcEditor.viewColumn,
      ).mirror;
      await openPane(srcEditor, compilerId, rewrite.args, targetColumn);
    }),
    vscode.commands.registerCommand("vice.toggleRemarks", async (mode?: unknown) => {
      // Optional programmatic argument (e.g. executeCommand("vice.toggleRemarks", "all")).
      const next = isRemarksMode(mode)
        ? mode
        : nextRemarksMode(remarksMode, configuredRemarksMode("remarksDefault", "missed"));
      void vscode.window.showInformationMessage(
        `vice: Optimization remarks ${next === "off" ? "disabled" : next}.`,
      );
      await applyRemarksMode(next);
    }),
    vscode.commands.registerCommand("vice.toggleSourceHeat", async () => {
      showSourceHeat = !showSourceHeat;
      void vscode.window.showInformationMessage(
        `vice: Source cost heatmap ${showSourceHeat ? "enabled" : "disabled"}.`,
      );
      for (const [key] of panesBySourceUri) {
        await refreshSourceHeat(vscode.Uri.parse(key), true);
      }
    }),
    vscode.commands.registerCommand(SHOW_OUTPUT_COMMAND, () => {
      outputChannel?.show(true);
    }),
    vscode.commands.registerCommand(HEALTH_CHECK_COMMAND, async () => {
      const myRestartSeq = invalidateInFlightRequests();
      const old = rpcClient;
      rpcClient = null;
      if (old) {
        await old.shutdown();
      }
      if (myRestartSeq !== rpcRestartSeq) {
        return;
      }
      const cfg = vscode.workspace.getConfiguration("vice");
      const effectivePython = resolveGlobalPythonPath(
        cfg.inspect<string>("pythonPath"),
        vscode.workspace.isTrusted,
      );
      activeWorkspaceTrusted = vscode.workspace.isTrusted;
      activeGlobalPythonPath = effectivePython;

      const discovery = runEngineDiscovery();
      let health: HealthResult | null = null;
      let rpcErr: string | undefined;
      if (discovery.candidate) {
        cachedRpcCommand = discovery.candidate;
        try {
          health = await getOrCreateRpc().request<HealthResult>("health");
        } catch (err) {
          rpcErr = err instanceof Error ? err.message : String(err);
        }
      }
      if (myRestartSeq !== rpcRestartSeq) {
        return;
      }
      for (const line of formatHealthReport(discovery, health, rpcErr)) {
        outputChannel?.appendLine(line);
      }
      outputChannel?.show(true);
      if (!discovery.candidate) {
        notifyMissingEngine(discovery, effectivePython, true);
        return;
      }
      const outputBtn = "Show Output";
      if (rpcErr || !health) {
        void vscode.window
          .showErrorMessage(`vice: Health check failed: ${rpcErr ?? "no response"}`, outputBtn)
          .then((choice) => {
            if (choice === outputBtn) {
              outputChannel?.show(true);
            }
          });
        return;
      }
      const avail = health.compilers.filter((c) => c.available).length;
      const total = health.compilers.length;
      void vscode.window
        .showInformationMessage(
          `vice: Healthy — vice-core ${health.version} (${avail}/${total} compilers available).`,
          outputBtn,
        )
        .then((choice) => {
          if (choice === outputBtn) {
            outputChannel?.show(true);
          }
        });
    }),
    vscode.commands.registerCommand("vice.close", () => {
      for (const timer of debounceTimers.values()) {
        clearTimeout(timer);
      }
      debounceTimers.clear();
      for (const timer of handoffCleanupTimers.values()) {
        clearTimeout(timer);
      }
      handoffCleanupTimers.clear();
      handoffTokens.clear();
      untitledHandoffs = [];
      const asmUris = new Set<string>();
      for (const pane of panesByAsmUri.values()) {
        asmUris.add(pane.asmUri.toString());
        cancelPaneRpc(pane.paneId);
      }
      for (const editor of vscode.window.visibleTextEditors) {
        decorations?.clearEditor(editor);
      }
      panesByAsmUri.clear();
      panesBySourceUri.clear();
      lastSourceCostByUri.clear();
      sourceCostSeqByUri.clear();
      lastHeatDecorationsByUri.clear();
      lastDeadLinesByUri.clear();
      lastRemarkDecorationsByUri.clear();
      paneSymbolsBySourceUri.clear();
      paneSymbolsSeqBySourceUri.clear();
      lastDiffBySourceUri.clear();
      diffSeqBySourceUri.clear();
      compareSeqBySourceUri.clear();
      colorBucketsBySourceUri.clear();
      asmLinesCache.clear();
      contentProvider?.clear();
      codeLensProvider?.clear();
      diagCollection?.clear();
      persistOpenPanes();
      resetStatusBar();
      closeTabsForUris(asmUris, true);
    }),
  );

  // Silently re-attach any already-open `vice://` tabs preserved across window reload.
  restoreOpenPanes();
}

export async function deactivate(): Promise<void> {
  for (const timer of debounceTimers.values()) {
    clearTimeout(timer);
  }
  debounceTimers.clear();
  for (const timer of handoffCleanupTimers.values()) {
    clearTimeout(timer);
  }
  handoffCleanupTimers.clear();
  handoffTokens.clear();
  untitledHandoffs = [];
  panesByAsmUri.clear();
  panesBySourceUri.clear();
  lastSourceCostByUri.clear();
  sourceCostSeqByUri.clear();
  lastHeatDecorationsByUri.clear();
  lastDeadLinesByUri.clear();
  lastRemarkDecorationsByUri.clear();
  paneSymbolsBySourceUri.clear();
  paneSymbolsSeqBySourceUri.clear();
  lastDiffBySourceUri.clear();
  diffSeqBySourceUri.clear();
  compareSeqBySourceUri.clear();
  colorBucketsBySourceUri.clear();
  asmLinesCache.clear();
  shownMissingCompilers.clear();
  switchingLanguageUris.clear();
  checkedUntrustedSources.clear();
  inFlightUntrustedSources.clear();
  notifiedUntrustedPaths.clear();
  dismissedUntrustedPaths.clear();
  shownEngineMissingKey = null;
  lastDiscoveryResult = null;
  cachedRpcCommand = null;
  extensionContext = null;
  extensionPath = "";
  if (rpcClient) {
    const client = rpcClient;
    rpcClient = null;
    await client.shutdown();
  }
  outputChannel = null;
  decorations = null;
  contentProvider = null;
  codeLensProvider = null;
  diagCollection = null;
  statusBar = null;
}
