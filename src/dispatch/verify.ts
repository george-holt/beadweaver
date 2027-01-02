/**
 * Verify (docs/design/conventions.md#verify): the session's handoff is an input, not a verdict.
 * Four checks decide whether a bead reaches `dispatch-needs-merge` or `dispatch-waiting` (with its
 * `waiting_reason`, bw-eptd.3); the result is recorded on the bead and read back. Bead store and
 * worktree are injected; the real git/process adapter and the trigger are separate.
 */

import { Issue, IssueBackend } from '../backend/types';
import {
  isAnswerReason,
  isDispatchLabel,
  isHeld,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  META_DISPATCH_STARTED_AT,
  META_EXIT_CODE,
  META_FAILURE_REASON,
  META_HANDOFF_AT,
  META_RETRY_COUNT,
  META_SESSION_LOG,
  META_VALIDATION_SUMMARY,
  META_VERIFY,
  META_WAITING_REASON,
  waitingReasonOf,
  WaitingReason,
} from './conventions';
import { transition } from './lifecycle';
import { decisionRecord, META_GATE_DECISION, type MergeGateDecision } from '../gates/mergeDecision';
import type { MergeGateReader } from '../gates/mergeGate';
import { detectDecisionEntries, type DecisionFile } from '../gates/decisionReview';
import { boundReason, eventsFromComments, type EventSink } from './events';
import { summarizeValidationLoop } from './validationSummary';
import { holdingFindings, META_AI_REVIEW } from './aiReview';
import { touchesPaths } from './shadowRuns';
import { failedSelection, planSelection, type TestSelection } from './testSelection';
import { checkMedia } from './mediaRule';
import { checkStealthLeaks } from './stealthLeaks';
import type { OutsideChanges } from './outsideChanges';
import type { OutsideReaction } from '../settings/projectSettings';
import type { RemovalJudge } from './removalJudge';
import { decideReuse, describeReuse, type ReusedValidation, type ValidationReuse } from './validationReuse';
import type { EarlierPass, RerunSpec } from './rerunFailed';

/**
 * Path filters for gate commands (bw-zgdn): a command named here runs only when the bead's diff touches one of its
 * paths (prefixes, repo-relative, `!` excludes -- `touchesPaths`); a command not named always runs.
 */
export type CommandPaths = Readonly<Record<string, readonly string[]>>;

export type VerifyBackend = Pick<IssueBackend, 'show' | 'relabel' | 'setMetadata' | 'unsetMetadata'> & Partial<Pick<IssueBackend, 'update' | 'comments'>>;

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
}

/** The bead's worktree, as the checks see it. Paths are repo-relative with `/`. */
export interface VerifyWorkspace {
  /**
   * Make the checkout the checks run in (a temporary one: the integration ref with the branch merged in). `ok: false`
   * is a merge conflict naming the files. Absent: the checks run in place.
   */
  prepare?(): Promise<{ ok: true } | { ok: false; conflicts: string[] }>;
  /** Remove whatever `prepare` made. Always called once verify is done, pass, fail or throw. */
  dispose?(): Promise<void>;
  /**
   * Non-undefined when preparing the workspace had to repair its dependencies (bw-ayun: no candidate `node_modules`
   * matched the lockfile, so `npm ci` ran). `ok: false` means that install itself failed — an environment failure,
   * reported as its own `rerun` failure rather than a configured command's.
   */
  dependencyRepair?(): Promise<{ ok: boolean; detail: string } | undefined>;
  /** Files changed against the base the branch was cut from. */
  changedFiles(): Promise<ChangedFile[]>;
  /** Lines added against that base, with the file each is in. */
  addedLines(): Promise<{ path: string; text: string }[]>;
  /** Lines removed against that base, with the file each was in (bw-veex: a test dropped from a file that stays). Absent: not checked. */
  removedLines?(): Promise<{ path: string; text: string }[]>;
  /** The decision-log files (docs/decisions.md, docs/decisions/**) the branch changed, each before and after (bw-uvke.11). Absent: no decisions are found. */
  decisionFiles?(): Promise<DecisionFile[]>;
  /** The full message of each commit on the branch beyond that base (bw-dfsv.4: the Stealth leak check). Absent: not checked. */
  branchCommits?(): Promise<{ sha: string; message: string }[]>;
  /** Extra folders the media rule allows (bw-vbsy.4, the project's `mediaFolders` setting), repo-relative. Absent: the built-in list only. */
  mediaFolders?(): readonly string[];
  /**
   * Which integration tests the changed files reach (bw-qhkb.5: `scripts/select-tests.js` run against this checkout, after the
   * gate commands have built it). The rerun runs the gate commands, then only these. Absent, or resolving undefined: the
   * checkout has no selector, and the rerun runs the gate commands alone, as before.
   */
  selectTests?(changed: string[]): Promise<TestSelection | undefined>;
  /**
   * Run a shell command in the worktree. `onlyTests` (bw-xbtm): run just these failing tests where the command's runner
   * accepts a test list, else the whole command; `narrowed` says the list was honoured. `failingTests` are the names this
   * run's own runner logged.
   */
  run(command: string, opts?: { onlyTests?: readonly string[] }): Promise<{ exitCode: number; output: string; reused?: true; narrowed?: true; failingTests?: string[] }>;
  /** The files that differ between any of `trees` and what `prepare` would test now (bw-xbtm); undefined when that cannot be read. */
  changedSince?(trees: readonly string[]): Promise<string[] | undefined>;
  /** Tells the run's record which commands it will run, in order (bw-gtzc), so the steps still to come are listed. Absent: only the commands that have started are. */
  plan?(commands: readonly string[]): Promise<void>;
  /**
   * Path of this run's full-output log (bw-fgum: every rerun command's output and exit code, kept
   * until the bead's workspace is cleaned up), once a rerun command has executed and the adapter
   * wires logging; undefined otherwise (no commands ran, or the adapter does not log).
   */
  logPath?(): Promise<string | undefined>;
  /**
   * Failing test names from this workspace's own `run()` calls so far (bw-eptd.9: the merge queue's own
   * parking decision), read back from the shared test-run log each configured command's own reporter
   * appends to (`scripts/test-log.js`, bw-auda.5). Undefined when nothing could be read back -- no run
   * yet, a command with no reporter (e.g. a plain `npm run compile`), or no shared log at all -- which a
   * caller treats as "no signal", never as "nothing is failing".
   */
  failingTests?(): Promise<string[] | undefined>;
  /**
   * Post-land check (bw-fpmn): is the landed squash `commit` exactly what was verified? `ok: true` only when its tree
   * equals the tree of the merged checkout the last `prepare` made (the one the rerun ran in). Anything else --
   * the ref moved between that verify and the land, or nothing was ever
   * prepared -- is `ok: false` with why: the landed commit was not tested as landed. Readable after `dispose`.
   * Absent: the workspace cannot say, and the queue does not check.
   */
  checkLanded?(commit: string): Promise<{ ok: true; untested?: string } | { ok: false; detail: string }>;
  /**
   * The queue is landing this bead without running its gate commands (`queueRerun: never`, bw-unfy.2): `checkLanded` then
   * answers `{ ok: true, untested: reason }` instead of vouching for a tree no command ran on. Absent: never untested.
   */
  declareUntested?(reason: string): void;
  /**
   * The tree id of the merged checkout the last `prepare` made (bw-unfy.1): what the rerun would test. Undefined when
   * nothing was prepared or the workspace cannot say, which a caller reads as "not known to be the same", never "same".
   * Readable after `dispose`.
   */
  mergedTree?(): Promise<string | undefined>;
  /**
   * The tree id of the bead branch's own tip (bw-tfwx.12): what a GitHub CI run of the branch ran on, which is not the merged
   * tree. Undefined when the workspace cannot say, which a caller reads as "not known", never "same".
   */
  branchTree?(): Promise<string | undefined>;
  /**
   * The commit the last `prepare` merged the branch onto (bw-unfa): a local land compares it with the target's tip before
   * it squashes. Undefined when the workspace cannot say, which a caller reads as "not known to be the same".
   */
  mergedBase?(): Promise<string | undefined>;
  /**
   * What was written outside the bead's worktree since its baseline (bw-dhns.1); undefined when no baseline was
   * recorded. Absent: not compared, and the result has no `outside-changes` check.
   */
  outsideChanges?(): Promise<OutsideChanges | undefined>;
  /** The user's `onOutsideWrite` setting (bw-dhns.11), read per verify. Absent: `list`. */
  outsideReaction?(): OutsideReaction;
}

/**
 * A required GitHub CI validation at handoff (bw-tfwx.11, verifyCi.ts is the implementation): `check` pushes the branch, waits for the
 * run while the bead stays Verifying, and answers with the `ci` check; undefined when the gate requires none. `leaving` is true once the
 * bead is no longer being verified (rejected, set aside, closed), and ends the wait, cancelling the run.
 */
export interface RequiredCi {
  /** Whether the gate requires any GitHub CI validation now: decides, before anything starts, whether verify has a `ci` step. */
  applies(): boolean;
  check(issue: Issue, leaving: () => Promise<boolean>, progress?: (line: string) => void): Promise<CheckResult | undefined>;
}

