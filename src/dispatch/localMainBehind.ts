/**
 * The human's `main` against what has landed (docs/design/main-authority.md 4.6, epic bw-mjzh): the merge queue never
 * touches the human's `main`, so it falls behind the integration ref (`refs/beadweaver/main`). This reads how far, from
 * local refs only -- no fetch, no ls-remote -- and moves `main` up to the ref when the human presses Update main.
 *
 * Every git call goes through a `GitRunner`, so a test can hand in one that throws on `fetch` and `ls-remote` and
 * prove a read never touches the network. No `vscode` import.
 */

import { GitRunner, landedRefName, readLandedRef } from './landedRef';

export interface LocalMainBehind {
  /** Commits on the integration ref that local `main` does not have; always > 0 (otherwise the state is `undefined`). */
  behind: number;
  /** Where `main` is checked out, when it is; Update main fast-forwards through that checkout. */
  checkout?: string;
  /** Dirty paths in that checkout: what makes Update main refuse. Empty when `main` is not checked out or is clean. */
  dirtyPaths: string[];
}

const lines = (s: string): string[] => s.split('\n').filter((l) => l !== '');

/** The working tree `main` is checked out in (any worktree of the repo), or undefined when it is not checked out. */
async function checkoutOf(run: GitRunner, repo: string, mainRef: string): Promise<string | undefined> {
  const r = await run(repo, ['for-each-ref', '--format=%(worktreepath)', `refs/heads/${mainRef}`]);
  return r.code === 0 && r.stdout !== '' ? r.stdout : undefined;
}

/** Dirty paths of the working tree at `dir`, untracked files included. */
async function dirtyPathsIn(run: GitRunner, dir: string): Promise<string[]> {
  // `--porcelain` lines are `XY path`; the runner trims stdout, so the first line may have lost its leading space.
  const r = await run(dir, ['status', '--porcelain', '--untracked-files=all']);
  if (r.code !== 0) {
    throw new Error(`git status failed in ${dir}: ${r.stderr || `exit ${r.code}`}`);
  }
  return lines(r.stdout).map((l) => l.replace(/^[ MADRCU?!]{1,2} /, '').replace(/^"|"$/g, ''));
}

/**
 * How far local `main` is behind the integration ref, with the checkout and dirty paths that bear on Update main.
 * Undefined when level or ahead, or on any git failure (no ref, no main, not a repo) -- never throws.
 */
export async function readLocalMainBehind(run: GitRunner, repo: string, mainRef = 'main'): Promise<LocalMainBehind | undefined> {
  try {
    if ((await readLandedRef(run, repo, mainRef)) === undefined) {
      return undefined;
    }
    const count = await run(repo, ['rev-list', '--count', `refs/heads/${mainRef}..${landedRefName(mainRef)}`]);
    const behind = count.code === 0 ? parseInt(count.stdout, 10) : 0;
    if (!(behind > 0)) {
      return undefined;
    }
    const checkout = await checkoutOf(run, repo, mainRef);
    return { behind, ...(checkout ? { checkout } : {}), dirtyPaths: checkout ? await dirtyPathsIn(run, checkout) : [] };
  } catch {
    return undefined;
  }
}

export type UpdateMain =
  | { kind: 'level' }
  /** `main` was fast-forwarded `from` -> `to`; `via` says how (the checkout, or the ref alone when nothing has it checked out). */
  | { kind: 'updated'; from: string; to: string; via: 'merge' | 'update-ref' }
  /** `main` is checked out with changes: it is left exactly as it was, and the dirty paths are named. */
  | { kind: 'refused-dirty'; paths: string[]; checkout: string }
  /** `main` has commits the ref lacks, so it cannot be fast-forwarded. */
  | { kind: 'diverged'; main: string; landed: string }
  | { kind: 'failed'; reason: string };

