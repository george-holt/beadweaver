/**
 * The human's `main` against what has landed (docs/design/main-authority.md 4.6, epic bw-mjzh): the merge queue never
 * touches the human's `main`, so it falls behind the integration ref (`refs/beadweaver/main`). This reads how far, from
 * local refs only -- no fetch, no ls-remote -- and moves `main` up to the ref when the human presses Update main.
 *
 * Everything git is asked here goes through `LocalMainGit`, a port named for what Beadweaver wants to know (is this an
 * ancestor, what is dirty, fast-forward that ref) and not for the git command that answers it. It has no method that
 * could touch the network. `FakeRepo` implements it in memory, and `localMainGit.contract.ts` holds the fake and the
 * real adapter to the same assertions. No `vscode` import.
 */

import { GitRunner, landedRefName } from './landedRef';

export interface LocalMainBehind {
  /** Commits on the integration ref that local `main` does not have; always > 0 (otherwise the state is `undefined`). */
  behind: number;
  /** Where `main` is checked out, when it is; Update main fast-forwards through that checkout. */
  checkout?: string;
  /**
   * Changed paths in that checkout that Update main would overwrite (bw-dpkj): what makes it refuse. Changes to files the
   * landed commits do not touch, and copies identical to the landed version, are not here. Empty when `main` is not
   * checked out or nothing is in the way.
   */
  dirtyPaths: string[];
  /** Set (with `behind` 0) when git failed reading this (bw-yqxu): the state is unknown, not level. */
  error?: string;
}

const lines = (s: string): string[] => s.split('\n').filter((l) => l !== '');

/** Which of the checkout's changes the move to `to` would overwrite, and which are copies of what it brings (bw-dpkj). */
async function classifyCheckout(git: LocalMainGit, checkout: MainCheckout, to: string): Promise<{ blocking: string[]; identical: string[] }> {
  return checkout.dirtyPaths.length === 0 ? { blocking: [], identical: [] } : git.classifyDirty(checkout.path, checkout.dirtyPaths, to);
}

/** A step that either happened or says why not. */
export type Step = { ok: true } | { ok: false; reason: string };

/** Where the human's `main` is checked out, and what is changed there. */
export interface MainCheckout {
  path: string;
  /** Changed paths, untracked files included. */
  dirtyPaths: string[];
}

/** What Update main and the status bar ask of the repository. Local refs only: nothing here can fetch or push. */
export interface LocalMainGit {
  /** The integration ref's commit, undefined when it does not exist yet. */
  landedTip(): Promise<string | undefined>;
  /** Local `main`'s commit, undefined when there is no local main. */
  mainTip(): Promise<string | undefined>;
  /** Commits on the integration ref that local `main` does not have. */
  commitsBehind(): Promise<number>;
  isAncestor(ancestor: string, of: string): Promise<boolean>;
  /** The working tree `main` is checked out in and its changes, undefined when no worktree has it checked out. */
  checkout(): Promise<MainCheckout | undefined>;
  /**
   * Which of the checkout's changed paths the move to `to` bears on (bw-dpkj): `blocking` ones are touched by the incoming
   * commits and differ from the incoming version, so the move would overwrite them; `identical` ones are touched but
   * byte-identical to the incoming version (a kit install got there first), so nothing is lost by replacing them. A path
   * the incoming commits do not touch is in neither list.
   */
  classifyDirty(checkoutPath: string, dirtyPaths: string[], to: string): Promise<{ blocking: string[]; identical: string[] }>;
  /** Puts the `identical` paths back to what `main` has (tracked) or removes them (untracked), so the fast-forward can write them. */
  discardIdentical(checkoutPath: string, paths: string[]): Promise<Step>;
  /** Fast-forwards the checked-out `main` to `to` through its working tree; refused, changing nothing, when that would overwrite changes. */
  fastForwardCheckout(checkoutPath: string, to: string): Promise<Step>;
  /** Moves local `main` to `to` only if it is still at `expectedOld` (compare-and-swap); for a `main` nothing has checked out. */
  moveMain(to: string, expectedOld: string): Promise<Step>;
}

/** The working tree path `for-each-ref --format=%(worktreepath)` printed, or undefined when it printed none. */
export function parseCheckoutPath(forEachRefOutput: string): string | undefined {
  return lines(forEachRefOutput.trim())[0];
}

/** Paths from `git status --porcelain` output; the runner trims stdout, so the first line may have lost its leading space. */
export function parseDirtyPaths(porcelain: string): string[] {
  return lines(porcelain).map((l) => l.replace(/^[ MADRCU?!]{1,2} /, '').replace(/^"|"$/g, ''));
}