export interface VerifyOptions {
  /** bw-tfwx.11: the GitHub CI validations the gate requires are a check of this verify. Absent (the merge queue's re-check, a bead with none): no `ci` check. */
  requiredCi?: RequiredCi;
  /** bw-tfwx.11: whether the one verifying has gone (see `RequiredCi`); `verifyBead` supplies it from the bead's own labels. */
  leaving?: () => Promise<boolean>;
  /** The configured build and test commands (the project settings file's `gateCommands`). */
  commands: readonly string[];
  /** Per-command path filters (bw-zgdn): a command listed here runs only when the bead changed one of its paths. */
  commandPaths?: CommandPaths;
  /** Skip the rerun (build/test) check, keeping handoff, acceptance and test-integrity. The batch
   * merge queue (bw-bqxx) uses this to filter beads before running the rerun once for the whole batch. */
  skipRerun?: boolean;
  /** This is a Stealth repo (bw-dfsv.4): add the leak check (`stealthLeaks.ts`). Absent or false (Shared): never checked. */
  stealth?: boolean;
  /** The tree an earlier verify passed (`VerifyResult.verifiedTree`, bw-unfy.1): when the rebased tree is exactly this one
   * the rerun cannot say anything new, so it is skipped and recorded as `skipped` with that reason. Absent: always rerun. */
  reuseVerifiedTree?: string;
  /** Per validation (bw-tfwx.12): a required validation that already passed on this exact code is not run again, and one that
   * ran on GitHub CI counts when it passed on the branch tip. Absent (`queueRerun: always`, or no table): everything runs. */
  reuseValidations?: ValidationReuse;
  /** `queueRerun: never` applies (bw-unfy.2): the rerun is skipped with this reason, whatever the tree, and nothing is run. */
  skipRerunBecause?: string;
  /** `queueRerun: never` could not apply (bw-unfy.2): why it acts as `whenChanged`, prefixed to the rerun check's detail. */
  rerunNote?: string;
  /** Re-run only what failed (bw-xbtm): earlier passes to reuse and the failed tests to narrow to. Absent: every command runs. */
  rerun?: RerunSpec;
  /** The cockpit event log (bw-ajwn.3): a `step` started/ended pair per check, so the bead's timeline shows an
   * observed entry for each one. Undefined: checks run exactly as before, nothing recorded. */
  events?: EventSink;
  /** Clock for `CommandRun.durationMs` (bw-ajwn.3); defaults to `Date.now`. */
  now?: () => number;
  /**
   * Whether a failed verify goes back to the bead's own session (bw-xncg.3), asked before any label is written so the
   * bead never shows Waiting on you on the way: offered every failure but a question, once the `verify` record and
   * `failure_reason` are written. True: the failure is with the session now, and the bead goes straight to
   * `dispatch-running`. False (or absent): `dispatch-waiting` with its reason. Not asked when `onConflict` takes the failure.
   */
  sendBack?: (result: VerifyResult) => Promise<boolean>;
  /**
   * `verifyBead` only (bw-xncg.4): called when the merge of the ref is the only failed check, before any label is
   * written, instead of `sendBack` (a conflict is offered under `mergeFixRetries`, never `verifyRetries`). `sent: true`
   * means it took the bead back to its session (now `dispatch-running`), so verify writes no label; otherwise `reason`
   * becomes `failure_reason` and the bead waits on the human (`conflict`) as before.
   */
  onConflict?(issue: Issue): Promise<{ sent: boolean; reason: string }>;
  /**
   * `verifyBead` only (bw-uvke.7): the Merge gate's decision for a bead whose verify passed. `queue: true` lands it
   * `dispatch-merging` (queued, no human verb) instead of `dispatch-needs-merge`; a bead with [review] criteria is never
   * queued. Either way `gate_decision` is written. Absent: every verified bead waits at Ready to merge, as before.
   */
  mergeGate?: MergeGateReader;
  /** The independent judge of a removed test no tests_touched entry matches (bw-xrxu). Absent: such a removal fails, as before. */
  judgeRemoval?: RemovalJudge;
}

export interface CommandRun {
  command: string;
  exitCode: number;
  passing?: number;
  failing?: number;
  /** How long the command took to run (bw-ajwn.3). */
  durationMs?: number;
  /** Not run: an earlier, interrupted verify already passed it on this same merged tree (bw-vrxh), or see `reusedFrom`. */
  reused?: true;
  /** Not run (bw-xbtm): the user's re-run reused this earlier pass, with its log. */
  reusedFrom?: EarlierPass;
  /** Only the previously failing tests ran (bw-xbtm), so this is not a pass of the whole command. */
  narrowed?: true;
  /** A failed run's failing test names, as its runner logged them (bw-xbtm). */
  failingTests?: string[];
}

export interface CheckResult {
  /** `start` only on a verify that could not start (bw-xncg.2, `VerifyResult.notStarted`). */
  name: 'handoff' | 'acceptance' | 'outside-changes' | 'merge' | 'rerun' | 'ci' | 'test-integrity' | 'media' | 'stealth-leaks' | 'start';
  /** `outside-changes` only (bw-dhns.1), when something changed: the first `OUTSIDE_LISTED` paths, of `total`. */
  outside?: OutsideChanges & { total: number };
  /** `outside-changes` only (bw-dhns.11): the setting says the bead waits on the user, so it is sent to no session. */
  holdForUser?: true;
  ok: boolean;
  detail: string;
  /** `ci`: the failed job's log, which a bead sent back to its session is told the path of. `rerun` (bw-xbtm): its commands' log. */
  logPath?: string;
  /** `ci` only: GitHub could not answer (gh missing or signed out, no run started, the run was cancelled): nothing the session could fix, so verify does not send it back. */
  ciUnavailable?: true;
  /** `ci` only: the bead left Verifying (rejected, set aside, closed) while the run was awaited; the run was cancelled and verify writes nothing. */
  left?: true;
  /** ok, but worth surfacing. */
  warning?: boolean;
  runs?: CommandRun[];
  /** `rerun` and `ci`, only when it failed: for `rerun` the failing test names `ws.failingTests()` read back, if any; for `ci` (bw-tfwx.11) the failing tests that are the bead's, from the GitHub run
   * (bw-eptd.9). Absent when there is no such signal -- a caller must not read that as "nothing failing". */
  failingTests?: string[];
  /** `rerun` only: every failed command never got a machine-wide test slot (bw-cbqz.3, `neverGotTestSlot`), so
   * nothing was tested and the failure says nothing about the branch. */
  slotContention?: true;
  /** `rerun` only (bw-yjdk.3): every failed command was killed by the verify timeout (`killedByTimeout`) -- the machine's
   * failure rather than a test's, so the merge queue retries it once and calls a second one "infra". */
  timedOut?: true;
  /** `rerun` only (bw-unfy.1): the check did not run the commands, because the rebased tree is the tree an earlier verify
   * passed. `detail` says so; the check is `ok`, with `skipReason` as the text a state event and run-log line carry. */
  skipped?: true;
  skipReason?: string;
  /** `rerun` only (bw-tfwx.12): the required validations that already passed on this code and were not run again, with where each passed. */
  reusedValidations?: string[];
  /** `rerun` only (bw-tfwx.10): the same results with who asked, the commit and the log, for the Merge form's rows. */
  reusedResults?: ReusedValidation[];
  /** `test-integrity` only (bw-xrxu): the independent check's verdict on each removed test no tests_touched entry matched. */
  removals?: RemovalRecord[];
}

/** One removed test and what the independent check said of it; `legitimate` is true only with a reason and a citation. */
export interface RemovalRecord {
  path: string;
  name: string;
  legitimate: boolean;
  reason: string;
  citation: string;
}

/** The wait and end-of-wait lines `scripts/test-slot.js` prints (`GOT_SLOT_MESSAGE`). */
const WAITING_FOR_SLOT = 'waiting for a test slot';
const GOT_SLOT = 'got a test slot';

/**
 * A command that failed having waited for a test slot and never got one (bw-cbqz.3): its output has a "waiting for a
 * test slot" line and no "got a test slot" after the last one -- the command was killed (the verify timeout, exit -1)
 * or died still queued, so no test ran. A run that got its slot and then failed is a real failure.
 */
export function neverGotTestSlot(output: string): boolean {
  const waited = output.lastIndexOf(WAITING_FOR_SLOT);
  return waited !== -1 && output.lastIndexOf(GOT_SLOT) < waited;
}

/** A command the verify timeout killed (bw-yjdk.3): `runCommand` (verifyWorkspace.ts) ends such output with this line. */
export function killedByTimeout(output: string): boolean {
  return /command timed out after \d+ ms and was killed\s*$/.test(output);
}

/**
 * Killed by the timeout with no test seen failing first (bw-sxng): only this says nothing about the work. A failure is
 * read from the runner's summary count or the kit runner's `FAIL <file>` line; mocha's numbered failure lines are not
 * read, since fixture tests print them in passing runs.
 */
export function killedOnlyByTimeout(output: string): boolean {
  return killedByTimeout(output) && !runnerCounts(output).failing && !/^FAIL\s+test-\S+\.js\s/m.test(output);
}

/** A failed check that is only the machine running out of time: waits as `timed-out`, never sent back to the session. */
export const TIMED_OUT_PREFIX = 'timed out: the checks ran past their time limit and no test had failed, so nothing is known to be wrong with the work; Verify now runs them again.';

const CHECK_LABEL: Record<CheckResult['name'], string> = {
  handoff: 'handoff',
  acceptance: 'evidence',
  'outside-changes': 'outside',
  merge: 'merge',
  rerun: 'rerun',
  ci: 'ci',
  'test-integrity': 'integrity',
  media: 'media',
  'stealth-leaks': 'stealth',
  start: 'start',
};

/**
 * One-line summary of which verify checks ran and how they ended, from `checks` (bw-jmqz.2), e.g.
 * "Verified: handoff, evidence, rerun, integrity (4 of 4)" when every check passes. A passed
 * check is named alone; a failed one is named with its detail. The rerun check's two
 * configuration states -- no commands configured, or skipped for a batch merge -- are named as
 * such rather than with their full detail, which is a configuration hint, not a defect.
 */
