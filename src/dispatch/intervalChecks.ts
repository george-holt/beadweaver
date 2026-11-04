/**
 * Interval checks (bw-ebra): the test suites no merge runs -- in this repo the tooling and real git/bd tests --
 * run on their own schedule, decoupled from the merge lifecycle. Every `intervalMinutes`, if `main` has moved
 * since the last run, the configured commands run once against its tip in a clean checkout, so every merge
 * since the last run is checked in one batch; if `main` has not moved, nothing runs. Each failing test files
 * or updates one bead, dedup'd by its title under the same `red_main_test` metadata
 * `scripts/dispatch/check-main-health.js` (bw-auda.4) uses, so a failure either finds is filed once. The bead
 * names the range since the last green run, which is where the bisect starts. No `vscode` import: extension.ts
 * wires the timer, the git and bd calls and the stored state.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { IssueBackend } from '../backend/types';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_RED_COMMIT, META_RED_SINCE, META_RED_TEST } from './conventions';

/** What the last runs left: the tip each one ran on, and the last tip that ran green. */
export interface IntervalState {
  lastRunSha?: string;
  lastGreenSha?: string;
  /** When main was last looked at, run or not (ms since epoch): looked at once per interval, not every tick. */
  lastCheckAt?: number;
}

export interface IntervalStateStore {
  get(): Promise<IntervalState>;
  set(state: IntervalState): Promise<void>;
}

/** `IntervalState` kept as one JSON file (extension.ts: under the extension's global storage, one per project).
 * A missing or unreadable file reads as no state: the next due tick runs. */
export function fileIntervalStateStore(file: string): IntervalStateStore {
  return {
    async get() {
      try {
        const raw = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
        return {
          ...(typeof raw.lastRunSha === 'string' ? { lastRunSha: raw.lastRunSha } : {}),
          ...(typeof raw.lastGreenSha === 'string' ? { lastGreenSha: raw.lastGreenSha } : {}),
          ...(typeof raw.lastCheckAt === 'number' ? { lastCheckAt: raw.lastCheckAt } : {}),
        };
      } catch {
        return {};
      }
    },
    async set(state) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(state));
    },
  };
}

/** Main's last interval run was green (bw-unfy.2): a run exists and the tip it ran on is the last green one. A run still in
 * flight (recorded before it finishes) or a red one reads as not green, which is the safe side. */
export function intervalGreen(state: IntervalState): boolean {
  return state.lastRunSha !== undefined && state.lastRunSha === state.lastGreenSha;
}

/** What `queueRerun: never` needs to hold (bw-unfy.2), as the merge queue reads it. */
export interface NeverRerunInputs {
  gateCommands: readonly string[];
  intervalCommands: readonly string[];
  /** The project file names `onPostMergeFailure` itself. */
  onPostMergeFailureSet: boolean;
  /** Main's last interval run was green (`intervalGreen`). */
  mainIntervalGreen: boolean;
}

/**
 * Why `never` must act as `whenChanged` (bw-unfy.2), or undefined when it may skip the rerun: every gate command must also
 * be an interval command, a response to a red main must be chosen, and main's last interval run must be green -- a
 * permanently red interval run cannot tell a new break from an old one, and `revert` would then revert the wrong thing.
 */
export function neverRerunFallback(i: NeverRerunInputs): string | undefined {
  const interval = new Set(i.intervalCommands.map((c) => c.trim()));
  const missing = i.gateCommands.filter((c) => !interval.has(c.trim()));
  if (missing.length > 0) {
    return `the interval checks do not cover the gate command${missing.length > 1 ? 's' : ''} ${missing.map((c) => `"${c}"`).join(', ')}`;
  }
  if (!i.onPostMergeFailureSet) {
    return 'onPostMergeFailure is not set in the project settings file';
  }
  if (!i.mainIntervalGreen) {
    return "main's interval checks are not green (the last run was red, still running, or none is recorded)";
  }
  return undefined;
}

/** One run's result: the failing test titles, and the commands that exited non-zero. */
export interface IntervalRun {
  failingTests: readonly string[];
  failedCommands: readonly string[];
}

export interface IntervalChecksDeps {
  /** The commands to run, read fresh each tick; empty (the default) turns interval checks off. */
  commands(): readonly string[];
  /** Minutes between runs, read fresh each tick. */
  intervalMinutes(): number;
  /** `main`'s current tip (may fetch), or undefined when it cannot be read (no repo, no `main`). */
  mainTip(): Promise<string | undefined>;
  /** Runs `commands` against `sha` in a clean checkout (never the human's own). */
  run(sha: string, commands: readonly string[]): Promise<IntervalRun>;
  /** Files or updates one bead per title; `since` is the last green tip, when there was one. */
  file(titles: readonly string[], sha: string, since: string | undefined): Promise<void>;
  state: IntervalStateStore;
  now(): number;
}

export type IntervalTick =
  | { kind: 'off' }
  | { kind: 'not-due' }
  | { kind: 'busy' }
  | { kind: 'no-main' }
  | { kind: 'unchanged'; sha: string }
  | { kind: 'green'; sha: string }
  | { kind: 'red'; sha: string; titles: string[] };

