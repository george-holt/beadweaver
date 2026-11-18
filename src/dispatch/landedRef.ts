/**
 * The integration ref (docs/design/main-authority.md sections 4.1 and 4.2, epic bw-mjzh): what has landed is a
 * local fact the merge queue owns, kept in `refs/beadweaver/<mainRef>` -- outside `refs/heads/`, so nothing can
 * check it out and pin or refuse its update. Every read of "is this on main" is one local git call on this ref;
 * the only network git here is the bootstrap's single fetch, when the ref does not exist yet.
 *
 * Every git call goes through a `GitRunner`, so a test can hand in one that throws on `fetch` and `ls-remote`
 * and prove a read never touches the network (R2).
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { TRANSPORT_ERROR } from './mergeQueue';

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git in `cwd` with no shell and resolves with the exit code; rejects only when git cannot be spawned. */
export type GitRunner = (cwd: string, args: string[]) => Promise<GitResult>;

/**
 * One reconcile pass's memo of the landed ref (bw-ygrr): the first read stores its promise here and every later
 * read in the same pass awaits it, so checking N beads resolves `refs/beadweaver/main` once, not N times.
 */
export interface LandedPass {
  landed?: Promise<string>;
}

/** `refs/beadweaver/<mainRef>`: `refs/beadweaver/main`, or `refs/beadweaver/master` where the repo's main branch is master. */
export function landedRefName(mainRef: string): string {
  return `refs/beadweaver/${mainRef}`;
}

/** The commit the ref points at, or undefined when it does not exist. One local git call. */
export async function readLandedRef(run: GitRunner, repo: string, mainRef: string): Promise<string | undefined> {
  const r = await run(repo, ['rev-parse', '--verify', '--quiet', `${landedRefName(mainRef)}^{commit}`]);
  return r.code === 0 && r.stdout !== '' ? r.stdout : undefined;
}

export interface Bootstrapped {
  sha: string;
  /** True when this call created the ref; false when it already existed (and nothing was fetched). */
  created: boolean;
  /** Where a created ref was seeded from. */
  source?: 'origin' | 'local';
}

/**
 * Makes sure the ref exists and returns it. Missing: with an `origin`, one fetch of `origin/<mainRef>` seeds it at
 * that tip; without one, local `<mainRef>` does. An existing ref is returned as it is -- bootstrap never moves
 * it, and an existing ref costs no network. Creation is itself a compare-and-swap against "absent" (the all-zero
 * old value), so two windows bootstrapping at once end with one ref and no overwrite.
 */
export async function bootstrapLandedRef(run: GitRunner, repo: string, mainRef: string, opts: { localOnly?: boolean } = {}): Promise<Bootstrapped> {
  const existing = await readLandedRef(run, repo, mainRef);
  if (existing !== undefined) {
    return { sha: existing, created: false };
  }
  // bw-aakf: a repo that lands locally (Stealth) fetches and pushes nothing, and its target branch may exist only
  // locally, so `origin/<mainRef>` is never read: the ref is seeded from the local branch even when origin exists.
  const hasOrigin = opts.localOnly !== true && (await run(repo, ['remote', 'get-url', 'origin'])).code === 0;
  let seed: string;
  if (hasOrigin) {
    const fetch = await run(repo, ['fetch', 'origin', mainRef]);
    if (fetch.code !== 0) {
      throw new Error(`fetch of origin ${mainRef} failed: ${fetch.stderr || fetch.stdout}`);
    }
    seed = await resolve(run, repo, 'FETCH_HEAD^{commit}');
  } else {
    seed = await resolve(run, repo, `refs/heads/${mainRef}^{commit}`);
  }
  const created = await run(repo, ['update-ref', landedRefName(mainRef), seed, ZERO]);
  if (created.code !== 0) {
    const raced = await readLandedRef(run, repo, mainRef); // another window created it between our read and our swap
    if (raced !== undefined) {
      return { sha: raced, created: false };
    }
    throw new Error(`creating ${landedRefName(mainRef)} failed: ${created.stderr || `exit ${created.code}`}`);
  }
  return { sha: seed, created: true, source: hasOrigin ? 'origin' : 'local' };
}

const ZERO = '0000000000000000000000000000000000000000';

