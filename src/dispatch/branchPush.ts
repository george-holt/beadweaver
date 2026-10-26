/**
 * Pushing a bead branch to origin (bw-rkyk; docs/design/conventions.md "Bead branch pushes"). A bead branch is rebased
 * locally (never merged), so a plain push of an already-pushed branch is rejected non-fast-forward. Its push is instead a
 * leased force-push pinned to the tip this dispatcher last pushed (`META_PUSHED_COMMIT`): origin follows the rebase, and a
 * branch someone else pushed to is refused, never overwritten. Runs in the extension host only; no Claude session may
 * force-push (docs/decisions.md "Git profile"). No `vscode` import.
 */

import { execFile } from 'child_process';

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git without a shell; resolves with the exit code, rejects only when git cannot be spawned. */
function run(cwd: string, args: string[]): Promise<Exec> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout: stdout.trim(), stderr });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout: stdout.trim(), stderr });
      } else {
        reject(err);
      }
    });
  });
}

async function must(cwd: string, args: string[]): Promise<string> {
  const r = await run(cwd, args);
  if (r.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return r.stdout;
}

/** origin's tip of `branch`, or undefined when origin has no such branch; throws when origin cannot be read. */
export async function originTip(cwd: string, branch: string): Promise<string | undefined> {
  const out = await must(cwd, ['ls-remote', 'origin', `refs/heads/${branch}`]);
  const sha = out.split(/\s+/)[0];
  return sha === undefined || sha === '' ? undefined : sha;
}

/** Whether `ancestor` is `descendant` or reachable from it; fetches origin's `branch` first when `ancestor` is not here yet. */
export async function reaches(cwd: string, descendant: string, ancestor: string, branch: string): Promise<boolean> {
  if ((await run(cwd, ['cat-file', '-e', `${ancestor}^{commit}`])).code !== 0) {
    await run(cwd, ['fetch', '-q', 'origin', `refs/heads/${branch}`]);
  }
  return (await run(cwd, ['merge-base', '--is-ancestor', ancestor, descendant])).code === 0;
}

/** Whether the local `branch` ever pointed at `commit` (its reflog): a rebase or reset leaves the old tips there. */
async function onceHeld(cwd: string, branch: string, commit: string): Promise<boolean> {
  const log = await run(cwd, ['log', '-g', '--format=%H', `refs/heads/${branch}`]);
  return log.code === 0 && log.stdout.split('\n').includes(commit);
}

/**
 * Whether origin's tip `remote` holds nothing the local branch (at `local`) never had (bw-rkyk): it is `local`, an ancestor
 * of it, or a tip the local branch once had. The merge queue's check before landing and before deleting origin's copy.
 */
export async function localHolds(cwd: string, branch: string, local: string, remote: string): Promise<boolean> {
  return (await reaches(cwd, local, remote, branch)) || (await onceHeld(cwd, branch, remote));
}

/**
 * A bead pushed before `META_PUSHED_COMMIT` existed has no recorded tip to lease against. Origin's tip stands in for it
 * when the local branch itself once pointed there (its reflog): that proves origin holds nothing this branch never had.
 */
async function reflogLease(cwd: string, branch: string, tip: string): Promise<string | undefined> {
  const remote = await originTip(cwd, branch);
  if (remote === undefined || remote === tip) {
    return undefined;
  }
  return (await onceHeld(cwd, branch, remote)) ? remote : undefined;
}

/**
 * Push `branch` from `cwd` to origin's branch of the same name and return the tip pushed; undefined (nothing pushed) for a
 * repo with no `origin`. `lease`: the tip this dispatcher last pushed. With one (or a reflog stand-in, above) the push is
 * `--force-with-lease=refs/heads/<branch>:<lease>`; without one it is a plain push. Throws when origin refuses it.
 */
export async function pushBeadBranch(cwd: string, branch: string, lease?: string): Promise<string | undefined> {
  if ((await run(cwd, ['remote', 'get-url', 'origin'])).code !== 0) {
    return undefined;
  }
  const tip = await must(cwd, ['rev-parse', `refs/heads/${branch}`]);
  const expected = lease ?? (await reflogLease(cwd, branch, tip));
  const ref = `refs/heads/${branch}`;
  const args = ['push', '-u', ...(expected === undefined ? [] : [`--force-with-lease=${ref}:${expected}`]), 'origin', `${ref}:${ref}`];
  const r = await run(cwd, args);
  if (r.code !== 0) {
    if (expected !== undefined && /stale info|rejected/.test(r.stderr)) {
      throw new Error(
        `origin's ${branch} is no longer at ${expected.slice(0, 12)}, the tip this bead last pushed: someone else pushed to it, so it was not overwritten (${r.stderr.trim()})`,
      );
    }
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return tip;
}
