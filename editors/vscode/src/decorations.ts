/**
 * 16-color light/dark bidirectional sync decorations, Heat-vs-Sync mutual exclusion,
 * semantic diff markers, register/SSA highlight, and unified EOL badge (heat + remarks)
 * decorations for VS Code.
 */

import * as vscode from "vscode";
import {
  CompilationResult,
  DiffResult,
  ELIDED_LINE_HOVER_TEXT,
  EolBadgeDecoration,
  EolBadgeKind,
  HeatLevel,
  SourceHeatDecoration,
  TextSpan,
  shiftDiffCueLines,
} from "./protocol";

/** After-line unified EOL badge colours matching ViceRemark* / neutral heat defaults. */
const EOL_COLORS: Record<EolBadgeKind, { dark: string; light: string; italic: boolean }> = {
  missed: { dark: "#e5a050", light: "#b35900", italic: true },
  passed: { dark: "#8fbf7f", light: "#2e7d32", italic: true },
  analysis: { dark: "#8b949e", light: "#57606a", italic: true },
  neutral: { dark: "#8b949e", light: "#57606a", italic: false },
};

/** 3-tier source heat colours matching ViceHeatCool/Warm/Hot (tuned to stay readable under cursor sync). */
const HEAT_COLORS: Record<HeatLevel, { darkBg: string; lightBg: string; ruler: string }> = {
  cool: {
    darkBg: "rgba(23, 43, 31, 0.38)",
    lightBg: "rgba(232, 245, 233, 0.50)",
    ruler: "rgba(63, 185, 80, 0.55)",
  },
  warm: {
    darkBg: "rgba(54, 44, 20, 0.44)",
    lightBg: "rgba(255, 243, 205, 0.56)",
    ruler: "rgba(210, 153, 34, 0.70)",
  },
  hot: {
    darkBg: "rgba(61, 26, 31, 0.50)",
    lightBg: "rgba(253, 226, 226, 0.62)",
    ruler: "rgba(248, 81, 73, 0.80)",
  },
};

const DARK_PALETTE = [
  "rgba(56, 139, 253, 0.14)",
  "rgba(63, 185, 80, 0.14)",
  "rgba(188, 140, 255, 0.14)",
  "rgba(210, 153, 34, 0.14)",
  "rgba(248, 81, 73, 0.14)",
  "rgba(57, 197, 207, 0.14)",
  "rgba(163, 190, 140, 0.14)",
  "rgba(219, 97, 162, 0.14)",
  "rgba(46, 160, 67, 0.14)",
  "rgba(137, 87, 229, 0.14)",
  "rgba(219, 109, 40, 0.14)",
  "rgba(88, 166, 255, 0.14)",
  "rgba(139, 148, 158, 0.14)",
  "rgba(255, 123, 114, 0.14)",
  "rgba(86, 211, 100, 0.14)",
  "rgba(210, 168, 255, 0.14)",
];

const LIGHT_PALETTE = [
  "rgba(9, 105, 218, 0.10)",
  "rgba(26, 127, 55, 0.10)",
  "rgba(130, 80, 223, 0.10)",
  "rgba(154, 103, 0, 0.10)",
  "rgba(207, 34, 46, 0.10)",
  "rgba(10, 132, 160, 0.10)",
  "rgba(100, 140, 40, 0.10)",
  "rgba(191, 57, 137, 0.10)",
  "rgba(45, 164, 78, 0.10)",
  "rgba(102, 57, 186, 0.10)",
  "rgba(188, 76, 0, 0.10)",
  "rgba(33, 139, 255, 0.10)",
  "rgba(110, 119, 129, 0.10)",
  "rgba(229, 83, 75, 0.10)",
  "rgba(31, 136, 61, 0.10)",
  "rgba(164, 117, 249, 0.10)",
];

const DARK_BORDER_PALETTE = DARK_PALETTE.map((c) => c.replace("0.14)", "0.48)"));
const LIGHT_BORDER_PALETTE = LIGHT_PALETTE.map((c) => c.replace("0.10)", "0.42)"));

export interface SyncHighlightOptions {
  /** When true, suspend full-line 16-color sync background fill on the source editor. */
  suspendSourceFill?: boolean;
  /** 0-based source lines currently painted with a heat border (avoid double border). */
  sourceHeatLines?: ReadonlySet<number>;
}