async function resolve(run: GitRunner, repo: string, rev: string): Promise<string> {
  const r = await run(repo, ['rev-parse', '--verify', '--quiet', rev]);
  if (r.code !== 0 || r.stdout === '') {
    throw new Error(`cannot resolve ${rev} to bootstrap ${rev.startsWith('refs/heads/') ? 'from local main' : 'from origin'}: ${r.stderr || `exit ${r.code}`}`);
  }
  return r.stdout;
}

export type UpdateResult = { ok: true } | { ok: false; current: string | undefined };

/**
 * Moves the ref to `next` only if it still points at `expectedOld` (`git update-ref <ref> <new> <old>`). A stale
 * `expectedOld` fails and leaves the ref exactly as it was; `current` is what it holds now, for the caller to
 * re-read from and retry.
 */
export async function updateLandedRef(run: GitRunner, repo: string, mainRef: string, next: string, expectedOld: string): Promise<UpdateResult> {
  const r = await run(repo, ['update-ref', landedRefName(mainRef), next, expectedOld]);
  if (r.code === 0) {
    return { ok: true };
  }
  return { ok: false, current: await readLandedRef(run, repo, mainRef) };
}

export type PushLanded =
  | { kind: 'no-origin' }
  /** `tip` is set when a catch-up replayed the ref under this push: the ref's tip is no longer the one the land swapped in. */
  | { kind: 'pushed'; tip?: string }
  /** Origin could not be reached: the land stands on the ref and is pushed by a later push of the ref. */
  | { kind: 'pending'; reason: string; tip?: string }
  /** Origin answered and declined (it moved, or a hook refused); the ref is back at the land's base. */
  | { kind: 'rejected'; reason: string };

const pushRefspec = (mainRef: string): string => `${landedRefName(mainRef)}:refs/heads/${mainRef}`;

/**
 * Pushes the ref to origin's main, plain and never forced (design 4.3): `git push origin refs/beadweaver/<main>:refs/heads/<main>`.
 * The push carries everything on the ref, so a land that was pending is pushed by whichever push comes next.
 *
 * A rejection means origin's main moved without us (design 4.4): one catch-up runs (the ref's local lands replayed
 * onto origin's tip, then pushed), and the land counts as pushed under its new tip. If the catch-up cannot (history
 * rewritten, a replay conflict, a second race) the ref goes back to `land.base`, only if nothing else has moved it
 * since, and the land is rejected with the catch-up's reason.
 */
export async function pushLandedRef(run: GitRunner, repo: string, mainRef: string, land: { base: string; tip: string }): Promise<PushLanded> {
  if ((await run(repo, ['remote', 'get-url', 'origin'])).code !== 0) {
    return { kind: 'no-origin' };
  }
  const push = await run(repo, ['push', 'origin', pushRefspec(mainRef)]);
  if (push.code === 0) {
    return { kind: 'pushed' };
  }
  const reason = `push of ${mainRef} failed: ${push.stderr || push.stdout}`;
  if (TRANSPORT_ERROR.test(reason)) {
    return { kind: 'pending', reason };
  }
  const caught = await catchUpLandedRef(run, repo, mainRef);
  if (caught.kind === 'replayed') {
    if (caught.pushed === 'pushed') {
      return { kind: 'pushed', tip: caught.to };
    }
    // The ref was replayed, so the land now stands on it under a new tip and cannot be taken back; the push did not
    // get through (origin unreachable, or it moved yet again), so the next push of the ref carries it.
    return { kind: 'pending', tip: caught.to, reason: `the catch-up replayed the ref but its push did not reach origin: ${caught.pushReason ?? ''}` };
  }
  // Nothing replayed under this land: take it back off the ref, only if nothing else has moved the ref since.
  if ((await readLandedRef(run, repo, mainRef)) === land.tip) {
    await updateLandedRef(run, repo, mainRef, land.base, land.tip);
  }
  if (caught.kind === 'refused' || caught.kind === 'conflict') {
    return { kind: 'rejected', reason: `${caught.reason}; this land is taken back off the ref, which is back at ${land.base}` };
  }
  return { kind: 'rejected', reason: caught.kind === 'unreachable' ? `${reason} (catch-up: ${caught.reason})` : reason };
}

