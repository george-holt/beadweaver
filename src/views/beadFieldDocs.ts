/**
 * Description, acceptance criteria, design and notes as editor-tab documents (bw-yzwf.3): a
 * FileSystemProvider under the `beadweaver-bead` scheme, one document per (bead, field), so
 * `vscode.workspace.openTextDocument` reuses the same document (and `showTextDocument` the same
 * tab) across repeated opens. Save is Ctrl+S: VS Code calls `writeFile`, which never writes past a
 * stale read — if the stored value changed since the document was opened (another session, an
 * agent), the write is refused and the caller is offered Compare (a diff of stored vs edited) and
 * Overwrite. The write itself runs through `IssueActions.updateText`, so a bead a live Claude
 * session still owns gets the same confirm every other bead write does. Closing a dirty document
 * without saving never calls the provider at all — VS Code only invokes `writeFile` on an explicit
 * save. The decision behind this surface (field editor tabs + menus; the bead panel itself stays
 * postMessage-free) is at
 * docs/decisions.md#description-acceptance-criteria-design-and-notes-open-as-editor-tab-documents-2026-10-12-bw-yzwf3.
 */

import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../backend/types';
import { IssueActions } from './issueActions';

/** The four free-text fields this surface edits; `title` stays out (bw-yzwf.3's description scopes it out — single-line, edited elsewhere). */
export type EditableField = 'description' | 'acceptanceCriteria' | 'design' | 'notes';

export const BEAD_FIELD_SCHEME = 'beadweaver-bead';

export const FIELD_LABEL: Record<EditableField, string> = {
  description: 'Description',
  acceptanceCriteria: 'Acceptance criteria',
  design: 'Design',
  notes: 'Notes',
};

function isEditableField(value: string | null): value is EditableField {
  return value === 'description' || value === 'acceptanceCriteria' || value === 'design' || value === 'notes';
}

/**
 * The tab title is the uri's path (`<id> · <label>`, matching the bead's description); `id` and
 * `field` travel in the query instead, so parsing never depends on the display text. `scheme`
 * defaults to the real one; a test registers its own `BeadFieldDocs` under a scheme of its own so
 * it never collides with the instance this extension's own `activate()` registers (a scheme can
 * only be registered once).
 */
export function beadFieldUri(id: string, field: EditableField, scheme: string = BEAD_FIELD_SCHEME): vscode.Uri {
  return vscode.Uri.from({
    scheme,
    path: `/${id} · ${FIELD_LABEL[field]}`,
    query: `id=${encodeURIComponent(id)}&field=${field}`,
  });
}

function parseUri(uri: vscode.Uri): { id: string; field: EditableField } | undefined {
  const params = new URLSearchParams(uri.query);
  const id = params.get('id');
  const field = params.get('field');
  return id && isEditableField(field) ? { id, field } : undefined;
}

export interface BeadFieldDocsUi {
  /** The stored value changed since the document was opened: 'overwrite' writes the edited text anyway, 'compare' opens a diff and refuses the write, 'cancel' (dismissed) refuses with nothing else. */
  resolveConflict(id: string, field: EditableField): Promise<'overwrite' | 'compare' | 'cancel'>;
  /** The Compare action: a read-only diff of the stored value against the edited text. */
  showDiff(id: string, field: EditableField, stored: string, edited: string): Promise<void>;
  /** A backend error while saving; the document stays dirty regardless (the write is also rejected). */
  showError(message: string): void;
}

export type BeadFieldDocsBackend = Pick<IssueBackend, 'show'>;

/**
 * A writable virtual filesystem, one URI per (bead, field) (`beadFieldUri`). `readFile` always
 * reads the bead store fresh and records what it returned as that URI's save baseline; `writeFile`
 * compares a fresh read against that baseline to detect a stale save, then runs the write through
 * `IssueActions.updateText` (bw-yzwf.3), which carries the same live-session confirm every other
 * bead write uses. `readDirectory`/`createDirectory`/`delete`/`rename` are unreachable (there is no
 * directory tree here, and nothing deletes or renames a bead field this way) and throw.
 */
export class BeadFieldDocs implements vscode.FileSystemProvider {
  private readonly emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.emitter.event;
  private readonly baseline = new Map<string, string>();
  /**
   * A per-uri counter, bumped only by our own `readFile`/`writeFile`, never by a live backend
   * read inside `stat`: VS Code compares successive `stat` results to decide a resource changed
   * "externally" and will refuse the save itself (its own conflict dialog) before `writeFile` ever
   * runs. The stale-value conflict is ours to detect and offer Compare/Overwrite for (`writeFile`'s
   * own fresh-read-vs-baseline check), so `stat` must never look live — it reports only what this
   * provider itself last settled on.
   */
  private readonly mtime = new Map<string, number>();

