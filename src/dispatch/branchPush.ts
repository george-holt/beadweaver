/**
 * Pushing a bead branch to origin (docs/design/conventions.md "Bead branch pushes"). A bead branch is append-only
 * (bw-mjzh.6, docs/design/main-authority.md 4.8): it takes the integration ref by merge, never by rebase, so origin's copy is
 * always an ancestor of it and every push is a plain fast-forward. No force flag, no lease, no recorded tip (bw-rkyk's
 * leased force-push and `git_pushed_commit` are retired); a branch someone else pushed to is refused by origin as non-fast-forward,
 * never overwritten. No `vscode` import.
 */

import { execFile } from 'child_process';
import { watchCommand } from '../metrics/commandStalls';
import { recordGitNetworkCall } from '../metrics/gitNetwork';
import { traceAsync } from '../metrics/trace';

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git without a shell; resolves with the exit code, rejects only when git cannot be spawned. */
function run(cwd: string, args: string[]): Promise<Exec> {
  recordGitNetworkCall(args, cwd);
  return traceAsync(`git ${args[0]}`, 'git', { args, cwd }, () => watchCommand('git', args, () => spawnGit(cwd, args)));
}

function spawnGit(cwd: string, args: string[]): Promise<Exec> {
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
 * Push `branch` from `cwd` to origin's branch of the same name and return the tip pushed; undefined (nothing pushed) for a
 * repo with no `origin`. Always a plain push. Throws when origin refuses it (non-fast-forward: someone else pushed, or the
 * branch was rewritten locally against the append-only rule).
 */
export async function pushBeadBranch(cwd: string, branch: string): Promise<string | undefined> {
  if ((await run(cwd, ['remote', 'get-url', 'origin'])).code !== 0) {
    return undefined;
  }
  const tip = await must(cwd, ['rev-parse', `refs/heads/${branch}`]);
  const ref = `refs/heads/${branch}`;
  const args = ['push', '-u', 'origin', `${ref}:${ref}`];
  const r = await run(cwd, args);
  if (r.code !== 0) {
    if (/non-fast-forward|rejected/.test(r.stderr)) {
      throw new Error(`origin's ${branch} is not an ancestor of the local branch (someone else pushed to it, or it was rewritten), so it was not overwritten (${r.stderr.trim()})`);
    }
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return tip;
}
