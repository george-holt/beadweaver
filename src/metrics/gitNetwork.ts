/**
 * Network git calls, recorded for the budget metric `git.network_calls_per_minute_idle`
 * (docs/design/main-authority.md section 9, bw-mjzh.10): every `git fetch`, `ls-remote`, `pull`, `push` or `clone` the
 * extension host runs appends one line to `<home>/metrics/git-network/YYYY-MM-DD.jsonl`. scripts/metrics/gitNetwork.js
 * reads them. The runners that spawn git (mergeGit.runGit, branchPush's `run`, the landed ref's runner) call
 * `recordGitNetworkCall` before they spawn, so a new reader of "main" that fetches shows up as a count, not as a
 * 48-rewrites-in-85-seconds surprise. Best effort: a write failure is swallowed and never reaches the caller.
 * No `vscode` import.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** The git verbs that talk to a remote. */
const NETWORK_VERBS = new Set(['fetch', 'ls-remote', 'pull', 'push', 'clone']);

/** The verb of a git argument list, past any leading `-c k=v` / `-C dir` options, or undefined. */
export function gitVerb(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-c' || a === '-C') {
      i++;
    } else if (!a.startsWith('-')) {
      return a;
    }
  }
  return undefined;
}

export function isNetworkGit(args: readonly string[]): boolean {
  const verb = gitVerb(args);
  return verb !== undefined && NETWORK_VERBS.has(verb);
}

/** `BEADWEAVER_HOME`, else `~/.beadweaver` (the same rule as projectSettings's `beadweaverHome`, repeated so this module stays leaf). */
function home(): string {
  const set = process.env.BEADWEAVER_HOME;
  return set && set !== '' ? set : path.join(os.homedir(), '.beadweaver');
}

/** `<home>/metrics/git-network`. */
export function gitNetworkDir(h: string = home()): string {
  return path.join(h, 'metrics', 'git-network');
}

/** Scratch repos (tests, temp clones) live under the OS temp dir and are not the user's git traffic. */
function underTmp(cwd: string): boolean {
  const rel = path.relative(os.tmpdir(), path.resolve(cwd));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Appends one sample when `args` is a network git call outside the OS temp dir; returns whether it did. Never throws. */
export function recordGitNetworkCall(args: readonly string[], cwd: string, now: Date = new Date(), h: string = home()): boolean {
  if (!isNetworkGit(args) || underTmp(cwd)) {
    return false;
  }
  try {
    const dir = gitNetworkDir(h);
    fs.mkdirSync(dir, { recursive: true });
    const line = JSON.stringify({ v: 1, at: now.toISOString(), verb: gitVerb(args), cwd });
    fs.appendFileSync(path.join(dir, `${now.toISOString().slice(0, 10)}.jsonl`), line + '\n');
    return true;
  } catch {
    return false;
  }
}