  constructor(
    private readonly backend: BeadFieldDocsBackend,
    private readonly actions: IssueActions,
    private readonly ui: BeadFieldDocsUi,
    readonly scheme: string = BEAD_FIELD_SCHEME,
  ) {}

  /** Opens (or focuses, if already open) the editor tab for `id`'s `field`. */
  async open(id: string, field: EditableField): Promise<void> {
    const uri = beadFieldUri(id, field, this.scheme);
    const doc = await vscode.workspace.openTextDocument(uri);
    if (doc.languageId !== 'markdown') {
      await vscode.languages.setTextDocumentLanguage(doc, 'markdown');
    }
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const parsed = parseUri(uri);
    if (!parsed) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    const key = uri.toString();
    if (!this.baseline.has(key)) {
      // Not read yet (e.g. an existence check before the document has been opened): establish it now.
      await this.readFile(uri);
    }
    return { type: vscode.FileType.File, ctime: 0, mtime: this.mtime.get(key) ?? 0, size: Buffer.byteLength(this.baseline.get(key) ?? '', 'utf8') };
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const parsed = parseUri(uri);
    if (!parsed) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    const text = (await this.show(parsed.id, uri))[parsed.field] ?? '';
    const key = uri.toString();
    this.baseline.set(key, text);
    this.mtime.set(key, (this.mtime.get(key) ?? 0) + 1);
    return Buffer.from(text, 'utf8');
  }

  async writeFile(uri: vscode.Uri, content: Uint8Array): Promise<void> {
    const parsed = parseUri(uri);
    if (!parsed) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    const { id, field } = parsed;
    const edited = Buffer.from(content).toString('utf8');
    const issue = await this.show(id, uri);
    const key = uri.toString();
    const stored = issue[field] ?? '';
    const baseline = this.baseline.get(key) ?? '';
    if (stored !== baseline) {
      const choice = await this.ui.resolveConflict(id, field);
      if (choice === 'compare') {
        await this.ui.showDiff(id, field, stored, edited);
      }
      if (choice !== 'overwrite') {
        throw vscode.FileSystemError.NoPermissions(`${id}'s ${FIELD_LABEL[field].toLowerCase()} changed since you opened it; not saved.`);
      }
    }
    const result = await this.actions.updateText(issue, field, edited, FIELD_LABEL[field].toLowerCase());
    if (!result.ok) {
      const message = result.reason === 'error' ? result.message : `${id}'s ${FIELD_LABEL[field].toLowerCase()} was not saved.`;
      if (result.reason === 'error') {
        this.ui.showError(`${id}: ${message}`);
      }
      throw vscode.FileSystemError.Unavailable(message);
    }
    this.baseline.set(key, edited);
    this.mtime.set(key, (this.mtime.get(key) ?? 0) + 1);
    this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
  }

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  readDirectory(uri: vscode.Uri): [string, vscode.FileType][] {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  createDirectory(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  delete(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  rename(oldUri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(oldUri);
  }

  private async show(id: string, uri: vscode.Uri): Promise<Issue> {
    try {
      return await this.backend.show(id);
    } catch {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
  }
}

/** The real VS Code dialogs behind {@link BeadFieldDocsUi}. */
export const vscodeBeadFieldDocsUi: BeadFieldDocsUi = {
  async resolveConflict(id, field) {
    const picked = await vscode.window.showWarningMessage(
      `${id}'s ${FIELD_LABEL[field].toLowerCase()} changed since you opened it.`,
      { modal: true },
      'Overwrite',
      'Compare',
    );
    return picked === 'Overwrite' ? 'overwrite' : picked === 'Compare' ? 'compare' : 'cancel';
  },
  async showDiff(id, field, stored, edited) {
    const left = await vscode.workspace.openTextDocument({ language: 'markdown', content: stored });
    const right = await vscode.workspace.openTextDocument({ language: 'markdown', content: edited });
    await vscode.commands.executeCommand('vscode.diff', left.uri, right.uri, `${id} ${FIELD_LABEL[field]}: stored ↔ edited`);
  },
  showError(message) {
    void vscode.window.showErrorMessage(message);
  },
};