export function checkSummary(checks: CheckResult[]): string {
  if (checks.length === 0) {
    return 'Verified: no checks ran';
  }
  const passed = checks.filter((c) => c.ok).length;
  const named = checks.map((c) => {
    const label = CHECK_LABEL[c.name] ?? c.name;
    if (c.ok) {
      return label;
    }
    if (c.name === 'rerun' && /no build\/test commands configured/.test(c.detail)) {
      return `${label}: no verify commands configured`;
    }
    return `${label}: ${c.detail.split(/\r?\n/)[0]}`;
  });
  return `Verified: ${named.join(', ')} (${passed} of ${checks.length})`;
}

export interface VerifyResult {
  passed: boolean;
  label: typeof LABEL_NEEDS_MERGE | typeof LABEL_WAITING;
  /** Why the bead waits on the human (bw-eptd.3), written as `waiting_reason`: set exactly when `label` is `dispatch-waiting`. */
  waitingReason?: WaitingReason;
  reason?: string;
  /** A well-formed `outcome: blocked` handoff (bw-fdpq): kept beside `waitingReason: 'blocked'` so a verify record
   * written before bw-eptd.3 and one written after read the same way. Absent for every other case. */
  blocked?: true;
  checks: CheckResult[];
  /** 1-based numbers of the [review] criteria a human still judges at Merge (bw-svkc); absent when there are none. */
  awaiting_review?: number[];
  /** 1-based numbers of the [after-merge] criteria a human does once the queue has merged (bw-uvke.18); absent when there are none. */
  awaiting_after_merge?: number[];
  /** Path of the rerun's full-output log (bw-fgum), from `ws.logPath()`; absent when nothing was logged. */
  logPath?: string;
  /** The tree the rerun passed on (bw-unfy.1, `VerifyWorkspace.mergedTree`); absent when the rerun did not run and pass
   * (skipped, overridden, failed) or the workspace cannot name a tree. The merge queue reads it back from `verify`. */
  verifiedTree?: string;
  /** The merged tree the rerun's commands ran on, pass or fail (bw-xbtm): what a later re-run compares against. */
  testedTree?: string;
  /** The verify could not start (bw-xncg.2: no worktree, or its workspace failing to open): nothing was checked, so
   * there is nothing to send back to the session. Absent for every verify that ran. */
  notStarted?: true;
  /** The conflict went back to the bead's session (`VerifyOptions.onConflict`, bw-xncg.4): the bead is `dispatch-running`,
   * not `label`, which only says what verify would have written. */
  sentBack?: true;
  /** The Merge gate queued the bead for merge with no human (bw-uvke.7): it is `dispatch-merging`, not `label`, which
   * only says what verify recorded. Absent when the bead waits at Ready to merge. */
  queued?: true;
  /** The bead left Verifying while a required GitHub CI run was awaited (bw-tfwx.11): the run was cancelled and nothing was written to the bead. */
  leftWhileWaiting?: true;
}

/** The `logPath` a verify run recorded, if any (bw-fgum): parses the `verify` metadata JSON value (raw string or
 * already-decoded). Used by the retry and resume prompts to tell a session, or the human, where the full output is. */
export function verifyLogPathOf(raw: unknown): string | undefined {
  let v: unknown = raw;
  if (typeof v === 'string') {
    if (v.trim() === '') {
      return undefined;
    }
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const logPath = (v as { logPath?: unknown } | null)?.logPath;
  return typeof logPath === 'string' && logPath.trim() !== '' ? logPath.trim() : undefined;
}

/** The `verifiedTree` a verify run recorded, if any (bw-unfy.1): parses the `verify` metadata JSON value (raw string or already-decoded). */
export function verifiedTreeOf(raw: unknown): string | undefined {
  let v: unknown = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const tree = (v as { verifiedTree?: unknown } | null)?.verifiedTree;
  return typeof tree === 'string' && tree.trim() !== '' ? tree.trim() : undefined;
}

const OUTCOMES = ['done', 'blocked', 'needs-input'];

/**
 * Same rule as kit/hooks/lib/handoff.js `criteriaOf` (what scripts/dispatch/handoff.js uses): non-blank lines, list
 * markers stripped, and a line of inline numbering ("1. a 2. b 3. c") split into its criteria (bw-xmqt). Inline
 * numbering must start at 1 and run in sequence, so "keep version 1.2 working" stays one.
 */
export function criteriaOf(text: string | undefined): string[] {
  return (text ?? '')
    .split(/\r?\n/)
    .flatMap(splitInline)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
}

/** One line -> its inline-numbered parts (the line itself when it is not inline numbering). */
function splitInline(line: string): string[] {
  const markers: number[] = [];
  const re = /(?:^|\s)(\d+)[.)](?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (Number(m[1]) !== markers.length + 1) {
      continue;
    }
    if (markers.length === 0 && line.slice(0, m.index + m[0].length - m[1].length - 1).trim() !== '') {
      break;
    }
    markers.push(m.index);
  }
  if (markers.length < 2) {
    return [line];
  }
  return markers.map((start, i) => line.slice(start, markers[i + 1] ?? line.length));
}

/** Numbers of the [review] criteria: text after the number or list marker starts with [review]. Same rule as handoff.js reviewCriteriaOf. */
export function reviewCriteriaOf(text: string | undefined): number[] {
  return criteriaOf(text).flatMap((c, i) => (/^\[review\]/i.test(c) ? [i + 1] : []));
}

/** Numbers of the [after-merge] criteria: a human step only possible once the queue has merged (contract 7, bw-jjmt). Same rule as handoff.js afterMergeCriteriaOf. */
export function afterMergeCriteriaOf(text: string | undefined): number[] {
  return criteriaOf(text).flatMap((c, i) => (/^\[after-merge\]/i.test(c) ? [i + 1] : []));
}

interface BlockedEvidenceEntry {
  criterion: number;
  met: boolean;
  evidence: string;
  attempt?: { command: string; exit: number; output_tail: string };
}

const isBlockedEvidenceEntry = (e: unknown): e is BlockedEvidenceEntry => {
  const c = e as BlockedEvidenceEntry | null;
  return !!c && typeof c.criterion === 'number' && typeof c.evidence === 'string';
};

/**
 * What Input needed… shows for a blocked bead (bw-rqxu): the unmet criteria first -- each with its
 * criterion text, the session's evidence and its last attempt (command, exit, output tail) -- then
 * what the session tried, with the summary last. Previously the panel showed `verify`'s one-line
 * `reason`, which is `handoff: outcome is blocked: ${summary}`: the wrong field (the blocker and
 * next step are in `handoff`, the decision is in the met:false ac_evidence entries) with a prefix
 * never meant for a human to read.
 */
export function blockedInputText(issue: Issue, meta: Record<string, unknown>): string {
  const criteria = criteriaOf(issue.acceptanceCriteria);
  const summary = text(meta.summary);
  const handoffText = text(meta.handoff);
  let evidenceRaw: unknown[] = [];
  try {
    const parsed = typeof meta.ac_evidence === 'string' ? JSON.parse(meta.ac_evidence) : meta.ac_evidence;
    if (Array.isArray(parsed)) {
      evidenceRaw = parsed;
    }
  } catch {
    // no usable ac_evidence: fall through with none
  }
  const unmet = evidenceRaw.filter(isBlockedEvidenceEntry).filter((e) => !e.met);
  const parts = unmet.map((e) => {
    const lines = [`Criterion ${e.criterion}: ${criteria[e.criterion - 1] ?? '(criterion text not found)'}`, `Not met: ${e.evidence}`];
    if (e.attempt) {
      lines.push(`Attempt: \`${e.attempt.command}\` — exit ${e.attempt.exit}`);
      if (text(e.attempt.output_tail)) {
        lines.push(e.attempt.output_tail);
      }
    }
    return lines.join('\n');
  });
  if (handoffText) {
    parts.push(`What the session tried:\n${handoffText}`);
  }
  if (summary) {
    parts.push(`Summary: ${summary}`);
  }
  return parts.length > 0 ? parts.join('\n\n') : summary;
}

export interface DecisionOption {
  label: string;
  consequence: string;
}

/**
 * One decision for every your-move bead (bw-bmtp.2), whatever produced it: an agent's own ask
 * (the handoff's `decision`, contract 6, bw-bmtp.1), a system-written one for a verify failure, or
 * a legacy question-only handoff turned into one. `detail` is technical: evidence, the verify log
 * path and the failing command's output tail -- shown collapsed, never folded into `ask`.
 */
export interface Decision {
  ask: string;
  options: DecisionOption[];
  recommendation: { option: string; why: string };
  if_unanswered?: string;
  detail: string;
}

const DISCUSS_OPTION: DecisionOption = { label: 'Discuss', consequence: 'Opens the session to talk it through before anything changes.' };

/**
 * A verify failure's options (bw-beyk): a click types the choice into the bead's own session with "waits for the human's reply
 * before acting" (`DispatchActions.pickDecision`), so each consequence is what that session then does -- not the
 * Retry / Send back / Take over verbs bw-eptd.6/.7 removed.
 */
const FIX_IT = 'Fix it in this session';
const EXPLAIN_FIRST = 'Explain the failure first';
const VERIFY_FAILURE_OPTIONS: DecisionOption[] = [
  { label: FIX_IT, consequence: 'The session says how it will fix the failure, then fixes it and hands off again once the user replies.' },
  { label: EXPLAIN_FIRST, consequence: 'The session explains what failed and why, and changes nothing until the user replies.' },
  DISCUSS_OPTION,
];