/**
 * Update main (design 4.6): fast-forwards `main` to the integration ref. Through the checkout (`merge --ff-only`) when
 * `main` is checked out in a clean working tree; by compare-and-swap of `refs/heads/main` when nothing has it checked
 * out; refused, naming the dirty paths, when it is checked out with changes. Local only: it never fetches.
 */
export async function updateMain(run: GitRunner, repo: string, mainRef = 'main'): Promise<UpdateMain> {
  const landed = await readLandedRef(run, repo, mainRef);
  if (landed === undefined) {
    return { kind: 'failed', reason: `${landedRefName(mainRef)} does not exist yet; Sync with origin creates it` };
  }
  const head = await run(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${mainRef}^{commit}`]);
  if (head.code !== 0 || head.stdout === '') {
    return { kind: 'failed', reason: `local ${mainRef} does not exist` };
  }
  const main = head.stdout;
  if (main === landed || (await run(repo, ['merge-base', '--is-ancestor', landed, main])).code === 0) {
    return { kind: 'level' };
  }
  if ((await run(repo, ['merge-base', '--is-ancestor', main, landed])).code !== 0) {
    return { kind: 'diverged', main, landed };
  }
  const checkout = await checkoutOf(run, repo, mainRef);
  if (checkout === undefined) {
    const r = await run(repo, ['update-ref', `refs/heads/${mainRef}`, landed, main]);
    return r.code === 0 ? { kind: 'updated', from: main, to: landed, via: 'update-ref' } : { kind: 'failed', reason: `update-ref of ${mainRef} failed: ${r.stderr || `exit ${r.code}`}` };
  }
  const dirty = await dirtyPathsIn(run, checkout);
  if (dirty.length > 0) {
    return { kind: 'refused-dirty', paths: dirty, checkout };
  }
  const r = await run(checkout, ['merge', '--ff-only', landed]);
  return r.code === 0 ? { kind: 'updated', from: main, to: landed, via: 'merge' } : { kind: 'failed', reason: `fast-forward of ${mainRef} failed: ${r.stderr || r.stdout || `exit ${r.code}`}` };
}

/** The status bar's words: empty when there is nothing to say. */
export function localMainBehindText(s: LocalMainBehind | undefined): string {
  if (!s) {
    return '';
  }
  const by = s.dirtyPaths.length > 0 ? `, Update main blocked by ${s.dirtyPaths.length} changed file${s.dirtyPaths.length === 1 ? '' : 's'}` : '';
  return `$(warning) main ${s.behind} behind what landed${by}`;
}

/** The tooltip line: the same facts, and the two verbs. */
export function localMainBehindTooltip(s: LocalMainBehind | undefined): string {
  if (!s) {
    return '';
  }
  const commits = `${s.behind} commit${s.behind === 1 ? '' : 's'}`;
  const how =
    s.dirtyPaths.length > 0
      ? `Update main will refuse until these are committed or stashed: ${s.dirtyPaths.join(', ')}.`
      : 'Run Beadweaver: Update main to fast-forward it.';
  return `Your main is ${commits} behind what has landed (read from local refs; nothing was fetched). ${how} Beadweaver: Sync with origin catches the landed ref up with origin; git pull works too.`;
}

/** One line for the Update main verb. */
export function describeUpdateMain(u: UpdateMain): string {
  switch (u.kind) {
    case 'level':
      return 'main is already level with what has landed.';
    case 'updated':
      return `Updated main to ${u.to.slice(0, 8)}${u.via === 'merge' ? '' : ' (not checked out, so only the branch moved)'}.`;
    case 'refused-dirty':
      return `Update main refused: main is checked out in ${u.checkout} with changes to ${u.paths.join(', ')}. Commit or stash them, then try again.`;
    case 'diverged':
      return `Update main refused: main (${u.main.slice(0, 8)}) has commits that have not landed, so it cannot be fast-forwarded to ${u.landed.slice(0, 8)}. Use git pull or rebase.`;
    case 'failed':
      return `Update main failed: ${u.reason}`;
  }
}
