/**
 * The read-only documents behind the decision page's file diffs (bw-xjhp.7): `beadweaver-git:/<path>?<rev>` is a file as
 * git has it at `rev`, served from git objects (`dispatch/fileDiff.ts readGitFile`), never from a file on disk. The URI
 * carries no repository: the provider reads the one the extension has open, so a URI built elsewhere cannot point it at
 * another.
 */

import * as vscode from 'vscode';
import { GitFile, readGitFile } from '../dispatch/fileDiff';
import { GitRunner } from '../dispatch/landedRef';

export const GIT_CONTENT_SCHEME = 'beadweaver-git';

export const gitUri = (f: GitFile): vscode.Uri => vscode.Uri.from({ scheme: GIT_CONTENT_SCHEME, path: `/${f.path}`, query: f.rev });

export function registerGitContent(run: GitRunner, repoRoot: () => string | undefined): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(GIT_CONTENT_SCHEME, {
    async provideTextDocumentContent(uri) {
      const repo = repoRoot();
      return repo === undefined ? '' : readGitFile(run, repo, uri.query, uri.path.replace(/^\//, ''));
    },
  });
}

/** Opens `left` against `right` in VS Code's diff editor; both are {@link gitUri}s, so both are read-only. */
export const openDiffWithVscode = (left: vscode.Uri, right: vscode.Uri, title: string): Thenable<unknown> =>
  vscode.commands.executeCommand('vscode.diff', left, right, title);