/** Whatever `decision` was stored on the handoff, trusting it was already validated when written (`validateHandoff`). */
function isStoredDecision(v: unknown): v is Omit<Decision, 'detail'> {
  const d = v as { ask?: unknown; options?: unknown; recommendation?: unknown; if_unanswered?: unknown } | null;
  if (!d || typeof d !== 'object') {
    return false;
  }
  if (typeof d.ask !== 'string' || d.ask.trim() === '') {
    return false;
  }
  if (!Array.isArray(d.options) || d.options.length === 0 || !d.options.every((o: unknown) => isDecisionOption(o))) {
    return false;
  }
  const r = d.recommendation as { option?: unknown; why?: unknown } | null;
  if (!r || typeof r !== 'object' || typeof r.option !== 'string' || typeof r.why !== 'string') {
    return false;
  }
  return d.if_unanswered === undefined || typeof d.if_unanswered === 'string';
}

function isDecisionOption(v: unknown): v is DecisionOption {
  const o = v as DecisionOption | null;
  return !!o && typeof o === 'object' && typeof o.label === 'string' && typeof o.consequence === 'string';
}

/**
 * Technical detail for a {@link Decision} (bw-bmtp.2 AC4): the verify log path, the failing
 * checks' own detail (which carries the failing command's output tail, `describeRun`/`tailOf`),
 * then the unmet acceptance criteria with their evidence and attempts (`blockedInputText`) --
 * never part of `ask`.
 */
function decisionDetailOf(issue: Issue, meta: Record<string, unknown>): string {
  const parts: string[] = [];
  const logPath = verifyLogPathOf(meta[META_VERIFY]);
  if (logPath) {
    parts.push(`Full output: ${logPath}`);
  }
  let checks: unknown[] = [];
  try {
    const parsed = JSON.parse(text(meta[META_VERIFY])) as { checks?: unknown };
    if (Array.isArray(parsed.checks)) {
      checks = parsed.checks;
    }
  } catch {
    // no usable verify record: fall through with none
  }
  for (const c of checks) {
    const check = c as { name?: unknown; ok?: unknown; detail?: unknown } | null;
    if (check && check.ok === false && typeof check.name === 'string' && typeof check.detail === 'string') {
      parts.push(`${check.name}: ${check.detail}`);
    }
  }
  const evidence = blockedInputText(issue, meta);
  if (evidence) {
    parts.push(evidence);
  }
  return parts.join('\n\n');
}

/**
 * One decision for `issue` (bw-bmtp.2), or undefined when it is not a your-move bead:
 * 1. The handoff's own `decision` (contract 6), returned unchanged -- the human reads exactly
 *    what the agent asked, never a reshaped version.
 * 2. A verify failure (`dispatch-failed` with no stored `decision`, e.g. the checks failed on a
 *    `done` handoff, or a pre-contract-6 `blocked` handoff): a system-written decision, Fix it /
 *    Explain first / Discuss (bw-beyk), with Fix it recommended only while the system's one
 *    automatic retry (`dispatch_retry_count`) is still unused.
 * 3. A legacy question-only handoff (`dispatch-needs-input` with a free-text `question` but no
 *    `decision`, pre-contract-6): `ask` is the question itself, with a single Discuss option.
 */
export function decisionOf(issue: Issue, meta: Record<string, unknown>): Decision | undefined {
  const detail = decisionDetailOf(issue, meta);
  const stored = decode(meta.decision);
  if (stored.ok && isStoredDecision(stored.value)) {
    const d = stored.value;
    return { ask: d.ask, options: d.options, recommendation: d.recommendation, ...(d.if_unanswered !== undefined ? { if_unanswered: d.if_unanswered } : {}), detail };
  }
  const reason = waitingReasonOf(issue);
  if (isAnswerReason(reason)) {
    const question = text(meta.question);
    if (question === '') {
      return undefined;
    }
    return {
      ask: question,
      options: [DISCUSS_OPTION],
      recommendation: { option: 'Discuss', why: 'There is only one way to answer a question: talk it through in the session.' },
      detail,
    };
  }
  if (reason === 'timed-out') {
    return {
      ask: `The checks for ${issue.id} ran out of time. Verify now runs them again.`,
      options: [DISCUSS_OPTION],
      recommendation: { option: 'Discuss', why: 'No test had failed, so there is nothing for the session to fix; Discuss only if it keeps timing out.' },
      detail,
    };
  }
  if (reason !== undefined) {
    const spent =Number(text(meta[META_RETRY_COUNT]) || '0');
    const retryUnused = Number.isFinite(spent) && spent <= 0;
    return {
      // bw-derz: unmet criteria are the work's own failure, so the ask says so; `detail` already lists them with the agent's evidence.
      ask:
        reason === 'criteria-unmet'
          ? `${issue.id} came back without meeting its acceptance criteria. How should it proceed?`
          : `Verification of ${issue.id} failed. How should it proceed?`,
      options: VERIFY_FAILURE_OPTIONS,
      recommendation: retryUnused
        ? { option: FIX_IT, why: 'Nothing has retried this failure yet; the session may well fix it.' }
        : { option: EXPLAIN_FIRST, why: 'The automatic retry already ran once without fixing it, so understand it before another attempt.' },
      detail,
    };
  }
  return undefined;
}

/** bd metadata values are strings; accept an already-decoded value too. */
function decode(raw: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof raw !== 'string') {
    return { ok: true, value: raw };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

interface Handoff {
  outcome: string;
  question: string;
  summary: string;
  touched: { test: string; reason: string }[];
  evidence: { criterion: number; met: boolean; evidence: string; review: string; afterMerge: string }[];
}

type ReadHandoff = { ok: true; handoff: Handoff } | { ok: false; detail: string };

/**
 * Why there is no handoff. With the exit the dispatcher recorded for the session (bw-rdcs.18) it says what is known: the
 * exit status, that nothing was written, and where the session's output was saved.
 */
function missingHandoff(meta: Record<string, unknown>): string {
  const code = text(meta[META_EXIT_CODE]);
  if (code === '') {
    return 'no handoff: metadata `outcome` is missing';
  }
  const log = text(meta[META_SESSION_LOG]);
  return `no handoff written: the session exited with status ${code} without writing one${log === '' ? '' : `; its output is in ${log}`}`;
}

/**
 * Why the handoff on `meta` is a previous attempt's, not this session's (bw-krsy): a re-slung bead's
 * sling and every relaunch path (launcher.ts, retry.ts) stamp `dispatch_started_at` fresh before the
 * new session starts, so a handoff whose `handoff_at` does not postdate it was written before this
 * session existed. Undefined when there is nothing to compare against (`dispatch_started_at` absent,
 * e.g. a manual `/bead` session, which is never slung) or the handoff postdates it.
 */
function staleHandoff(meta: Record<string, unknown>): string | undefined {
  const startedAt = text(meta[META_DISPATCH_STARTED_AT]);
  if (startedAt === '') {
    return undefined;
  }
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) {
    return undefined;
  }
  const handoffAt = text(meta[META_HANDOFF_AT]);
  const written = handoffAt === '' ? NaN : Date.parse(handoffAt);
  if (!Number.isNaN(written) && written > started) {
    return undefined;
  }
  const why =
    handoffAt === ''
      ? `no handoff: this session (started ${startedAt}) wrote none; the outcome on the bead is from an earlier attempt`
      : `no handoff: the recorded handoff (written ${handoffAt}) predates this session's start (${startedAt}) -- it is from an earlier attempt`;
  return why + exitNote(meta);
}

/** What the dispatcher recorded of the session's end (bw-anmf): its exit status and where its output was saved; empty when neither is recorded. */
function exitNote(meta: Record<string, unknown>): string {
  const code = text(meta[META_EXIT_CODE]);
  const log = text(meta[META_SESSION_LOG]);
  return `${code === '' ? '' : `; the session exited with status ${code}`}${log === '' ? '' : `; its output is in ${log}`}`;
}

/**
 * The human's ask on a `needs-input`/`blocked` handoff: the legacy free-text `question`, else the structured
 * `decision`'s `ask` (contract 6, bw-bmtp.1, made `decision` required and `question` optional; until bw-jbnb.1
 * verify still demanded `question`, so a contract-following needs-input handoff was labelled failed).
 */
function askOf(meta: Record<string, unknown>): string {
  const question = text(meta.question);
  if (question !== '') {
    return question;
  }
  const stored = decode(meta.decision);
  return stored.ok && isStoredDecision(stored.value) ? stored.value.ask : '';
}

function readHandoff(meta: Record<string, unknown>): ReadHandoff {
  const stale = staleHandoff(meta);
  if (stale !== undefined) {
    return { ok: false, detail: stale };
  }
  const outcome = text(meta.outcome);
  if (outcome === '') {
    return { ok: false, detail: missingHandoff(meta) };
  }
  if (!OUTCOMES.includes(outcome)) {
    return { ok: false, detail: `outcome "${outcome}" is not one of ${OUTCOMES.join(', ')}` };
  }
  const touched = decode(meta.tests_touched ?? '[]');
  if (!touched.ok || !Array.isArray(touched.value)) {
    return { ok: false, detail: 'tests_touched is not a JSON array' };
  }
  const evidence = decode(meta.ac_evidence ?? '[]');
  if (!evidence.ok || !Array.isArray(evidence.value)) {
    return { ok: false, detail: 'ac_evidence is not a JSON array' };
  }
  return {
    ok: true,
    handoff: {
      outcome,
      question: askOf(meta),
      summary: text(meta.summary),
      touched: touched.value.map((t) => ({ test: text(t?.test), reason: text(t?.reason) })),
      evidence: evidence.value.map((e) => ({ criterion: Number(e?.criterion), met: e?.met === true, evidence: text(e?.evidence), review: text(e?.review), afterMerge: text(e?.after_merge) })),
    },
  };
}

