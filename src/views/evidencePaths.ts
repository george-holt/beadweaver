/**
 * Evidence paths on the review screens (bw-tqme, bw-fwnf): the decision screen (a bead at Merge or Stuck) and the
 * epic close-out panel show repo-relative paths from agent-written evidence. This resolves one against the screen's
 * evidence root and serves the messages its page posts about it -- open the file, reveal it in the OS file manager,
 * copy its absolute path -- each re-checked here, never trusted from the page.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { MainFiles } from '../dispatch/mainFiles';

export interface EvidencePath {
  /** Absolute, inside the root. */
  full: string;
  kind: 'file' | 'folder';
}

/**
 * `rel` as an existing file or folder strictly inside `root`, or undefined: evidence is agent-written, so an
 * absolute path, a `..` escape, the root itself or anything that is neither a file nor a folder is refused.
 */
export function resolveEvidencePath(root: string, rel: string): EvidencePath | undefined {
  if (rel === '' || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    return undefined;
  }
  const full = path.resolve(root, rel);
  const inside = path.relative(path.resolve(root), full);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
    return undefined;
  }
  try {
    const stat = fs.statSync(full);
    return stat.isFile() ? { full, kind: 'file' } : stat.isDirectory() ? { full, kind: 'folder' } : undefined;
  } catch {
    return undefined;
  }
}

/** {@link resolveEvidencePath} for a file only: what a file link opens and what media loads from. */
export function resolveEvidenceFile(root: string, rel: string): string | undefined {
  const p = resolveEvidencePath(root, rel);
  return p?.kind === 'file' ? p.full : undefined;
}

/**
 * Where a screen's evidence paths resolve (bw-axzc.2): a checkout folder, the main ref, or main then a checkout.
 * `resolve` always yields a path that exists on disk (for the main ref, a temp copy of main's version); `kind` only
 * asks, so drawing a page never copies anything.
 */
export interface EvidenceSource {
  kind(rel: string): EvidencePath['kind'] | undefined;
  resolve(rel: string): EvidencePath | undefined;
}

/** A checkout folder as a source (`resolveEvidencePath`). */
export function checkoutSource(root: string): EvidenceSource {
  return { kind: (rel) => resolveEvidencePath(root, rel)?.kind, resolve: (rel) => resolveEvidencePath(root, rel) };
}

/** The main ref as a source; `kind` answers are remembered for this source's life (one render), so make one per render. */
export function mainSource(main: MainFiles): EvidenceSource {
  const kinds = new Map<string, EvidencePath['kind'] | undefined>();
  return {
    kind: (rel) => {
      if (!kinds.has(rel)) {
        kinds.set(rel, main.kind(rel));
      }
      return kinds.get(rel);
    },
    resolve: (rel) => {
      const kind = main.kind(rel);
      const full = kind ? main.materialize(rel) : undefined;
      return kind && full ? { full, kind } : undefined;
    },
  };
}

/** `sources` tried in order; the first that has `rel` answers. */
export function firstSource(...sources: EvidenceSource[]): EvidenceSource {
  return {
    kind: (rel) => sources.reduce<EvidencePath['kind'] | undefined>((found, s) => found ?? s.kind(rel), undefined),
    resolve: (rel) => sources.reduce<EvidencePath | undefined>((found, s) => found ?? s.resolve(rel), undefined),
  };
}

export interface EvidencePathDeps {
  /** Shows the outcome; a refusal starts with "Not ". */
  report(message: string): void;
  /** Opens a resolved file, at a 1-based line when given; defaults to `vscode.open`. */
  openFile?: (uri: vscode.Uri, line?: number) => Thenable<unknown>;
  /** Reveals a resolved file or folder in the OS file manager; defaults to VS Code's `revealFileInOS`. */
  revealInOS?: (uri: vscode.Uri) => Thenable<unknown>;
  /** Puts text on the clipboard; defaults to `vscode.env.clipboard`. */
  copyText?: (text: string) => Thenable<void>;
}

const openWithVscode = (uri: vscode.Uri, line?: number): Thenable<unknown> =>
  vscode.commands.executeCommand('vscode.open', uri, line ? { selection: new vscode.Range(line - 1, 0, line - 1, 0) } : undefined);

const revealWithVscode = (uri: vscode.Uri): Thenable<unknown> => vscode.commands.executeCommand('revealFileInOS', uri);

const copyWithVscode = (text: string): Thenable<void> => vscode.env.clipboard.writeText(text);

/** The message types {@link handleEvidencePathMessage} serves. */
export const EVIDENCE_PATH_MESSAGES: ReadonlySet<unknown> = new Set(['openFile', 'revealPath', 'copyPath']);

/**
 * Serves one `openFile` / `revealPath` / `copyPath` message against `root` (undefined: the screen has no evidence
 * root, so every path is refused). A path that does not resolve -- missing, outside the root, absolute -- is
 * reported, never acted on; `where` names the root in that message when there is none.
 */
export async function handleEvidencePathMessage(
  m: { type?: unknown; path?: unknown; line?: unknown },
  root: string | EvidenceSource | undefined,
  deps: EvidencePathDeps,
  where = "the bead's worktree",
): Promise<void> {
  const rel = typeof m.path === 'string' ? m.path : '';
  const shown = rel || '(no path)';
  const inside = typeof root === 'string' ? root : where;
  const source = typeof root === 'string' ? checkoutSource(root) : root;
  if (m.type === 'openFile') {
    const found = source?.resolve(rel);
    const file = found?.kind === 'file' ? found.full : undefined;
    if (!file) {
      deps.report(`Not opened: ${shown} is not a file inside ${inside}.`);
      return;
    }
    const line = typeof m.line === 'number' && Number.isInteger(m.line) && m.line > 0 ? m.line : undefined;
    await (deps.openFile ?? openWithVscode)(vscode.Uri.file(file), line);
    return;
  }
  const target = source?.resolve(rel);
  if (m.type === 'revealPath') {
    if (!target) {
      deps.report(`Not revealed: ${shown} is not a file or folder inside ${inside}; it may have been moved or deleted.`);
      return;
    }
    await (deps.revealInOS ?? revealWithVscode)(vscode.Uri.file(target.full));
    return;
  }
  if (m.type === 'copyPath') {
    if (!target) {
      deps.report(`Not copied: ${shown} is not a file or folder inside ${inside}; it may have been moved or deleted.`);
      return;
    }
    await (deps.copyText ?? copyWithVscode)(target.full);
    deps.report(`Copied ${target.full}`);
  }
}