export type CatchUp =
  | { kind: 'no-origin' }
  /** bw-aakf: the repo lands locally (Stealth), so origin is never read. */
  | { kind: 'local-landing' }
  /** Origin is level with the ref or behind it: nothing to do (a pending push is the next push's, not this one's). */
  | { kind: 'nothing' }
  | { kind: 'fast-forwarded'; from: string; to: string }
  /** `count` local lands were replayed onto origin's tip, `from` -> `to` on the ref; `pushed` says whether the ref then reached origin. */
  | { kind: 'replayed'; count: number; from: string; to: string; pushed: 'pushed' | 'pending' | 'rejected'; pushReason?: string }
  /** Origin's history does not contain the ref's base (it was rewritten): the ref is left as it is. */
  | { kind: 'refused'; reason: string; refTip: string; originTip: string }
  /** A replayed land conflicts with what is on origin: the ref is left as it is. `subject` is that land's commit message. */
  | { kind: 'conflict'; reason: string; commit: string; subject: string; refTip: string; originTip: string }
  /** Origin could not be fetched. */
  | { kind: 'unreachable'; reason: string };

const REPLAY_IDENTITY = ['-c', 'user.name=beadweaver', '-c', 'user.email=beadweaver@localhost', '-c', 'commit.gpgsign=false'];

/**
 * The catch-up (design 4.4): the one place origin is read after bootstrap. Fetches origin's `<mainRef>` once and
 * compares it with the ref:
 *
 * - origin level with or behind the ref: nothing;
 * - ref behind origin: fast-forward by compare-and-swap;
 * - diverged: the ref's lands since the common ancestor are replayed onto origin's tip with
 *   `rebase --onto` in a temporary detached worktree (each land is one commit, so one replayed commit each), the ref
 *   is swapped to the result and pushed. A conflict aborts the replay and leaves the ref alone, naming the commit;
 * - a rewrite is refused: no common ancestor, or origin's previously fetched tip is no longer in its history.
 *
 * Callers: a rejected push (inside `pushLandedRef`), activation, the timer and the Sync with origin verb. Never a
 * store change, never per bead.
 */
export async function catchUpLandedRef(run: GitRunner, repo: string, mainRef: string): Promise<CatchUp> {
  if ((await run(repo, ['remote', 'get-url', 'origin'])).code !== 0) {
    return { kind: 'no-origin' };
  }
  const refTip = (await bootstrapLandedRef(run, repo, mainRef)).sha;
  const previous = await run(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${mainRef}^{commit}`]);
  const fetch = await run(repo, ['fetch', 'origin', mainRef]);
  if (fetch.code !== 0) {
    return { kind: 'unreachable', reason: fetch.stderr || fetch.stdout || `fetch exited ${fetch.code}` };
  }
  const originTip = await resolve(run, repo, 'FETCH_HEAD^{commit}');
  const isAncestor = async (a: string, b: string): Promise<boolean> => (await run(repo, ['merge-base', '--is-ancestor', a, b])).code === 0;

  if (originTip === refTip || (await isAncestor(originTip, refTip))) {
    return { kind: 'nothing' };
  }
  const refused = (why: string): CatchUp => ({
    kind: 'refused',
    refTip,
    originTip,
    reason: `catch-up refused: ${why}; the integration ref ${landedRefName(mainRef)} stays at ${refTip} and origin's ${mainRef} is at ${originTip}`,
  });
  if (previous.code === 0 && previous.stdout !== '' && previous.stdout !== originTip && !(await isAncestor(previous.stdout, originTip))) {
    return refused(`origin's ${mainRef} no longer contains the tip fetched before (${previous.stdout}): its history was rewritten`);
  }
  if (await isAncestor(refTip, originTip)) {
    const swapped = await updateLandedRef(run, repo, mainRef, originTip, refTip);
    return swapped.ok ? { kind: 'fast-forwarded', from: refTip, to: originTip } : { kind: 'nothing' }; // another updater moved it: its move stands
  }
  const mb = await run(repo, ['merge-base', refTip, originTip]);
  if (mb.code !== 0 || mb.stdout === '') {
    return refused(`origin's ${mainRef} shares no history with the ref's base`);
  }
  const count = Number((await run(repo, ['rev-list', '--count', '--no-merges', `${mb.stdout}..${refTip}`])).stdout);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bw-catchup-'));
  try {
    const add = await run(repo, ['worktree', 'add', '--detach', dir, refTip]);
    if (add.code !== 0) {
      return { kind: 'unreachable', reason: `could not make the replay worktree: ${add.stderr || add.stdout}` };
    }
    // A `merge` land (design 4.9, bw-mjzh.7) is a merge commit over the bead's own commits; a rebase would rewrite those
    // commits, so the branch tip would stop being an ancestor of main. Any merge among the lands is caught up by merging
    // origin's tip into the ref instead, which rewrites nothing: every recorded `merged_commit` stays on the ref.
    const hasMergeLand = (await run(repo, ['rev-list', '--merges', '-n', '1', `${mb.stdout}..${refTip}`])).stdout !== '';
    const rebase = hasMergeLand
      ? await run(dir, [...REPLAY_IDENTITY, 'merge', '--no-ff', '--no-edit', '-m', `Merge origin's ${mainRef} into ${landedRefName(mainRef)}`, originTip])
      : await run(dir, [...REPLAY_IDENTITY, 'rebase', '--onto', originTip, mb.stdout]);
    if (rebase.code !== 0 && hasMergeLand) {
      await run(dir, ['merge', '--abort']);
      return {
        kind: 'conflict',
        commit: '',
        subject: '',
        refTip,
        originTip,
        reason: `catch-up merge conflict: origin's ${mainRef} at ${originTip} does not merge with the lands on the integration ref; the integration ref ${landedRefName(mainRef)} stays at ${refTip}`,
      };
    }
    if (rebase.code !== 0) {
      const stopped = await run(dir, ['rev-parse', '--verify', '--quiet', 'REBASE_HEAD']);
      const commit = stopped.code === 0 ? stopped.stdout : '';
      const subject = commit === '' ? '' : (await run(dir, ['log', '-1', '--format=%B', commit])).stdout;
      await run(dir, ['rebase', '--abort']);
      return {
        kind: 'conflict',
        commit,
        subject,
        refTip,
        originTip,
        reason: `catch-up replay conflict: ${commit === '' ? 'a land' : `${commit} (${subject.split('\n')[0]})`} does not apply on origin's ${mainRef} at ${originTip}; the integration ref ${landedRefName(mainRef)} stays at ${refTip}`,
      };
    }
    const to = (await run(dir, ['rev-parse', 'HEAD'])).stdout;
    const swapped = await updateLandedRef(run, repo, mainRef, to, refTip);
    if (!swapped.ok) {
      return { kind: 'nothing' }; // another land moved the ref while we replayed; its own push will catch up
    }
    const push = await run(repo, ['push', 'origin', pushRefspec(mainRef)]);
    if (push.code === 0) {
      return { kind: 'replayed', count, from: refTip, to, pushed: 'pushed' };
    }
    const pushReason = push.stderr || push.stdout;
    return { kind: 'replayed', count, from: refTip, to, pushed: TRANSPORT_ERROR.test(pushReason) ? 'pending' : 'rejected', pushReason };
  } finally {
    await run(repo, ['worktree', 'remove', '--force', dir]);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    await run(repo, ['worktree', 'prune']);
  }
}