function checkAcceptance(issue: Issue, h: Handoff): CheckResult {
  const criteria = criteriaOf(issue.acceptanceCriteria);
  if (criteria.length === 0) {
    return { name: 'acceptance', ok: false, detail: 'the bead has no acceptance criteria to give evidence for' };
  }
  const problems: string[] = [];
  const review = reviewCriteriaOf(issue.acceptanceCriteria);
  const afterMerge = afterMergeCriteriaOf(issue.acceptanceCriteria);
  criteria.forEach((c, i) => {
    const mine = h.evidence.filter((e) => e.criterion === i + 1);
    if (mine.length === 0) {
      problems.push(`criterion ${i + 1} has no ac_evidence entry (${c})`);
    } else if (mine.some((e) => !e.met)) {
      problems.push(`criterion ${i + 1} not met: ${mine.find((e) => !e.met)?.evidence ?? ''}`);
    } else if (review.includes(i + 1) && mine.some((e) => e.review === '')) {
      problems.push(`criterion ${i + 1} is a [review] criterion and its entry has no review (what to judge and where the evidence is)`);
    } else if (!review.includes(i + 1) && mine.some((e) => e.review !== '')) {
      problems.push(`criterion ${i + 1} is not a [review] criterion but its entry carries review`);
    } else if (afterMerge.includes(i + 1) && mine.some((e) => e.afterMerge === '')) {
      problems.push(`criterion ${i + 1} is an [after-merge] criterion and its entry has no after_merge (the step a user does once it has merged and what they should see)`);
    } else if (!afterMerge.includes(i + 1) && mine.some((e) => e.afterMerge !== '')) {
      problems.push(`criterion ${i + 1} is not an [after-merge] criterion but its entry carries after_merge`);
    }
  });
  return problems.length === 0
    ? {
        name: 'acceptance',
        ok: true,
        detail: `${criteria.length} criteria, all with evidence${review.length > 0 ? `; awaiting review: ${review.join(', ')}` : ''}${afterMerge.length > 0 ? `; after merge: ${afterMerge.join(', ')}` : ''}`,
      }
    : { name: 'acceptance', ok: false, detail: problems.join('; ') };
}

/**
 * The passing and failing counts of the test runner's *own* summary in a command's output (bw-xyyk). Not every
 * "N passing" in the output: a test of the extest reporter prints a fake failing spec ("1 failing") inside the log
 * of the run that tests it, and those lines are fixture output, not results.
 *
 * Summaries are read only where a runner prints them. node:test: the `ℹ pass N` / `ℹ fail N` lines (or TAP `# pass N`),
 * summed over the `node --test` processes a command starts. Mocha under our TimingReporter (bw-ubpg): every line of the
 * run's own summary starts `[  N.Ns]`, which a fixture spec's output does not, so those are summed, and added to node's.
 * With neither, mocha's *last* `N passing` line at the start of a line and the `N failing` line that follows it before any
 * other `passing` line (mocha prints failing right after passing; 0 failing is not printed, so it stays undefined).
 */
