import * as vscode from 'vscode';
import { traceSync } from '../metrics/trace';

/**
 * What in a Beads workspace can mean "the issues changed": `.beads/*` (the export, metadata,
 * config) and the embedded Dolt store under `.beads/embeddeddolt/**`. Deliberately not `.beads/**`:
 * bead worktrees live under `.beads/worktrees/` and their churn (every file an agent edits) is not
 * issue data, so the extension host never even receives those events.
 */
export const BEADS_WATCH_GLOBS = ['.beads/*', '.beads/embeddeddolt/**'] as const;

/**
 * The files directly in an embedded store's `.dolt/noms/` (journal.idx, manifest, nbs_manifest_*, the
 * `vvvv…` journal) that a plain `bd` read rewrites (bw-qvwf: about three events per call). Delivering
 * them made every read of the extension trigger a refresh and a panel render, which read again (bw-ehkh).
 * A real write also rewrites `.beads/issues.jsonl` and `last-touched`, which `.beads/*` still delivers.
 * `noms/oldgen/**` and everything else under the store stays delivered.
 */
const OWN_READ_CHURN = /[\\/]\.beads[\\/]embeddeddolt[\\/].*[\\/]\.dolt[\\/]noms[\\/][^\\/]+$/;

export function isOwnReadChurn(fsPath: string): boolean {
  return OWN_READ_CHURN.test(fsPath);
}

/** The slice of `vscode.FileSystemWatcher` that `watchBeadsFolder` needs; a test can inject a fake. */
export interface BeadsFolderWatcher {
  onDidChange: vscode.Event<vscode.Uri>;
  onDidCreate: vscode.Event<vscode.Uri>;
  onDidDelete: vscode.Event<vscode.Uri>;
  dispose(): void;
}

/**
 * Calls `onEvent` for each create/change/delete under the globs above in `folder`. `createWatcher`
 * defaults to the real `vscode.workspace.createFileSystemWatcher`; tests inject a deterministic fake
 * instead of depending on real file-system watcher timing.
 */
export function watchBeadsFolder(
  folder: vscode.Uri,
  onEvent: (uri: vscode.Uri) => void,
  createWatcher: (pattern: vscode.RelativePattern) => BeadsFolderWatcher = (pattern) => vscode.workspace.createFileSystemWatcher(pattern),
): vscode.Disposable {
  const watchers = BEADS_WATCH_GLOBS.map((glob) => createWatcher(new vscode.RelativePattern(folder, glob)));
  // `.beads/*` also matches the `worktrees` directory itself, being created or removed.
  const deliver = (uri: vscode.Uri) => {
    if (!/[\\/]\.beads[\\/]worktrees$/.test(uri.fsPath) && !isOwnReadChurn(uri.fsPath)) {
      traceSync('beads file event', 'trigger', { trigger: 'watcher', file: uri.fsPath }, () => onEvent(uri));
    }
  };
  return vscode.Disposable.from(
    ...watchers,
    ...watchers.flatMap((w) => [w.onDidChange(deliver), w.onDidCreate(deliver), w.onDidDelete(deliver)]),
  );
}