/** The titles a red run files: its failing tests, or, when a command failed without naming one (a compile
 * error, a suite with no reporter), the command itself -- check-main-health.js's own fallback. */
export function failureTitles(run: IntervalRun): string[] {
  if (run.failingTests.length > 0) {
    return [...new Set(run.failingTests)];
  }
  return run.failedCommands.map((c) => `command failed: ${c}`);
}

// check-main-health.js's metadata keys (defined in conventions.ts, which the browser-bundled reconcile.ts can import).
export { META_RED_COMMIT, META_RED_SINCE, META_RED_TEST };

export type RedMainBackend = Pick<IssueBackend, 'list' | 'create' | 'setMetadata'>;

/**
 * For each title, the open bead already carrying `red_main_test=<title>` has its commit (and range) moved to
 * `sha`; otherwise one bead is created and stamped. Closed beads are not reused: a test that fails again after
 * its bead closed is a new regression.
 */
export async function fileRedMain(backend: RedMainBackend, titles: readonly string[], sha: string, since: string | undefined): Promise<void> {
  const open = (await backend.list()).filter((i) => i.status !== 'closed');
  for (const title of titles) {
    const existing = open.find((i) => i.metadata?.[META_RED_TEST] === title);
    const range = since ? `${since}..${sha}` : `up to ${sha} (no green run recorded yet)`;
    const id =
      existing?.id ??
      (
        await backend.create({
          title: `Red main: ${title}`.slice(0, 200),
          issueType: 'bug',
          priority: 2,
          description: `"${title}" is failing on main at ${sha}, found by Beadweaver's interval checks (bw-ebra). Merges in range: ${range}.`,
        })
      ).id;
    if (!existing) {
      await backend.setMetadata(id, META_RED_TEST, title);
    }
    await backend.setMetadata(id, META_RED_COMMIT, sha);
    if (since) {
      await backend.setMetadata(id, META_RED_SINCE, since);
    }
  }
}

export type FixForwardBackend = Pick<IssueBackend, 'list' | 'addDependency' | 'appendNotes'>;

/**
 * `onPostMergeFailure: 'fixForward'` (bw-zwmx.2): for each open red-main bead of `titles` whose bisect found a
 * `culprit_bead`, that bead becomes the fix bead -- a `caused-by` relation to the culprit (non-blocking: the
 * culprit is already merged) and the bisect result in its notes -- and is left ready to dispatch. Nothing is
 * created and nothing is reverted; the backend type has no `create`. A bead already related to its culprit is
 * skipped, so a later run neither repeats the relation nor the note.
 */
export async function fixForwardRedMain(backend: FixForwardBackend, titles: readonly string[]): Promise<void> {
  const open = (await backend.list()).filter((i) => i.status !== 'closed');
  for (const title of titles) {
    const bead = open.find((i) => i.metadata?.[META_RED_TEST] === title);
    const culprit = bead?.metadata?.[META_CULPRIT_BEAD];
    if (!bead || typeof culprit !== 'string' || culprit === '' || bead.dependencies.some((d) => d.dependsOnId === culprit)) {
      continue;
    }
    await backend.addDependency(bead.id, culprit, 'caused-by');
    const range = `${bead.metadata?.[META_RED_SINCE]}..${bead.metadata?.[META_RED_COMMIT]}`;
    await backend.appendNotes(
      bead.id,
      `Fix forward (onPostMergeFailure): bisect of ${range} found commit ${bead.metadata?.[META_CULPRIT_COMMIT]}, landed by ${culprit}. Fix "${title}" on main; ${culprit} stays merged.`,
    );
  }
}

export class IntervalChecks {
  private running = false;

  constructor(private readonly deps: IntervalChecksDeps) {}

  /** Called often (extension.ts: every minute); runs only when due, `main` moved, and no run is in flight. */
  async tick(): Promise<IntervalTick> {
    const commands = this.deps.commands();
    if (commands.length === 0) {
      return { kind: 'off' };
    }
    if (this.running) {
      return { kind: 'busy' };
    }
    this.running = true;
    try {
      const state = await this.deps.state.get();
      const now = this.deps.now();
      if (state.lastCheckAt !== undefined && now - state.lastCheckAt < this.deps.intervalMinutes() * 60_000) {
        return { kind: 'not-due' };
      }
      const sha = await this.deps.mainTip();
      if (!sha) {
        return { kind: 'no-main' };
      }
      if (sha === state.lastRunSha) {
        await this.deps.state.set({ ...state, lastCheckAt: now });
        return { kind: 'unchanged', sha };
      }
      // Recorded before the run, so a run that throws (or a host that dies mid-run) is not retried every tick.
      await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: now });
      const titles = failureTitles(await this.deps.run(sha, commands));
      if (titles.length === 0) {
        await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: now, lastGreenSha: sha });
        return { kind: 'green', sha };
      }
      await this.deps.file(titles, sha, state.lastGreenSha);
      return { kind: 'red', sha, titles };
    } finally {
      this.running = false;
    }
  }
}