export function runnerCounts(output: string): { passing?: number; failing?: number } {
  const lines = output.split(/\r?\n/);
  const own: { passing?: number; failing?: number } = {};
  for (const line of lines) {
    const node = /^\s*(?:ℹ|#)\s+(pass|fail)\s+(\d+)\s*$/.exec(line);
    const mocha = /^\[\s*\d+\.\ds\]\s+(\d+)\s+(passing|failing)\b/.exec(line);
    const count = node ? Number(node[2]) : mocha ? Number(mocha[1]) : undefined;
    if (count !== undefined) {
      const key = node?.[1] === 'pass' || mocha?.[2] === 'passing' ? 'passing' : 'failing';
      own[key] = (own[key] ?? 0) + count;
    }
  }
  if (own.passing !== undefined || own.failing !== undefined) {
    return own;
  }
  const found: { passing?: number; failing?: number } = {};
  let last = -1;
  lines.forEach((line, i) => {
    if (/^\s*\d+\s+(?:passing|passed)\b/i.test(line)) {
      last = i;
    }
  });
  if (last >= 0) {
    found.passing = Number(/\d+/.exec(lines[last])?.[0]);
  }
  for (let i = Math.max(last, 0); i < lines.length; i++) {
    const m = i === last && last >= 0 ? undefined : /^\s*(\d+)\s+(?:failing|failed)\b/i.exec(lines[i]);
    if (m) {
      found.failing = Number(m[1]);
      break;
    }
    if (i > last && /^\s*\d+\s+(?:passing|passed)\b/i.test(lines[i])) {
      break;
    }
  }
  return found;
}

/** The end of `output`, for a failing command's check detail (bw-fgum): the full output lives in the run's log. */
function tailOf(output: string, max = 2000): string {
  return output.length > max ? `…${output.slice(-max)}` : output;
}

function describeRun(r: CommandRun, output: string): string {
  const c = [r.passing !== undefined ? `${r.passing} passing` : '', r.failing !== undefined ? `${r.failing} failing` : '']
    .filter(Boolean)
    .join(', ');
  const from = r.reusedFrom;
  const how = from
    ? ` (reused: passed ${from.at}${from.logPath ? `, log ${from.logPath}` : ''})`
    : r.reused
      ? ' (reused: passed on this same merged tree in an interrupted run)'
      : r.narrowed
        ? ' (only the previously failed tests ran)'
        : '';
  const base = `\`${r.command}\` exit ${r.exitCode}${c ? ` (${c})` : ''}${how}`;
  return r.exitCode === 0 ? base : `${base}\n${tailOf(output)}`;
}

/**
 * The rerun check's detail when no build/test commands are set (bw-cxgh). The gate reads them from the
 * per-user project settings file (`gateCommands`), not from the retired `beadweaver.lite.verifyCommands`
 * VS Code setting, so the text names that file and the cockpit action that opens it. This is a
 * configuration problem for the user, not something a session can fix from its worktree.
 * `checkSummary` matches the "no build/test commands configured" prefix.
 */
export const NO_VERIFY_COMMANDS_DETAIL =
  'no build/test commands configured: nothing to rerun, so nothing is verified. The user sets them in ' +
  "this project's settings file, ~/.beadweaver/projects/<name>-<code>/settings.json (run \"Beadweaver: Open Project Settings\"), then re-verifies";

async function checkRerun(ws: VerifyWorkspace, configured: readonly string[], now: () => number, commandPaths?: CommandPaths, spec?: RerunSpec): Promise<CheckResult> {
  if (configured.length === 0) {
    return {
      name: 'rerun',
      ok: false,
      detail: NO_VERIFY_COMMANDS_DETAIL,
    };
  }
  let commands = configured;
  let skipped: string[] = [];
  if (commandPaths && configured.some((c) => commandPaths[c])) {
    const changed = (await ws.changedFiles()).map((f) => f.path);
    skipped = configured.filter((c) => commandPaths[c] && !touchesPaths(changed, commandPaths[c]));
    commands = configured.filter((c) => !skipped.includes(c));
  }
  // bw-fwqv: every configured gate command is named, run or skipped, with why.
  const skippedNote = skipped.length > 0 ? `; skipped ${skipped.map((c) => `\`${c}\` (no changed file under ${commandPaths?.[c]?.join(', ')})`).join(', ')}` : '';
  if (commands.length === 0) {
    return { name: 'rerun', ok: true, detail: `no command selected by the changed paths${skippedNote}`, runs: [] };
  }
  const pairs: { run: CommandRun; output: string }[] = [];
  const runAll = async (list: readonly string[]): Promise<void> => {
    for (const command of list) {
      const earlier = spec?.reuse[command];
      if (earlier) {
        pairs.push({ run: { command, exitCode: 0, reused: true, reusedFrom: earlier }, output: '' });
        continue;
      }
      const startedAt = now();
      let exitCode: number;
      let output = '';
      let extra: Pick<CommandRun, 'reused' | 'narrowed' | 'failingTests'> = {};
      try {
        const onlyTests = spec?.onlyTests[command];
        const r = await (onlyTests ? ws.run(command, { onlyTests }) : ws.run(command));
        ({ exitCode, output } = r);
        extra = { ...(r.reused ? { reused: true as const } : {}), ...(r.narrowed ? { narrowed: true as const } : {}), ...(exitCode !== 0 && r.failingTests?.length ? { failingTests: r.failingTests } : {}) };
      } catch (e) {
        exitCode = -1;
        output = e instanceof Error ? e.message : String(e);
      }
      pairs.push({ run: { command, exitCode, durationMs: now() - startedAt, ...runnerCounts(output), ...extra }, output });
    }
  };
  await ws.plan?.(commands).catch(() => undefined);
  await runAll(commands);
  const ranNote = `; ran ${pairs
    .map(({ run }) => {
      const paths = commandPaths?.[run.command];
      const why = run.reused ? 'passed earlier, not run again' : paths ? `changed files under ${paths.join(', ')}` : 'runs for every change';
      return `\`${run.command}\` (${why})`;
    })
    .join(', ')}`;
  // bw-qhkb.5: then only the integration tests the change reaches (the gate commands above built what the selector reads).
  // Not run when a gate command failed: the check is red already, and a failed compile leaves nothing to select from.
  let selectionNote = '';
  if (ws.selectTests && pairs.every((p) => p.run.exitCode === 0)) {
    let selection: TestSelection | undefined;
    try {
      selection = await ws.selectTests((await ws.changedFiles()).map((f) => f.path));
    } catch (e) {
      selection = failedSelection(e instanceof Error ? e.message : String(e), { host: 0, integration: 0, kit: 0, tooling: 0 });
    }
    if (selection) {
      const plan = planSelection(selection);
      selectionNote = `; ${plan.detail}`;
      await ws.plan?.([...commands, ...plan.commands]).catch(() => undefined);
      await runAll(plan.commands);
    }
  } else if (ws.selectTests) {
    selectionNote = '; integration tests not selected or run: a gate command failed';
  }
  const failed = pairs.filter((p) => p.run.exitCode !== 0);
  const slotContention = failed.length > 0 && failed.every((p) => neverGotTestSlot(p.output));
  const timedOut = failed.length > 0 && !slotContention && failed.every((p) => killedOnlyByTimeout(p.output) && !p.run.failingTests?.length);
  const failingTests = failed.length > 0 && !slotContention && !timedOut ? await ws.failingTests?.() : undefined;
  return {
    name: 'rerun',
    ok: failed.length === 0,
    detail: (failed.length === 0 ? pairs : failed).map((p) => describeRun(p.run, p.output)).join('; ') + ranNote + skippedNote + selectionNote,
    runs: pairs.map((p) => p.run),
    ...(failingTests ? { failingTests } : {}),
    ...(slotContention ? { slotContention: true as const } : {}),
    ...(timedOut ? { timedOut: true as const } : {}),
  };
}

/** The rule lives in kit/hooks/lib/test-integrity.js, shared with handoff.js so a session sees this verdict before handing off (bw-kakc). */
const integrity = require('../../kit/hooks/lib/test-integrity.js') as {
  integrityProblems(input: {
    changed: ChangedFile[];
    added: { path: string; text: string }[];
    removed: { path: string; text: string }[];
    touched: { test: string; reason: string }[];
    accepted?: { path: string; name: string }[];
  }): string[];
  unmatchedRemovals(input: {
    changed: ChangedFile[];
    added: { path: string; text: string }[];
    removed: { path: string; text: string }[];
    touched: { test: string; reason: string }[];
  }): { path: string; name: string }[];
  testNameOf(line: string): string | undefined;
};

/** The name of the test or suite `line` declares (no `.skip`/`.only`: those are the marker checks'), or undefined. */
export function testNameOf(line: string): string | undefined {
  return integrity.testNameOf(line);
}

/**
 * Test integrity. The rule is strict string matching (kit/hooks/lib/test-integrity.js); a test removed from a file that stays
 * and matched by no tests_touched entry is the one case that may go to an independent judge (bw-xrxu, `opts.judgeRemoval`),
 * which passes it only with a reason and a citation. Skip/.only markers, deleted files and entries without a reason never
 * reach it. No judge, or a judge that fails: the removal fails as it always did. Every verdict, either way, is recorded on the
 * check (`removals`) and named in its detail, where verify failures are shown.
 */
async function checkIntegrity(issue: Issue, ws: VerifyWorkspace, h: Handoff, judge: RemovalJudge | undefined): Promise<CheckResult> {
  const input = { changed: await ws.changedFiles(), added: await ws.addedLines(), removed: (await ws.removedLines?.()) ?? [], touched: h.touched };
  const delegable: { path: string; name: string }[] = integrity.unmatchedRemovals(input);
  const removals: RemovalRecord[] = [];
  if (judge) {
    for (const r of delegable) {
      const inFile = <T extends { path: string }>(ls: T[]): T[] => ls.filter((l) => l.path === r.path);
      let record: RemovalRecord;
      try {
        const v = await judge({
          beadId: issue.id,
          ...(typeof issue.metadata?.git_worktree_path === 'string' ? { cwd: issue.metadata.git_worktree_path } : {}),
          path: r.path,
          name: r.name,
          removedLines: inFile(input.removed).map((l) => l.text),
          addedLines: inFile(input.added).map((l) => l.text),
          criteria: issue.acceptanceCriteria ?? '',
          summary: h.summary,
          touched: h.touched,
        });
        record = { path: r.path, name: r.name, legitimate: v.legitimate === true && v.reason !== '' && v.citation !== '', reason: v.reason, citation: v.citation };
      } catch (e) {
        record = { path: r.path, name: r.name, legitimate: false, reason: `the independent check was unavailable: ${e instanceof Error ? e.message : String(e)}`, citation: '' };
      }
      removals.push(record);
    }
  }
  const accepted = removals.filter((r) => r.legitimate);
  const problems: string[] = integrity.integrityProblems({ ...input, accepted: accepted.map((r) => ({ path: r.path, name: r.name })) });
  const verdicts = (rs: RemovalRecord[]): string => rs.map((r) => `${r.path}: "${r.name}" ${r.legitimate ? 'accepted' : 'not accepted'} by the independent check: ${r.reason}${r.citation ? ` (${r.citation})` : ''}`).join('; ');
  const recorded = removals.length > 0 ? { removals } : {};
  if (problems.length === 0) {
    return {
      name: 'test-integrity',
      ok: true,
      detail: accepted.length > 0 ? `${accepted.length} removed test${accepted.length === 1 ? '' : 's'} accepted by an independent check, ${verdicts(accepted)}` : 'no deleted tests, no new skip/only markers, every tests_touched entry has a reason',
      ...(accepted.length > 0 ? { warning: true } : {}),
      ...recorded,
    };
  }
  const refused = removals.filter((r) => !r.legitimate);
  return {
    name: 'test-integrity',
    ok: false,
    detail:
      problems.filter((p) => !p.startsWith('Rule:')).join('; ') +
      (refused.length > 0 ? `; ${verdicts(refused)}` : '') +
      problems.filter((p) => p.startsWith('Rule:')).map((p) => `. ${p}`).join(''),
    ...recorded,
  };
}

/**
 * Runs one check with a `step` started/ended pair around it (bw-ajwn.3, docs/design/progress.md): the bead's
 * timeline shows an observed entry per check, however many of the five actually run for a given bead.
 */
async function runCheck(events: EventSink | undefined, id: string, step: string, fn: () => CheckResult | Promise<CheckResult>): Promise<CheckResult> {
  await events?.record(id, { kind: 'step', step, edge: 'started' });
  const result = await fn();
  const detail = boundReason(result.detail);
  await events?.record(id, { kind: 'step', step, edge: 'ended', outcome: result.ok ? 'passed' : 'failed', ...(detail ? { detail } : {}) });
  return result;
}

/** The bead record holds no more paths than this. */
export const OUTSIDE_LISTED = 200;

export const OUTSIDE_CHECK = 'outside-changes';

/** A failed `outside-changes` check names no more paths than this: the message a session is sent is bounded (retry.ts `inert`). */
const OUTSIDE_NAMED = 20;

/**
 * Finds and records what was written outside the worktree (bw-dhns.1). The user's `onOutsideWrite` decides what follows
 * (bw-dhns.11): under `list` it passes with a warning; under `sendBack` and `hold` it fails, naming the setting and paths.
 * The merge queue passes no reaction, so its comparison only lists (bw-dhns.2).
 */
export async function checkOutside(compare: () => Promise<OutsideChanges | undefined>, reaction: OutsideReaction = 'list'): Promise<CheckResult> {
  const name = OUTSIDE_CHECK;
  let found: OutsideChanges | undefined;
  try {
    found = await compare();
  } catch (e) {
    return { name, ok: true, warning: true, detail: `changes outside the worktree could not be checked: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!found) {
    return { name, ok: true, detail: 'not checked: no baseline was recorded for this bead' };
  }
  return found.paths.length === 0 ? { name, ok: true, detail: 'nothing changed outside the worktree' } : outsideResult(found, found.paths.length, reaction);
}

function outsideResult(found: OutsideChanges, total: number, reaction: OutsideReaction): CheckResult {
  const name = OUTSIDE_CHECK;
  const active = ['the user', ...found.others].join(', ');
  const named = reaction === 'list' ? 5 : OUTSIDE_NAMED;
  const more = total > named ? ` and ${total - named} more` : '';
  const counted = `${total} path${total === 1 ? '' : 's'} changed outside the worktree`;
  const outside = { ...found, paths: found.paths.slice(0, OUTSIDE_LISTED), total };
  if (reaction === 'list') {
    return { name, ok: true, warning: true, detail: `${counted} (active meanwhile: ${active}): ${found.paths.slice(0, named).join(', ')}${more}`, outside };
  }
  // Forward slashes: the message typed to a session drops backslashes. The paths come last, so a cut loses paths first.
  const paths = `${found.paths.slice(0, named).join(', ').replace(/\\/g, '/')}${more}`;
  const next =
    reaction === 'hold'
      ? 'the bead waits for the user'
      : 'the bead goes back to its session: undo only what that session wrote, and ask the user at the prompt about the rest';
  return {
    name,
    ok: false,
    detail: `${counted}, and the setting onOutsideWrite is ${reaction}, so ${next}. Paths (active meanwhile: ${active}): ${paths}`,
    outside,
    ...(reaction === 'hold' ? { holdForUser: true as const } : {}),
  };
}

/**
 * The recorded comparison and a later one as one (bw-dhns.2): every path either saw, since a write the user has cleaned up
 * by Merge still happened. A recorded failure (bw-dhns.11) stays one, with the longer list. Undefined when the later one
 * adds no path.
 */
export function addOutside(recorded: CheckResult | undefined, later: CheckResult): { check: CheckResult; added: string[] } | undefined {
  const had = recorded?.outside;
  const added = later.outside?.paths.filter((p) => !had?.paths.includes(p)) ?? [];
  if (!later.outside || added.length === 0) {
    return undefined;
  }
  const paths = [...(had?.paths ?? []), ...added].sort();
  const others = [...new Set([...(had?.others ?? []), ...later.outside.others])].sort();
  const total = Math.max(paths.length, had?.total ?? 0, later.outside.total);
  const listed = outsideResult({ since: had?.since ?? later.outside.since, paths, others }, total, 'list');
  const check = recorded && !recorded.ok ? { ...recorded, outside: listed.outside, detail: `${recorded.detail}; found at Merge: ${added.slice(0, 5).join(', ')}` } : listed;
  return { check, added };
}