/** The real `LocalMainGit`: one git call per method, no logic of its own (`parseCheckoutPath` and `parseDirtyPaths` hold the parsing). */
export function gitLocalMainGit(run: GitRunner, repo: string, mainRef: string): LocalMainGit {
  const tipOf = async (ref: string): Promise<string | undefined> => {
    const r = await run(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return r.code === 0 && r.stdout !== '' ? r.stdout : undefined;
  };
  return {
    landedTip: () => tipOf(landedRefName(mainRef)),
    mainTip: () => tipOf(`refs/heads/${mainRef}`),
    async commitsBehind() {
      const r = await run(repo, ['rev-list', '--count', `refs/heads/${mainRef}..${landedRefName(mainRef)}`]);
      return r.code === 0 ? parseInt(r.stdout, 10) || 0 : 0;
    },
    isAncestor: async (ancestor, of) => (await run(repo, ['merge-base', '--is-ancestor', ancestor, of])).code === 0,
    async checkout() {
      const r = await run(repo, ['for-each-ref', '--format=%(worktreepath)', `refs/heads/${mainRef}`]);
      const checkoutPath = r.code === 0 ? parseCheckoutPath(r.stdout) : undefined;
      if (checkoutPath === undefined) {
        return undefined;
      }
      const status = await run(checkoutPath, ['status', '--porcelain', '--untracked-files=all']);
      if (status.code !== 0) {
        throw new Error(`git status failed in ${checkoutPath}: ${status.stderr || `exit ${status.code}`}`);
      }
      return { path: checkoutPath, dirtyPaths: parseDirtyPaths(status.stdout) };
    },
    async classifyDirty(checkoutPath, dirtyPaths, to) {
      const diff = await run(checkoutPath, ['diff', '--name-only', '-z', `refs/heads/${mainRef}`, to]);
      if (diff.code !== 0) {
        throw new Error(`git diff failed in ${checkoutPath}: ${diff.stderr || `exit ${diff.code}`}`);
      }
      const incoming = new Set(diff.stdout.split('\0').filter((p) => p !== ''));
      const blocking: string[] = [];
      const identical: string[] = [];
      for (const p of dirtyPaths.filter((d) => incoming.has(d))) {
        const theirs = await run(checkoutPath, ['rev-parse', '--verify', '--quiet', `${to}:${p}`]);
        const mine = await run(checkoutPath, ['hash-object', '--', p]); // through the same filters git applies on checkin
        (theirs.code === 0 && mine.code === 0 && theirs.stdout === mine.stdout ? identical : blocking).push(p);
      }
      return { blocking, identical };
    },
    async discardIdentical(checkoutPath, paths) {
      for (const p of paths) {
        const tracked = (await run(checkoutPath, ['ls-files', '--error-unmatch', '--', p])).code === 0;
        const r = await run(checkoutPath, tracked ? ['checkout', 'HEAD', '--', p] : ['clean', '-f', '--', p]);
        if (r.code !== 0) {
          return { ok: false, reason: `could not discard ${p}, which is identical to what landed: ${r.stderr || `exit ${r.code}`}` };
        }
      }
      return { ok: true };
    },
    async fastForwardCheckout(checkoutPath, to) {
      const r = await run(checkoutPath, ['merge', '--ff-only', to]);
      return r.code === 0 ? { ok: true } : { ok: false, reason: `fast-forward of ${mainRef} failed: ${r.stderr || r.stdout || `exit ${r.code}`}` };
    },
    async moveMain(to, expectedOld) {
      const r = await run(repo, ['update-ref', `refs/heads/${mainRef}`, to, expectedOld]);
      return r.code === 0 ? { ok: true } : { ok: false, reason: `update-ref of ${mainRef} failed: ${r.stderr || `exit ${r.code}`}` };
    },
  };
}

/**
 * How far local `main` is behind the integration ref, with the checkout and dirty paths that bear on Update main.
 * Undefined when level or ahead, or on any git failure (no ref, no main, not a repo) -- never throws.
 */
export async function readLocalMainBehind(git: LocalMainGit, log?: (message: string) => void): Promise<LocalMainBehind | undefined> {
  try {
    if ((await git.landedTip()) === undefined) {
      return undefined;
    }
    const behind = await git.commitsBehind();
    if (!(behind > 0)) {
      return undefined;
    }
    const checkout = await git.checkout();
    const landed = await git.landedTip();
    const blocking = checkout && landed ? (await classifyCheckout(git, checkout, landed)).blocking : [];
    return { behind, ...(checkout ? { checkout: checkout.path } : {}), dirtyPaths: blocking };
  } catch (e) {
    // bw-yqxu: a git failure is not "level": it is logged and carried as `error` so the status bar can say it could not tell.
    const error = e instanceof Error ? e.message : String(e);
    log?.(`[main-behind] could not read how far main is behind what has landed: ${error}`);
    return { behind: 0, dirtyPaths: [], error };
  }
}

/** What the notification after a land says, and its one button. */
export interface MainBehindNotice {
  message: string;
  action: string;
}

/** The notification after a land (design 4.6, bw-yqxu): the commit count and the dirty files that block Update main; none when `main` is level or unreadable. */
export function mainBehindNotice(s: LocalMainBehind | undefined): MainBehindNotice | undefined {
  if (!s || s.error !== undefined || !(s.behind > 0)) {
    return undefined;
  }
  const commits = `${s.behind} commit${s.behind === 1 ? '' : 's'}`;
  const n = s.dirtyPaths.length;
  const listed = s.dirtyPaths.slice(0, TOOLTIP_PATHS).join(', ');
  const blocked =
    n > 0 ? ` Update main will refuse until ${n === 1 ? 'it is' : 'they are'} committed or stashed: ${listed}${n > TOOLTIP_PATHS ? `, and ${n - TOOLTIP_PATHS} more` : ''}.` : '';
  return { message: `A bead landed, and the user’s main is ${commits} behind what has landed.${blocked}`, action: 'Update main' };
}

/** After the queue lands a bead: read local main against the integration ref and build the notice, if there is one to raise. */
export async function noticeAfterLand(git: LocalMainGit, log?: (message: string) => void): Promise<MainBehindNotice | undefined> {
  return mainBehindNotice(await readLocalMainBehind(git, log));
}

export type UpdateMain =
  | { kind: 'level' }
  /** `main` was fast-forwarded `from` -> `to`; `via` says how (the checkout, or the ref alone when nothing has it checked out). */
  | { kind: 'updated'; from: string; to: string; via: 'merge' | 'update-ref' }
  /** `main` is checked out with changes the update would overwrite: it is left exactly as it was, and those paths are named. */
  | { kind: 'refused-dirty'; paths: string[]; checkout: string }
  /** `main` has commits the ref lacks, so it cannot be fast-forwarded. */
  | { kind: 'diverged'; main: string; landed: string }
  | { kind: 'failed'; reason: string };

/**
 * Update main (design 4.6): fast-forwards `main` to the integration ref. Through the checkout (`merge --ff-only`) when
 * `main` is checked out in a clean working tree; by compare-and-swap of `refs/heads/main` when nothing has it checked
 * out; refused, naming the dirty paths, when it is checked out with changes. Local only: it never fetches.
 * `mainRef` only names the branch in messages.
 */
export async function updateMain(git: LocalMainGit, mainRef: string): Promise<UpdateMain> {
  const landed = await git.landedTip();
  if (landed === undefined) {
    return { kind: 'failed', reason: `${landedRefName(mainRef)} does not exist yet; Sync with origin creates it` };
  }
  const main = await git.mainTip();
  if (main === undefined) {
    return { kind: 'failed', reason: `local ${mainRef} does not exist` };
  }
  if (main === landed || (await git.isAncestor(landed, main))) {
    return { kind: 'level' };
  }
  if (!(await git.isAncestor(main, landed))) {
    return { kind: 'diverged', main, landed };
  }
  const checkout = await git.checkout();
  if (checkout === undefined) {
    const moved = await git.moveMain(landed, main);
    return moved.ok ? { kind: 'updated', from: main, to: landed, via: 'update-ref' } : { kind: 'failed', reason: moved.reason };
  }
  const { blocking, identical } = await classifyCheckout(git, checkout, landed);
  if (blocking.length > 0) {
    return { kind: 'refused-dirty', paths: blocking, checkout: checkout.path };
  }
  if (identical.length > 0) {
    const discarded = await git.discardIdentical(checkout.path, identical);
    if (!discarded.ok) {
      return { kind: 'failed', reason: discarded.reason };
    }
  }
  const moved = await git.fastForwardCheckout(checkout.path, landed);
  return moved.ok ? { kind: 'updated', from: main, to: landed, via: 'merge' } : { kind: 'failed', reason: moved.reason };
}

/** The status bar's words: empty when there is nothing to say. */
export function localMainBehindText(s: LocalMainBehind | undefined): string {
  if (!s) {
    return '';
  }
  if (s.error !== undefined) {
    return '$(warning) main unread';
  }
  // Short on purpose (bw-gzbe): what blocks Update main lives in the tooltip.
  return `$(warning) ${s.behind} behind main`;
}

/** How many dirty paths the tooltip names before "and N more" (bw-gzbe). */
const TOOLTIP_PATHS = 3;

/** The tooltip line: the commit count, what blocks Update main and by how many files, and the two verbs. */
export function localMainBehindTooltip(s: LocalMainBehind | undefined): string {
  if (!s) {
    return '';
  }
  if (s.error !== undefined) {
    return `Beadweaver could not read how far the user’s main is behind what has landed: ${s.error}. See the Beadweaver output channel.`;
  }
  const commits = `${s.behind} commit${s.behind === 1 ? '' : 's'}`;
  const n = s.dirtyPaths.length;
  const listed = s.dirtyPaths.slice(0, TOOLTIP_PATHS).join(', ');
  const how =
    n > 0
      ? `Update main is blocked by ${n} changed file${n === 1 ? '' : 's'} and will refuse until ${n === 1 ? 'it is' : 'they are'} committed or stashed: ${listed}${n > TOOLTIP_PATHS ? `, and ${n - TOOLTIP_PATHS} more` : ''}.`
      : 'Run Beadweaver: Update main to fast-forward it.';
  return `The user’s main is ${commits} behind what has landed (read from local refs; nothing was fetched). ${how} Beadweaver: Sync with origin catches the landed ref up with origin; git pull works too.`;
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
