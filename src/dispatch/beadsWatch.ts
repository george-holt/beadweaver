import * as vscode from 'vscode';

/**
 * What in a Beads workspace can mean "the issues changed": `.beads/*` (the export, metadata,
 * config) and the embedded Dolt store under `.beads/embeddeddolt/**`. Deliberately not `.beads/**`:
 * bead worktrees live under `.beads/worktrees/` and their churn (every file an agent edits) is not
 * issue data, so the extension host never even receives those events.
 */
export const BEADS_WATCH_GLOBS = ['.beads/*', '.beads/embeddeddolt/**'] as const;

/** Calls `onEvent` for each create/change/delete under the globs above in `folder`. */
export function watchBeadsFolder(folder: vscode.Uri, onEvent: (uri: vscode.Uri) => void): vscode.Disposable {
  const watchers = BEADS_WATCH_GLOBS.map((glob) => vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, glob)));
  // `.beads/*` also matches the `worktrees` directory itself, being created or removed.
  const deliver = (uri: vscode.Uri) => {
    if (!/[\\/]\.beads[\\/]worktrees$/.test(uri.fsPath)) {
      onEvent(uri);
    }
  };
  return vscode.Disposable.from(
    ...watchers,
    ...watchers.flatMap((w) => [w.onDidChange(deliver), w.onDidCreate(deliver), w.onDidDelete(deliver)]),
  );
}
