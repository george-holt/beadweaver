/**
 * Real git/process adapter for verify's `VerifyWorkspace` port, and the trigger that runs verify
 * when a dispatched session ends (docs/design/conventions.md#verify). No `vscode` import.
 *
 * "Against the base" is the merge-base of the checkout's HEAD and `main`. The checkout is a
 * temporary one holding the branch's committed work merged onto the integration ref, so only committed
 * work counts (uncommitted edits and untracked files in the session's worktree are not seen) and
 * `main` moving on does not show up as the session's change.
 */

import { execFile, spawn } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../backend/types';
import { isDecisionPath } from '../gates/decisionReview';
import { watchCommand } from '../metrics/commandStalls';
import { traceAsync } from '../metrics/trace';
import { beadweaverHome } from '../settings/projectSettings';
import { boundReason, type EventSink } from './events';
import { bootstrapLandedRef } from './landedRef';
import { InstallDependencies, linkSharedDependencies, LockfileJson, nodeModulesMatchesLockfile, readJsonFile, sharedCopyIntact, unlinkIfLink, unlinkNodeModules } from './sharedDependencies';
import { resolveMainRefAsync } from './mainBranch';
import { isDispatchLabel, isHeld, LABEL_NEEDS_MERGE, LABEL_RETRYING, LABEL_RUNNING, LABEL_VERIFYING, LABEL_WAITING, META_FAILURE_REASON, META_RETRY_COUNT, META_VERIFY, META_WAITING_REASON, waitingLabelOf } from './conventions';
import { markWaiting, transition } from './lifecycle';
import { VERIFY_NOT_STARTED, verifyOwed } from './reconcile';
import { removeVerifyClaim, writeVerifyClaim } from './verifyClaimFile';
import { appendStoppedRun } from './testRuns';
import { pruneRunsQuietly, RunHandle } from './runRecord';
import { readTestResults } from './stepTests';
import { passingNames, type TestResult } from './testResults';
import { withoutAsar } from './noAsarFs';
import type { TestSelection } from './testSelection';
import { ChangedFile, VerifyBackend, verifyBead, VerifyOptions, VerifyResult, VerifyWorkspace } from './verify';

// bw-eptd.9: plain JS (not vscode-aware), same module the suite's own `src/test/suite/index.ts` and
// `testRuns.ts` use -- every tier/runner's reporter appends one line per run here (bw-auda.5), keyed by
// git commit among other things, so a run's failing test names can be read back by the commit it ran at.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const testLog = require('../../scripts/test-log.js') as {
  sharedLogFile(cwd?: string): string;
};

// bw-qhkb.5: which integration tests a change reaches; plain JS shared with the `node scripts/select-tests.js` command.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const selector = require('../../scripts/select-tests.js') as {
  select(o: { changed: string[]; root: string }): TestSelection;
};

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * Per-tier limits for `run` (bw-uwqd). The kit tier took 414-597 s and the integration tier 485-599 s in verify, both
 * killed at the old one-size 600 s on a busy machine, so each gets room to spare; every other command keeps 10 minutes.
 * Reasons: docs/testing.md "Verify's per-tier command limits".
 */
export const KIT_TIER_TIMEOUT_MS = 30 * 60 * 1000;
export const INTEGRATION_TIER_TIMEOUT_MS = 20 * 60 * 1000;

/** The limit for one verify command: its tier's (kit, integration), else `fallback`. Matches the whole-tier npm scripts and `run-selected.js <tier>`. */
export function timeoutForCommand(command: string, fallback: number = DEFAULT_TIMEOUT_MS): number {
  if (/\btest:kit\b|run-selected\.js\s+kit\b/.test(command)) {
    return Math.max(fallback, KIT_TIER_TIMEOUT_MS);
  }
  if (/\btest:integration(?!-host)\b|run-selected\.js\s+(?:integration|host)\b|\btest:integration-host\b/.test(command)) {
    return Math.max(fallback, INTEGRATION_TIER_TIMEOUT_MS);
  }
  return fallback;
}
const MAX_BUFFER = 64 * 1024 * 1024;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const testSlot = require('../../scripts/test-slot.js') as {
  acquire(opts: { env: NodeJS.ProcessEnv; cwd: string; command?: string }): Promise<{ env: Record<string, string>; release(): void; inherited?: boolean }>;
  heldSlots(opts: { env: NodeJS.ProcessEnv }): Promise<{ token?: string }[]>;
};

/** Whether another run holds a test slot right now: any holder but the one whose token is `own`. */
async function slotShared(runEnv: Record<string, string>): Promise<boolean> {
  const env = { ...process.env, ...runEnv };
  try {
    return (await testSlot.heldSlots({ env })).some((h) => h.token !== env.BW_TEST_SLOT_HELD);
  } catch {
    return false;
  }
}

/** A command whose runner takes a machine test slot (npm test / test:* scripts, run-selected, run-integration, test-slot.js). */
const SLOT_TAKING = /\bnpm\s+(?:run\s+)?test\b|\btest:|run-selected\.js|run-integration\.js|test-slot\.js/;

/**
 * Takes the machine test slot for `command` before its limit starts (bw-asvn), and hands it down as `BW_TEST_SLOT_HELD` so
 * the command's own runners take nothing more. `undefined` for a command that takes no slot, or when one is already held.
 */
async function takeTestSlot(command: string, project: string, runEnv: Record<string, string>): Promise<{ env: Record<string, string>; release(): void } | undefined> {
  if (!SLOT_TAKING.test(command) || runEnv.BW_TEST_SLOT_HELD || process.env.BW_TEST_SLOT_HELD) {
    return undefined;
  }
  try {
    const slot = await testSlot.acquire({ env: { ...process.env, ...runEnv }, cwd: project, command });
    return slot.inherited ? undefined : slot;
  } catch {
    return undefined; // the slot only orders runs: never fail a check because it could not be taken (the command queues itself)
  }
}

export interface GitVerifyOptions {
  /** The branch the bead branch was cut from. Default: the repo's main branch (mainBranch.ts). */
  mainRef?: string;
  /** Per-command limit for `run`; a command over it is killed and fails. Default 10 minutes. */
  timeoutMs?: number;
  /** `runInCleanCheckout` only (bw-jxjg.2): aborting it kills the running command and its children and ends the run as stopped. */
  signal?: AbortSignal;
  /**
   * `runInCleanCheckout` only (bw-dtux): the commands' output goes to this stream (`$ <command>`, the output, `[exit N]`)
   * and no run record of its own is kept: the caller's run holds it, as one step of a culprit search.
   */
  stream?: (chunk: string) => void;
  /** Where temporary checkouts live. Default `os.tmpdir()`. */
  tmpDir?: string;
  /** Longest a single stale checkout may take to remove before it is skipped (a locked directory). Default 5 s; the sweep stops at the first skipped entry. */
  staleRemovalTimeoutMs?: number;
  /** Removes one stale checkout directory. Default: recursive `fs.rm`. Injectable so a stuck removal can be simulated. */
  removeDir?: (dir: string) => Promise<void>;
  /** Called with each stale checkout that was skipped because removing it failed or timed out (bw-wdcn). */
  onStaleCheckoutSkipped?: (dir: string) => void;
  /** The bead's id (bw-fgum): when given, `run` logs every command's full output and exit code to `verifyLogDir`; absent disables logging (no bead to key the log by). */
  beadId?: string;
  /**
   * Who `run`'s commands run for, in the shared test-run log (bw-eawb): the merge queue passes `source: 'queue'`.
   * Default with a `beadId`: `{ source: 'verify', beads: [beadId] }` (the dispatcher's own session-end verify).
   */
  runTag?: RunTag;
  /**
   * The ref the branch is merged onto, in place of the integration ref (bw-unfa). A local land (Stealth) squashes onto the
   * local target branch's tip, so verify must test the merge onto that same tip (`refs/heads/<target>`), not onto
   * `refs/beadweaver/<main>`, which can lack local-only commits. Absent: the integration ref.
   */
  baseRef?: string | (() => Promise<string>);
  /** The project's `mediaFolders` setting (bw-vbsy.4), read when the media rule is checked; a getter so a change applies to the next verify. */
  mediaFolders?: () => readonly string[];
  /** The project's `testResultsPaths` setting (bw-nabw): where each command writes its JUnit XML; a getter so a change applies to the next run. */
  testResultsPaths?: () => Record<string, string> | undefined;
}

/** What a test run started by the dispatcher or the merge queue records about who started it (scripts/test-log.js `runTag`). */
export interface RunTag {
  /** `queue` (merge queue re-check or batch), `verify` (session-end verify), `baseline` (main's own test baseline), `interval` (interval checks, bw-ebra). */
  source: string;
  /** The bead(s) under test; a batch lists every bead in it. */
  beads: readonly string[];
  /** The run line's `scope` in place of `full`/`narrowed` (bw-atnb: `shadow`, the queue's runs after merge, shadowRuns.ts). */
  scope?: string;
  /** More env for the commands (bw-unfy.8): the test slot the merge queue holds, so a gate command does not queue for a second one. */
  env?: Readonly<Record<string, string>>;
}

/** The env that carries `tag` to the test runners a command starts; they write it into their run line as `source`, `beads` and `scope`. */
export function runLogEnv(tag: RunTag | undefined): Record<string, string> {
  return tag ? { ...tag.env, BW_RUN_SOURCE: tag.source, BW_RUN_BEADS: tag.beads.join(','), ...(tag.scope ? { BW_RUN_SCOPE: tag.scope } : {}) } : {};
}

const DEFAULT_STALE_REMOVAL_TIMEOUT_MS = 5 * 1000;
const STALE_REMOVAL_ATTEMPTS = 3;
const STALE_REMOVAL_RETRY_MS = 100;

async function defaultRemoveDir(dir: string): Promise<void> {
  await unlinkCheckoutLinks(dir);
  await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
}