/** Result when the handoff is not a finished `done`: no point rerunning anything. */
function unfinished(read: ReadHandoff): VerifyResult {
  let waitingReason: WaitingReason = 'checks-failed';
  let blocked: true | undefined;
  let detail: string;
  if (!read.ok) {
    detail = read.detail;
  } else if (read.handoff.outcome === 'needs-input' && read.handoff.question !== '') {
    waitingReason = 'question';
    detail = `session asked: ${read.handoff.question}`;
  } else if (read.handoff.outcome === 'needs-input') {
    detail = 'outcome needs-input but no question was given';
  } else if (read.handoff.outcome === 'blocked') {
    waitingReason = 'blocked';
    blocked = true;
    detail = `outcome is blocked: ${read.handoff.summary}`;
  } else {
    detail = `outcome is ${read.handoff.outcome}: ${read.handoff.summary}`;
  }
  return { passed: false, label: LABEL_WAITING, waitingReason, reason: `handoff: ${detail}`, checks: [{ name: 'handoff', ok: false, detail }], ...(blocked ? { blocked } : {}) };
}

/**
 * The four checks against `issue`'s handoff and a prepared workspace, with no side effect on the
 * bead (the merge queue reuses this to re-check against current main, bw-rdcs.6).
 */
export async function checkBead(issue: Issue, ws: VerifyWorkspace, opts: VerifyOptions): Promise<VerifyResult> {
  const meta = issue.metadata ?? {};
  let result: VerifyResult;
  const events = opts.events;
  const id = issue.id;
  const now = opts.now ?? Date.now;

  const read = readHandoff(meta);
  if (!read.ok || read.handoff.outcome !== 'done') {
    const base = unfinished(read);
    result = { ...base, checks: [await runCheck(events, id, 'handoff', () => base.checks[0])] };
  } else {
    const h = read.handoff;
    const checks: CheckResult[] = [await runCheck(events, id, 'handoff', () => ({ name: 'handoff', ok: true, detail: `outcome done: ${h.summary}` }))];
    checks.push(await runCheck(events, id, 'acceptance', () => checkAcceptance(issue, h)));
    // Before anything runs here: what verify's own commands write is not the session's.
    if (ws.outsideChanges) {
      checks.push(await runCheck(events, id, OUTSIDE_CHECK, () => checkOutside(() => ws.outsideChanges!(), ws.outsideReaction?.())));
    }
    let prepared: { ok: true } | { ok: false; conflicts: string[] } = { ok: true };
    let mergedTree: string | undefined;
    try {
      if (ws.prepare) {
        checks.push(
          await runCheck(events, id, 'merge', async () => {
            prepared = await ws.prepare!();
            return prepared.ok
              ? { name: 'merge', ok: true, detail: 'merged onto the integration ref without conflicts' }
              : { name: 'merge', ok: false, detail: `merging the ref conflicts in: ${prepared.conflicts.join(', ')}` };
          }),
        );
      }
      // A branch that does not merge has no combined result to check.
      if (prepared.ok) {
        const tree = opts.skipRerun ? undefined : await ws.mergedTree?.();
        mergedTree = tree;
        const note = opts.rerunNote ? `${opts.rerunNote}: ` : '';
        if (!opts.skipRerun && opts.skipRerunBecause !== undefined) {
          const reason = `skipped: ${opts.skipRerunBecause}`;
          checks.push(await runCheck(events, id, 'rerun', () => ({ name: 'rerun', ok: true, detail: reason, skipped: true, skipReason: reason })));
        } else if (!opts.skipRerun && tree !== undefined && tree === opts.reuseVerifiedTree) {
          const reason = `skipped: the merged tree ${tree.slice(0, 12)} is the tree verify already passed`;
          checks.push(await runCheck(events, id, 'rerun', () => ({ name: 'rerun', ok: true, detail: note + reason, skipped: true, skipReason: note + reason })));
        } else if (!opts.skipRerun) {
          // bw-tfwx.12: each required validation that already passed on this exact code is not run again.
          const reuse = opts.reuseValidations ? await decideReuse(opts.reuseValidations, opts.commands, tree, await ws.branchTree?.()) : undefined;
          if (reuse?.nothingToRun) {
            const reason = `skipped: every required validation already passed on this code, so nothing was run: ${describeReuse(reuse.reused)}`;
            checks.push(await runCheck(events, id, 'rerun', () => ({ name: 'rerun', ok: true, detail: note + reason, skipped: true, skipReason: note + reason, reusedValidations: reuse.reused.map((r) => r.name), reusedResults: reuse.reused })));
          } else {
            checks.push(
              await runCheck(events, id, 'rerun', async () => {
                const repair = await ws.dependencyRepair?.();
                if (repair && !repair.ok) {
                  // The dependency install failed, not the configured commands: nothing was run to blame on the code.
                  return { name: 'rerun', ok: false, detail: `${note}dependency install failed: ${repair.detail}` };
                }
                const rerun = await checkRerun(ws, reuse ? reuse.remaining : opts.commands, now, opts.commandPaths, opts.rerun);
                const reusedNote = reuse && reuse.reused.length > 0 ? `reused, already passed on this code: ${describeReuse(reuse.reused)}; ` : '';
                return {
                  ...rerun,
                  detail: `${note}${reusedNote}${repair ? `dependencies repaired (${repair.detail}); ` : ''}${rerun.detail}`,
                  ...(reuse && reuse.reused.length > 0 ? { reusedValidations: reuse.reused.map((r) => r.name), reusedResults: reuse.reused } : {}),
                };
              }),
            );
          }
        }
        // bw-tfwx.11: a required GitHub CI validation is awaited here, with the bead still Verifying. Nothing is pushed for a bead
        // whose earlier checks already failed: it is going back to its session anyway.
        if (opts.requiredCi?.applies() && !opts.skipRerun && opts.leaving && checks.every((c) => c.ok)) {
          const required = opts.requiredCi;
          const gone = opts.leaving;
          // The step starts before the wait, so the card shows CI running for as long as the run takes.
          checks.push(await runCheck(events, id, 'ci', async () => (await required.check(issue, gone)) ?? { name: 'ci', ok: true, detail: 'no GitHub CI validation is required' }));
        }
        checks.push(await runCheck(events, id, 'test-integrity', () => checkIntegrity(issue, ws, h, opts.judgeRemoval)));
        checks.push(await runCheck(events, id, 'media', () => checkMedia(ws)));
        if (opts.stealth) {
          checks.push(await runCheck(events, id, 'stealth-leaks', () => checkStealthLeaks(ws, id)));
        }
      }
    } finally {
      await ws.dispose?.();
    }
    // Read after dispose: the log lives outside the disposable checkout (bw-fgum), so it survives.
    const logPath = await ws.logPath?.();
    const awaiting = reviewCriteriaOf(issue.acceptanceCriteria);
    const awaitingAfterMerge = afterMergeCriteriaOf(issue.acceptanceCriteria);
    const failed = checks.filter((c) => !c.ok);
    const ciLog = failed.find((c) => c.name === 'ci')?.logPath;
    // The tree the commands actually ran and passed on (bw-unfy.1): never one the rerun skipped, overrode or only trivially passed.
    const rerun = checks.find((c) => c.name === 'rerun');
    if (rerun?.runs && logPath) {
      rerun.logPath = logPath;
    }
    const testedTree = (rerun?.runs?.length ?? 0) > 0 ? mergedTree : undefined;
    // bw-xbtm: a pass reused from other code, or a command that ran only its failed tests, is not this tree tested: the
    // merge queue's re-check stays the backstop.
    const partial = rerun?.runs?.some((r) => r.narrowed || (r.reusedFrom && r.reusedFrom.tree !== mergedTree)) === true;
    const verifiedTree = testedTree !== undefined && rerun?.ok && !rerun.skipped && !rerun.warning && !partial ? testedTree : undefined;
    result =
      failed.length === 0
        ? { passed: true, label: LABEL_NEEDS_MERGE, checks, ...(awaiting.length > 0 ? { awaiting_review: awaiting } : {}), ...(awaitingAfterMerge.length > 0 ? { awaiting_after_merge: awaitingAfterMerge } : {}), ...(logPath ? { logPath } : {}), ...(verifiedTree ? { verifiedTree } : {}), ...(testedTree ? { testedTree } : {}) }
        : {
            passed: false,
            label: LABEL_WAITING,
            waitingReason: waitingReasonOfFailedChecks(failed),
            reason: `${waitingReasonOfFailedChecks(failed) === 'timed-out' ? `${TIMED_OUT_PREFIX} ` : ''}${failed.map((c) => `${c.name}: ${c.detail}`).join(' | ')}`,
            checks,
            // A failed GitHub CI run's own log is the one the session is told to read (bw-tfwx.11).
            ...(ciLog ?? logPath ? { logPath: ciLog ?? logPath } : {}),
            ...(failed.some((c) => c.left) ? { leftWhileWaiting: true as const } : {}),
            ...(testedTree ? { testedTree } : {}),
          };
  }
  return result;
}

/**
 * Why a failed set of checks makes the bead wait (bw-eptd.3, bw-derz): a branch that does not merge onto the ref is a
 * `conflict`; otherwise a failed `acceptance` check -- a criterion unmet, or without usable evidence -- is
 * `criteria-unmet`, the work's own failure; a rerun that only ran out of time, and nothing else, is `timed-out`
 * (bw-sxng); anything else (tests, integrity, handoff, start) is `checks-failed`.
 * One classifier for `checkBead` and the Merge override's re-derivation (`withOverride`), so they cannot disagree.
 */
export function waitingReasonOfFailedChecks(failed: readonly Pick<CheckResult, 'name' | 'timedOut'>[]): WaitingReason {
  if (failed.some((c) => c.name === 'merge')) {
    return 'conflict';
  }
  if (failed.length > 0 && failed.every((c) => c.timedOut)) {
    return 'timed-out';
  }
  return failed.some((c) => c.name === 'acceptance') ? 'criteria-unmet' : 'checks-failed';
}