/** One line for the Sync with origin verb. */
export function describeCatchUp(c: CatchUp): string {
  switch (c.kind) {
    case 'no-origin':
      return 'Nothing to do: this repository has no origin.';
    case 'local-landing':
      return 'Nothing to do: this repository lands locally, so origin is not read.';
    case 'nothing':
      return 'Nothing to do: origin has nothing the integration ref lacks.';
    case 'fast-forwarded':
      return `Fast-forwarded the integration ref to origin's tip ${c.to.slice(0, 8)}.`;
    case 'replayed':
      return `Replayed ${c.count} local land${c.count === 1 ? '' : 's'} onto origin's tip${c.pushed === 'pushed' ? ' and pushed' : c.pushed === 'pending' ? '; origin could not be reached for the push, the next push carries it' : `; the push was rejected (${c.pushReason ?? 'origin moved again'})`}.`;
    case 'refused':
    case 'conflict':
      return c.reason;
    case 'unreachable':
      return `Could not reach origin: ${c.reason}`;
  }
}

/**
 * Records a commit the queue has just put on origin as landed: bootstraps the ref if need be, then swaps it to
 * `tip`, retrying once from a re-read when another updater moved it first. Used by the land paths until they
 * land on the ref themselves (bw-mjzh.2).
 */
export async function advanceLandedRef(run: GitRunner, repo: string, mainRef: string, tip: string): Promise<UpdateResult> {
  let current = (await bootstrapLandedRef(run, repo, mainRef)).sha;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (current === tip) {
      return { ok: true };
    }
    const swapped = await updateLandedRef(run, repo, mainRef, tip, current);
    if (swapped.ok) {
      return swapped;
    }
    if (swapped.current === undefined) {
      return swapped;
    }
    current = swapped.current;
  }
  return { ok: false, current };
}
