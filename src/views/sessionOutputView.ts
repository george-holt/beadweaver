import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { lineOfTurn, renderTranscript } from './sessionOutput';
export { claudeConfigDir } from './sessionOutput';

/** The URI scheme of a session's output document; bead ids in it are links (sessionOutputLinks.ts, bw-suxd.4). */
export const SESSION_OUTPUT_SCHEME = 'beadweaver-output';
const SCHEME = SESSION_OUTPUT_SCHEME;
const POLL_MS = 1000;
/** Re-render this often even when the file is still, so "no activity for N min" keeps counting. */
const TICK_MS = 30_000;

/**
 * The read-only view of a session's transcript (bw-eekp): a virtual document, so there is nothing to type into and no
 * `claude` process is started. It follows the file while the session runs and re-renders every {@link TICK_MS} for the quiet notice.
 */
export class SessionOutputViews implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly files = new Map<string, string>();
  /** Documents opened at a turn (bw-uzkw.4): they stay where the citation put them instead of following the end. */
  private readonly atTurn = new Map<string, number>();
  private readonly registration = vscode.workspace.registerTextDocumentContentProvider(SCHEME, this);
  private timer: NodeJS.Timeout | undefined;

  /** @param turn open at this 1-based turn of the transcript (an Explain the cost citation) rather than its end */
  async open(beadId: string, file: string, turn?: number): Promise<void> {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: turn === undefined ? `/${beadId} output` : `/${beadId} output (${path.basename(file, '.jsonl')})` });
    const key = uri.toString();
    if (!this.files.has(key)) {
      this.files.set(key, file);
      fs.watchFile(file, { interval: POLL_MS }, () => this.changed.fire(uri));
      this.timer ??= setInterval(() => this.files.forEach((_f, k) => this.changed.fire(vscode.Uri.parse(k))), TICK_MS);
    }
    if (turn !== undefined) {
      this.atTurn.set(key, turn);
    }
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: false });
    if (turn === undefined) {
      this.revealEnd(editor);
    } else {
      this.revealTurn(editor, file, turn);
    }
  }

  private revealTurn(editor: vscode.TextEditor, file: string, turn: number): void {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return;
    }
    const at = new vscode.Position(Math.min(lineOfTurn(text, turn, new Date()), Math.max(editor.document.lineCount - 1, 0)), 0);
    editor.selection = new vscode.Selection(at, at);
    editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.AtTop);
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    const file = this.files.get(uri.toString());
    if (file === undefined) {
      return '';
    }
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return `No transcript at ${file} yet.`;
    }
    const lines = renderTranscript(text, new Date());
    // Following: keep the newest line in view once the document has been refreshed -- unless it was opened at a cited turn.
    if (!this.atTurn.has(uri.toString())) {
      setTimeout(() => vscode.window.visibleTextEditors.filter((e) => e.document.uri.toString() === uri.toString()).forEach((e) => this.revealEnd(e)), 50);
    }
    return lines.length === 0 ? 'The session has not written anything yet.' : lines.join('\n');
  }

  private revealEnd(editor: vscode.TextEditor): void {
    const last = new vscode.Position(Math.max(editor.document.lineCount - 1, 0), 0);
    editor.revealRange(new vscode.Range(last, last), vscode.TextEditorRevealType.Default);
  }

  dispose(): void {
    this.files.forEach((file) => fs.unwatchFile(file));
    this.files.clear();
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.registration.dispose();
    this.changed.dispose();
  }
}
