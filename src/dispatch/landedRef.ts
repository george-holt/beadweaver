/**
 * The integration ref (docs/design/main-authority.md sections 4.1 and 4.2, epic bw-mjzh): what has landed is a
 * local fact the merge queue owns, kept in `refs/beadweaver/<mainRef>` -- outside `refs/heads/`, so nothing can
 * check it out and pin or refuse its update. Every read of "is this on main" is one local git call on this ref;
 * the only network git here is the bootstrap's single fetch, when the ref does not exist yet.
 *
 * Every git call goes through a `GitRunner`, so a test can hand in one that throws on `fetch` and `ls-remote`
 * and prove a read never touches the network (R2).
 */

import { TRANSPORT_ERROR } from './mergeQueue';

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git in `cwd` with no shell and resolves with the exit code; rejects only when git cannot be spawned. */
export type GitRunner = (cwd: string, args: string[]) => Promise<GitResult>;

/** `refs/beadweaver/main` for `mainRef` `main` (`master` where the repo uses it). */
export function landedRefName(mainRef = 'main'): string {
  return `refs/beadweaver/${mainRef}`;
}

/** The commit the ref points at, or undefined when it does not exist. One local git call. */
export async function readLandedRef(run: GitRunner, repo: string, mainRef = 'main'): Promise<string | undefined> {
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
export async function bootstrapLandedRef(run: GitRunner, repo: string, mainRef = 'main'): Promise<Bootstrapped> {
  const existing = await readLandedRef(run, repo, mainRef);
  if (existing !== undefined) {
    return { sha: existing, created: false };
  }
  const hasOrigin = (await run(repo, ['remote', 'get-url', 'origin'])).code === 0;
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
  | { kind: 'pushed' }
  /** Origin could not be reached: the land stands on the ref and is pushed by a later push of the ref. */
  | { kind: 'pending'; reason: string }
  /** Origin answered and declined (it moved, or a hook refused); the ref is back at `rolledBackTo` when that is set. */
  | { kind: 'rejected'; reason: string };

/**
 * Pushes the ref to origin's main, plain and never forced (design 4.3): `git push origin refs/beadweaver/<main>:refs/heads/<main>`.
 * The push carries everything on the ref, so a land that was pending is pushed by whichever push comes next.
 *
 * A rejection means origin's main moved without us. Until the catch-up (bw-mjzh.3) exists, this does its smallest honest
 * form: put the ref back to `base` (what it was before this land, only if nothing else has moved it since), and when
 * `base` is behind origin's fetched main, move the ref forward to it; the caller then lands again on the new base.
 */
export async function pushLandedRef(run: GitRunner, repo: string, mainRef: string, land: { base: string; tip: string }): Promise<PushLanded> {
  if ((await run(repo, ['remote', 'get-url', 'origin'])).code !== 0) {
    return { kind: 'no-origin' };
  }
  const push = await run(repo, ['push', 'origin', `${landedRefName(mainRef)}:refs/heads/${mainRef}`]);
  if (push.code === 0) {
    return { kind: 'pushed' };
  }
  const reason = `push of ${mainRef} failed: ${push.stderr || push.stdout}`;
  if (TRANSPORT_ERROR.test(reason)) {
    return { kind: 'pending', reason };
  }
  const back = await updateLandedRef(run, repo, mainRef, land.base, land.tip);
  const fetch = await run(repo, ['fetch', 'origin', mainRef]);
  if (back.ok && fetch.code === 0) {
    const fetched = await run(repo, ['rev-parse', '--verify', '--quiet', 'FETCH_HEAD^{commit}']);
    if (fetched.code === 0 && fetched.stdout !== '' && (await run(repo, ['merge-base', '--is-ancestor', land.base, fetched.stdout])).code === 0) {
      await updateLandedRef(run, repo, mainRef, fetched.stdout, land.base);
    }
  }
  return { kind: 'rejected', reason };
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