/** Resolves `true` if `work` finished in time, `false` on timeout; a rejection counts as not finished. */
function finishesWithin(work: Promise<void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    work.then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

/**
 * A `bw-verify-*` checkout with no owner marker (one an older build made) is left alone this long, then treated as
 * left by a host that died mid-verify (bw-wcph). A checkout that has a marker is judged by its owner instead
 * (bw-dzgy): the day-long wait let about 70 checkouts (22 GB) pile up.
 */
const UNOWNED_CHECKOUT_MS = 60 * 60 * 1000;

/** The checkouts this process is verifying in right now: owned by definition, whatever the marker says. */
const liveCheckouts = new Set<string>();

/** `<checkout>.owner` beside the checkout, not inside it: the checkout is a git worktree and the checks run in it. */
const ownerFileOf = (dir: string): string => `${dir}.owner`;

const sameDir = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // exists, just not ours to signal
  }
}

/** Whether a live verify owns `dir`: this process is in it, or another process that is still running wrote its marker. */
async function ownedByLiveVerify(dir: string): Promise<boolean> {
  if ([...liveCheckouts].some((d) => sameDir(d, dir))) {
    return true;
  }
  try {
    const owner = JSON.parse(await fs.readFile(ownerFileOf(dir), 'utf8')) as { pid?: unknown };
    return typeof owner.pid === 'number' && owner.pid !== process.pid && pidAlive(owner.pid);
  } catch {
    return false;
  }
}

/**
 * Kills the command processes a dead owner left running in `dir` (bw-vrxh): the owner marker lists every child verify
 * started and has not seen end. On Windows `runCommand` does not detach, so a reload or crash leaves them running beside
 * the restarted verify's own. Only reached for a checkout `ownedByLiveVerify` has said no live verify owns.
 */
async function killOrphanedChildren(dir: string): Promise<void> {
  let owner: { children?: unknown };
  try {
    owner = JSON.parse(await fs.readFile(ownerFileOf(dir), 'utf8')) as { children?: unknown };
  } catch {
    return;
  }
  if (!Array.isArray(owner.children) || owner.children.length === 0) {
    return;
  }
  for (const pid of owner.children) {
    if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && pid !== process.pid && pidAlive(pid)) {
      await killTreeAndWait(pid);
    }
  }
  await fs.writeFile(ownerFileOf(dir), JSON.stringify({ ...owner, children: [] })).catch(() => undefined);
}

/**
 * Removes the links a checkout keeps into the main checkout (`node_modules`, `.vscode-test`), the links only: `git
 * worktree remove --force` and a recursive remove can follow a junction and empty its target, which is what left the
 * main checkout's `node_modules` empty (bw-dzgy; the kit's own retire path guards the same case, bw-ncrj).
 */
export async function unlinkCheckoutLinks(dir: string): Promise<void> {
  await unlinkNodeModules(path.join(dir, 'node_modules')).catch(() => undefined);
  await unlinkIfLink(path.join(dir, '.vscode-test')).catch(() => false);
}

/**
 * Removes `bw-verify-*` directories in `tmpDir` that no live verify owns: a reload or crash mid-verify never reaches
 * `dispose`. A directory is kept while the process that marked it is running (or this one is verifying in it); one
 * whose owner is gone goes at once, empty leftovers included, and one with no marker once it is an hour old. Best
 * effort and per entry; links are unlinked, never followed (bw-ncrj), and git's record is pruned.
 */
async function removeStaleCheckouts(
  tmpDir: string,
  worktree: string,
  opts: Pick<GitVerifyOptions, 'staleRemovalTimeoutMs' | 'removeDir' | 'onStaleCheckoutSkipped'> = {},
): Promise<void> {
  const removeDir = opts.removeDir ?? defaultRemoveDir;
  const timeoutMs = opts.staleRemovalTimeoutMs ?? DEFAULT_STALE_REMOVAL_TIMEOUT_MS;
  let names: string[];
  try {
    names = (await fs.readdir(tmpDir)).filter((n) => n.startsWith('bw-verify-'));
  } catch {
    return;
  }
  for (const name of names) {
    const dir = path.join(tmpDir, name);
    if (name.endsWith('.owner')) {
      // A marker whose checkout is gone (its removal finished, the marker's did not).
      if (!(await fs.stat(dir.slice(0, -'.owner'.length)).then(() => true, () => false))) {
        await fs.rm(dir, { force: true }).catch(() => undefined);
      }
      continue;
    }
    // A locked directory can stall stat or removal indefinitely (bw-wdcn): bound the whole entry, skip, report, move on.
    let removalFailed = false;
    const finished = await finishesWithin(
      (async () => {
        const st = await fs.stat(dir);
        if (!st.isDirectory() || (await ownedByLiveVerify(dir))) {
          return;
        }
        const hasOwner = await fs.stat(ownerFileOf(dir)).then(() => true, () => false);
        if (hasOwner) {
          await killOrphanedChildren(dir);
        }
        if (hasOwner ||Date.now() - st.mtimeMs >= UNOWNED_CHECKOUT_MS) {
          // bw-vszm: Windows can still hold the folder (EBUSY): retry briefly, then give up on this one and carry on.
          for (let attempt = 1; ; attempt++) {
            try {
              await removeDir(dir);
              break;
            } catch {
              if (attempt >= STALE_REMOVAL_ATTEMPTS) {
                removalFailed = true;
                return;
              }
              await new Promise((r) => setTimeout(r, STALE_REMOVAL_RETRY_MS));
            }
          }
          if (!(await fs.stat(dir).then(() => true, () => false))) {
            await fs.rm(ownerFileOf(dir), { force: true });
          }
        }
      })(),
      timeoutMs,
    );
    if (removalFailed) {
      opts.onStaleCheckoutSkipped?.(dir); // verification goes ahead in a fresh folder; the next sweep tries this one again
      continue;
    }
    if (!finished) {
      opts.onStaleCheckoutSkipped?.(dir);
      break; // a stuck filesystem entry likely stalls the rest too: one bound per verify, not one per directory
    }
  }
  await finishesWithin(exec('git', ['worktree', 'prune'], worktree).then(() => undefined), timeoutMs);
}

interface Exec {
  code: number;
  stdout: string;
  stderr: string;
}

function exec(file: string, args: string[], cwd: string, opts: { shell?: boolean } = {}): Promise<Exec> {
  const run = () => execProcess(file, args, cwd, opts);
  // git and bd calls count for command stalls (bw-gsgx); a test or build command is long by nature.
  return traceAsync(`${file} ${args[0] ?? ''}`.trim(), 'verify', { args, cwd }, file === 'git' || file === 'bd' ? () => watchCommand(file, args, run) : run);
}

function execProcess(file: string, args: string[], cwd: string, opts: { shell?: boolean }): Promise<Exec> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, shell: opts.shell, maxBuffer: MAX_BUFFER, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        resolve({ code: 0, stdout, stderr });
      } else if (typeof err.code === 'number') {
        resolve({ code: err.code, stdout, stderr });
      } else {
        reject(err); // not spawnable: a real failure, not a failing command
      }
    });
  });
}

async function git(cwd: string, args: string[]): Promise<string> {
  const r = await exec('git', args, cwd);
  if (r.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return r.stdout;
}

const STATUS: Record<string, ChangedFile['status']> = { A: 'added', M: 'modified', D: 'deleted', T: 'modified' };

/** Kills `pid` and everything it started: a shell's timeout must not leave `npm test` running in the worktree. */
function killTree(pid: number | undefined): void {
  if (pid === undefined) {
    return;
  }
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => {});
  } else {
    try {
      process.kill(-pid, 'SIGKILL'); // the command leads its own process group (detached)
    } catch {
      // already gone
    }
  }
}

/**
 * Persistent cache directory for `@vscode/test-electron`'s VS Code download (bw-ndws), outside any
 * temporary checkout: a refinery or batch-staging checkout is removed after the run that used it, so
 * without this a download into it happens again on every verify. Same convention as
 * `scripts/promote/lib.js`'s own `BW_VSCODE_TEST_CACHE` (bw-qsvx): both point at `<home>/vscode-test-cache`.
 */
export function vscodeTestCacheDir(): string {
  return path.join(beadweaverHome(), 'vscode-test-cache');
}

/** Like `killTree`, resolving once the kill has been issued and finished (bw-vrxh: a restarted verify must not start beside the old one's children). */
function killTreeAndWait(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    return new Promise((resolve) => execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => resolve()));
  }
  killTree(pid);
  return Promise.resolve();
}

/** Every process's parent, by pid (Windows: PowerShell's CIM; the extension host has no cheaper way to walk a tree whose root may be gone). */
export function processTable(): Promise<Map<number, number>> {
  const [file, args] =
    process.platform === 'win32'
      ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }']]
      : ['ps', ['-A', '-o', 'pid=,ppid=']];
  return new Promise((resolve, reject) => {
    execFile(
      file as string,
      args as string[],
      { windowsHide: true, maxBuffer: MAX_BUFFER },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        const table = new Map<number, number>();
        for (const line of stdout.split(/\r?\n/)) {
          const m = /^(\d+)\s+(\d+)$/.exec(line.trim());
          if (m) {
            table.set(Number(m[1]), Number(m[2]));
          }
        }
        resolve(table);
      },
    );
  });
}

/** How long after a command's process exits its output may stay open before the command ends without it (bw-zjsc). */
const LEFTOVER_GRACE_MS = 2000;
const LEFTOVER_QUERY_TIMEOUT_MS = 15 * 1000;
const MAX_LEFTOVERS_NAMED = 20;
/** Set in every command's env: what a leftover inherits, so Linux can name it exactly. */
const COMMAND_MARKER = 'BW_COMMAND_MARKER';

interface ProcessRow {
  pid: number;
  ppid: number;
  /** Epoch ms; 0 when unknown. */
  started: number;
  command: string;
}

function queryOutput(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, maxBuffer: MAX_BUFFER, timeout: LEFTOVER_QUERY_TIMEOUT_MS }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

