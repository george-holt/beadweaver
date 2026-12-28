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
import { MAIN_CI_TIER, META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_RED_COMMIT, META_RED_LOG, META_RED_RUN, META_RED_SEEN, META_RED_SINCE, META_RED_TEST, META_RED_TIER } from './conventions';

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
  /**
   * The tests the run's runner reported as passing (bw-nstj), when it reported any. `closeFixedRedMain` then closes a bead
   * only for a test named here; absent or empty, it falls back to "not failing" (bw-xbqv).
   */
  passingTests?: readonly string[];
  /** The run's id and the path of its full log (bw-tbws, `runRecord.ts`); absent when the run could not keep a record. */
  runId?: string;
  logPath?: string;
}

/** The run that filed a red-main bead, so the bead can name its log. */
export interface FilingRun {
  runId: string;
  logPath: string;
}

export interface IntervalChecksDeps {
  /** The commands to run, read fresh each tick; empty (the default) turns interval checks off. */
  commands(): readonly string[];
  /** Minutes between runs, read fresh each tick. */
  intervalMinutes(): number;
  /** `main`'s current tip (may fetch), or undefined when it cannot be read (no repo, no `main`). */
  mainTip(): Promise<string | undefined>;
  /**
   * Whether `commit` is an ancestor of `tip` (bw-wxjn). A recorded last-green sha that is not, because main's history was
   * rewritten, is dropped before filing, so no range naming commits that are not on main is reported. Omitted: always true.
   */
  onMain?(commit: string, tip: string): Promise<boolean>;
  /** Runs `commands` against `sha` in a clean checkout (never the human's own). */
  run(sha: string, commands: readonly string[]): Promise<IntervalRun>;
  /** Files or updates one bead per title; `since` is the last green tip, when there was one. */
  file(titles: readonly string[], sha: string, since: string | undefined, run?: FilingRun): Promise<void>;
  /** Called with every finished run, green or red, before filing (bw-xbqv: closes the red-main beads the run shows fixed). */
  settle?(run: IntervalRun, sha: string): Promise<void>;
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

/** `since` when it is an ancestor of `tip` (or cannot be checked), otherwise undefined: "no green run recorded yet". */
export async function reachableSince(since: string | undefined, tip: string, onMain?: (commit: string, tip: string) => Promise<boolean>): Promise<string | undefined> {
  if (since === undefined || !onMain) {
    return since;
  }
  return (await onMain(since, tip).catch(() => true)) ? since : undefined;
}

/** The titles a red run files: its failing tests, or, when a command failed without naming one (a compile
 * error, a suite with no reporter), the command itself -- check-main-health.js's own fallback. */
export function failureTitles(run: IntervalRun): string[] {
  if (run.failingTests.length > 0) {
    return [...new Set(run.failingTests)];
  }
  return run.failedCommands.map((c) => `command failed: ${c}`);
}

// check-main-health.js's metadata keys (defined in conventions.ts, which the browser-bundled reconcile.ts can import).
export { META_RED_COMMIT, META_RED_SINCE, META_RED_TEST, META_RED_TIER };

export type RedMainBackend = Pick<IssueBackend, 'list' | 'create' | 'setMetadata' | 'updateText'>;

/** The one acceptance criterion every Red main bead is born with (bw-ndcu, bw-jqjb); check-main-health.js writes the same text. */
export function redMainAcceptance(title: string): string {
  return `"${title}" passes on main. Checked by: the first scheduled run of its tier after the fix merges shows it with no failure in test-results/runs.jsonl.`;
}
export type CloseRedMainBackend = Pick<IssueBackend, 'list' | 'close'> & Partial<Pick<IssueBackend, 'setMetadata'>>;

/** One earlier run of the shared test log (`runs.jsonl`): the command a human would run, and the tests that failed in it. */
export interface RunHistoryEntry {
  command: string;
  failingTests: readonly string[];
}

/** A validation as the tier a red-main bead is stamped with: its name and the commands it runs. */
export interface TierCommands {
  name: string;
  commands: readonly string[];
}

/**
 * bw-bvud: the tier an unstamped red-main bead belongs to -- the validation that runs the command of the latest logged
 * run in which `test` failed (the validation that runs the test, as the log recorded it). Undefined when the test never
 * failed in the log or its command belongs to no validation or to more than one (then it is not guessed). `history` is oldest first.
 */
export function tierOfTest(test: string, history: readonly RunHistoryEntry[], tiers: readonly TierCommands[]): string | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    if (!history[i].failingTests.includes(test)) {
      continue;
    }
    const command = history[i].command.trim();
    const owners = tiers.filter((t) => t.commands.some((c) => c.trim() === command));
    return owners.length === 1 ? owners[0].name : undefined;
  }
  return undefined;
}

/** What a run cannot say by itself about a bead's test (bw-ghwn). */
export interface RedMainEvidence {
  /** The command of the latest logged run in which `test` failed: the command that runs it. */
  lastFailedIn?(test: string): string | undefined;
  /** Whether the test is gone from main (`redMainEvidence.ts` `testGone`). */
  gone?(test: string): Promise<boolean>;
}