export class ViceDecorationManager implements vscode.Disposable {
  private readonly lineTypes: vscode.TextEditorDecorationType[];
  private readonly syncBorderTypes: vscode.TextEditorDecorationType[];
  private readonly diffAdded: vscode.TextEditorDecorationType;
  private readonly diffRemoved: vscode.TextEditorDecorationType;
  private readonly diffChanged: vscode.TextEditorDecorationType;
  private readonly regHighlight: vscode.TextEditorDecorationType;
  private readonly eolTypes: Record<EolBadgeKind, vscode.TextEditorDecorationType>;
  private readonly heatTypes: Record<HeatLevel, vscode.TextEditorDecorationType>;
  private readonly staleDim: vscode.TextEditorDecorationType;
  private readonly deadLineDim: vscode.TextEditorDecorationType;
  private readonly cursorSyncLine: vscode.TextEditorDecorationType;

  constructor() {
    this.lineTypes = DARK_PALETTE.map((darkBg, idx) =>
      vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        dark: { backgroundColor: darkBg },
        light: { backgroundColor: LIGHT_PALETTE[idx] },
      }),
    );

    this.syncBorderTypes = DARK_BORDER_PALETTE.map((darkBorder, idx) =>
      vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        borderWidth: "0 0 0 2px",
        borderStyle: "solid",
        dark: { borderColor: darkBorder },
        light: { borderColor: LIGHT_BORDER_PALETTE[idx] },
      }),
    );

    this.diffAdded = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      overviewRulerColor: "rgba(63, 185, 80, 0.7)",
      borderWidth: "0 0 0 3px",
      borderStyle: "solid",
      borderColor: "rgba(63, 185, 80, 0.85)",
    });

    this.diffRemoved = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      overviewRulerColor: "rgba(248, 81, 73, 0.7)",
      borderWidth: "0 0 0 3px",
      borderStyle: "solid",
      borderColor: "rgba(248, 81, 73, 0.85)",
    });

    this.diffChanged = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      overviewRulerColor: "rgba(210, 153, 34, 0.7)",
      borderWidth: "0 0 0 3px",
      borderStyle: "solid",
      borderColor: "rgba(210, 153, 34, 0.85)",
    });

    this.regHighlight = vscode.window.createTextEditorDecorationType({
      borderWidth: "0 0 1px 0",
      borderStyle: "solid",
      dark: { backgroundColor: "rgba(88, 166, 255, 0.25)", borderColor: "#58a6ff" },
      light: { backgroundColor: "rgba(9, 105, 218, 0.16)", borderColor: "#0969da" },
    });

    const eolType = (kind: EolBadgeKind): vscode.TextEditorDecorationType => {
      const style = EOL_COLORS[kind];
      return vscode.window.createTextEditorDecorationType({
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
        after: {
          margin: "0 0 0 2em",
          ...(style.italic ? { fontStyle: "italic" } : {}),
        },
        dark: { after: { color: style.dark } },
        light: { after: { color: style.light } },
      });
    };
    this.eolTypes = {
      missed: eolType("missed"),
      passed: eolType("passed"),
      analysis: eolType("analysis"),
      neutral: eolType("neutral"),
    };

    const heatType = (level: HeatLevel): vscode.TextEditorDecorationType =>
      vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        overviewRulerColor: HEAT_COLORS[level].ruler,
        overviewRulerLane: vscode.OverviewRulerLane.Left,
        borderWidth: "0 0 0 3px",
        borderStyle: "solid",
        borderColor: HEAT_COLORS[level].ruler,
        dark: { backgroundColor: HEAT_COLORS[level].darkBg },
        light: { backgroundColor: HEAT_COLORS[level].lightBg },
      });
    this.heatTypes = {
      cool: heatType("cool"),
      warm: heatType("warm"),
      hot: heatType("hot"),
    };

    this.staleDim = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      opacity: "0.55",
    });

    this.deadLineDim = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      opacity: "0.55",
    });

    this.cursorSyncLine = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      borderWidth: "1px 0 1px 0",
      borderStyle: "solid",
      dark: { borderColor: "rgba(88, 166, 255, 0.80)" },
      light: { borderColor: "rgba(9, 105, 218, 0.72)" },
    });
  }

  /** Dim retained stale mirror output when the latest compile failed transiently. */
  public applyStaleDim(editor: vscode.TextEditor | undefined, isStale: boolean): void {
    if (!editor) {
      return;
    }
    if (!isStale || editor.document.lineCount === 0) {
      editor.setDecorations(this.staleDim, []);
      return;
    }
    const lastLine = editor.document.lineCount - 1;
    editor.setDecorations(this.staleDim, [new vscode.Range(0, 0, lastLine, 0)]);
  }

  /** Softly dim source lines with no directly attributed code (no background conflict). */
  public applyDeadLines(
    editor: vscode.TextEditor | undefined,
    lines0: readonly number[],
  ): void {
    if (!editor) {
      return;
    }
    const opts: vscode.DecorationOptions[] = [];
    const hover = new vscode.MarkdownString().appendText(ELIDED_LINE_HOVER_TEXT);
    for (const line0 of lines0) {
      if (line0 >= 0 && line0 < editor.document.lineCount) {
        opts.push({
          range: editor.document.lineAt(line0).range,
          hoverMessage: hover,
        });
      }
    }
    editor.setDecorations(this.deadLineDim, opts);
  }

  /** Highlight the currently cursor-synced 0-based lines without stealing focus. */
  public applyCursorSyncLines(
    editor: vscode.TextEditor | undefined,
    lines0: readonly number[],
  ): void {
    if (!editor) {
      return;
    }
    const ranges: vscode.Range[] = [];
    for (const line0 of lines0) {
      if (line0 >= 0 && line0 < editor.document.lineCount) {
        ranges.push(new vscode.Range(line0, 0, line0, 0));
      }
    }
    editor.setDecorations(this.cursorSyncLine, ranges);
  }

  /** Render per-source-line cost heat background, left border, and overview ruler (no EOL text). */
  public applySourceHeat(
    editor: vscode.TextEditor | undefined,
    items: readonly SourceHeatDecoration[],
  ): void {
    if (!editor) {
      return;
    }
    const buckets: Record<HeatLevel, vscode.Range[]> = {
      cool: [],
      warm: [],
      hot: [],
    };
    for (const item of items) {
      if (item.line < 0 || item.line >= editor.document.lineCount) {
        continue;
      }
      buckets[item.heat].push(editor.document.lineAt(item.line).range);
    }
    for (const level of Object.keys(buckets) as HeatLevel[]) {
      editor.setDecorations(this.heatTypes[level], buckets[level]);
    }
  }

  /** Render unified EOL annotations (heat + remarks merged per line) with zero overlapping `after` text. */
  public applyEolBadges(
    editor: vscode.TextEditor | undefined,
    badges: readonly EolBadgeDecoration[],
  ): void {
    if (!editor) {
      return;
    }
    const buckets: Record<EolBadgeKind, vscode.DecorationOptions[]> = {
      missed: [],
      passed: [],
      analysis: [],
      neutral: [],
    };
    for (const badge of badges) {
      if (badge.line < 0 || badge.line >= editor.document.lineCount) {
        continue;
      }
      const end = editor.document.lineAt(badge.line).range.end;
      buckets[badge.kind].push({
        range: new vscode.Range(end, end),
        hoverMessage: badge.hover.map((h) => new vscode.MarkdownString().appendText(h)),
        renderOptions: { after: { contentText: badge.text } },
      });
    }
    for (const kind of Object.keys(buckets) as EolBadgeKind[]) {
      editor.setDecorations(this.eolTypes[kind], buckets[kind]);
    }
  }

  public applySyncHighlights(
    sourceEditor: vscode.TextEditor | undefined,
    asmEditor: vscode.TextEditor | undefined,
    result: CompilationResult,
    bucketBySourceLine?: ReadonlyMap<number, number>,
    options?: SyncHighlightOptions,
  ): Map<number, number> {
    const srcFillBuckets: vscode.Range[][] = Array.from({ length: this.lineTypes.length }, () => []);
    const srcBorderBuckets: vscode.Range[][] = Array.from(
      { length: this.syncBorderTypes.length },
      () => [],
    );
    const asmBuckets: vscode.Range[][] = Array.from({ length: this.lineTypes.length }, () => []);
    const usedBuckets = new Map<number, number>();
    const suspendSourceFill = options?.suspendSourceFill === true;
    const sourceHeatLines = options?.sourceHeatLines;

    const mappedSrcLines = Object.keys(result.mappings.source_to_asm)
      .map((k) => Number.parseInt(k, 10))
      .filter((n) => Number.isFinite(n) && n >= 1)
      .sort((a, b) => a - b);

    for (let i = 0; i < mappedSrcLines.length; i += 1) {
      const srcLine = mappedSrcLines[i];
      const bucket = bucketBySourceLine?.get(srcLine) ?? i % this.lineTypes.length;
      usedBuckets.set(srcLine, bucket);
      const srcLine0 = srcLine - 1;
      if (sourceEditor && srcLine <= sourceEditor.document.lineCount) {
        const range = new vscode.Range(srcLine0, 0, srcLine0, 0);
        if (suspendSourceFill) {
          if (!sourceHeatLines?.has(srcLine0)) {
            srcBorderBuckets[bucket].push(range);
          }
        } else {
          srcFillBuckets[bucket].push(range);
        }
      }
      if (asmEditor) {
        const asmLines = result.mappings.source_to_asm[String(srcLine)] ?? [];
        for (const asmLine of asmLines) {
          if (asmLine >= 1 && asmLine <= asmEditor.document.lineCount) {
            asmBuckets[bucket].push(new vscode.Range(asmLine - 1, 0, asmLine - 1, 0));
          }
        }
      }
    }

    for (let i = 0; i < this.lineTypes.length; i += 1) {
      if (sourceEditor) {
        sourceEditor.setDecorations(this.lineTypes[i], suspendSourceFill ? [] : srcFillBuckets[i]);
        sourceEditor.setDecorations(
          this.syncBorderTypes[i],
          suspendSourceFill ? srcBorderBuckets[i] : [],
        );
      }
      if (asmEditor) {
        asmEditor.setDecorations(this.lineTypes[i], asmBuckets[i]);
        asmEditor.setDecorations(this.syncBorderTypes[i], []);
      }
    }
    return usedBuckets;
  }

  public applyDiffCues(
    editor: vscode.TextEditor | undefined,
    cues: DiffResult["left_cues"],
    lineOffset = 0,
  ): void {
    if (!editor) {
      return;
    }
    const added: vscode.Range[] = [];
    const removed: vscode.Range[] = [];
    const changed: vscode.Range[] = [];
    for (const { line0, kind } of shiftDiffCueLines(cues, lineOffset)) {
      if (line0 < 0 || line0 >= editor.document.lineCount) {
        continue;
      }
      const range = new vscode.Range(line0, 0, line0, 0);
      if (kind === "added") {
        added.push(range);
      } else if (kind === "removed") {
        removed.push(range);
      } else {
        changed.push(range);
      }
    }
    editor.setDecorations(this.diffAdded, added);
    editor.setDecorations(this.diffRemoved, removed);
    editor.setDecorations(this.diffChanged, changed);
  }

  public applyRegisterSpans(editor: vscode.TextEditor | undefined, spans: readonly TextSpan[]): void {
    if (!editor) {
      return;
    }
    const ranges = spans.map((sp) => new vscode.Range(sp.line, sp.start, sp.line, sp.end));
    editor.setDecorations(this.regHighlight, ranges);
  }

  public clearEditor(editor: vscode.TextEditor | undefined): void {
    if (!editor) {
      return;
    }
    for (const dt of this.lineTypes) {
      editor.setDecorations(dt, []);
    }
    for (const dt of this.syncBorderTypes) {
      editor.setDecorations(dt, []);
    }
    editor.setDecorations(this.diffAdded, []);
    editor.setDecorations(this.diffRemoved, []);
    editor.setDecorations(this.diffChanged, []);
    editor.setDecorations(this.regHighlight, []);
    for (const dt of Object.values(this.eolTypes)) {
      editor.setDecorations(dt, []);
    }
    for (const dt of Object.values(this.heatTypes)) {
      editor.setDecorations(dt, []);
    }
    editor.setDecorations(this.staleDim, []);
    editor.setDecorations(this.deadLineDim, []);
    editor.setDecorations(this.cursorSyncLine, []);
  }

  public dispose(): void {
    for (const dt of this.lineTypes) {
      dt.dispose();
    }
    for (const dt of this.syncBorderTypes) {
      dt.dispose();
    }
    this.diffAdded.dispose();
    this.diffRemoved.dispose();
    this.diffChanged.dispose();
    this.regHighlight.dispose();
    for (const dt of Object.values(this.eolTypes)) {
      dt.dispose();
    }
    for (const dt of Object.values(this.heatTypes)) {
      dt.dispose();
    }
    this.staleDim.dispose();
    this.deadLineDim.dispose();
    this.cursorSyncLine.dispose();
  }
}