/**
 * The processes a finished command left running (bw-zjsc). Linux: those carrying its env marker. Windows cannot read
 * another process's env and keeps only a dead parent's pid, not the chain above it, so: what descends from the shell,
 * plus what started during the command and has lost its parent (which may include a process of someone else's).
 * Elsewhere: what is still in the command's process group.
 */
async function leftoverProcesses(rootPid: number, marker: string, startedAt: number): Promise<ProcessRow[]> {
  if (process.platform === 'linux') {
    const found: ProcessRow[] = [];
    for (const name of await fs.readdir('/proc')) {
      if (!/^\d+$/.test(name)) {
        continue;
      }
      const env = await fs.readFile(`/proc/${name}/environ`, 'utf8').catch(() => '');
      if (env.split('\0').includes(`${COMMAND_MARKER}=${marker}`)) {
        const args = await fs.readFile(`/proc/${name}/cmdline`, 'utf8').catch(() => '');
        found.push({ pid: Number(name), ppid: 0, started: 0, command: args.split('\0').join(' ').trim() });
      }
    }
    return found;
  }
  if (process.platform !== 'win32') {
    const out = await queryOutput('ps', ['-A', '-o', 'pid=,pgid=,args=']);
    return out.split('\n').flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return m && Number(m[2]) === rootPid ? [{ pid: Number(m[1]), ppid: 0, started: 0, command: m[3] }] : [];
    });
  }
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { $s = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }; ' +
    '$c = if ($_.CommandLine) { $_.CommandLine -replace "\\s+", " " } else { $_.Name }; "$($_.ProcessId)|$($_.ParentProcessId)|$s|$c" }';
  const rows = new Map<number, ProcessRow>();
  for (const line of (await queryOutput('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])).split(/\r?\n/)) {
    const m = /^(\d+)\|(\d+)\|(\d+)\|(.*)$/.exec(line);
    if (m) {
      rows.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), started: Number(m[3]), command: m[4] });
    }
  }
  const left = new Set<number>();
  for (const row of rows.values()) {
    const parent = rows.get(row.ppid);
    // A "parent" younger than its child is a reused pid: the real one is gone.
    const orphaned = !parent || parent.started > row.started;
    if (row.ppid === rootPid || (orphaned && row.started >= startedAt)) {
      left.add(row.pid);
    }
  }
  for (const pid of left) {
    for (const row of rows.values()) {
      if (row.ppid === pid) {
        left.add(row.pid); // a Set visits what is added while it is walked
      }
    }
  }
  return [...left].map((pid) => rows.get(pid)!).sort((a, b) => b.started - a.started);
}

/** The lines the log gets when a command's process exited but something it started still held its output. */
function leftoverNote(found: readonly ProcessRow[]): string {
  const head = `\nthe command exited, but its output was still open ${LEFTOVER_GRACE_MS} ms later: a process it started was left running.`;
  if (found.length === 0) {
    return `${head} It could not be identified.\n`;
  }
  const lines = found.slice(0, MAX_LEFTOVERS_NAMED).map((p) => `  pid ${p.pid}: ${p.command.slice(0, 500)}`);
  const more = found.length > lines.length ? `\n  and ${found.length - lines.length} more` : '';
  const doubt = process.platform === 'win32' ? ' (started during the command with no parent left; may include unrelated processes)' : '';
  return `${head} Still running${doubt}:\n${lines.join('\n')}${more}\n`;
}

/** Tells a caller which child process a command started and when it ended (bw-vrxh: the owner marker lists them). */
export interface ChildTracker {
  start(pid: number): void;
  end(pid: number): void;
}

/**
 * Also used directly by the batch merge queue (bw-bqxx) to run its once-per-batch check. Ends when the command's process
 * exits, not when its output closes: a leftover child holding the pipe is named in the output and left behind (bw-zjsc).
 */
export function runCommand(
  command: string,
  cwd: string,
  timeoutMs: number,
  extraEnv: Record<string, string> = {},
  track?: ChildTracker,
  signal?: AbortSignal,
  /** bw-tbws: called with each chunk of output as it arrives, so a run's log can be read while it is still going. */
  onOutput?: (chunk: string) => void,
  /** bw-sxng: asked once, when `timeoutMs` is reached: how much longer the command may run (0: stop it now). */
  extend?: () => Promise<number>,
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve, reject) => {
    // bw-ndws: a command's own env wins if it already set this (e.g. a test pinning it elsewhere);
    // otherwise every verify/batch-check command gets the same persistent cache, so concurrent
    // verifies of different beads share one VS Code download instead of each fetching their own.
    // bw-eych: same "own env wins" rule for GIT_EDITOR -- a command run through this that commits
    // (bw-hvjk's since-removed resolver ran `git rebase --continue` here) would otherwise, for a user
    // with no core.editor set, hit git's bundled vi waiting on a stdin this headless child never
    // gets, blocking the whole queue until the 10-minute kill.
    const env = {
      ...process.env,
      BW_VSCODE_TEST_CACHE: process.env.BW_VSCODE_TEST_CACHE ?? vscodeTestCacheDir(),
      GIT_EDITOR: process.env.GIT_EDITOR ?? 'true',
      // bw-eawb: the caller's tag (runLogEnv) wins over whatever the host itself inherited.
      ...extraEnv,
      [COMMAND_MARKER]: randomUUID(),
    };
    const startedAt = Date.now();
    // Not detached on Windows: a detached child there loses its piped output. So a host that dies takes `cmd.exe` with
    // it and the command's own process lives on, out of reach of a tree kill by the shell's pid; `ChildTracker` records
    // the descendants too (bw-vrxh).
    const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', env });
    const childPid = child.pid;
    if (track && childPid !== undefined) {
      track.start(childPid);
    }
    let output = '';
    let timedOut = false;
    const collect = (d: Buffer) => {
      const text = d.toString();
      onOutput?.(text);
      if (output.length < MAX_BUFFER) {
        output += text;
      }
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    let limit = timeoutMs;
    let ended = false;
    const stopAtLimit = () => {
      timedOut = true;
      killTree(child.pid);
    };
    let timer = setTimeout(() => {
      void (extend?.() ?? Promise.resolve(0)).catch(() => 0).then((more) => {
        if (ended) {
          return;
        }
        if (more > 0) {
          limit += more;
          timer = setTimeout(stopAtLimit, more);
        } else {
          stopAtLimit();
        }
      });
    }, timeoutMs);
    // bw-jxjg.2: a stop (the caller aborts) ends the command and everything it started, like a timeout does.
    const onAbort = () => killTree(child.pid);
    if (signal?.aborted) {
      onAbort();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    let settled = false;
    let grace: NodeJS.Timeout | undefined;
    const settle = (): boolean => {
      if (settled) {
        return false;
      }
      settled = true;
      ended = true;
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener('abort', onAbort);
      if (track && childPid !== undefined) {
        track.end(childPid);
      }
      return true;
    };
    const finish = (code: number | null) => {
      if (!settle()) {
        return;
      }
      resolve(
        timedOut
          ? { exitCode: -1, output: `${output}
command timed out after ${limit} ms and was killed` }
          : { exitCode: code ?? -1, output },
      );
    };
    child.on('error', (e) => {
      if (settle()) {
        reject(e);
      }
    });
    // 'close' waits for every holder of the output pipes, so a process the command leaked can hold it long after the
    // command ended. The limit is the command's own: it stops counting at 'exit' (bw-zjsc).
    child.on('exit', (code) => {
      ended = true; // an extension still being decided must not start another timer (bw-sxng)
      clearTimeout(timer);
      grace = setTimeout(() => {
        void leftoverProcesses(childPid ?? 0, env[COMMAND_MARKER], startedAt)
          .catch(() => [])
          .then((found) => {
            if (settled) {
              return; // it closed while we were looking
            }
            const note = leftoverNote(found);
            onOutput?.(note);
            output += note;
            child.stdout?.destroy();
            child.stderr?.destroy();
            finish(code);
          });
      }, LEFTOVER_GRACE_MS);
    });
    child.on('close', finish);
  });
}