/**
 * bw-xbqv: a run on main shows an open red-main bead fixed when it covered the bead's test and the test is not among its
 * failures; the bead is closed, the reason naming the run. Closed beads are left alone. A command that failed without
 * naming a test proves nothing about any test, so nothing closes then. Returns the ids closed.
 *
 * The run covers the test (bw-ghwn) when the bead is of the run's own tier `ctx.tier`, or when one of `ctx.commands` (the
 * commands that passed) is the one that last failed it -- never for a GitHub CI bead, which only CI can show fixed -- or
 * when the run names it passing and the bead has no tier. A test gone from main closes its bead on any run.
 *
 * bw-bvud: a bead with no tier stamp (filed before bw-xbqv) is stamped first, with `tierOf(test)` when that names a tier
 * (and the backend can write metadata).
 */
export async function closeFixedRedMain(
  backend: CloseRedMainBackend,
  run: IntervalRun,
  ctx: { tier: string; source: string; sha: string; commands?: readonly string[] },
  tierOf?: (test: string) => string | undefined | Promise<string | undefined>,
  evidence: RedMainEvidence = {},
): Promise<string[]> {
  if (run.failingTests.length === 0 && run.failedCommands.length > 0) {
    return [];
  }
  const failing = new Set(run.failingTests);
  // bw-nstj: with the runner's own passing names, a test absent from both lists (renamed, not run) is not shown fixed.
  const passing = run.passingTests && run.passingTests.length > 0 ? new Set(run.passingTests) : undefined;
  const closed: string[] = [];
  for (const bead of (await backend.list()).filter((i) => i.status !== 'closed')) {
    const test = bead.metadata?.[META_RED_TEST];
    if (typeof test !== 'string') {
      continue;
    }
    let tier = bead.metadata?.[META_RED_TIER];
    if (tier === undefined && tierOf && backend.setMetadata) {
      const inferred = await tierOf(test);
      if (inferred) {
        await backend.setMetadata(bead.id, META_RED_TIER, inferred);
        tier = inferred;
      }
    }
    if (failing.has(test)) {
      continue;
    }
    const command = tier === MAIN_CI_TIER ? undefined : evidence.lastFailedIn?.(test)?.trim();
    let reason: string | undefined;
    if (await evidence.gone?.(test)) {
      reason = `"${test}" no longer exists on main at commit ${ctx.sha}`;
    } else if (passing && !passing.has(test)) {
      // bw-nstj: a test the runner's passing names lack is not shown fixed.
    } else if (tier === ctx.tier || (passing && tier === undefined)) {
      reason = `"${test}" passed on main: ${ctx.tier || ctx.source} run (${ctx.source}) at commit ${ctx.sha}`;
    } else if (command !== undefined && ctx.commands?.some((c) => c.trim() === command)) {
      reason = `"${test}" did not fail on main: \`${command}\` passed (${ctx.source}) at commit ${ctx.sha}`;
    }
    if (reason === undefined) {
      continue;
    }
    await backend.close(bead.id, reason);
    closed.push(bead.id);
  }
  return closed;
}

/**
 * For each title, the open bead already carrying `red_main_test=<title>` has its commit (and range) moved to
 * `sha`; otherwise one bead is created and stamped. Closed beads are not reused: a test that fails again after
 * its bead closed is a new regression.
 */
export function filingRunOf(run: IntervalRun): FilingRun | undefined {
  return run.runId && run.logPath ? { runId: run.runId, logPath: run.logPath } : undefined;
}

export async function fileRedMain(backend: RedMainBackend, titles: readonly string[], sha: string, since: string | undefined, tier?: string, run?: FilingRun): Promise<void> {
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
          acceptanceCriteria: redMainAcceptance(title),
        })
      ).id;
    if (existing && !existing.acceptanceCriteria?.trim()) {
      await backend.updateText(id, 'acceptanceCriteria', redMainAcceptance(title));
    }
    if (!existing) {
      await backend.setMetadata(id, META_RED_TEST, title);
    }
    await backend.setMetadata(id, META_RED_COMMIT, sha);
    await backend.setMetadata(id, META_RED_SEEN, new Date().toISOString());
    if (run) {
      // bw-tbws: the run that filed (or last saw) the failure, so the user can read why it failed.
      await backend.setMetadata(id, META_RED_RUN, run.runId);
      await backend.setMetadata(id, META_RED_LOG, run.logPath);
    }
    if (tier) {
      await backend.setMetadata(id, META_RED_TIER, tier);
    }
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
      const result = await this.deps.run(sha, commands);
      const titles = failureTitles(result);
      await this.deps.settle?.(result, sha);
      if (titles.length === 0) {
        await this.deps.state.set({ ...state, lastRunSha: sha, lastCheckAt: now, lastGreenSha: sha });
        return { kind: 'green', sha };
      }
      await this.deps.file(titles, sha, await reachableSince(state.lastGreenSha, sha, this.deps.onMain), filingRunOf(result));
      return { kind: 'red', sha, titles };
    } finally {
      this.running = false;
    }
  }
}