/** A failed result whose only failed check is the merge of the ref (bw-xncg.4): a conflict for the session, not a failure. */
export function onlyConflicts(r: Pick<VerifyResult, 'passed' | 'waitingReason' | 'checks'>): boolean {
  return !r.passed && r.waitingReason === 'conflict' && r.checks.every((c) => c.ok || c.name === 'merge');
}

/**
 * Run the four checks for `id`, set the resulting `dispatch-*` label, record the result under
 * metadata `verify` and read both back (throws if the store disagrees). A failure is recorded in
 * `failure_reason` too, and, when `opts.sendBack` takes it back to the bead's session, the bead goes
 * to `dispatch-running` instead of `dispatch-waiting` (bw-xncg.3). Off `dispatch-waiting`, no
 * `waiting_reason` is left behind.
 */
export async function verifyBead(id: string, backend: VerifyBackend, ws: VerifyWorkspace, opts: VerifyOptions): Promise<VerifyResult> {
  const issue = await backend.show(id);
  // bw-tfwx.11: the bead has left Verifying once it is closed, held, or carries another dispatch state (the user rejected it).
  const leaving = opts.leaving ?? (async (): Promise<boolean> => {
    const now = await backend.show(id);
    return now.status === 'closed' || isHeld(now) || !(now.labels ?? []).includes(LABEL_VERIFYING);
  });
  const result = await checkBead(issue, ws, { ...opts, leaving });
  if (result.leftWhileWaiting) {
    // Whoever moved the bead owns its labels now: a verify that was waiting writes nothing over them.
    return result;
  }

  const record = JSON.stringify({ ...result, at: new Date().toISOString() });
  // One write per result (bw-kmvu): the record, failure reason, AI review and gate decision are collected here and land
  // with the label in the transition below. Only a hand-off to another session (conflict, send-back) writes earlier,
  // because that session reads the record from the store.
  const pending: Record<string, string> = { [META_VERIFY]: record };
  const flush = async (): Promise<void> => {
    const entries = Object.entries(pending);
    if (entries.length === 0) {
      return;
    }
    if (backend.update) {
      await backend.update(id, { metadata: { ...pending } });
    } else {
      for (const [key, value] of entries) {
        await backend.setMetadata(id, key, value);
      }
    }
    for (const [key] of entries) {
      delete pending[key];
    }
  };
  // A branch whose only problem is a conflict with main goes to its own session with the merge paused, as at Merge
  // (bw-xncg.4), under mergeFixRetries: it is never offered to `sendBack` as well.
  const conflict = opts.onConflict !== undefined && onlyConflicts(result);
  if (opts.onConflict && conflict) {
    await flush();
    const sent = await opts.onConflict(issue);
    if (sent.sent) {
      return { ...result, sentBack: true };
    }
    pending[META_FAILURE_REASON] = sent.reason;
  }
  const failure = !result.passed && !isAnswerReason(result.waitingReason);
  if (failure && !conflict && result.reason) {
    pending[META_FAILURE_REASON] = result.reason;
  }
  // Decided before any label is written (bw-xncg.3): a failure going back to its session never shows Waiting on you.
  // A sendBack that throws leaves the bead Waiting on you, and the error is raised once that label is read back.
  let sentBack = false;
  let sendBackError: unknown;
  // GitHub that could not answer (bw-tfwx.11) is nothing the session can fix: it waits on the user instead.
  // Nor is a bead the user's setting holds for them (bw-dhns.11), nor a check that only ran out of time (bw-sxng).
  if (failure && !conflict && result.waitingReason !== 'timed-out' && opts.sendBack &&!result.checks.some((c) => c.ciUnavailable || c.holdForUser)) {
    try {
      await flush();
      sentBack = await opts.sendBack(result);
    } catch (err) {
      sendBackError = err;
    }
  }
  // The Merge gate (bw-uvke.7): a passed verify lands at Ready to merge or, when the policy says so, queued with no human.
  let gate: MergeGateDecision | undefined;
  let queued = false;
  let aiHeld = false;
  let decisions: string[] = [];
  if (result.passed && result.label === LABEL_NEEDS_MERGE && opts.mergeGate) {
    const files = await ws.changedFiles().then((fs) => fs.map((f) => f.path), () => [] as string[]);
    gate = opts.mergeGate(issue, files);
    // Merge is what approves [review] criteria, so a bead that has any is never queued without a human.
    queued = gate.queue && (result.awaiting_review ?? []).length === 0;
    let rule = queued || !gate.queue ? gate.rule : `${gate.rule}; held: [review] criteria need a user`;
    // Decision review (bw-uvke.11): the decision entries the diff adds. human-before holds the bead so Merge approves them;
    // human-after leaves the merge to the gate and lands the bead into Review with the decisions listed.
    if (gate.decisionReview && ws.decisionFiles) {
      decisions = detectDecisionEntries(await ws.decisionFiles().catch(() => [] as DecisionFile[])).map((d) => d.title);
      if (decisions.length > 0 && gate.decisionReview.mode === 'human-before' && queued) {
        queued = false;
        rule = `${gate.rule}; held: ${decisions.length} decision${decisions.length === 1 ? '' : 's'} need a user at Merge`;
      }
    }
    // AI review (bw-uvke.10): the findings are recorded whatever the mode; only a bead that would queue is held for them.
    if (gate.aiReview?.run) {
      await opts.events?.record(id, { kind: 'step', step: 'AI review', edge: 'started' });
      const review = await gate.aiReview.run();
      pending[META_AI_REVIEW] = JSON.stringify(review);
      const holding = holdingFindings(review.findings, gate.aiReview.holdAt);
      if (queued && holding.length > 0) {
        queued = false;
        aiHeld = true;
        rule = `${gate.rule}; held: AI review found ${holding.length} at or above ${gate.aiReview.holdAt}`;
      }
      await opts.events?.record(id, {
        kind: 'step',
        step: 'AI review',
        edge: 'ended',
        outcome: review.error ? 'failed' : holding.length > 0 ? 'held' : 'passed',
        detail: review.error ?? `${review.findings.length} finding(s)`,
      });
    }
    await opts.events?.record(id, { kind: 'step', step: 'Merge gate', edge: 'started' });
    // A human-after bead that was held (a [review] criterion, an AI finding) is merged by a person, so it lands closed, not into Review.
    const mode = gate.mode === 'human-after' && !queued ? 'human-before' : gate.mode;
    pending[META_GATE_DECISION] = JSON.stringify({
      ...decisionRecord(gate),
      mode,
      rule,
      ...(decisions.length > 0 && gate.decisionReview ? { decisions, decisionMode: gate.decisionReview.mode } : {}),
    });
    await opts.events?.record(id, { kind: 'step', step: 'Merge gate', edge: 'ended', outcome: queued ? 'queued' : 'held', detail: `${gate.layer}: ${rule}` });
  }
  const label = sentBack ? LABEL_RUNNING : queued ? LABEL_MERGING : aiHeld ? LABEL_WAITING : result.label;
  const waitingReason: WaitingReason | undefined = label !== LABEL_WAITING ? undefined : aiHeld ? 'ai-review' : result.waitingReason;
  // A bead that reaches Ready to merge keeps its validation loop in one line (bw-tfwx.15). The journal is read here, never written;
  // a journal that cannot be read leaves the summary out and the verify result stands.
  if (result.passed && (label === LABEL_NEEDS_MERGE || label === LABEL_MERGING) && backend.comments) {
    try {
      const summary = summarizeValidationLoop(eventsFromComments(await backend.comments(id)));
      if (summary) {
        pending[META_VALIDATION_SUMMARY] = JSON.stringify(summary);
      }
    } catch {
      // a convenience for the user at Merge, not part of the verdict
    }
  }
  // One write that adds the result and removes every other dispatch-* label: never outside a held state, and
  // never two labels on a read in between (bw-yyag). The labels are read again here, not taken from the
  // snapshot above: the checks take minutes, and an overlapping verify or retry may have relabelled the bead
  // meanwhile (a stale snapshot left a failure label beside dispatch-retrying, bw-rdcs.17).
  const current = await backend.show(id);
  const labels = current.labels ?? [];
  // The reason is written before the label (bw-eptd.3): a reader that sees dispatch-waiting always sees why.
  // Off dispatch-waiting, an old reason must not outlive the wait (bw-xncg.3): unset in the same write as the label.
  const stale = [...(label !== LABEL_WAITING ? [META_WAITING_REASON] : []), ...(result.passed ? [META_FAILURE_REASON] : [])].filter(
    (key) => current.metadata?.[key] !== undefined && !(key in pending),
  );
  await transition(backend, id, {
    from: labels.filter((x) => isDispatchLabel(x) && x !== label),
    to: label,
    metadata: { ...pending, ...(waitingReason !== undefined ? { [META_WAITING_REASON]: waitingReason } : {}) },
    ...(stale.length > 0 ? { unsetMetadata: stale } : {}),
  });

  const back = await backend.show(id);
  const dispatch = (back.labels ?? []).filter(isDispatchLabel);
  const reasonBack = back.metadata?.[META_WAITING_REASON] === waitingReason;
  if (back.metadata?.[META_VERIFY] !== record || dispatch.length !== 1 || dispatch[0] !== label || !reasonBack) {
    throw new Error(`verify result for ${id} did not read back: labels [${dispatch.join(', ')}], expected ${label}${waitingReason ? ` (${waitingReason})` : ''}`);
  }
  if (sendBackError !== undefined) {
    throw sendBackError;
  }
  return queued ? { ...result, queued: true } : aiHeld ? { ...result, label: LABEL_WAITING, waitingReason: 'ai-review' } : result;
}
