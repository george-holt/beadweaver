import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { renderTranscript } from './sessionOutput';

const SCHEME = 'beadweaver-output';
const POLL_MS = 1000;
/** Re-render this often even when the file is still, so "no activity for N min" keeps counting. */
const TICK_MS = 30_000;

/** Claude Code's config directory: `CLAUDE_CONFIG_DIR`, else `~/.claude` (to be replaced by the bw-ddda resolver when it lands). */
export function claudeConfigDir(): string {
  const set = process.env.CLAUDE_CONFIG_DIR;
  return set && set !== '' ? set : path.join(os.homedir(), '.claude');
}

/**
 * The read-only view of a session's transcript (bw-eekp): a virtual document, so there is nothing to type into and no
 * `claude` process is started. It follows the file while the session runs and re-renders every {@link TICK_MS} for the quiet notice.
 */
export class SessionOutputViews implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly files = new Map<string, string>();
  private readonly registration = vscode.workspace.registerTextDocumentContentProvider(SCHEME, this);
  private timer: NodeJS.Timeout | undefined;

  async open(beadId: string, file: string): Promise<void> {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${beadId} output` });
    const key = uri.toString();
    if (!this.files.has(key)) {
      this.files.set(key, file);
      fs.watchFile(file, { interval: POLL_MS }, () => this.changed.fire(uri));
      this.timer ??= setInterval(() => this.files.forEach((_f, k) => this.changed.fire(vscode.Uri.parse(k))), TICK_MS);
    }
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: false });
    this.revealEnd(editor);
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
    // Following: keep the newest line in view once the document has been refreshed.
    setTimeout(() => vscode.window.visibleTextEditors.filter((e) => e.document.uri.toString() === uri.toString()).forEach((e) => this.revealEnd(e)), 50);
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
