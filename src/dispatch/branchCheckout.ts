/**
 * A bead branch checked out in the main checkout (bw-axzc.3). Git refuses to put `bead/<id>` in a second worktree while
 * the human has it checked out in the main one, and refuses to delete it too; both surface as git's own "already checked
 * out" / "cannot delete branch ... used by worktree" text. This names the situation plainly and carries the two ways out.
 * No `vscode` import. Mirrors kit/hooks/lib/git-workspace.js `checkedOutInMainMessage`.
 */

import * as fs from 'fs';
import * as path from 'path';

// bw-bygh: git lists worktrees by real path; macOS temp folders sit behind a symlink (/var -> /private/var), so resolve both sides.
const real = (p: string): string => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
const same = (a: string, b: string) => real(a).replace(/\\/g, '/').toLowerCase() === real(b).replace(/\\/g, '/').toLowerCase();

/** The plain sentence: where the branch is checked out, and the two ways out. */
export function checkedOutInMainMessage(branch: string, checkout: string): string {
  return `${branch} is checked out in ${checkout.replace(/\\/g, '/')}; switch it to another branch, or use Open bead worktree`;
}

/** Thrown by `BeadWorkspaces.ensure` when the bead's branch is checked out in the main checkout rather than in its own worktree. */
export class BranchCheckedOutError extends Error {
  /** The reason code of a failed span or latency sample (src/metrics/reason.ts). */
  readonly reasonCode = 'branch-checked-out';
  constructor(
    readonly branch: string,
    readonly checkout: string,
  ) {
    super(checkedOutInMainMessage(branch, checkout));
    this.name = 'BranchCheckedOutError';
  }
}

/** Where `branch` is checked out among `git worktree list --porcelain` blocks, if it is the main checkout (the first entry). */
export function mainCheckoutHolding(listing: string, branch: string, repoRoot: string): string | undefined {
  const blocks = listing.split(/\r?\n\r?\n/).filter((b) => b.trim());
  for (const block of blocks) {
    const where = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
    const on = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim();
    if (where !== undefined && on === branch && same(where, repoRoot)) {
      return where;
    }
  }
  return undefined;
}