/** The worktree's own top level, then the repo's main checkout's, if it has one (bw-bqxx, bw-ayun). */
async function candidateTops(worktree: string): Promise<string[]> {
  const tops = [(await git(worktree, ['rev-parse', '--show-toplevel'])).trim()];
  try {
    const common = (await git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    tops.push(path.dirname(common));
  } catch {
    // no common dir: only the worktree's own
  }
  return tops;
}

/**
 * The `node_modules` a check's temporary checkout links (bw-tmkc): the main checkout's only, never a bead worktree's own,
 * which its session can write and which Windows may have marked Low integrity (a program in it then cannot write to the
 * checkout). With a `lockfile` it must match it (bw-ayun); without one it must be non-empty. `undefined`: nothing to link.
 */
export async function checkDependencyDir(worktree: string, lockfile: LockfileJson | undefined): Promise<string | undefined> {
  try {
    // The main checkout is named by git's common dir alone: if git cannot say, nothing is linked, never the worktree's own.
    const common = (await git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    const nm = await fs.realpath(path.join(path.dirname(common), 'node_modules'));
    if (lockfile ? await nodeModulesMatchesLockfile(nm, lockfile) : (await fs.readdir(nm)).length > 0) {
      return nm;
    }
  } catch {
    // not installed, or no main checkout to name
  }
  return undefined;
}

/** The main checkout's `node_modules` (real path) if `worktree` is a linked worktree and it matches `lockfile` (bw-esxq). */
async function matchingMainDependencyDir(worktree: string, lockfile: LockfileJson): Promise<string | undefined> {
  const [own, ...others] = await candidateTops(worktree);
  for (const top of others) {
    const same = process.platform === 'win32' ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b;
    if (same(path.resolve(top), path.resolve(own))) {
      continue;
    }
    try {
      const nm = await fs.realpath(path.join(top, 'node_modules'));
      if (await nodeModulesMatchesLockfile(nm, lockfile)) {
        return nm;
      }
    } catch {
      // not here
    }
  }
  return undefined;
}

/** Removes a worktree's own `node_modules`: links are unlinked (targets untouched), a real install is deleted. */
async function removeNodeModules(nm: string): Promise<void> {
  await unlinkNodeModules(nm);
  await withoutAsar(() => fs.rm(nm, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
}

const npmCi = (timeoutMs: number): InstallDependencies => (dir) => runCommand('npm ci', dir, timeoutMs);

/**
 * Gives a temporary checkout its dependencies (bw-weaj): a link to the main checkout's `node_modules` when that matches
 * its lockfile, else the shared copy, else an install of its own. `undefined` when the checkout was only linked to the
 * main checkout's, or has nothing to install; else what was done, for the caller's record.
 */
export async function provideDependencies(
  checkout: string,
  repo: string,
  timeoutMs: number,
  install: InstallDependencies = npmCi(timeoutMs),
): Promise<{ ok: boolean; detail: string } | undefined> {
  const lockfile = await readJsonFile(path.join(checkout, 'package-lock.json'));
  const source = await checkDependencyDir(repo, lockfile);
  if (source !== undefined) {
    // could not link: the commands must provide what they need
    await fs.symlink(source, path.join(checkout, 'node_modules'), 'junction').catch(() => undefined);
    return undefined;
  }
  if (!lockfile) {
    return undefined;
  }
  const stale = "the main checkout's node_modules did not match package-lock.json";
  const shared = await linkSharedDependencies(checkout, lockfile, beadweaverHome(), install);
  if (shared.linked) {
    return { ok: true, detail: `${stale}; ${shared.installed ? 'installed and linked' : 'linked'} the shared install` };
  }
  const { exitCode, output } = await install(checkout);
  return exitCode === 0
    ? { ok: true, detail: `${stale}; ran npm ci in the refinery checkout` }
    : { ok: false, detail: `${stale}; npm ci failed (exit ${exitCode}): ${tailOf(output)}` };
}

function tailOf(output: string, max = 2000): string {
  return output.length > max ? output.slice(-max) : output;
}

/**
 * The shared test-run log's own entries for `commit` (bw-eptd.9), the latest one per distinct `command` --
 * the "last full run on that commit" a park decision or a baseline compute cares about, same wording as
 * docs/design/conventions.md "Merge queue: parking". `undefined` when the log is missing or unreadable, or
 * nothing in it names `commit` at all: a caller treats that as "no signal", never as "nothing failing".
 */
/**
 * The `treeId` (kit/scripts/run-measure.js) of a run on `commit` with nothing uncommitted: sha256 of the commit, a NUL
 * and an empty diff, 16 hex chars.
 */
export function cleanTreeId(commit: string): string {
  return createHash('sha256').update(commit).update('\0').digest('hex').slice(0, 16);
}

export async function readFailingTests(cwd: string, commit: string): Promise<string[] | undefined> {
  let text: string;
  try {
    text = await fs.readFile(testLog.sharedLogFile(cwd), 'utf8');
  } catch {
    return undefined;
  }
  const latestByCommand = new Map<string, { at: string; failingTests: string[] }>();
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const r = raw as Record<string, unknown>;
    if (r.commit !== commit || typeof r.command !== 'string' || typeof r.at !== 'string' || !Array.isArray(r.failingTests)) {
      continue;
    }
    // bw-eqwu: `commit` is only HEAD. A bead session's run on its dirty worktree at this commit is not the commit's own result.
    if (typeof r.treeId === 'string' && r.treeId !== cleanTreeId(commit)) {
      continue;
    }
    const prior = latestByCommand.get(r.command);
    if (!prior || r.at > prior.at) {
      latestByCommand.set(r.command, { at: r.at, failingTests: r.failingTests.filter((t): t is string => typeof t === 'string') });
    }
  }
  return latestByCommand.size === 0 ? undefined : [...latestByCommand.values()].flatMap((v) => v.failingTests);
}

/** What the runners logged for one command's run (bw-xbtm). */
export interface LoggedRun {
  passed: number;
  /** A runner honoured `BW_TEST_GREP`. */
  narrowed: boolean;
  failingTests: string[];
}

/** The shared test-run log's lines for `commit` written at or after `since` (bw-xbtm). */
export async function readRunsSince(cwd: string, commit: string, since: string): Promise<LoggedRun> {
  const out: LoggedRun = { passed: 0, narrowed: false, failingTests: [] };
  const text = await fs.readFile(testLog.sharedLogFile(cwd), 'utf8').catch(() => '');
  for (const line of text.split('\n')) {
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (r.commit !== commit || typeof r.at !== 'string' || r.at < since) {
      continue;
    }
    out.passed += typeof r.passed === 'number' ? r.passed : 0;
    out.narrowed ||= r.scope === 'narrowed' && typeof (r.filter as { grep?: unknown } | undefined)?.grep === 'string';
    if (Array.isArray(r.failingTests)) {
      out.failingTests.push(...r.failingTests.filter((t): t is string => typeof t === 'string'));
    }
  }
  return out;
}

/** The longest test list passed to a runner: it travels in the environment and on a command line. */
const MAX_GREP = 6000;

/** A pattern matching exactly these test names, for `BW_TEST_GREP` (bw-xbtm); undefined when there are none or too many. */
export function testGrep(names: readonly string[] | undefined): string | undefined {
  const grep = (names ?? []).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return grep === '' || grep.length > MAX_GREP ? undefined : grep;
}

/**
 * `<git-common-dir>/beadweaver/verify-logs/<id>` (bw-fgum): where a verify run's rerun-command output is kept,
 * outside the disposable refinery checkout, so a failure survives it. Forward-slashed so the path round-trips
 * through the shell-safe `inert` filter a retry or resume prompt runs it through (`retry.ts`, `launcher.ts`).
 * Removed, with the rest of the bead's workspace, when it is cleaned up after merge (`mergeQueue`'s `cleanup`,
 * via `removeVerifyLogs` in `mergeGit.ts`); kept across runs until then.
 */
export async function verifyLogDir(cwd: string, id: string): Promise<string> {
  const common = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  return path.join(common, 'beadweaver', 'verify-logs', id).split(path.sep).join('/');
}

/**
 * `<git-common-dir>/beadweaver/runs` (bw-tbws): where every run's record and full log are kept (`runRecord.ts`),
 * outside any disposable checkout, so a failure survives its cleanup. Forward-slashed like `verifyLogDir`.
 */
export async function runsDir(cwd: string): Promise<string> {
  const common = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  return path.join(common, 'beadweaver', 'runs').split(path.sep).join('/');
}

export interface DependencyRepairResult {
  /** Whether anything was done: the main checkout's matching `node_modules` linked in (bw-esxq), or `npm ci` run. */
  repaired: boolean;
  /** False only when `repaired` and the install itself failed. */
  ok: boolean;
  /** What was stale and what was done; present whenever `repaired` (bw-ayun: recorded in the verify detail / event log). */
  detail?: string;
}

/**
 * Ensures `worktree`'s own `node_modules` matches its own `package-lock.json`, installing if not
 * (bw-ayun): a worktree whose `bd-claim` created it before `main` gained a dependency — or that has none installed
 * at all — is repaired before its session starts, instead of producing a build failure nobody can see. A repo with
 * no lockfile has nothing to check.
 *
 * bw-esxq: when the main checkout's `node_modules` matches the worktree's lockfile, the worktree gets a junction to
 * it rather than its own ~0.8 GB install. Else it links the shared copy for its lockfile (bw-weaj), installed by the
 * first that needs it; only dependencies that cannot be shared get `npm ci` in the worktree. A link left from an
 * earlier preflight is unlinked before `npm ci`, which would otherwise empty its target through it.
 */
export async function ensureWorktreeDependencies(
  worktree: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  shared: { home?: string; install?: InstallDependencies } = {},
): Promise<DependencyRepairResult> {
  const lockfile = await readJsonFile(path.join(worktree, 'package-lock.json'));
  if (!lockfile) {
    return { repaired: false, ok: true };
  }
  const own = path.join(worktree, 'node_modules');
  if ((await nodeModulesMatchesLockfile(own, lockfile)) && (await sharedCopyIntact(own, lockfile))) {
    return { repaired: false, ok: true };
  }
  const install = shared.install ?? npmCi(timeoutMs);
  const main = await matchingMainDependencyDir(worktree, lockfile);
  if (main !== undefined) {
    try {
      await removeNodeModules(own);
      await fs.symlink(main, own, 'junction');
      return { repaired: true, ok: true, detail: `node_modules did not match package-lock.json; linked the main checkout's node_modules (${main})` };
    } catch {
      // could not replace or link (a locked file, say): the shared copy or an install instead
    }
  }
  try {
    await removeNodeModules(own);
    const link = await linkSharedDependencies(worktree, lockfile, shared.home ?? beadweaverHome(), install);
    if (link.linked) {
      return { repaired: true, ok: true, detail: `node_modules did not match package-lock.json; ${link.installed ? 'installed and linked' : 'linked'} the shared install (${link.copy})` };
    }
  } catch {
    // could not remove or share: install in the worktree
  }
  await unlinkNodeModules(own);
  const { exitCode, output } = await install(worktree);
  return exitCode === 0
    ? { repaired: true, ok: true, detail: 'node_modules did not match package-lock.json; ran npm ci' }
    : { repaired: true, ok: false, detail: `node_modules did not match package-lock.json; npm ci failed (exit ${exitCode}): ${tailOf(output)}` };
}

/**
 * The "on-demand run in a clean checkout" half of main's own test baseline (bw-eptd.9, docs/design/conventions.md
 * "Merge queue: parking"): `sha` (already known to be main's current tip -- this never fetches or resolves a
 * ref itself) checked out detached in a temporary worktree, the configured commands run there same as a bead's
 * own rerun check, and the failing test names read back from the shared test-run log. `[]` when nothing failed,
 * or nothing could be read back (no shared log, or no reporter wired for any of `commands`).
 */
export async function computeMainBaseline(repo: string, sha: string, commands: readonly string[], options: GitVerifyOptions = {}): Promise<string[]> {
  return [...(await runInCleanCheckout(repo, sha, commands, options, 'baseline')).failingTests];
}

/**
 * `computeMainBaseline`'s run, also returning which commands exited non-zero: interval checks (bw-ebra,
 * intervalChecks.ts) must not read a command that failed without naming a test -- a compile error -- as green.
 * `logTag` tags the run log lines: a bare source (`baseline`, `interval`), or a whole tag (bw-atnb: a shadow run's
 * bead and scope). `extraEnv` is added to every command's env (bw-atnb: `BW_NO_CACHE`).
 */
export async function runInCleanCheckout(
  repo: string,
  sha: string,
  commands: readonly string[],
  options: GitVerifyOptions,
  logTag: string | RunTag,
  extraEnv: Record<string, string> = {},
): Promise<{ failingTests: string[]; failedCommands: string[]; passingTests: string[]; results: TestResult[]; stopped?: true; runId?: string; logPath?: string }> {
  const tag = typeof logTag === 'string' ? { source: logTag, beads: [] as string[] } : logTag;
  const env = { ...extraEnv, ...runLogEnv(tag) };
  // bw-tbws: this run keeps a record and its full log; a repo with no git dir to keep them in runs without.
  const dirForRuns = await runsDir(repo).catch(() => undefined);
  const run = dirForRuns && !options.stream ? new RunHandle(dirForRuns, { check: tag.scope ?? tag.source, source: tag.source, beads: tag.beads, commit: sha }) : undefined;
  // A step of a caller's run (a culprit search) logs through its stream instead of a record of its own.
  const stream = options.stream;
  const inRun = async (command: string, exec: (onOutput: (chunk: string) => void) => Promise<{ exitCode: number; output: string }>): Promise<{ exitCode: number; output: string }> => {
    if (run) {
      return run.command(command, exec);
    }
    stream?.(`$ ${command}\n`);
    const result = await exec((chunk) => stream?.(chunk));
    stream?.(`\n[exit ${result.exitCode}]\n`);
    return result;
  };
  const tmpDir = options.tmpDir ?? os.tmpdir();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { signal } = options;
  const startedAt = Date.now();
  const dir = await fs.mkdtemp(path.join(tmpDir, 'bw-baseline-'));
  let checkoutError: string | undefined;
  try {
    await git(repo, ['worktree', 'add', '--detach', dir, sha]);
    await provideDependencies(dir, repo, timeoutMs, (at) => {
      run?.plan(['npm ci', ...commands]); // bw-gtzc: the install is the run's first step
      return inRun('npm ci', (onOutput) => runCommand('npm ci', at, timeoutMs, {}, undefined, signal, onOutput));
    });
    if (run && !run.record.planned) {
      run.plan(commands);
    }
    const failedCommands: string[] = [];
    const results: TestResult[] = [];
    for (const command of commands) {
      if (signal?.aborted) {
        break;
      }
      const go = (onOutput?: (chunk: string) => void) => runCommand(command, dir, timeoutMs, env, undefined, signal, onOutput);
      const failed = (await inRun(command, go)).exitCode !== 0;
      if (failed) {
        failedCommands.push(command);
      }
      // bw-nabw / bw-nstj: the tests the runner wrote to a JUnit file are read while the checkout still exists; the failed
      // ones are kept on the step, every one (passing too) on its record and in the returned results.
      const found = await readTestResults(dir, command, options.testResultsPaths?.()).catch(() => undefined);
      if (found) {
        results.push(...found);
        if (run) {
          run.setTestResults(command, found);
          if (failed) {
            run.setFailedTests(command, found.filter((r) => r.outcome === 'failed').map((r) => ({ name: r.id, ...(r.message ? { message: r.message } : {}) })));
          }
        }
      }
    }
    if (signal?.aborted) {
      // bw-jxjg.2: stopped, not failed: no failing tests are read and the run log gets a line that says so.
      await appendStoppedRun({ source: typeof logTag === 'string' ? logTag : logTag.source, commands, durationMs: Date.now() - startedAt }, { cwd: repo });
      run?.finish('stopped');
      return { failingTests: [], failedCommands: [], passingTests: [], results: [], stopped: true, ...(run ? { runId: run.id, logPath: run.logPath } : {}) };
    }
    run?.finishFromCommands();
    return {
      failingTests: (await readFailingTests(dir, sha)) ?? [],
      failedCommands,
      passingTests: passingNames(results),
      results,
      ...(run ? { runId: run.id, logPath: run.logPath } : {}),
    };
  } catch (e) {
    checkoutError = e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    // a no-op once finished above: only a throw (the checkout or a command could not start) reaches it running (bw-gtzc: and says why)
    run?.couldNotRun(checkoutError ?? 'the run stopped before its commands finished');
    if (dirForRuns) {
      await pruneRunsQuietly(dirForRuns);
    }
    await unlinkCheckoutLinks(dir);
    await exec('git', ['worktree', 'remove', '--force', dir], repo).catch(() => undefined);
    await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    await exec('git', ['worktree', 'prune'], repo).catch(() => undefined);
  }
}

/** The repo-relative paths `commit` changed against its first parent (bw-atnb: what selects a shadow run's tiers). */
export async function commitChangedFiles(repo: string, commit: string): Promise<string[]> {
  return (await git(repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', commit])).split('\0').filter(Boolean);
}

/** Identity for the commits git makes itself (a merge, a revert): a temporary checkout need not have one, and the bead's own worktree (mergeGit.ts's
 * `mergeRefInto`) may be running somewhere (CI, a scratch repo) with no global git identity configured either. */
export const GIT_IDENTITY = ['-c', 'user.name=beadweaver', '-c', 'user.email=beadweaver@localhost', '-c', 'commit.gpgsign=false'];

type Prepared = { ok: true } | { ok: false; conflicts: string[] };

/**
 * The checks run in a temporary checkout of the integration ref (`refs/beadweaver/<mainRef>`, else local
 * `mainRef`) with the branch's committed HEAD merged in (`merge --no-ff`, bw-mjzh.6) -- (docs/design/conventions.md#verify), never in `worktree` itself, so what is tested is
 * what would land and nothing uncommitted or untracked in the session's worktree can affect it. `prepare`
 * makes it and `dispose` removes it; the other methods make it on first use.
 *
 * @param worktree the bead's worktree (any directory of the repo works for the git side)
 */
export function gitVerifyWorkspace(worktree: string, options: GitVerifyOptions = {}): VerifyWorkspace {
  /** '' until `make` looks it up (bw-ntkg: building a workspace starts no process); every reader runs after `make`. */
  let mainRef = options.mainRef ?? '';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const tmpDir = options.tmpDir ?? os.tmpdir();
  const runEnv = runLogEnv(options.runTag ?? (options.beadId ? { source: 'verify', beads: [options.beadId] } : undefined));
  let checkout: string | undefined;
  let prepared: Promise<Prepared> | undefined;
  let depsRepair: { ok: boolean; detail: string } | undefined;
  let logFile: string | undefined;
  /** The base `make` actually merged the branch onto: the integration ref's tip, else local `mainRef` when the ref could not
   * be bootstrapped (bw-vwgq.1, bw-mjzh.2) -- read by `root`'s error message and `base` so they agree with what the checkout holds. */
  let mergedOnto: string | undefined;
  /** The tree of the merged checkout the checks ran in (bw-fpmn); kept after `dispose`, for `checkLanded`. */
  let verifiedTree: string | undefined;
  /** Set when the queue lands this bead without running its commands (`declareUntested`, bw-unfy.2). */
  let untested: string | undefined;

  /** Appends one rerun command's header, output, exit code and timing to this run's log (bw-fgum); opens the
   * file (one per run, under the bead's log dir) on first use. A no-op without `options.beadId`. Best-effort:
   * a write failure never fails the check it is logging. */
  async function logRun(command: string, result: { exitCode: number; output: string }, durationMs: number): Promise<void> {
    if (!options.beadId) {
      return;
    }
    try {
      if (!logFile) {
        const dir = await verifyLogDir(worktree, options.beadId);
        await fs.mkdir(dir, { recursive: true });
        logFile = `${dir}/${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
      }
      await fs.appendFile(logFile, `$ ${command}\n${result.output}\n[exit ${result.exitCode}, ${durationMs} ms]\n\n`);
    } catch {
      // logging is a convenience, not a check: never block or fail verify on it
    }
  }

  /** This verify's run record (bw-tbws), opened with its first command and finished at `dispose`: one run per verify, however many commands. */
  let record: RunHandle | undefined;
  let recordDir: string | undefined;
  async function runRecord(cwd: string): Promise<RunHandle | undefined> {
    if (record !== undefined || !options.beadId) {
      return record;
    }
    try {
      recordDir = await runsDir(worktree);
      const tag = options.runTag ?? { source: 'verify', beads: [options.beadId] };
      const commit = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
      const head = (await git(worktree, ['rev-parse', 'HEAD']).catch(() => '')).trim(); // the branch tip under test, for the stale mark (bw-xyyk)
      record = new RunHandle(recordDir, { check: tag.source, source: tag.source, beads: tag.beads, commit, ...(head ? { head } : {}) });
    } catch {
      // a run with no place to keep its record still runs
    }
    return record;
  }

  /** The command processes running now (bw-vrxh): in the owner marker, so a restarted host can kill what this one left behind. */
  const children = new Set<number>();
  // Synchronous (a few bytes): the marker must name a child before the command can outlive the host, and a late async write
  // from one command's end must not overwrite the next one's start.
  /** What the shells started, sampled while they run (Windows only, see `processTable`): the owner marker names them too. */
  const descendants = new Set<number>();
  const samplers = new Map<number, NodeJS.Timeout>();
  function writeOwner(): void {
    try {
      if (checkout !== undefined) {
        fsSync.writeFileSync(ownerFileOf(checkout), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), children: [...children, ...descendants] }));
      }
    } catch {
      // the marker is a safeguard, never a reason to fail a check
    }
  }
  async function sample(): Promise<void> {
    if (children.size === 0) {
      return;
    }
    try {
      const table = await processTable();
      const before = descendants.size;
      const stack = [...children];
      while (stack.length > 0) {
        const parent = stack.pop()!;
        for (const [pid, ppid] of table) {
          if (ppid === parent && !children.has(pid) && !descendants.has(pid)) {
            descendants.add(pid);
            stack.push(pid);
          }
        }
      }
      if (descendants.size !== before) {
        writeOwner();
      }
    } catch {
      // a sample that fails only leaves a descendant unrecorded
    }
  }
  const tracker: ChildTracker = {
    start: (pid) => {
      children.add(pid);
      writeOwner();
      if (process.platform === 'win32') {
        // Soon after the start (the shell has started its command) and then every few seconds (a tier starts more as it goes).
        setTimeout(() => void sample(), 1000).unref();
        const every = setInterval(() => void sample(), 10000);
        every.unref();
        samplers.set(pid, every);
      }
    },
    end: (pid) => {
      children.delete(pid);
      const every = samplers.get(pid);
      if (every) {
        clearInterval(every);
        samplers.delete(pid);
      }
      if (children.size === 0) {
        descendants.clear();
      }
      writeOwner();
    },
  };

  /** Passes recorded for this bead's merged tree (bw-vrxh), so a verify cut off by a reload does not rerun them. */
  async function ledgerFile(): Promise<string | undefined> {
    if (!options.beadId) {
      return undefined;
    }
    const common = (await git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    return path.join(common, 'beadweaver', 'verify-passes', `${options.beadId}.json`);
  }
  async function readLedger(file: string): Promise<{ tree?: string; passed: Record<string, string> }> {
    try {
      const j = JSON.parse(await fs.readFile(file, 'utf8')) as { tree?: unknown; passed?: unknown };
      const passed = j.passed && typeof j.passed === 'object' ? (j.passed as Record<string, string>) : {};
      return { tree: typeof j.tree === 'string' ? j.tree : undefined, passed };
    } catch {
      return { passed: {} };
    }
  }

  /** The commit the branch is merged onto: the local land's own base when given, else the integration ref, else `mainRef`. */
  async function resolveOnto(cwd: string, baseRef: string | undefined): Promise<string> {
    const fixed = baseRef !== undefined ? await exec('git', ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`], cwd) : undefined;
    if (fixed !== undefined && fixed.code === 0 && fixed.stdout.trim() !== '') {
      return fixed.stdout.trim(); // bw-unfa: the local land's own base, read once, so verify and landing name the same tip
    }
    try {
      const boot = await bootstrapLandedRef(async (at, args) => {
        const r = await exec('git', args, at);
        return { code: r.code, stdout: r.stdout.trim(), stderr: r.stderr.trim() };
      }, cwd, mainRef);
      return boot.sha;
    } catch {
      return mainRef;
    }
  }

  async function make(): Promise<Prepared> {
    const head = (await git(worktree, ['rev-parse', 'HEAD'])).trim();
    await removeStaleCheckouts(tmpDir, worktree, options);
    const dir = await fs.mkdtemp(path.join(tmpDir, 'bw-verify-'));
    checkout = dir; // set before anything can fail so dispose always sees it
    liveCheckouts.add(dir);
    writeOwner();
    await git(worktree, ['worktree', 'add', '--detach', dir, head]);
    // bw-mjzh.2: the base is the integration ref (what a land squashes onto), a local read once bootstrapped, so a
    // land that has not reached origin yet is on it. The bootstrap's one fetch failing falls back to local `mainRef`.
    mainRef ||= await resolveMainRefAsync(worktree);
    const baseRef = typeof options.baseRef === 'function' ? await options.baseRef() : options.baseRef;
    const onto = await resolveOnto(dir, baseRef);
    mergedOnto = onto;
    // bw-mjzh.6 (design 4.8): the branch is merged onto the ref, never rebased -- `merge --no-ff <head>` on a checkout of
    // the ref is the identical tree a squash land of the branch onto it produces (same two parents, same three-way
    // merge). `--no-commit` first, so a conflict is found and aborted without ever making a commit (as Gas Town does).
    await git(dir, ['checkout', '-q', '--detach', onto]);
    const r = await exec('git', [...GIT_IDENTITY, 'merge', '--no-ff', '--no-commit', head], dir);
    if (r.code !== 0) {
      const conflicts = (await git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);
      await exec('git', ['merge', '--abort'], dir);
      if (conflicts.length === 0) {
        throw new Error(`git merge ${head} failed in the temporary checkout: ${r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`}`);
      }
      return { ok: false, conflicts };
    }
    // Already up to date (the branch is on the ref) leaves no merge to commit; otherwise commit it, so HEAD's tree is the merge's.
    if ((await exec('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], dir)).code === 0) {
      await git(dir, [...GIT_IDENTITY, 'commit', '-q', '--no-edit', '-m', `Merge ${head.slice(0, 12)} onto ${onto.slice(0, 12)} (verify)`]);
    }
    verifiedTree = (await git(dir, ['rev-parse', 'HEAD^{tree}'])).trim();
    // The fresh checkout has no dependencies (bw-udye): they are matched against its own lockfile (now merged onto the
    // ref, bw-ayun). The bead worktree's own node_modules is never linked (bw-tmkc): its session can write it.
    depsRepair = await provideDependencies(dir, worktree, timeoutMs);
    return { ok: true };
  }

  const prepare = (): Promise<Prepared> => (prepared ??= make());
  /** The directory checks run in; a branch whose merge onto the ref conflicts has none. */
  const root = async (): Promise<string> => {
    const p = await prepare();
    if (!p.ok || checkout === undefined) {
      throw new Error(`the branch does not merge onto ${mainRef}${mergedOnto !== undefined && mergedOnto !== mainRef ? ` (the integration ref ${mergedOnto})` : ''}${p.ok ? '' : ` (conflicts: ${p.conflicts.join(', ')})`}`);
    }
    return checkout;
  };
  const base = async () => (await git(await root(), ['merge-base', 'HEAD', mergedOnto ?? mainRef])).trim();

  return {
    prepare,

    /** Non-undefined when `make` had to run `npm ci` itself (no candidate `node_modules` matched the lockfile); readable after `dispose` too. */
    async dependencyRepair() {
      await prepare();
      return depsRepair;
    },

    async mergedTree() {
      await prepare();
      return verifiedTree;
    },

    /** bw-tfwx.12: the tree of the bead branch's own tip, which is what a GitHub CI run of the branch ran on. */
    async branchTree() {
      try {
        return (await git(worktree, ['rev-parse', 'HEAD^{tree}'])).trim() || undefined;
      } catch {
        return undefined;
      }
    },

    declareUntested(reason) {
      untested = reason;
    },

    async checkLanded(commit) {
      // bw-unfy.2: `verifiedTree` is the merged tree, recorded when the merge finishes, not when tests ran on it.
      // Under `queueRerun: never` no command ran, so it must not be reported as a verified tree.
      if (untested !== undefined) {
        return { ok: true, untested };
      }
      if (verifiedTree === undefined) {
        return { ok: false, detail: 'no merged tree was verified for this bead, so the landed commit cannot be compared with one' };
      }
      const landed = (await git(worktree, ['rev-parse', `${commit}^{tree}`])).trim();
      if (landed === verifiedTree) {
        return { ok: true };
      }
      // bw-unfa: say which of the two it is. A different parent means the land was built on another base than the one verify
      // merged onto: the target moved since verify (verify was pinned to the target), or verify and the land named different bases.
      const parent = (await exec('git', ['rev-parse', '-q', '--verify', `${commit}^`], worktree)).stdout.trim();
      const base = mergedOnto ?? mainRef;
      const tree = `its tree ${landed} is not the verified merged tree ${verifiedTree}`;
      if (parent !== '' && parent !== base) {
        return {
          ok: false,
          detail:
            options.baseRef !== undefined
              ? `${tree}: the base moved since verify (verify merged onto ${base}, the land was built on ${parent})`
              : `${tree}: verify and landing used different bases (verify merged onto ${base}, the land was built on ${parent})`,
        };
      }
      return { ok: false, detail: `${tree}, though both are built on ${base}` };
    },

    /** Readable after `dispose`, like `checkLanded`'s tree: a checkout that was already made is never remade on a newer tip just to answer. */
    async mergedBase() {
      if (mergedOnto === undefined) {
        await prepare();
      }
      return mergedOnto;
    },

    async dispose() {
      const dir = checkout;
      checkout = undefined;
      prepared = undefined;
      if (record !== undefined) {
        record.finishFromCommands();
        record = undefined;
        if (recordDir !== undefined) {
          await pruneRunsQuietly(recordDir);
        }
      }
      if (dir === undefined) {
        return;
      }
      // bw-vrxh: a verify that reached dispose finished (or failed) on its own: only an interrupted one leaves passes to reuse.
      const ledger = await ledgerFile().catch(() => undefined);
      if (ledger !== undefined) {
        await fs.rm(ledger, { force: true }).catch(() => undefined);
      }
      // unlink only the junctions: removing them recursively could delete the real node_modules
      await unlinkCheckoutLinks(dir);
      try {
        await exec('git', ['worktree', 'remove', '--force', dir], worktree);
      } finally {
        // whatever git did (or could not), the directory goes and git's record of it is pruned
        // bw-vszm: a folder Windows still holds (EBUSY) is left for the next sweep, never thrown out of dispose.
        await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })).catch(() => undefined);
        // An empty directory can outlive the removal (a handle or cwd inside it): try the directory itself once more.
        await fs.rmdir(dir).catch(() => undefined);
        await exec('git', ['worktree', 'prune'], worktree).catch(() => undefined);
        liveCheckouts.delete(dir);
        // The marker stays while the directory does: the next sweep sees no live owner and removes both.
        if (!(await fs.stat(dir).then(() => true, () => false))) {
          await fs.rm(ownerFileOf(dir), { force: true }).catch(() => undefined);
        }
      }
    },

    async changedFiles() {
      const out = await git(await root(), ['diff', '--name-status', '--no-renames', '-z', await base()]);
      const parts = out.split('\0').filter(Boolean);
      const files: ChangedFile[] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) {
        files.push({ path: parts[i + 1], status: STATUS[parts[i][0]] ?? 'modified' });
      }
      return files;
    },

    async addedLines() {
      const out = await git(await root(), ['-c', 'core.quotepath=off', 'diff', '-U0', '--no-renames', '--no-color', await base()]);
      const lines: { path: string; text: string }[] = [];
      let file: string | undefined;
      for (const l of out.split(/\r?\n/)) {
        if (l.startsWith('+++ ')) {
          file = l === '+++ /dev/null' ? undefined : l.slice(6); // "+++ b/<path>"
        } else if (l.startsWith('+') && file !== undefined) {
          lines.push({ path: file, text: l.slice(1) });
        }
      }
      return lines;
    },

    async removedLines() {
      const out = await git(await root(), ['-c', 'core.quotepath=off', 'diff', '-U0', '--no-renames', '--no-color', await base()]);
      const lines: { path: string; text: string }[] = [];
      let file: string | undefined;
      for (const l of out.split(/\r?\n/)) {
        if (l.startsWith('--- ')) {
          file = l === '--- /dev/null' ? undefined : l.slice(6); // "--- a/<path>"
        } else if (l.startsWith('-') && file !== undefined) {
          lines.push({ path: file, text: l.slice(1) });
        }
      }
      return lines;
    },

    async decisionFiles() {
      const cwd = await root();
      const from = await base();
      const paths = (await git(cwd, ['diff', '--name-only', '--no-renames', '-z', from])).split('\0').filter(isDecisionPath);
      const show = (ref: string, p: string): Promise<string | undefined> => git(cwd, ['show', `${ref}:${p}`]).catch(() => undefined);
      return Promise.all(paths.map(async (p) => ({ path: p, before: await show(from, p), after: await show('HEAD', p) })));
    },

    mediaFolders: () => options.mediaFolders?.() ?? [],

    async branchCommits() {
      const out = await git(await root(), ['log', '--no-merges', '--format=%H%x00%B%x01', `${await base()}..HEAD`]);
      return out
        .split('\x01')
        .map((entry) => entry.replace(/^\s+/, ''))
        .filter((entry) => entry !== '')
        .map((entry) => {
          const [sha, ...rest] = entry.split('\0');
          return { sha, message: rest.join('\0').trim() };
        });
    },

    async selectTests(changed) {
      const dir = await root();
      // Only a checkout that ships the selector selects (bw-qhkb.5); any other project's rerun runs its gate commands alone.
      if (!(await fs.stat(path.join(dir, 'scripts', 'select-tests.js')).then((s) => s.isFile(), () => false))) {
        return undefined;
      }
      return selector.select({ changed, root: dir });
    },

    async plan(commands) {
      (await runRecord(await root()))?.plan(commands);
    },

    /** bw-xbtm: `changed files` against what `prepare` would test, from a tree merge alone (no checkout). */
    async changedSince(trees) {
      mainRef ||= await resolveMainRefAsync(worktree);
      const head = (await git(worktree, ['rev-parse', 'HEAD'])).trim();
      const baseRef = typeof options.baseRef === 'function' ? await options.baseRef() : options.baseRef;
      const onto = await resolveOnto(worktree, baseRef);
      const merged = await exec('git', ['merge-tree', '--write-tree', onto, head], worktree);
      if (merged.code !== 0) {
        return undefined;
      }
      const tree = merged.stdout.trim().split(/\r?\n/)[0];
      const files = new Set<string>();
      for (const old of trees) {
        for (const f of (await git(worktree, ['diff', '--name-only', '--no-renames', '-z', old, tree])).split('\0').filter(Boolean)) {
          files.add(f);
        }
      }
      return [...files].sort();
    },

    async run(command, runOpts) {
      const start = Date.now();
      const limit = options.timeoutMs !== undefined ? timeoutMs : timeoutForCommand(command);
      const cwd = await root();
      const file = await ledgerFile().catch(() => undefined);
      if (file !== undefined && verifiedTree !== undefined) {
        const ledger = await readLedger(file);
        const at = ledger.tree === verifiedTree ? ledger.passed[command] : undefined;
        if (at !== undefined) {
          // bw-vrxh: an interrupted verify already passed this command on this same merged tree.
          const result = { exitCode: 0, output: `reused: \`${command}\` already passed on this merged tree (${verifiedTree}) at ${at} in an interrupted verify; not run again`, reused: true as const };
          await logRun(command, result, Date.now() - start);
          return result;
        }
      }
      // bw-asvn: a command that takes a test slot is timed only from when verify holds it, so the wait (once, however many
      // times the command's own runners would have queued) never counts against its limit; a hang while holding still does.
      const slot = await takeTestSlot(command, worktree, runEnv);
      let result: { exitCode: number; output: string };
      let logged: LoggedRun = { passed: 0, narrowed: false, failingTests: [] };
      try {
        const record = await runRecord(cwd);
        const once = async (extra: Record<string, string>): Promise<void> => {
          const since = new Date().toISOString();
          const env = { ...runEnv, ...slot?.env, ...extra };
          // bw-sxng: two test runs at once slow each other, so a command that had company at its start or at its limit gets twice the limit.
          const companyAtStart = SLOT_TAKING.test(command) ? slotShared(env) : undefined;
          const extend = companyAtStart && (async () => ((await companyAtStart) || (await slotShared(env)) ? limit : 0));
          const go = (onOutput?: (chunk: string) => void) => runCommand(command, cwd, limit, env, tracker, undefined, onOutput, extend);
          result = await (record ? record.command(command, go) : go());
          logged = await readRunsSince(cwd, (await git(cwd, ['rev-parse', 'HEAD'])).trim(), since);
        };
        const grep = testGrep(runOpts?.onlyTests);
        await once(grep ? { BW_TEST_GREP: grep } : ({} as Record<string, string>));
        // bw-xbtm: a narrowed pass counts only when the runner logged at least as many passes as tests asked for. A runner
        // that logs nothing, or whose names did not match, would otherwise pass having run nothing.
        if (grep && result!.exitCode === 0 && logged.passed < runOpts!.onlyTests!.length) {
          await once({});
        }
      } finally {
        slot?.release();
      }
      result = { ...result!, ...(logged.narrowed ? { narrowed: true as const } : {}), ...(logged.failingTests.length > 0 ? { failingTests: logged.failingTests } : {}) };
      await logRun(command, result, Date.now() - start);
      if (result.exitCode === 0 && !logged.narrowed && file !== undefined && verifiedTree !== undefined) {
        try {
          const ledger = await readLedger(file);
          const passed = ledger.tree === verifiedTree ? ledger.passed : {};
          passed[command] = new Date().toISOString();
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file, JSON.stringify({ tree: verifiedTree, passed }));
        } catch {
          // the ledger only saves a rerun: never fail a check over it
        }
      }
      return result;
    },

    async logPath() {
      return logFile;
    },

    async failingTests() {
      if (checkout === undefined) {
        return undefined;
      }
      const commit = (await git(checkout, ['rev-parse', 'HEAD'])).trim();
      return readFailingTests(checkout, commit);
    },
  };
}

/**
 * Run verify for a bead whose session just ended, or that is owed one (bw-eptd.6): a session's end is always checked
 * while the bead is still `dispatch-running` (or `dispatch-retrying`, its resumed session just exited), handoff or not --
 * verify then says what is missing -- and otherwise only when `verifyOwed` (`reconcile.ts`) holds: a `handoff_at` that
 * postdates the last verify record, whatever the bead's label (waiting, needs-merge, ...) and whoever wrote it, or a
 * `dispatch-verifying` verify that was cut off. Any other bead (held, closed, waiting with no fresh handoff, the merge
 * queue's) is not verify's to relabel. Returns undefined when it did nothing. A verify that cannot start (no
 * `git_worktree_path`, or its workspace failing to open) never leaves the bead in `dispatch-verifying` (bw-xncg.2): it
 * lands `dispatch-waiting` with "verification could not start: <why>". A bead not yet Verifying that records no
 * worktree throws instead, leaving the labels untouched. `claim` writes and refreshes the claim file (`verifyClaimFile.ts`) while it runs.
 *
 * Before the checks run, `dispatch-verifying` replaces the bead's dispatch-* label in one write
 * (`relabel`: never outside a held state, rev-4 §1, bw-vczt.2, and never two labels on a read, bw-yyag): the model shows
 * this as Verifying (beaker) while the refinery checkout runs. `verifyBead`'s own swap — it adds the
 * result label and removes every *other* `dispatch-*` label it finds — then generically replaces
 * `dispatch-verifying` with the outcome label; it needs no change to do that.
 *
 * `sendBack` (bw-xncg.3) is verify's own: asked about a failure before its label is written, so a failure going back
 * to the session goes `dispatch-verifying` -> `dispatch-running` without showing Waiting on you on the way.
 * `onConflict` (bw-xncg.4, `VerifyOptions.onConflict`): a branch that only conflicts with main goes back to its session,
 * the merge of the ref paused in its worktree, instead of waiting on the human; `recheckBead` takes none (it starts no session).
 */
export async function verifyFinishedSession(
  id: string,
  backend: VerifyBackend,
  workspaceFor: (issue: Issue) => VerifyWorkspace | undefined,
  commands: readonly string[],
  events?: EventSink,
  claim?: VerifyClaim,
  sendBack?: VerifyOptions['sendBack'],
  onConflict?: VerifyOptions['onConflict'],
  stealth?: boolean,
  mergeGate?: VerifyOptions['mergeGate'],
  judgeRemoval?: VerifyOptions['judgeRemoval'],
  reuseValidations?: VerifyOptions['reuseValidations'],
  requiredCi?: VerifyOptions['requiredCi'],
): Promise<VerifyResult | undefined> {
  const issue = await backend.show(id);
  const labels = issue.labels ?? [];
  const sessionEnded = issue.status !== 'closed' && !isHeld(issue) && labels.some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING);
  // A Verifying bead with no worktree is not `verifyOwed` (nothing to verify in), but it is still verify's to land.
  const verifying = issue.status !== 'closed' && !isHeld(issue) && labels.includes(LABEL_VERIFYING);
  if (!sessionEnded && !verifying && !verifyOwed(issue)) {
    return undefined;
  }
  return runVerify(issue, backend, workspaceFor, commands, events, claim, sendBack, onConflict, stealth, mergeGate, judgeRemoval, reuseValidations, requiredCi);
}

/**
 * Verify now on a bead waiting on you or ready to merge (bw-eptd.7): re-check its current handoff and committed branch in
 * its recorded worktree, fresh handoff or not, and land the result exactly as a session end's verify does
 * (`dispatch-needs-merge`, or `dispatch-waiting` with its reason). Starts no session: the caller sends no retry. Any other
 * bead (held, closed, running, the merge queue's) is left alone and undefined returned.
 */
export async function recheckBead(
  id: string,
  backend: VerifyBackend,
  workspaceFor: (issue: Issue) => VerifyWorkspace | undefined,
  commands: readonly string[],
  events?: EventSink,
  claim?: VerifyClaim,
  stealth?: boolean,
  mergeGate?: VerifyOptions['mergeGate'],
  judgeRemoval?: VerifyOptions['judgeRemoval'],
  reuseValidations?: VerifyOptions['reuseValidations'],
  requiredCi?: VerifyOptions['requiredCi'],
  rerun?: VerifyOptions['rerun'],
): Promise<VerifyResult | undefined> {
  const issue = await backend.show(id);
  const labels = issue.labels ?? [];
  if (issue.status === 'closed' || isHeld(issue) || !(waitingLabelOf(issue) !== undefined || labels.includes(LABEL_NEEDS_MERGE))) {
    return undefined;
  }
  return runVerify(issue, backend, workspaceFor, commands, events, claim, undefined, undefined, stealth, mergeGate, judgeRemoval, reuseValidations, requiredCi, rerun);
}

/**
 * Who is verifying (bw-xncg.2, a file since bw-akqa): `runVerify` writes `<beads dir>/bw-coord/verify-<id>.json` with this
 * window's id before the verify starts and refreshes it every `refreshMs` while it runs, so another window's reconciler leaves the bead alone until the claim
 * goes stale (`beadweaver.lite.verifyStartSeconds`).
 */
export interface VerifyClaim {
  /** The repo root whose beads dir holds the claim file (`verifyClaimFile`). */
  root: string;
  windowId: string;
  refreshMs: number;
  /** Default `Date.now`. */
  now?: () => number;
}

/** Writes the claim file now and every `claim.refreshMs`, until the returned stop is called, which removes it. No bead
 * write is made (bw-akqa). Best-effort: a write that fails only risks a second window verifying too, never this verify. */
async function holdClaim(id: string, claim: VerifyClaim | undefined): Promise<() => void> {
  if (!claim) {
    return () => undefined;
  }
  const now = claim.now ?? Date.now;
  const stamp = () => writeVerifyClaim(claim.root, id, claim.windowId, now());
  stamp();
  const timer = setInterval(stamp, Math.max(1, claim.refreshMs));
  return () => {
    clearInterval(timer);
    removeVerifyClaim(claim.root, id, claim.windowId);
  };
}

/**
 * A verify that could not start (bw-xncg.2): Verifying is never left standing. Lands `dispatch-waiting` (`checks-failed`)
 * with `failure_reason` "verification could not start: <why>" and a verify record saying the same, so the fresh handoff
 * is answered and no reconciler starts it again on its own. Reasons first, label last, one label write (bw-yyag).
 */
async function verifyNotStarted(id: string, backend: VerifyBackend, why: string): Promise<VerifyResult> {
  const reason = `${VERIFY_NOT_STARTED}: ${why}`;
  const result: VerifyResult = { passed: false, label: LABEL_WAITING, waitingReason: 'checks-failed', reason, checks: [{ name: 'start', ok: false, detail: why }], notStarted: true };
  const labels = (await backend.show(id)).labels ?? [];
  // One write (bw-kmvu): the reason, the verify record and the label together.
  await markWaiting(backend, id, 'checks-failed', labels.filter((l) => isDispatchLabel(l) && l !== LABEL_WAITING), {
    [META_FAILURE_REASON]: reason,
    [META_VERIFY]: JSON.stringify({ ...result, at: new Date().toISOString() }),
  });
  return result;
}

/** `verifyFinishedSession`'s and `recheckBead`'s shared run, once each has decided `issue` is verify's to relabel. */
async function runVerify(
  issue: Issue,
  backend: VerifyBackend,
  workspaceFor: (issue: Issue) => VerifyWorkspace | undefined,
  commands: readonly string[],
  events?: EventSink,
  claim?: VerifyClaim,
  sendBack?: VerifyOptions['sendBack'],
  onConflict?: VerifyOptions['onConflict'],
  stealth?: boolean,
  mergeGate?: VerifyOptions['mergeGate'],
  judgeRemoval?: VerifyOptions['judgeRemoval'],
  reuseValidations?: VerifyOptions['reuseValidations'],
  requiredCi?: VerifyOptions['requiredCi'],
  rerun?: VerifyOptions['rerun'],
): Promise<VerifyResult> {
  const id = issue.id;
  const labels = issue.labels ?? [];
  const ws = workspaceFor(issue);
  if (!ws) {
    const why = `${id} records no git_worktree_path, so there is no worktree to verify in`;
    // Already Verifying (the handoff moved it, bw-xncg.1): say why rather than leave it there. Otherwise leave it as it is.
    if (labels.includes(LABEL_VERIFYING)) {
      return verifyNotStarted(id, backend, why);
    }
    throw new Error(why);
  }
  const releaseClaim = await holdClaim(id, claim);
  let result: VerifyResult;
  try {
    // Already verifying: an earlier verify was cut off (the host closed or crashed mid-run, bw-rzuv.5), or the handoff
    // moved it here (bw-xncg.1). Verify is repeatable (it reads the handoff and the committed branch) and its own swap
    // replaces dispatch-verifying with the outcome.
    const from = labels.filter((l) => isDispatchLabel(l) && l !== LABEL_VERIFYING);
    if (!labels.includes(LABEL_VERIFYING)) {
      // Off dispatch-waiting, the wait's reason goes with the label, in the same write (bw-xncg.3, bw-kmvu); a failure writes its own again.
      await transition(backend, id, { from, to: LABEL_VERIFYING, ...(issue.metadata?.[META_WAITING_REASON] !== undefined ? { unsetMetadata: [META_WAITING_REASON] } : {}) });
      // bw-aftb.2: this window set the label itself, so it is observed: a session that ended without moving the bead
      // itself, or a recheck of a bead already waiting or ready.
      const sessionEnded = labels.some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING);
      await events?.record(id, { kind: 'state', to: 'verifying', source: 'observed', cause: sessionEnded ? 'session-end' : 'recheck' });
    } else {
      // bw-aftb.2: the handoff script moved it here (bw-xncg.1) -- the session's own report, which this window only saw.
      await events?.record(id, { kind: 'state', to: 'verifying', source: 'reported', cause: 'handoff' });
    }
    try {
      // `events` reaches the checks too (bw-ajwn.9): each records a step pair, the Timeline's observed verify entries.
      result = await verifyBead(id, backend, ws, { commands, events, ...(stealth ? { stealth } : {}), ...(mergeGate ? { mergeGate } : {}), ...(judgeRemoval ? { judgeRemoval } : {}), ...(reuseValidations ? { reuseValidations } : {}), ...(requiredCi ? { requiredCi } : {}), ...(sendBack ? { sendBack } : {}), ...(onConflict ? { onConflict } : {}), ...(rerun ? { rerun } : {}) });
    } catch (err) {
      // The checks never produced a result (the verify workspace failed to open: a checkout git could not add, a
      // dependency install that threw). A result that landed and failed to read back is not this: the bead has left
      // Verifying, so the error stands.
      if (!((await backend.show(id)).labels ?? []).includes(LABEL_VERIFYING)) {
        throw err;
      }
      return await verifyNotStarted(id, backend, err instanceof Error ? err.message : String(err));
    }
  } finally {
    releaseClaim();
  }
  // A verify that waited on GitHub CI for a bead that has since left Verifying (bw-tfwx.11) records no outcome: the bead is no longer its.
  if (events && !result.leftWhileWaiting) {
    const repair = await ws.dependencyRepair?.();
    if (repair) {
      await events.record(id, { kind: 'dependency-repair', context: 'verify', ok: repair.ok, detail: repair.detail });
    }
    // Attempt n is the one after n-1 retries were spent (retry.ts counts them in META_RETRY_COUNT).
    const attempt = Number(issue.metadata?.[META_RETRY_COUNT] ?? 0) + 1;
    const reason = boundReason(result.reason);
    await events.record(id, {
      kind: 'verify',
      attempt,
      passed: result.passed,
      failed: result.checks.filter((c) => !c.ok).map((c) => c.name),
      ...(reason ? { reason } : {}),
    });
    // A failed verify is not a state yet: it may go back to its session (the caller decides, and stamps `failed` if not).
    // The event log keeps its own words (conventions.md "Event log"): a question is still `needs-input` there.
    if (result.label === LABEL_NEEDS_MERGE || result.waitingReason === 'question') {
      await events.record(id, { kind: 'state', to: result.label === LABEL_NEEDS_MERGE ? 'needs-merge' : 'needs-input', source: 'observed', cause: `verify-attempt-${attempt}` });
    }
  }
  return result;
}
