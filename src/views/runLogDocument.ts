/**
 * Open Log (bw-ubrt): a run's full log (bw-tbws, `runRecord.ts`) as a read-only editor tab. The tab is a virtual document
 * (`beadweaver-run-log:`) whose text is read from the log file, so the user cannot edit the log; while the run is going the
 * file grows, and the provider re-reads it every second and tells VS Code the text changed, so the tab grows with it.
 * A file path with a line number in the log is a link that opens that file in the repo (`findLogLinks`).
 */

import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { findLogLinks } from './runLogLinks';

export const RUN_LOG_SCHEME = 'beadweaver-run-log';
/** How much of a log's end is shown: a runaway log must not freeze the host. */
const MAX_BYTES = 8 * 1024 * 1024;
const POLL_MS = 1000;

/** The URI of the tab that shows the log at `logPath`; the file name is the run's id so the tab reads as the run. */
export function runLogUri(logPath: string): vscode.Uri {
  return vscode.Uri.from({ scheme: RUN_LOG_SCHEME, path: `/${path.basename(logPath)}`, query: logPath });
}

export class RunLogProvider implements vscode.TextDocumentContentProvider, vscode.DocumentLinkProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly open = new Map<string, { uri: vscode.Uri; size: number }>();
  private timer: NodeJS.Timeout | undefined;
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly repoRoot: () => string | undefined) {
    this.subscriptions = [
      vscode.workspace.onDidCloseTextDocument((d) => {
        if (d.uri.scheme === RUN_LOG_SCHEME) {
          this.open.delete(d.uri.toString());
          this.stopIfIdle();
        }
      }),
    ];
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const file = uri.query;
    const entry = this.open.get(uri.toString()) ?? { uri, size: -1 };
    this.open.set(uri.toString(), entry);
    this.startPolling();
    try {
      const handle = await fsp.open(file, 'r');
      try {
        const { size } = await handle.stat();
        const start = Math.max(0, size - MAX_BYTES);
        const buf = Buffer.alloc(size - start);
        await handle.read(buf, 0, buf.length, start);
        entry.size = size;
        return (start > 0 ? `[the first ${start} bytes are not shown]\n` : '') + buf.toString('utf8');
      } finally {
        await handle.close();
      }
    } catch {
      return `The log ${file} could not be read: it may have been removed.\n`;
    }
  }

  provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
    const root = this.repoRoot();
    if (!root) {
      return [];
    }
    const seen = new Map<string, string | undefined>();
    const resolve = (candidate: string): string | undefined => {
      if (!seen.has(candidate)) {
        const abs = path.isAbsolute(candidate) ? candidate : path.join(root, candidate);
        seen.set(candidate, fs.existsSync(abs) && fs.statSync(abs).isFile() ? abs : undefined);
      }
      return seen.get(candidate);
    };
    const text = document.getText();
    return findLogLinks(text, resolve)
      .slice(0, 2000)
      .map((l) => {
        const link = new vscode.DocumentLink(
          new vscode.Range(document.positionAt(l.start), document.positionAt(l.end)),
          vscode.Uri.file(l.file).with({ fragment: `L${l.line}${l.column !== undefined ? `,${l.column}` : ''}` }),
        );
        return link;
      });
  }

  /** Tells VS Code which open logs grew (a test seam: the timer calls it). */
  async checkGrowth(): Promise<void> {
    for (const entry of this.open.values()) {
      const size = await fsp.stat(entry.uri.query).then((s) => s.size, () => -1);
      if (size !== entry.size) {
        this.changed.fire(entry.uri);
      }
    }
  }

  private startPolling(): void {
    if (!this.timer) {
      this.timer = setInterval(() => void this.checkGrowth(), POLL_MS);
    }
  }

  private stopIfIdle(): void {
    if (this.open.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.open.clear();
    this.changed.dispose();
    this.subscriptions.forEach((s) => s.dispose());
  }
}

/** Opens `logPath` in a read-only tab in the active group; with `line` (1-based) the cursor is put there and the line shown at the top (bw-gtzc). */
export async function openRunLog(logPath: string, line?: number): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(runLogUri(logPath));
  const at = line !== undefined ? new vscode.Position(Math.min(Math.max(0, line - 1), Math.max(0, doc.lineCount - 1)), 0) : undefined;
  const editor = await vscode.window.showTextDocument(doc, { preview: false, ...(at ? { selection: new vscode.Range(at, at) } : {}) });
  if (at) {
    editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.AtTop);
  }
}
