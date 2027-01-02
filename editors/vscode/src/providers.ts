/**
 * VS Code providers backed by vice-core:
 * - `vice://` TextDocumentContentProvider
 * - Offline opcode HoverProvider (`explain_opcode` RPC)
 * - Function-level clickable CodeLensProvider (`pane_symbols` RPC)
 * - 0 ms cached source-line HoverProvider (no RPC inside `provideHover`)
 */

import * as vscode from "vscode";
import {
  CompilationResult,
  ExplainOpcodeResult,
  PaneSymbolsResult,
  SourceCostReport,
  TRUSTED_HOVER_COMMANDS,
  buildFunctionCodeLensItems,
  buildSourceHoverContent,
  escapeMarkdownFence,
  escapeMarkdownText,
} from "./protocol";
import { ViceRpcClient } from "./rpcClient";

export const VICE_SCHEME = "vice";

export class ViceContentProvider implements vscode.TextDocumentContentProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.onDidChangeEmitter.event;
  private readonly contents = new Map<string, string>();

  public update(uri: vscode.Uri, content: string): void {
    this.contents.set(uri.toString(), content);
    this.onDidChangeEmitter.fire(uri);
  }

  public delete(uri: vscode.Uri): void {
    this.contents.delete(uri.toString());
  }

  public clear(): void {
    this.contents.clear();
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? "; Compiling with vice...\n";
  }

  public dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}

export class ViceHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly getRpc: () => ViceRpcClient,
    private readonly getPaneMeta: (uri: vscode.Uri) => { compilerId?: string; target?: string } | undefined,
  ) {}

  public async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.Hover | null> {
    if (document.uri.scheme !== VICE_SCHEME) {
      return null;
    }
    const lineText = document.lineAt(position.line).text.trim();
    if (!lineText) {
      return null;
    }
    const meta = this.getPaneMeta(document.uri);
    try {
      const res = await this.getRpc().request<ExplainOpcodeResult>(
        "explain_opcode",
        {
          line: lineText,
          compiler_id: meta?.compilerId,
          target: meta?.target,
        },
        3000,
      );
      if (!res.found) {
        return null;
      }
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`**\`${res.mnemonic ?? ""}\`** *(${res.arch ?? ""} / ${res.category ?? ""})*\n\n`);
      if (res.summary) {
        md.appendMarkdown(`${res.summary}\n\n`);
      }
      if (res.details) {
        md.appendMarkdown(`${res.details}\n\n`);
      }
      if (res.effect) {
        md.appendCodeblock(res.effect, "text");
      }
      return new vscode.Hover(md);
    } catch {
      return null;
    }
  }
}

export interface CachedCodeLensEntry {
  asmUriStr: string;
  symbols: PaneSymbolsResult;
  result?: CompilationResult | null;
}

export interface CachedSourceHoverState {
  asmUriStr: string;
  result: CompilationResult;
  isStale?: boolean;
  costReport?: SourceCostReport | null;
  symbols?: PaneSymbolsResult | null;
}

export class ViceSourceHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly getHoverState: (sourceUri: vscode.Uri) => CachedSourceHoverState | undefined,
  ) {}

  public provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): vscode.Hover | null {
    if (document.uri.scheme === VICE_SCHEME) {
      return null;
    }
    const state = this.getHoverState(document.uri);
    if (!state || !state.result?.ok) {
      return null;
    }
    const line1 = position.line + 1;
    const sourceLineText =
      position.line >= 0 && position.line < document.lineCount
        ? document.lineAt(position.line).text
        : "";
    const content = buildSourceHoverContent({
      sourceUriStr: document.uri.toString(),
      asmUriStr: state.asmUriStr,
      line1,
      sourceLineText,
      result: state.result,
      costReport: state.costReport,
      symbols: state.symbols,
      isStale: state.isStale,
      getSourceContext: () => {
        const startLine = Math.max(0, position.line - 200);
        const endLine = Math.min(document.lineCount - 1, position.line);
        const lines: string[] = [];
        for (let ln = startLine; ln <= endLine; ln += 1) {
          lines.push(document.lineAt(ln).text);
        }
        return {
          lines,
          lineIndex0: position.line - startLine,
          languageId: document.languageId,
        };
      },
    });
    if (!content) {
      return null;
    }

    const md = new vscode.MarkdownString();
    // Strictly allowlist internal hover command IDs; never set `isTrusted = true`.
    md.isTrusted = { enabledCommands: [...TRUSTED_HOVER_COMMANDS] };

    if (content.kind === "elided") {
      md.appendMarkdown(
        `**${escapeMarkdownText("No direct emitted code")}** ${escapeMarkdownText("(0 insns — possibly folded or elided)")}`,
      );
      if (content.detailText) {
        md.appendMarkdown(` *(${escapeMarkdownText(content.detailText)})*`);
      }
    } else {
      md.appendMarkdown(`**${escapeMarkdownText(content.headerText)}**`);
      if (content.detailText) {
        md.appendMarkdown(` *(${escapeMarkdownText(content.detailText)})*`);
      }
      if (content.preview !== undefined && content.previewLanguage) {
        md.appendMarkdown("\n\n");
        const fence = content.fence ?? escapeMarkdownFence(content.preview);
        if (fence.length > 3) {
          md.appendMarkdown(`${fence}${content.previewLanguage}\n${content.preview}\n${fence}\n\n`);
        } else {
          md.appendCodeblock(content.preview, content.previewLanguage);
        }
      }
    }

    if (content.links.length > 0) {
      const linkRow = content.links
        .map((lk) => `[${escapeMarkdownText(lk.label)}](${lk.uri})`)
        .join(" · ");
      md.appendMarkdown(`\n\n${linkRow}`);
    }
    return new vscode.Hover(md);
  }
}

export class ViceCodeLensProvider implements vscode.CodeLensProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  public readonly onDidChangeCodeLenses = this.onDidChangeEmitter.event;
  private enabled = false;
  private readonly entriesBySource = new Map<string, CachedCodeLensEntry>();

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.onDidChangeEmitter.fire();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setSymbols(sourceUri: vscode.Uri, entry: CachedCodeLensEntry | null): void {
    if (entry && entry.symbols?.ok) {
      this.entriesBySource.set(sourceUri.toString(), entry);
    } else {
      this.entriesBySource.delete(sourceUri.toString());
    }
    this.onDidChangeEmitter.fire();
  }

  public clear(): void {
    this.entriesBySource.clear();
    this.onDidChangeEmitter.fire();
  }

  public provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!this.enabled) {
      return [];
    }
    const entry = this.entriesBySource.get(document.uri.toString());
    if (!entry) {
      return [];
    }
    const items = buildFunctionCodeLensItems(
      entry.symbols,
      entry.asmUriStr,
      document.lineCount,
      entry.result,
    );
    return items.map(
      (item) =>
        new vscode.CodeLens(new vscode.Range(item.sourceLine1 - 1, 0, item.sourceLine1 - 1, 0), {
          title: item.title,
          tooltip: item.tooltip,
          command: item.command,
          arguments: [item.args],
        }),
    );
  }

  public dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
