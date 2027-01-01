/**
 * DispatchActions (docs/design/dispatch-views.md §9): the one writer behind the cockpit's commands.
 * Sling and Relaunch go through the `Launcher`, which keeps its serialization and re-reads
 * of bd; Set aside and Set Epic Priority are the writes made here; each reads the bead back. No
 * `vscode` import: confirmation and the note prompt are a port.
 */

import * as os from 'os';
import { BackendError, Issue, IssueBackend } from '../backend/types';
import { traceAsync } from '../metrics/trace';
import type { MergeCiVerdict } from './ciGate';
import { recordedCount, RecordingWatch, UnwatchedSetting, unwatchedCriteria } from './recordingWatch';
import { recordHumanNote, SEND_BACK_HEADING } from './humanNotes';
import {
  customerValueFor,
  isDispatchLabel,
  isFailureWait,
  isHeld,
  LABEL_CLEANUP_PENDING,
  LABEL_HOLD,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  HUMAN_ONLY_REASON,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_REVIEW,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  META_REVIEW_DONE,
  META_REVIEW_FAILED,
  META_DISPATCH_SESSION,
  META_DX_NOTE,
  META_DX_RATING,
  META_FAILURE_REASON,
  META_HANDOFF_AT,
  META_HOLD_AT,
  META_MERGE_UNWATCHED,
  META_MERGED_COMMIT,
  META_MERGED_UNVERIFIED,
  META_REVIEW_APPROVAL,
  META_REVIEW_REJECTION,
  META_STACK_RANK,
  unapprovedReviewCriteria,
  META_SESSION_ID,
  META_SLING,
  META_VERIFY,
  META_VERIFY_OVERRIDE,
  META_WAITING_REASON,
  OVERRIDABLE_CHECKS,
  verifyOverrideOf,
  waitingLabelOf,
  waitingReasonOf,
} from './conventions';
import { dropDispatchLabels, markCleanupPending, transition } from './lifecycle';
import { EnqueueManyResult, ExplainCostResult, LaunchOptions, LaunchResult, OutputTarget, RelaunchResult, ShowSessionResult, SlingContext, StopBeadResult } from './launcher';
import type { QueueGit } from './mergeQueue';
import { createFollowUp } from './followUp';
import { releaseHold as rederiveReleaseHold } from './reconcile';
import { recheckOutcome, verifyNowDecision } from './verifyNow';
import type { VerifyNowFacts } from './verifyNow';
import { criteriaOf, Decision, decisionOf, reviewCriteriaOf } from './verify';
import { priorFailureOf, rerunSpec, type RerunChoice, type RerunPlan, type RerunSpec } from './rerunFailed';
import { BeadEvent } from './events';
import { afterMergeStepsOf, DispatchItem, DispatchModel, EpicSummary, sessionPresenceOf } from './model/dispatch';
import { epicHumanOnlyIds, epicSlingIds } from './epicSling';
import { planMove, Slot } from './model/epicReorder';
import { stackRankOf } from './model/stackRank';
import { SeedItem, ageTie, seedWrites, seededOrder, sortWrites } from './model/stackRankSeed';
import { policyDisclosure } from './permissions';
import { gateApprovalOf, META_GATE_APPROVAL } from '../gates/launchGate';

export interface ActionsLauncher {
  /** `onProgress` (bw-xuhh): the launcher's own phase text, relayed as-is to the cockpit's pending-sling UI. */
  launch(id: string, context?: SlingContext, onProgress?: (phase: string) => void, opts?: LaunchOptions): Promise<LaunchResult>;
  relaunch(id: string, opts?: { stopped?: boolean }): Promise<RelaunchResult>;
  /**
   * Show Session (bw-eptd.2; resumes since bw-eptd.7): bring the bead's session forward, resuming it if none is live. `prompt`
   * (bw-eptd.11): its next message, when Verify now brings forward a session it has nothing to re-check for, or a
   * decision's option or Discuss (bw-beyk).
   */
  showSession(id: string, opts?: { prompt?: string }): Promise<ShowSessionResult>;
  outputTarget(id: string): Promise<OutputTarget>;
  stop(id: string): Promise<StopBeadResult>;
  /** Explain the cost (bw-uzkw.4). Optional so a fixture exercising none of this need not implement it. */
  explainCost?(id: string): Promise<ExplainCostResult>;
  /**
   * Sling epic's durable enqueue (bw-pbhb): every id recorded `dispatch-queued` in one write, from the snapshot given.
   * Optional: without it Sling epic launches each child in turn (`slingBatch`).
   */
  enqueueMany?(ids: readonly string[], all: readonly Issue[]): Promise<EnqueueManyResult>;
}

/** Fresh reads: the read-back after a write must not come from a cached snapshot. */
export type ActionsBackend = Pick<
  IssueBackend,
  'show' | 'addLabel' | 'removeLabel' | 'relabel' | 'setMetadata' | 'unsetMetadata' | 'appendNotes' | 'setPriority' | 'setStatus' | 'defer' | 'close' | 'create' | 'addDependency'
>;

/** What the human decided in Set aside…: `later` (optionally until a date: ISO `YYYY-MM-DD` or `+Nd`) or `never` wanted, with a reason. */
export type SetAsideChoice = { kind: 'later'; until?: string } | { kind: 'never'; reason: string };

export interface ActionsUi {
  /** The Set aside… choice, which must be made: undefined when the prompt was cancelled. */
  chooseSetAside(beadId: string): Promise<SetAsideChoice | undefined>;
  /**
   * Resolve Label Conflict…: which of `labels` (every `dispatch-*` label the bead currently
   * carries) to keep; undefined when the pick was cancelled. Optional so a fixture exercising
   * none of the other verbs need not implement it.
   */
  pickLabelToKeep?(beadId: string, labels: readonly string[]): Promise<string | undefined>;
  /**
   * Confirm Already Merged… (bw-buqh): asks the human to confirm `beadId`'s work is already on `main`
   * before the system stamps `merged_commit` and closes it -- the escape hatch for a bead the merge
   * queue's own auto-recovery (`mergeQueue.ts` `one()`) could not confidently resolve by itself. `commits`
   * are the candidate squash commits found by matching the bead's own land message, newest first: exactly
   * one when there is a confident match, more when it is ambiguous and the human must pick. Resolves to the
   * commit to stamp, or undefined when cancelled. Optional so a fixture exercising none of this need not
   * implement it.
   */
  confirmAlreadyMerged?(beadId: string, commits: readonly string[]): Promise<string | undefined>;
  /**
   * Confirm Merged… (bw-jvwf): the human accepts a `merged-unverified` bead's already-landed
   * commit (known -- `META_MERGED_UNVERIFIED`, unlike Confirm Already Merged…'s search) as meeting
   * its acceptance criteria, so the bead can close. `true` confirms; `false` or cancelling the
   * dialog declines. Optional so a fixture exercising none of this need not implement it (absent is
   * treated as declined, same as a cancelled pick elsewhere in this file).
   */
  confirmMergedUnverified?(beadId: string, commit: string): Promise<boolean>;
  /**
   * Shown once, before this installation's first dispatch (bw-cgns): `message` is
   * {@link policyDisclosure}, what a dispatched session may do without asking, what it can never
   * do, and that everything else asks. Resolves to whether the human agreed to proceed. Optional
   * so a fixture exercising none of the other verbs need not implement it; {@link sling} then
   * proceeds without ever gating (only `policyAcknowledged` on {@link ActionsDeps} decides whether
   * to gate at all).
   */
  confirmDispatchPolicy?(message: string): Promise<boolean>;
  /** Merge under the Ask setting (bw-czcn.7): `count` of `total` recorded criteria are unwatched. True is Merge anyway; absent or false is Cancel. */
  confirmMergeUnwatched?(beadId: string, count: number, total: number): Promise<boolean>;
  /**
   * Merge with criteria not marked Looks right (bw-rabb): names them, and under Ask says what is unwatched too, so there
   * is one question. True is Merge anyway; absent or false is Cancel.
   */
  confirmMergeUnmarked?(beadId: string, criteria: readonly UnmarkedCriterion[], unwatched?: string): Promise<boolean>;
  /**
   * Verify now after a failed verify (bw-xbtm): shows what failed, the earlier passes, the suggestion and its reason, and
   * resolves to the user's choice; undefined when cancelled, and then nothing runs.
   */
  chooseRerun?(beadId: string, plan: RerunPlan): Promise<RerunChoice | undefined>;
}

/** What the user marked on the decision page (bw-rabb), by criterion number; absent from every other Merge. */
export interface CriterionMarks {
  approved?: readonly number[];
  notRight?: readonly number[];
}

/** A criterion Merge asks about: a [review] one not marked Looks right, or any marked Not right. */
export interface UnmarkedCriterion {
  n: number;
  text: string;
  notRight: boolean;
}

/** What Merge writes about the [review] criteria (`review_approval`, less who and when). */
interface ReviewApproval {
  criteria: number[];
  anyway?: number[];
}

/** Approve launch's outcome (bw-uvke.12). */
export type ApproveLaunchResult =
  | { approved: true; by: string; at: string }
  | { approved: false; reason: 'closed' | 'already-approved'; message: string };

/** Done's outcome in the Review state (bw-uvke.20). `not-in-review` means the bead does not carry `dispatch-review`. */
export type ReviewDoneResult =
  | { done: true; by: string; at: string }
  | { done: false; reason: 'not-in-review'; message: string };

/** Didn't work…'s outcome in the Review state (bw-uvke.20): the bug bead filed from the note. `empty-note` writes nothing. */
export type ReviewDidntWorkResult =
  | { filed: true; bugId: string }
  | { filed: false; reason: 'not-in-review' | 'empty-note'; message: string };

/** Resolve Label Conflict…'s outcome: `already-resolved` means the re-read found at most one `dispatch-*` label, so nothing was written or asked. */
export type ResolveLabelConflictResult = { resolved: true } | { resolved: false; reason: 'already-resolved' | 'cancelled'; message: string };

/** Confirm Already Merged…'s outcome (bw-buqh). `not-found` means no commit on main matched the bead's own squash message. */
export type ConfirmAlreadyMergedResult =
  | { confirmed: true; commit: string }
  | { confirmed: false; reason: 'not-eligible' | 'not-found' | 'cancelled'; message: string };

/** Confirm Merged…'s outcome (bw-jvwf). `not-eligible` means the bead carries no `merged_unverified` metadata. */
export type ConfirmMergedUnverifiedResult =
  | { confirmed: true; commit: string }
  | { confirmed: false; reason: 'not-eligible' | 'cancelled'; message: string };

export interface ActionsDeps {
  launcher: ActionsLauncher;
  backend: ActionsBackend;
  ui: ActionsUi;
  /** The latest model; undefined before the first read. */
  model: () => DispatchModel | undefined;
  /**
   * What `verifyNowDecision` reads of a bead: the model's item as it was before a pending Verify now showed it Verifying
   * (`DispatchStore.verifyFactsOf`, bw-gyke.9). Absent: the item of `model`.
   */
  verifyFacts?: (id: string) => VerifyNowFacts | undefined;
  /** Verify a bead (the same path as a session's end, with its retry): Release hold and Verify now call it. */
  verify: (id: string) => Promise<void>;
  /**
   * Verify now on a bead waiting on you or ready to merge (bw-eptd.7): re-check its current handoff and branch, with no
   * retry and no session (`SessionEndChain.recheck`). Absent: such a bead is verified through `verify` instead.
   */
  recheck?: (id: string, rerun?: RerunSpec) => Promise<void>;
  /**
   * What re-running only what failed would do for `id` (bw-xbtm, `planRerun`); undefined when its last verify has nothing
   * to reuse or narrow. Absent: Verify now runs everything.
   */
  planRerun?: (id: string) => Promise<RerunPlan | undefined>;
  /** Who approves at Merge, recorded as `review_approval.by`; defaults to the OS user. */
  reviewer?: () => string;
  /** Called after a write, so the views re-read. */
  refresh: () => void;
  /** The cockpit event log (bw-vayz.2): each human verb that goes through stamps one `verb` event. Absent: nothing is stamped. */
  events?: { record(id: string, event: BeadEvent): Promise<void> };
  /** Each epic's priority as first observed this session: Reset to suggested undoes picker moves back to this. */
  epicBaseline: () => ReadonlyMap<string, number>;
  /** A fresh `bd list` for Sling epic (bw-fuzw); absent, Sling epic slings nothing. */
  listIssues?: () => Promise<Issue[]>;
  /**
   * The cockpit's snapshot of every bead, already in memory (bw-pbhb): Sling epic enqueues from it rather than paying a
   * `bd list` before its one write, since each bd call costs seconds on a busy store. Preferred over `listIssues`.
   */
  cachedIssues?: () => Promise<Issue[]>;
  /**
   * Whether this installation has already seen and agreed to the dispatch permission policy
   * (bw-cgns), persisted across sessions and windows. Absent means never gate: a fixture
   * exercising none of this feature need not implement it, and `sling` launches directly.
   */
  policyAcknowledged?: () => boolean;
  /** Record that the human agreed, so later launches skip the disclosure. */
  acknowledgePolicy?: () => void;
  /**
   * Gas City's abandon sequence (bw-hs8.13, docs/design/gas-city-bridge.md section 4, "`U` closed,
   * deferred or set aside while `C` runs"): called after Set aside… closes or defers a bead that is
   * gas-city-backed with a live `C`. Best effort -- never rejects and never blocks the human's own
   * write to `U`, the canonical record; absent for a fixture exercising none of this, or when `id`
   * is not gas-city-backed (the implementation decides that, not this call site).
   */
  cityAbandon?: (id: string) => Promise<void>;
  /**
   * The merge queue's own commit search (bw-buqh), reused by Confirm Already Merged… so the manual escape
   * hatch finds candidates the same way the automatic recovery in `mergeQueue.ts` `one()` does. Absent: the
   * verb always reports `not-found` (a fixture exercising none of this need not implement it).
   */
  mergeRecoveryGit?: Pick<QueueGit, 'findCommitsByMessage'>;
  /**
   * Close the bead's session if it still has one (bw-eptd.2): sessions stay alive after their handoff, so Set aside…
   * ends it. Best effort, after the bead's own writes. Absent: nothing to close.
   */
  closeSession?: (id: string) => Promise<unknown>;
  /**
   * The project's CI gate on Merge (bw-skty, `ciGate.ts`): with `githubCi` on, Merge is queued only for a bead whose branch tip
   * has a green GitHub CI run. Absent, or answering `offered`, changes nothing (the default).
   */
  mergeCiGate?: (bead: Issue) => Promise<MergeCiVerdict>;
  /**
   * What the user has not watched of a bead's recording (bw-czcn.7, `recordingWatch.ts`): every Merge verb here asks or
   * waits on it, as the setting says. Absent: nothing is held.
   */
  recordingWatch?: Pick<RecordingWatch, 'setting' | 'state' | 'chapters'>;
}

/** Why a Merge verb did not queue for the recording's sake: `cancelled` is the user's own Cancel, `unwatched` the Wait setting. */
export type UnwatchedRefusal = { queued: false; reason: 'unwatched' | 'cancelled'; message: string };

/** What the decision's option or Discuss sends (bw-beyk): never "Continue in this worktree", which would let it act at once. */
export function decisionPickPrompt(option: string): string {
  return `The user's choice: ${option}. The agent says in one line what it will do, then waits for the user's reply before acting.`;
}

export const DECISION_DISCUSS_PROMPT =
  'The agent restates the decision it needs from the user in at most 5 lines: what it is asking, each option and what it leads to, and its recommendation. Then it waits for the user\'s reply before acting.';

/**
 * What Reject with reason sends the session (bw-ybwa). The reason goes last: the launcher makes the line shell-inert and
 * cuts it at 1500 characters, so the frame and the pointer to the notes, which hold the exact wording, always arrive.
 */
export function reviewRejectedPrompt(id: string, reason: string): string {
  return `The user rejected ${id} at Ready to merge and sent it back for rework. The agent acts on the reason below, commits, and writes the handoff again. The exact wording is in the bead notes (bd show ${id}). Reason: ${reason}`;
}

/** An option click or Discuss on the decision screen (bw-beyk): `sent` once the line reached the session. */
export type DecisionSendResult = { sent: true } | { sent: false; message: string };

/** A dispatch declined because the human did not agree to {@link policyDisclosure} when asked. */
export type PolicyDeclinedResult = { launched: false; reason: 'declined'; message: string };
export type SlingLaunchResult = LaunchResult | PolicyDeclinedResult;
export type SlingResult = SlingLaunchResult | { launched: false; reason: 'none-eligible'; message: string };
/** One bead's outcome in a batch sling: the launcher's own result, `error` when it threw, or `human-only` for a child Sling epic skipped (bw-jbnb.9). */
export type BatchSlingResult = { id: string } & (SlingLaunchResult | { launched: false; reason: 'error' | 'human-only'; message: string });
export type MergeResult = { queued: true } | { queued: false; reason: 'not-ready' | 'ci-not-green'; message: string } | UnwatchedRefusal;
/** Merge with override (bw-eptd.4): every refusal writes nothing. */
export type MergeOverrideResult =
  | { queued: true }
  | { queued: false; reason: 'not-checks-failed' | 'checks-required' | 'reason-required' | 'not-failed-check'; message: string }
  | UnwatchedRefusal;
/** Reject with reason… (bw-jmqz.5; then Show Session, bw-eptd.7): `shown` says whether the session came forward afterwards. */
export type RejectResult = { rejected: true; shown: boolean; message?: string } | { rejected: false; reason: 'empty-text' | 'not-ready'; message: string };
export type AcceptAndDeferResult =
  | { queued: true; followUpId: string }
  | { queued: false; reason: 'reason-required' | 'no-criteria' | 'not-ready'; message: string }
  | UnwatchedRefusal;
/**
 * Verify now (bw-eptd.11): `verified` ran a verify or a re-check; a re-check's `message` says how it came out
 * (`recheckOutcome`). Otherwise `session-working` left a live session alone, `session-resumed` brought one with nothing to
 * re-check forward with why, and `nothing-to-verify` launched nothing; `message` is `verifyNowDecision`'s reason.
 */
export type VerifyNowResult =
  | { verified: true; message?: string }
  | { verified: false; reason: 'session-working' | 'session-resumed' | 'nothing-to-verify' | 'cancelled'; message: string };
export type SetAsideResult =
  | { setAside: true; kind: 'later' | 'never' }
  | { setAside: false; reason: 'not-held' | 'system-owned' | 'session-live' | 'reason-required' | 'cancelled'; message: string };

/** Hold (bw-eptd.5): already carrying the overlay, or closed (nothing for Beadweaver to pause touching). */
export type HoldResult = { held: true } | { held: false; reason: 'already-held' | 'closed'; message: string };
/** Release hold (bw-eptd.5): `verifying` says whether a fresh handoff since `hold_at` meant verify ran at once. */
export type ReleaseHoldResult = { released: true; verifying: boolean } | { released: false; reason: 'not-held'; message: string };

/** The date a deferral may name: an ISO date or `+Nd`/`+Nh`/`+Nw` (no spaces, so it is safe on bd's command line); empty is indefinitely. */
export const DEFER_UNTIL = /^(\d{4}-\d{2}-\d{2}|\+\d+[dhw])?$/;

/** Held states the system still works on: only the human's states can be set aside. */
const SYSTEM_OWNED: readonly string[] = [LABEL_QUEUED, LABEL_RETRYING, LABEL_VERIFYING, LABEL_MERGING, LABEL_CLEANUP_PENDING];

export type SetEpicPriorityResult = { ok: true } | { ok: false; message: string };
export type SortByScoreResult = { ok: true; sorted: string[] } | { ok: false; message: string };

/** The waits that have failed checks to override (bw-eptd.4); `timed-out` was `checks-failed` before bw-sxng. */
const OVERRIDABLE_REASONS: readonly (string | undefined)[] = ['checks-failed', 'timed-out'];

const epicSeedItem =(e: EpicSummary): SeedItem => ({ id: e.id, rank: e.stackRank, priority: e.priority, score: e.score ?? 0 });
const beadSeedItem = (i: DispatchItem): SeedItem => ({ id: i.id, rank: i.stackRank, priority: i.effectivePriority, score: i.score?.score ?? 0, tie: ageTie(i.ageDays) });

/**
 * The failed checks of `issue`'s verify record that Merge with override may name (bw-eptd.4): `[]` unless the bead waits
 * with `checks-failed` or `timed-out`, and never `handoff` or `merge` (`OVERRIDABLE_CHECKS`).
 */
export function overridableFailedChecks(issue: Issue): string[] {
  if (!OVERRIDABLE_REASONS.includes(waitingReasonOf(issue))) {
    return [];
  }
  let checks: unknown;
  try {
    const raw = issue.metadata?.[META_VERIFY];
    checks = (typeof raw === 'string' ? (JSON.parse(raw) as { checks?: unknown }) : (raw as { checks?: unknown } | undefined))?.checks;
  } catch {
    return [];
  }
  if (!Array.isArray(checks)) {
    return [];
  }
  const failed = checks.filter((c): c is { name: string } => !!c && (c as { ok?: unknown }).ok === false && typeof (c as { name?: unknown }).name === 'string').map((c) => c.name);
  return (OVERRIDABLE_CHECKS as readonly string[]).filter((name) => failed.includes(name));
}

/** Whether the bead's recorded verify passed (`passed: true`, label `dispatch-needs-merge`): what it was before a landing failure parked it (bw-hyuf). */
function verifyPassed(issue: Issue): boolean {
  try {
    const raw = issue.metadata?.[META_VERIFY];
    const rec = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { passed?: unknown; label?: unknown } | undefined;
    return rec?.passed === true && rec.label === LABEL_NEEDS_MERGE;
  } catch {
    return false;
  }
}

export class DispatchActions {
  constructor(private readonly deps: ActionsDeps) {}

  /** Whether `id` is in Needs You right now: read before a verb runs, since the verb moves the bead out of the list. */
  private promptedNow(id: string): boolean {
    return this.deps.model()?.needsYou.some((n) => n.id === id) ?? false;
  }

  /** Stamp the verb that just succeeded (bw-vayz.2). `prompted` was read before the verb ran. Never rejects. */
  private async stamp(id: string, name: string, prompted: boolean): Promise<void> {
    await this.deps.events?.record(id, { kind: 'verb', name, prompted });
  }

  /**
   * Launch `id`, recording its position in the queue as the sling's rank. A bead not in the queue is still passed
   * on: the launcher decides. First, if `policyAcknowledged` reports this installation has not yet agreed to the
   * dispatch permission policy (bw-cgns), shows it via `confirmDispatchPolicy` and declines the launch outright on
   * "no" rather than falling back to asking per action; agreeing is recorded so later launches skip the disclosure.
   * `onProgress` (bw-xuhh) gets "Waiting for your confirmation" while that disclosure is up, then whatever phases
   * the launcher itself reports; the cockpit's pending-sling UI relays it as-is.
   */
  async sling(id: string, onProgress?: (phase: string) => void, opts: LaunchOptions = {}): Promise<SlingLaunchResult> {
    const declined = await this.policyGate(onProgress);
    if (declined) {
      return declined;
    }
    const at = this.deps.model()?.queue.indexOf(id) ?? -1;
    return this.deps.launcher.launch(id, at >= 0 ? { rank: at + 1 } : {}, onProgress, opts);
  }

  /** The one-time permission disclosure (bw-cgns): a decline result when the human said no, undefined when it is agreed already or now. */
  private async policyGate(onProgress?: (phase: string) => void): Promise<PolicyDeclinedResult | undefined> {
    if (this.deps.policyAcknowledged && !this.deps.policyAcknowledged()) {
      onProgress?.('Waiting for the user’s confirmation');
      const agreed = (await traceAsync('launch: waiting for the user’s confirmation', 'launch', undefined, async () => this.deps.ui.confirmDispatchPolicy?.(policyDisclosure()))) ?? true;
      if (!agreed) {
        return { launched: false, reason: 'declined', message: 'Dispatch was not started: the permission policy was not confirmed.' };
      }
      this.deps.acknowledgePolicy?.();
    }
    return undefined;
  }

  /**
   * Start session (bw-eptd.6): a sling whose session terminal is shown at once, for the human who wants to work an
   * Eligible bead with its session -- what a manual `/bead` claim used to be, now in the one lifecycle (the same
   * eligibility, cap, worktree and claim as a sling; the cap queues it like any other).
   */
  async startSession(id: string, onProgress?: (phase: string) => void): Promise<SlingLaunchResult> {
    const r = await this.sling(id, onProgress, { show: true });
    if (r.launched) {
      await this.stamp(id, 'start-session', false);
    }
    return r;
  }

  /**
   * Sling `ids` one at a time, in order (docs/design/dispatch-views.md C5): each launch is awaited before the
   * next, so the launcher re-checks every bead against what the earlier ones changed. A refusal or a throw is
   * reported for its bead and the batch goes on; the batch is advice, the launcher is the enforcement point.
   * `onProgress`/`onItem` (bw-xuhh) let a batch sling (Planner Sling N, Sling Epic) show per-bead phase text and
   * a running "k of N" count while it is still in flight, rather than only after every bead has resolved.
   */
  async slingBatch(ids: readonly string[], onProgress?: (id: string, phase: string) => void, onItem?: (result: BatchSlingResult) => void): Promise<BatchSlingResult[]> {
    const results: BatchSlingResult[] = [];
    for (const id of ids) {
      let result: BatchSlingResult;
      try {
        result = { id, ...(await this.sling(id, onProgress && ((phase) => onProgress(id, phase)))) };
      } catch (err) {
        result = { id, launched: false, reason: 'error', message: err instanceof Error ? err.message : String(err) };
      }
      results.push(result);
      onItem?.(result);
    }
    return results;
  }

  /**
   * Sling epic (bw-fuzw): sling every open child of the epic, blockers first (epicSling.ts), from a fresh list.
   * A blocked child is queued behind its blockers rather than refused, so the wait queue starts the whole stack
   * wave by wave; the human still merges each bead. A human-only child (bw-jbnb.9) is never launched: it follows the
   * slung ones as a `human-only` result, for the summary to name. Without `listIssues` there is nothing to read, so nothing is slung.
   */
  async slingEpic(epicId: string, onProgress?: (id: string, phase: string) => void, onItem?: (result: BatchSlingResult) => void): Promise<BatchSlingResult[]> {
    const read = this.deps.cachedIssues ?? this.deps.listIssues;
    if (!read) {
      return [];
    }
    const all = await read();
    const ids = epicSlingIds(all, epicId);
    const slung = this.deps.launcher.enqueueMany ? await this.enqueueEpic(ids, all, onItem) : await this.slingBatch(ids, onProgress, onItem);
    const skipped = epicHumanOnlyIds(all, epicId).map((id): BatchSlingResult => ({ id, launched: false, reason: 'human-only', message: HUMAN_ONLY_REASON }));
    return [...slung, ...skipped];
  }

  /**
   * Sling epic's durable path (bw-pbhb): every child recorded `dispatch-queued` by one write (`Launcher.enqueueMany`), each
   * reported as queued the moment it returns; the wait queue then starts them, after blockers and slots, and after a
   * restart. A declined permission policy enqueues nothing.
   */
  private async enqueueEpic(ids: readonly string[], all: readonly Issue[], onItem?: (result: BatchSlingResult) => void): Promise<BatchSlingResult[]> {
    const results: BatchSlingResult[] = [];
    const push = (r: BatchSlingResult) => {
      results.push(r);
      onItem?.(r);
    };
    const declined = ids.length === 0 ? undefined : await this.policyGate();
    if (declined) {
      ids.forEach((id) => push({ id, ...declined }));
      return results;
    }
    if (ids.length === 0) {
      return results;
    }
    let outcome: EnqueueManyResult;
    try {
      outcome = await this.deps.launcher.enqueueMany!(ids, all);
    } catch (err) {
      ids.forEach((id) => push({ id, launched: false, reason: 'error', message: err instanceof Error ? err.message : String(err) }));
      return results;
    }
    const refused = new Map(outcome.refused.map((r) => [r.id, r]));
    for (const id of ids) {
      const r = refused.get(id);
      push(r ? { id, launched: false, reason: r.reason, message: r.message } : { id, launched: true, queued: true });
    }
    this.deps.refresh();
    return results;
  }

  /** Launch the #1 bead of the queue. `onProgress` (bw-xuhh) is handed the id it resolved, so the caller never has to guess which bead it was for. */
  async slingNext(onProgress?: (id: string, phase: string) => void): Promise<SlingResult> {
    const next = this.deps.model()?.queue[0];
    if (next === undefined) {
      return { launched: false, reason: 'none-eligible', message: 'No eligible bead to start' };
    }
    return this.sling(next, onProgress && ((phase) => onProgress(next, phase)));
  }

  /**
   * Stop (bw-vbvr): soft-cancel an In-session bead's session (`Launcher.stop` -> `SessionControl.stop`). Writes
   * no bead field itself; the bead settles as Session lost (no live session, still `dispatch-running`), which
   * *Set aside…* already accepts -- unlike a crash, no verify or retry runs, since nothing here calls `endSession`.
   */
  async stop(id: string): Promise<StopBeadResult> {
    const prompted = this.promptedNow(id);
    const r = await this.deps.launcher.stop(id);
    if (r.stopped) {
      await this.stamp(id, 'stop', prompted);
      this.deps.refresh();
    }
    return r;
  }

  async relaunch(id: string): Promise<RelaunchResult> {
    const prompted = this.promptedNow(id);
    const stopped = this.deps.model()?.items.find((i) => i.id === id)?.sessionStopped === true;
    const r = await this.deps.launcher.relaunch(id, { stopped });
    if (r.launched) {
      await this.stamp(id, 'relaunch', prompted);
    }
    return r;
  }

  /**
   * One decision for `id` (bw-bmtp.2), whatever your-move state produced it: the Your call card's
   * (bw-bmtp.3) own read, via `decisionOf` -- changes nothing. Undefined when `id` is not a
   * your-move bead (not `dispatch-waiting`, or a legacy needs-input
   * handoff with no question).
   */
  async decision(id: string): Promise<Decision | undefined> {
    const issue = await this.deps.backend.show(id);
    return decisionOf(issue, issue.metadata ?? {});
  }

  /**
   * Show Session (bw-eptd.2, bw-eptd.7): bring the bead's own session forward, resuming its recorded one
   * in a new terminal when none is live. The human says what they want in it; its next handoff is verified as a fresh
   * handoff (`verifyOwed`). Writes no bead field.
   */
  async showSession(id: string, prompt?: string): Promise<ShowSessionResult> {
    const prompted = this.promptedNow(id);
    const r = await this.deps.launcher.showSession(id, prompt === undefined ? {} : { prompt });
    if (r.shown) {
      await this.stamp(id, 'show-session', prompted);
    }
    return r;
  }

  /**
   * An option of the bead's decision, clicked on the decision screen (bw-beyk): Show Session, with the choice as its next
   * message plus "waits for the human's reply before acting", so the session answers in the terminal just brought forward
   * rather than acting on a click. The option is re-checked against a fresh read of the decision, never trusted from
   * the page; an option labelled Discuss is Discuss. Records `decision-pick` once the line reached the session.
   */
  async pickDecision(id: string, option: string): Promise<DecisionSendResult> {
    const decision = await this.decision(id);
    if (decision === undefined) {
      return { sent: false, message: `${id} is not waiting on a decision` };
    }
    if (!decision.options.some((o) => o.label === option)) {
      return { sent: false, message: `"${option}" is not one of ${id}'s options` };
    }
    if (option === 'Discuss') {
      return this.discussDecision(id);
    }
    const r = await this.sendToSession(id, decisionPickPrompt(option));
    if (r.sent) {
      await this.deps.events?.record(id, { kind: 'decision-pick', option, recommended: decision.recommendation.option === option });
    }
    return r;
  }

  /** Discuss… on the decision screen (bw-beyk): Show Session, asking the session to restate the decision in at most 5 lines and wait. */
  async discussDecision(id: string): Promise<DecisionSendResult> {
    const r = await this.sendToSession(id, DECISION_DISCUSS_PROMPT);
    if (r.sent) {
      await this.deps.events?.record(id, { kind: 'decision-discuss' });
    }
    return r;
  }

  /** The human opened the decision's collapsed technical detail (bw-beyk): recorded only, nothing else changes. */
  async decisionDetail(id: string): Promise<void> {
    await this.deps.events?.record(id, { kind: 'decision-detail' });
  }

  /** Show Session with `text` as the next thing the session reads (bw-eptd.11's delivery: typed into a live one, the first prompt of a resumed one). */
  private async sendToSession(id: string, text: string): Promise<DecisionSendResult> {
    const shown = await this.showSession(id, text);
    return shown.shown ? { sent: true } : { sent: false, message: shown.message };
  }

  /**
   * Merge (bw-rdcs.10): hand a Ready-to-merge bead to the merge queue, which does the rest (re-check, squash, push,
   * close, clean up). Re-reads the bead at the click; only `dispatch-needs-merge` qualifies. `dispatch-merging` is
   * added before `dispatch-needs-merge` is removed, so the bead is never unlabelled; reads back and throws on a mismatch.
   * `opts.rating` (bw-gmcr), when given by the decision screen's Merge button, writes `dx_rating`/`dx_note` before
   * the bead is queued; skipping it (the common case, since the rating is never required) writes neither.
   */
  async merge(id: string, opts: { review?: boolean; rating?: number; note?: string } & CriterionMarks = {}): Promise<MergeResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    // Backstop (bw-hyuf): a failed bead whose recorded verify passed was stranded by a landing failure, not by its
    // checks; Merge queues it from its waiting label so no hand relabel is needed.
    const from = (before.labels ?? []).includes(LABEL_NEEDS_MERGE) ? LABEL_NEEDS_MERGE : verifyPassed(before) ? waitingLabelOf(before) : undefined;
    if (from === undefined) {
      return { queued: false, reason: 'not-ready', message: `${id} is not ready to merge, so it was not queued` };
    }
    const ci = await this.deps.mergeCiGate?.(before);
    if (ci && !ci.offered) {
      return { queued: false, reason: 'ci-not-green', message: `${id} was not queued: ${ci.message}` };
    }
    const gate = await this.mergeGate(before, from, opts);
    if ('queued' in gate) {
      return gate;
    }
    await this.recordMergeAnyway(id, gate.unwatched);
    await this.enqueue(id, before, from, { ...opts, approval: gate.approval });
    await this.stamp(id, opts.review ? 'merge-review' : 'merge', prompted);
    return { queued: true };
  }

  /** The recorded criteria of `bead` still unwatched while the setting cares; empty when it is Off or nothing is held. */
  private async unwatchedOf(bead: Issue): Promise<{ mode: UnwatchedSetting; criteria: number[]; total: number }> {
    const watch = this.deps.recordingWatch;
    const chapters = watch?.chapters(bead) ?? [];
    if (!watch || chapters.length === 0) {
      return { mode: 'off', criteria: [], total: 0 };
    }
    const state = await watch.state(bead);
    return { mode: state.mode, criteria: state.mode === 'off' ? [] : unwatchedCriteria(chapters, state.seen), total: chapters.length };
  }

  /**
   * Whether the sidebar's Merge opens the decision page for `id` instead of merging (bw-czcn.7): Ask or Wait, with
   * something unwatched. Not under Ask for a bead that is not ready to merge: its page has no Merge button, so opening it
   * would hold the bead as Wait does. The sidebar's own verb asks Merge anyway instead.
   */
  async mergeOpensDecision(id: string): Promise<boolean> {
    const watch = this.deps.recordingWatch;
    if (!watch || watch.setting() === 'off') {
      return false; // no bead read: the sidebar's Merge costs nothing more than it did
    }
    const bead = await this.deps.backend.show(id);
    const { mode, criteria } = await this.unwatchedOf(bead);
    return criteria.length > 0 && (mode === 'wait' || (bead.labels ?? []).includes(LABEL_NEEDS_MERGE));
  }

  /**
   * Everything a Merge verb asks before it writes anything. Wait refuses while the recording is unwatched (bw-czcn.7).
   * Otherwise one question covers what is not marked Looks right (bw-rabb) and, under Ask, what is unwatched; Cancel
   * writes nothing. Never a refusal of the user's own judgement: Merge anyway always goes through, and is recorded.
   * `approval` is the `review_approval` to write, absent when there is nothing to write or a record to keep; `deferred`
   * are the criteria Accept and defer moves to a follow-up bead.
   */
  private async mergeGate(
    bead: Issue,
    from: string,
    marks: CriterionMarks,
    deferred: readonly number[] = [],
  ): Promise<UnwatchedRefusal | { unwatched: number[]; approval?: ReviewApproval }> {
    const { mode, criteria: unwatched, total } = await this.unwatchedOf(bead);
    const count = unwatched.length > 0 ? `${recordedCount(unwatched.length, total)} not watched to the end` : undefined;
    if (count !== undefined && mode === 'wait') {
      return { queued: false, reason: 'unwatched', message: `${bead.id} was not queued: Merge waits for the recording, and ${count}` };
    }
    const texts = criteriaOf(bead.acceptanceCriteria);
    const review = reviewCriteriaOf(bead.acceptanceCriteria);
    const notRight = (marks.notRight ?? []).filter((n) => !deferred.includes(n));
    const approved = review.filter((n) => marks.approved?.includes(n) && !notRight.includes(n) && !deferred.includes(n));
    // A bead queued again after its landing failed keeps what the user already decided: its page has no Merge button.
    const kept = from !== LABEL_NEEDS_MERGE && review.length > 0 && unapprovedReviewCriteria(review, bead.metadata?.[META_REVIEW_APPROVAL]).length === 0;
    const open: UnmarkedCriterion[] = texts.flatMap((text, i) => {
      const n = i + 1;
      const isNotRight = notRight.includes(n);
      if (kept || !(isNotRight || (review.includes(n) && !approved.includes(n) && !deferred.includes(n)))) {
        return [];
      }
      const claim = text.replace(/^\s*\[review\]\s*/i, '').split(/\s+(?:Checked by:|Yes if|No if)\s/)[0].trim();
      return [{ n, text: claim, notRight: isNotRight }];
    });
    const named = open.map((c) => c.n);
    if (named.length > 0) {
      if (!(await this.deps.ui.confirmMergeUnmarked?.(bead.id, open, count))) {
        return { queued: false, reason: 'cancelled', message: `${bead.id} was not queued: ${named.map((n) => `#${n}`).join(', ')} not marked Looks right` };
      }
    } else if (count !== undefined && !(await this.deps.ui.confirmMergeUnwatched?.(bead.id, unwatched.length, total))) {
      return { queued: false, reason: 'cancelled', message: `${bead.id} was not queued: ${count}` };
    }
    const nothing = review.length === 0 && named.length === 0;
    return { unwatched, ...(kept || nothing ? {} : { approval: { criteria: approved, ...(named.length > 0 ? { anyway: named } : {}) } }) };
  }

  /** A Merge anyway, written on the bead and read back before it is queued; nothing to write when `criteria` is empty. */
  private async recordMergeAnyway(id: string, criteria: readonly number[]): Promise<void> {
    if (criteria.length === 0) {
      return;
    }
    const { backend } = this.deps;
    const value = JSON.stringify({ criteria, by: this.deps.reviewer?.() ?? os.userInfo().username, at: new Date().toISOString() });
    await backend.setMetadata(id, META_MERGE_UNWATCHED, value);
    if (!(await backend.show(id)).metadata?.[META_MERGE_UNWATCHED]) {
      throw new BackendError('bad-output', `${id} has no ${META_MERGE_UNWATCHED} when read back after Merge anyway, so it was not queued`);
    }
  }

  /**
   * Approve launch (bw-uvke.12): a human lets a bead held at the Launch gate start. Writes `gate_approval {gate: "launch",
   * by, at}` and reads it back; throws on a mismatch. It does not start the bead: eligibility now passes, so Start (or the
   * wait queue) does. Refused for a closed bead or one already approved.
   */
  async approveLaunch(id: string): Promise<ApproveLaunchResult> {
    const { backend } = this.deps;
    const before = await backend.show(id);
    if (before.status === 'closed') {
      return { approved: false, reason: 'closed', message: `${id} is closed, so there is no launch to approve` };
    }
    if (gateApprovalOf(before, 'launch')) {
      return { approved: false, reason: 'already-approved', message: `${id}'s launch is already approved` };
    }
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    await backend.setMetadata(id, META_GATE_APPROVAL, JSON.stringify({ gate: 'launch', by, at: new Date().toISOString() }));
    const stored = gateApprovalOf(await backend.show(id), 'launch');
    if (!stored || stored.by !== by) {
      throw new BackendError('bad-output', `${id} has no ${META_GATE_APPROVAL} for launch when read back after Approve launch`);
    }
    this.deps.refresh();
    return { approved: true, by: stored.by, at: stored.at };
  }

  /**
   * Done (bw-uvke.20): in the Review state the person did the `[after-merge]` steps and they worked. Records
   * `review_done {by, at}`, reads it back (throws on a mismatch), then closes the bead and clears `dispatch-review`. It never
   * puts the bead back in the dispatch queue: the bead is closed, and no `dispatch-*` label but the one it had is touched.
   */
  async reviewDone(id: string): Promise<ReviewDoneResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    if (before.status === 'closed' || !(before.labels ?? []).includes(LABEL_REVIEW)) {
      return { done: false, reason: 'not-in-review', message: `${id} is not in Review` };
    }
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    const at = new Date().toISOString();
    await backend.setMetadata(id, META_REVIEW_DONE, JSON.stringify({ by, at }));
    const stored = (await backend.show(id)).metadata?.[META_REVIEW_DONE];
    const parsed = typeof stored === 'string' ? (JSON.parse(stored) as { by?: unknown; at?: unknown }) : (stored as { by?: unknown; at?: unknown } | undefined);
    if (parsed?.by !== by || parsed?.at !== at) {
      throw new BackendError('bad-output', `${id} has no ${META_REVIEW_DONE} {by, at} when read back after Done`);
    }
    await this.closeFromReview(id, before, `After-merge steps done by ${by}.`);
    this.deps.refresh();
    await this.stamp(id, 'review-done', prompted);
    return { done: true, by, at };
  }

  /**
   * Didn't work… (bw-uvke.20): the `[after-merge]` steps did not work. Takes the person's `note`, appends it to the bead's notes,
   * files a linked bug bead (`discovered-from` the original) carrying the note and the steps, records `review_failed`
   * `{by, at, note, bug}`, and then **closes the original**: its commit is on main and is not undone, so the open work is
   * the bug, not the bead (docs/design/conventions.md "Review"). It never returns the bead to the dispatch queue.
   */
  async reviewDidntWork(id: string, note: string): Promise<ReviewDidntWorkResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const text = note.trim();
    if (text === '') {
      return { filed: false, reason: 'empty-note', message: 'Say what did not work: the note goes on the bug bead' };
    }
    const before = await backend.show(id);
    if (before.status === 'closed' || !(before.labels ?? []).includes(LABEL_REVIEW)) {
      return { filed: false, reason: 'not-in-review', message: `${id} is not in Review` };
    }
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    const steps = afterMergeStepsOf(before.acceptanceCriteria);
    const bug = await backend.create({
      title: `After-merge steps of ${id} did not work: ${before.title}`.slice(0, 200),
      issueType: 'bug',
      priority: before.priority,
      description: `Found in Review of ${id} (${before.title}), after it merged.\n\nWhat did not work (${by}): ${text}${steps.length > 0 ? `\n\nAfter-merge steps:\n${steps.map((s, n) => `${n + 1}. ${s}`).join('\n')}` : ''}`,
      acceptanceCriteria: steps.length > 0 ? steps.map((s) => `The after-merge step works: ${s}`).join('\n') : `The problem noted in Review of ${id} is fixed.`,
    });
    await backend.addDependency(bug.id, id, 'discovered-from');
    await backend.appendNotes(id, `Review: after-merge steps did not work (${by}): ${text}\nBug filed: ${bug.id}`);
    await backend.setMetadata(id, META_REVIEW_FAILED, JSON.stringify({ by, at: new Date().toISOString(), note: text, bug: bug.id }));
    if (!(await backend.show(id)).metadata?.[META_REVIEW_FAILED]) {
      throw new BackendError('bad-output', `${id} has no ${META_REVIEW_FAILED} when read back after Didn't work`);
    }
    await this.closeFromReview(id, before, `After-merge steps did not work (${by}); filed ${bug.id}.`);
    this.deps.refresh();
    await this.stamp(id, 'review-didnt-work', prompted);
    return { filed: true, bugId: bug.id };
  }

  /** Close a Review bead and clear its `dispatch-review` label; its worktree and branch go to the reconciler, as for any close that bypasses the queue's `finish()` (bw-ftbk). */
  private async closeFromReview(id: string, before: Issue, why: string): Promise<void> {
    const { backend } = this.deps;
    const commit = typeof before.metadata?.[META_MERGED_COMMIT] === 'string' ? before.metadata[META_MERGED_COMMIT] : undefined;
    await backend.close(id, `${commit ? `Merged to main in ${commit}; ` : ''}${why}`);
    await transition(backend, id, { from: LABEL_REVIEW, to: null });
    if (commit !== undefined) {
      await markCleanupPending(backend, id, commit, commit);
    }
    await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
  }

  /** The failed checks of `id`'s verify record that Merge with override may name (bw-eptd.4); [] unless it waits on `checks-failed`. */
  async overridableChecks(id: string): Promise<string[]> {
    return overridableFailedChecks(await this.deps.backend.show(id));
  }

  /**
   * Merge with override (bw-eptd.4): queue a bead waiting with `checks-failed` although some of its checks failed. Both
   * the checks to override (each a failed, overridable check of its verify record) and a reason are required; a
   * refusal writes nothing. Records `verify_override {checks, reason, by, at}` and reads it back, then queues the bead
   * exactly as Merge does (review approval, `dispatch-merging` added before the waiting label is removed, read back).
   * The merge queue's re-check skips only these checks; the merge and every other check still run.
   */
  async mergeOverride(id: string, opts: { checks: readonly string[]; reason: string; review?: boolean; rating?: number; note?: string }): Promise<MergeOverrideResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    const from = waitingLabelOf(before);
    if (from === undefined || !OVERRIDABLE_REASONS.includes(waitingReasonOf(before))) {
      return { queued: false, reason: 'not-checks-failed', message: `${id} is not waiting on failed checks, so there is nothing to override` };
    }
    const checks = [...new Set(opts.checks)];
    if (checks.length === 0) {
      return { queued: false, reason: 'checks-required', message: 'Merge with override needs the failed checks to override' };
    }
    const reason = opts.reason.trim();
    if (reason === '') {
      return { queued: false, reason: 'reason-required', message: 'Merge with override needs a reason' };
    }
    const failed = overridableFailedChecks(before);
    const unknown = checks.filter((c) => !failed.includes(c));
    if (unknown.length > 0) {
      return { queued: false, reason: 'not-failed-check', message: `${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not a failed check of ${id} that can be overridden (${failed.join(', ') || 'none'})` };
    }
    const gate = await this.mergeGate(before, from, {});
    if ('queued' in gate) {
      return gate;
    }
    await this.recordMergeAnyway(id, gate.unwatched);
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    await backend.setMetadata(id, META_VERIFY_OVERRIDE,JSON.stringify({ checks, reason, by, at: new Date().toISOString() }));
    const stored = verifyOverrideOf((await backend.show(id)).metadata?.[META_VERIFY_OVERRIDE]);
    if (!stored || stored.reason !== reason || checks.some((c) => !stored.checks.includes(c))) {
      throw new BackendError('bad-output', `${id} has no ${META_VERIFY_OVERRIDE} naming ${checks.join(', ')} when read back after Merge, so it was not queued`);
    }
    await this.enqueue(id, before, from, { ...opts, approval: gate.approval });
    await this.stamp(id, 'merge-override', prompted);
    return { queued: true };
  }

  /**
   * Merge's own writes, shared with Merge with override: the [review] approval and the optional rating, each read back,
   * then `dispatch-merging` replacing `from` in one write, read back. Throws on any read-back mismatch.
   */
  private async enqueue(id: string, before: Issue, from: string, opts: { rating?: number; note?: string; approval?: ReviewApproval }): Promise<void> {
    const { backend } = this.deps;
    // What Merge says about the [review] criteria (bw-puwb.1, bw-rabb) is recorded first, so a queued bead is never uncovered.
    if (opts.approval) {
      const by = this.deps.reviewer?.() ?? os.userInfo().username;
      await backend.setMetadata(id, META_REVIEW_APPROVAL, JSON.stringify({ ...opts.approval, by, at: new Date().toISOString() }));
      const stored = (await backend.show(id)).metadata?.[META_REVIEW_APPROVAL];
      if (stored === undefined || unapprovedReviewCriteria(reviewCriteriaOf(before.acceptanceCriteria), stored).length > 0) {
        throw new BackendError('bad-output', `${id} has no ${META_REVIEW_APPROVAL} covering its [review] criteria when read back after Merge, so it was not queued`);
      }
    }
    if (opts.rating !== undefined) {
      await backend.setMetadata(id, META_DX_RATING, String(opts.rating));
      await backend.setMetadata(id, META_DX_NOTE, (opts.note ?? '').trim());
      const stored = (await backend.show(id)).metadata ?? {};
      if (stored[META_DX_RATING] !== String(opts.rating)) {
        throw new BackendError('bad-output', `${id}'s ${META_DX_RATING} did not read back after Merge, so it was not queued`);
      }
    }
    await transition(backend, id, { from, to: LABEL_MERGING });
    this.deps.refresh();
    const after = (await backend.show(id)).labels ?? [];
    if (!after.includes(LABEL_MERGING) || after.includes(from)) {
      throw new BackendError('bad-output', `${id} is not queued for merge when read back after Merge`);
    }
  }

  /**
   * Reject with reason… (the decision screen, bw-jmqz.5): records `review_rejection` (the bead's
   * [review] criteria, the reason, who and when) and the reason in its notes, so a rejection is
   * recorded (amends "One gate, two runners", bw-nqdy); then Show Session (bw-eptd.7) with the reason
   * as the session's next message (`reviewRejectedPrompt`, bw-ybwa): typed or resumed as
   * `Launcher.showSession` decides, so a live session is replaced by a resume carrying it. An empty
   * reason, or a bead that is not ready to merge, is refused before anything is written.
   */
  async reject(id: string, reason: string): Promise<RejectResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const trimmed = reason.trim();
    if (trimmed === '') {
      return { rejected: false, reason: 'empty-text', message: 'Reject needs a reason' };
    }
    const before = await backend.show(id);
    if (!(before.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
      return { rejected: false, reason: 'not-ready', message: `${id} is not ready to merge, so there is nothing to reject` };
    }
    const criteria = reviewCriteriaOf(before.acceptanceCriteria);
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    const at = new Date().toISOString();
    await backend.setMetadata(id, META_REVIEW_REJECTION, JSON.stringify({ criteria, reason: trimmed, by, at }));
    const stored = (await backend.show(id)).metadata?.[META_REVIEW_REJECTION];
    let readBack: { reason?: unknown; by?: unknown; at?: unknown } = {};
    try {
      readBack = JSON.parse(String(stored));
    } catch {
      // falls through to the mismatch check below
    }
    if (readBack.reason !== trimmed || typeof readBack.by !== 'string' || typeof readBack.at !== 'string') {
      throw new BackendError('bad-output', `${id} has no ${META_REVIEW_REJECTION} read back after Reject`);
    }
    await recordHumanNote(backend, id, SEND_BACK_HEADING, trimmed, 'reason');
    await this.stamp(id, 'reject', prompted);
    this.deps.refresh();
    const shown = await this.deps.launcher.showSession(id, { prompt: reviewRejectedPrompt(id, trimmed) });
    return shown.shown ? { rejected: true, shown: true } : { rejected: true, shown: false, message: shown.message };
  }

  /**
   * Accept and defer… (the decision screen, bw-jmqz.5): the human marks one or more of the bead's
   * [review] or recorded criteria Not right rather than waiving them. One follow-up bead (`followUp.ts`) is
   * created under the same epic, covering all of them; `review_approval` then lists the criteria marked
   * Looks right (bw-rabb) plus `deferred`, mapping each deferred criterion number to the new bead's id.
   * A [review] criterion that is neither is asked about as at Merge. Queuing for merge then follows the same
   * add-before-remove, read-back-or-throw shape as `merge`. A reason is required; a bead with no matching
   * criterion to defer is refused before anything is written.
   */
  async acceptAndDefer(id: string, deferredCriteria: readonly number[], reason: string, marks: CriterionMarks = {}): Promise<AcceptAndDeferResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const trimmed = reason.trim();
    if (trimmed === '') {
      return { queued: false, reason: 'reason-required', message: 'Accept and defer needs a reason' };
    }
    const before = await backend.show(id);
    if (!(before.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
      return { queued: false, reason: 'not-ready', message: `${id} is not ready to merge, so nothing was deferred` };
    }
    const review = reviewCriteriaOf(before.acceptanceCriteria);
    const recorded = (this.deps.recordingWatch?.chapters(before) ?? []).map((c) => c.criterion);
    const deferred = [...new Set(deferredCriteria)].filter((n) => review.includes(n) || recorded.includes(n));
    if (deferred.length === 0) {
      return { queued: false, reason: 'no-criteria', message: `${id} has no criteria marked Not right to defer` };
    }
    // Accept and defer queues the merge too (bw-czcn.7), so it is held and asked about the same way; before the follow-up exists.
    const gate = await this.mergeGate(before, LABEL_NEEDS_MERGE, marks, deferred);
    if ('queued' in gate) {
      return gate;
    }
    await this.recordMergeAnyway(id, gate.unwatched);
    const criteriaText = criteriaOf(before.acceptanceCriteria);
    const epic = before.parent ? await backend.show(before.parent).catch(() => undefined) : undefined;
    const follow = await createFollowUp(backend, {
      beadId: id,
      epicId: before.parent,
      priority: before.priority,
      customerValue: customerValueFor(before, epic),
      reason: trimmed,
      criteria: deferred.map((n) => ({ n, text: criteriaText[n - 1] ?? '' })),
    });
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    const at = new Date().toISOString();
    const deferredMap: Record<string, string> = {};
    for (const n of deferred) {
      deferredMap[String(n)] = follow.id;
    }
    await backend.setMetadata(id, META_REVIEW_APPROVAL, JSON.stringify({ criteria: [], ...gate.approval, by, at, deferred: deferredMap }));
    const storedApproval = (await backend.show(id)).metadata?.[META_REVIEW_APPROVAL];
    if (unapprovedReviewCriteria(review, storedApproval).length > 0) {
      throw new BackendError(
        'bad-output',
        `${id} has no ${META_REVIEW_APPROVAL} covering its [review] criteria when read back after Accept and defer, so it was not queued`,
      );
    }
    await transition(backend, id, { from: LABEL_NEEDS_MERGE, to: LABEL_MERGING });
    this.deps.refresh();
    const after = (await backend.show(id)).labels ?? [];
    if (!after.includes(LABEL_MERGING) || after.includes(LABEL_NEEDS_MERGE)) {
      throw new BackendError('bad-output', `${id} is not queued for merge when read back after Accept and defer`);
    }
    await this.stamp(id, 'accept-and-defer', prompted);
    return { queued: true, followUpId: follow.id };
  }

  /** View output: the transcript to read for the bead's session; changes nothing. */
  outputTarget(id: string): Promise<OutputTarget> {
    return this.deps.launcher.outputTarget(id);
  }

  /**
   * Verify now (bw-rzuv.3; on every open bead since bw-eptd.11): re-reads the bead and does what `verifyNowDecision`
   * (verifyNow.ts) says, never nothing. `recheck`: a bead waiting on you or ready to merge (bw-eptd.7) is re-checked as it
   * stands, fresh handoff or not, with no session (`deps.recheck`), and the result is put in words from the re-read
   * (`recheckOutcome`). `verify`: the guarded session-end path (`deps.verify`) for a bead owed a verify (`verifyOwed`,
   * bw-bzdf) or one the reconciler found ended without a handoff. `working`: a live session mid-work is left alone
   * (nothing typed, focused or restarted). `resume`: a session with nothing to re-check is brought forward with a first
   * prompt saying why; no label changes, only the `verify-now` event. `none`: the reason, nothing launched.
   */
  async verifyNow(id: string): Promise<VerifyNowResult> {
    const prompted = this.promptedNow(id);
    const before = await this.deps.backend.show(id);
    const d = verifyNowDecision(before, (this.deps.verifyFacts ?? ((i) => this.deps.model()?.items.find((x) => x.id === i)))(id));
    switch (d.kind) {
      case 'working':
        return { verified: false, reason: 'session-working', message: d.reason };
      case 'none':
        return { verified: false, reason: 'nothing-to-verify', message: d.reason };
      case 'recheck': {
        // Without a re-check wired, such a bead is verified through `verify` instead (`recheck`'s own contract).
        const run: (id: string, rerun?: RerunSpec) => Promise<void> = this.deps.recheck ?? this.deps.verify;
        // bw-xbtm: after a failed verify the user chooses what runs again, before anything starts.
        let spec: RerunSpec | undefined;
        const { planRerun, ui } = this.deps;
        const prior = priorFailureOf(before.metadata?.[META_VERIFY]);
        const plan = prior && planRerun && ui.chooseRerun ? await planRerun(id) : undefined;
        if (prior && plan) {
          const choice = await ui.chooseRerun!(id, plan);
          if (!choice) {
            return { verified: false, reason: 'cancelled', message: 'Verify now cancelled' };
          }
          spec = rerunSpec(plan, prior, choice);
        }
        await this.stamp(id, 'verify-now', prompted);
        try {
          await (spec ? run(id, spec) : run(id));
        } finally {
          this.deps.refresh();
        }
        return { verified: true, message: recheckOutcome(await this.deps.backend.show(id)) };
      }
      case 'resume': {
        const shown = await this.deps.launcher.showSession(id, { prompt: d.prompt });
        if (!shown.shown) {
          return { verified: false, reason: 'nothing-to-verify', message: `${id} has nothing new to verify, and its session could not be brought forward: ${shown.message}` };
        }
        await this.stamp(id, 'verify-now', prompted);
        this.deps.refresh();
        return { verified: false, reason: 'session-resumed', message: d.reason };
      }
      case 'verify':
        break;
    }
    await this.stamp(id, 'verify-now', prompted);
    try {
      await this.deps.verify(id);
    } finally {
      this.deps.refresh();
    }
    return { verified: true };
  }

  /**
   * Explain the cost (bw-uzkw.4): one `/explain-cost` investigation session on the bead, through the launcher. Refused
   * while the bead's session is already shown somewhere (here) or live (the launcher): a second process on it.
   * Writes nothing: the investigation writes `cost_explanation` itself, and the panels re-read on the store's change event.
   */
  async explainCost(id: string): Promise<ExplainCostResult> {
    if (this.deps.model()?.items.find((i) => i.id === id)?.sessionShown) {
      return { launched: false, reason: 'session-shown', message: `${id}'s session is already open in a terminal or a VS Code Claude window` };
    }
    if (!this.deps.launcher.explainCost) {
      throw new Error('Explain the cost is not available: no launcher offers it');
    }
    return this.deps.launcher.explainCost(id);
  }

  /**
   * Set aside… (bw-rdcs.9, replaces Hand Back-to-queue): the human must choose. `later` defers the bead (`bd defer`, to a
   * date or indefinitely); `never` closes it as won't do with the human's reason. Either way the dispatch labels go, and the
   * bead is never left `open`, so nothing returns to the queue to be slung again. The bead's branch and worktree are NOT
   * deleted (they may hold unmerged work); a note on the bead says where they are. Reads the bead back and throws on a mismatch.
   */
  async setAside(id: string, onConfirmed?: () => boolean): Promise<SetAsideResult> {
    const { backend, ui } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    const labels = (before.labels ?? []).filter(isDispatchLabel);
    if (labels.length === 0) {
      return { setAside: false, reason: 'not-held', message: `${id} is not waiting on the user or held, so there is nothing to set aside` };
    }
    // A retrying bead whose session is gone and wrote no handoff is offered to the human, so it is theirs to set aside (bw-rzuv.3).
    const ended = this.deps.model()?.items.find((i) => i.id === id)?.endedNoHandoff === true;
    if (labels.some((l) => SYSTEM_OWNED.includes(l) && !(ended && l === LABEL_RETRYING))) {
      return { setAside: false, reason: 'system-owned', message: `${id} is still with the system; set it aside once it waits on the user` };
    }
    // bw-cymg: a stopped session (idle, no handoff) is the user's to set aside, whether or not its process is still up.
    const shown = this.deps.model()?.items.find((i) => i.id === id);
    if (labels.includes(LABEL_RUNNING) && shown?.state === 'in-session' && !shown.sessionStopped) {
      return { setAside: false, reason: 'session-live', message: `${id} has a live session; stop it (Stop) or wait for it to end first` };
    }
    const choice = await ui.chooseSetAside(id);
    if (choice === undefined) {
      return { setAside: false, reason: 'cancelled', message: 'Set aside cancelled' };
    }
    const never = choice.kind === 'never';
    const why = choice.kind === 'never' ? choice.reason.trim() : '';
    if (never && why === '') {
      return { setAside: false, reason: 'reason-required', message: 'Never wanted needs a reason: it becomes the close reason' };
    }
    // The choice is made and valid: the caller's pending mark starts here, never while the prompt is open (bw-gyke.10).
    if (onConfirmed && !onConfirmed()) {
      return { setAside: false, reason: 'cancelled', message: `${id} already has an action in progress` };
    }

    const meta = before.metadata ?? {};
    const branch = typeof meta.git_branch === 'string' ? meta.git_branch : undefined;
    const worktree = typeof meta.git_worktree_path === 'string' ? meta.git_worktree_path : undefined;
    const where = [branch && `branch ${branch}`, worktree && `worktree ${worktree}`].filter(Boolean).join(' and ');
    const kept =
      where === ''
        ? ''
        : ` The ${where} are kept${never ? ', unmerged: nothing was deleted, so delete them by hand if the work is not wanted' : ' for when the bead is started again'}.`;
    const until = choice.kind === 'later' && choice.until ? ` until ${choice.until}` : '';
    const note = (never ? `Set aside by the user: never wanted (won't do). Reason: ${why}.` : `Set aside by the user: later${until}.`) + kept;

    if (choice.kind === 'never') {
      await backend.close(id, `Won't do: ${why}`);
    } else {
      await backend.defer(id, choice.until);
    }
    // Gas City's abandon sequence (bw-hs8.13): best effort, and after U's own write, which is what matters here.
    await this.deps.cityAbandon?.(id).catch(() => undefined);
    await dropDispatchLabels(backend, id, labels);
    for (const key of [META_FAILURE_REASON, META_SESSION_ID, META_WAITING_REASON]) {
      if (meta[key] !== undefined) {
        await backend.unsetMetadata(id, key);
      }
    }
    await backend.appendNotes(id, note);
    // bw-eptd.2: the session stayed alive, out of sight, after its handoff; setting the bead aside is its end.
    await this.deps.closeSession?.(id).catch(() => undefined);
    this.deps.refresh();

    const after = await backend.show(id);
    const problems = [
      (after.labels ?? []).some(isDispatchLabel) ? 'a dispatch-* label' : '',
      after.status !== (never ? 'closed' : 'deferred') ? `status ${after.status}` : '',
      !after.notes?.includes(note) ? 'the note' : '',
    ].filter(Boolean);
    if (problems.length > 0) {
      throw new BackendError('bad-output', `${id} still has ${problems.join(' and ')} when read back after setting it aside`);
    }
    await this.stamp(id, 'set-aside', prompted);
    return { setAside: true, kind: choice.kind };
  }

  /**
   * Hold (bw-eptd.5): pause Beadweaver's own machinery (the reconciler, verify, the merge queue, the wait queue,
   * the stall monitor) on `id` without touching its `dispatch-*` label or a live session -- it keeps running,
   * simply unobserved. Add-then-remove is not at stake here (hold is a second, independent label, not a swap),
   * but the write is still read back: a mismatch throws rather than reporting success silently.
   */
  async hold(id: string): Promise<HoldResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    if (before.status === 'closed') {
      return { held: false, reason: 'closed', message: `${id} is closed; Hold only applies to an open bead` };
    }
    if (isHeld(before)) {
      return { held: false, reason: 'already-held', message: `${id} is already held` };
    }
    await backend.addLabel(id, LABEL_HOLD);
    await backend.setMetadata(id, META_HOLD_AT, new Date().toISOString());
    this.deps.refresh();
    const after = await backend.show(id);
    if (!isHeld(after) || typeof after.metadata?.[META_HOLD_AT] !== 'string') {
      throw new BackendError('bad-output', `${id} does not carry ${LABEL_HOLD}/${META_HOLD_AT} when read back after Hold`);
    }
    await this.stamp(id, 'hold', prompted);
    return { held: true };
  }

  /**
   * Release hold (bw-eptd.5): removes the overlay, then re-derives the next step from facts (`reconcile.ts`'s
   * `releaseHold`) -- a fresh handoff since `hold_at` runs verify now, same as the reconciler would find on its
   * own; a live session or neither is left exactly as it is, for the dispatcher's own machinery to pick back up.
   */
  async releaseHold(id: string): Promise<ReleaseHoldResult> {
    const { backend } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    if (!isHeld(before)) {
      return { released: false, reason: 'not-held', message: `${id} is not held` };
    }
    const meta = before.metadata ?? {};
    const holdAt = typeof meta[META_HOLD_AT] === 'string' ? meta[META_HOLD_AT] : new Date(0).toISOString();
    const handoffAt = typeof meta[META_HANDOFF_AT] === 'string' ? meta[META_HANDOFF_AT] : undefined;
    const item = this.deps.model()?.items.find((i) => i.id === id);
    const live = item !== undefined && sessionPresenceOf(item) === 'live';
    const action = rederiveReleaseHold({ live, handoffAt, holdAt });
    await backend.removeLabel(id, LABEL_HOLD);
    await backend.unsetMetadata(id, META_HOLD_AT);
    this.deps.refresh();
    const after = await backend.show(id);
    if (isHeld(after)) {
      throw new BackendError('bad-output', `${id} still carries ${LABEL_HOLD} when read back after Release hold`);
    }
    if (action.kind === 'verify') {
      try {
        await this.deps.verify(id);
      } finally {
        this.deps.refresh();
      }
    }
    await this.stamp(id, 'release-hold', prompted);
    return { released: true, verifying: action.kind === 'verify' };
  }

  /**
   * Resolve Label Conflict… (bw-yzwf.5): a bead should carry exactly one `dispatch-*` label; more
   * than one is a bug elsewhere (bw-yyag) surfaced in Needs You's "Label conflict" row. Re-reads
   * first and stops with `already-resolved` if the conflict is already gone (no write, no prompt).
   * Otherwise asks which label to keep and removes every other one; a cancelled pick writes
   * nothing. Reads back and throws if the result is not exactly the kept label.
   */
  async resolveLabelConflict(id: string): Promise<ResolveLabelConflictResult> {
    const { backend, ui } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    const labels = (before.labels ?? []).filter(isDispatchLabel);
    if (labels.length <= 1) {
      return {
        resolved: false,
        reason: 'already-resolved',
        message: `${id} carries ${labels.length} dispatch-* label${labels.length === 1 ? '' : 's'}; the conflict is already resolved`,
      };
    }
    const keep = await ui.pickLabelToKeep?.(id, labels);
    if (keep === undefined) {
      return { resolved: false, reason: 'cancelled', message: 'Resolve label conflict cancelled' };
    }
    await dropDispatchLabels(backend, id, labels.filter((l) => l !== keep));
    this.deps.refresh();
    const after = (await backend.show(id)).labels ?? [];
    const afterDispatch = after.filter(isDispatchLabel);
    if (afterDispatch.length !== 1 || afterDispatch[0] !== keep) {
      throw new BackendError(
        'bad-output',
        `${id} has ${afterDispatch.length} dispatch-* label${afterDispatch.length === 1 ? '' : 's'} when read back after resolving its label conflict, not exactly ${keep}`,
      );
    }
    await this.stamp(id, 'resolve-label-conflict', prompted);
    return { resolved: true };
  }

  /**
   * Confirm Already Merged… (bw-buqh): the manual escape hatch for a bead waiting on a failure
   * whose branch has already landed on `main` but that the merge queue's own auto-recovery could not
   * confidently resolve by itself (zero or several commits matched its squash message, e.g. a rewritten
   * history or a genuine coincidence). Searches the same way that recovery does, asks the human to confirm
   * or, when more than one commit matches, pick which one, then stamps `merged_commit` and closes -- no bd
   * CLI or hand-edited metadata. Refuses outright when no commit matches at all: that is not confidence for
   * a human to override, just a wrong premise.
   */
  async confirmAlreadyMerged(id: string): Promise<ConfirmAlreadyMergedResult> {
    const { backend, ui, mergeRecoveryGit } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    const labels = before.labels ?? [];
    if (!isFailureWait(before)) {
      return { confirmed: false, reason: 'not-eligible', message: `${id} is not waiting on a failure` };
    }
    const subject = `${before.title} (${id})`;
    const matches = (await mergeRecoveryGit?.findCommitsByMessage(subject)) ?? [];
    if (matches.length === 0) {
      return { confirmed: false, reason: 'not-found', message: `No commit on main matches "${subject}"; ${id} may not actually be merged` };
    }
    const chosen = await ui.confirmAlreadyMerged?.(id, matches);
    if (chosen === undefined) {
      return { confirmed: false, reason: 'cancelled', message: 'Confirm already merged cancelled' };
    }
    await backend.setMetadata(id, META_MERGED_COMMIT, chosen);
    await backend.close(id, `Merged to main in ${chosen}; confirmed already merged by the user.`);
    await dropDispatchLabels(
      backend,
      id,
      [waitingLabelOf(before), LABEL_MERGING].filter((l): l is string => l !== undefined && labels.includes(l)),
    );
    // This close bypasses the merge queue's own `finish()`, so nothing has removed the bead's
    // worktree/branch yet (bw-ftbk): mark it for the reconciler's R3 to pick up.
    await markCleanupPending(backend, id, chosen, chosen);
    await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
    this.deps.refresh();
    await this.stamp(id, 'confirm-already-merged', prompted);
    return { confirmed: true, commit: chosen };
  }

  /**
   * Confirm Merged… (bw-jvwf): the human's path to close a `merged-unverified` bead -- the merge
   * watcher found its branch on `main` without `dispatch-needs-merge`, so verify never ran
   * (mergeWatcher.ts). Unlike Confirm Already Merged…, the commit is already known
   * (`META_MERGED_UNVERIFIED`), so there is nothing to search for: only the human's acceptance.
   * Closes citing the commit and who confirmed it, then clears whatever stale `failure_reason`/
   * `verify` metadata and dispatch-* label(s) the bead still carries from before it landed --
   * `merge-gate.js` only ever sees this as a human-run `bd close`, never an agent one, since it
   * keeps denying a dispatched bead's close until verify passes (docs/design/conventions.md#merge-mode).
   */
  async confirmMergedUnverified(id: string): Promise<ConfirmMergedUnverifiedResult> {
    const { backend, ui } = this.deps;
    const prompted = this.promptedNow(id);
    const before = await backend.show(id);
    const commit = before.metadata?.[META_MERGED_UNVERIFIED];
    if (typeof commit !== 'string' || commit === '') {
      return { confirmed: false, reason: 'not-eligible', message: `${id} carries no ${META_MERGED_UNVERIFIED} metadata` };
    }
    const accepted = (await ui.confirmMergedUnverified?.(id, commit)) ?? false;
    if (!accepted) {
      return { confirmed: false, reason: 'cancelled', message: 'Confirm merged cancelled' };
    }
    const by = this.deps.reviewer?.() ?? os.userInfo().username;
    await backend.close(id, `Merged to main in ${commit}; accepted unverified by ${by}.`);
    await dropDispatchLabels(backend, id, before.labels ?? []);
    const meta = before.metadata ?? {};
    for (const key of [META_FAILURE_REASON, META_VERIFY]) {
      if (meta[key] !== undefined) {
        await backend.unsetMetadata(id, key);
      }
    }
    // This close bypasses the merge queue's own `finish()`, so nothing has removed the bead's
    // worktree/branch yet (bw-ftbk): mark it for the reconciler's R3 to pick up.
    await markCleanupPending(backend, id, commit, typeof meta[META_MERGED_COMMIT] === 'string' ? meta[META_MERGED_COMMIT] : undefined);
    await this.deps.events?.record(id, { kind: 'state', to: 'merged' });
    this.deps.refresh();
    await this.stamp(id, 'confirm-merged-unverified', prompted);
    return { confirmed: true, commit };
  }

  /**
   * Epic order is the epics' bd priority (docs/design/dispatch-views.md Q11), so moving an epic is a
   * priority write. Refreshes so the queue re-ranks, then reads the epic back and throws if its priority
   * is not the one asked for: a silent no-op must not be reported as a move.
   */
  async setEpicPriority(id: string, priority: number): Promise<SetEpicPriorityResult> {
    const { backend } = this.deps;
    const epic = await backend.show(id);
    if (epic.issueType !== 'epic') {
      return { ok: false, message: `${id} is a ${epic.issueType}, not an epic` };
    }
    await backend.setPriority(id, priority);
    this.deps.refresh();
    const after = await backend.show(id);
    if (after.priority !== priority) {
      throw new BackendError('bad-output', `${id} is P${after.priority} when read back, not the P${priority} asked for`);
    }
    return { ok: true };
  }

  /**
   * A drag drop or Alt+Up/Down (bw-kkqa.1): move an epic among the epics, or a bead among the beads of
   * its epic, to sit below `before` (else above `after`). Writes `stack_rank` only -- the moved item's,
   * between its new neighbours' (`planMove`; unranked neighbours are seeded first) -- never bd priority.
   * Refuses a neighbour that is not a sibling of the moved item (another epic's bead, a bead beside an epic).
   * Refreshes, then reads each written rank back and throws if one is not what was asked for.
   */
  async reorder(id: string, before?: string, after?: string): Promise<SetEpicPriorityResult> {
    const model = this.deps.model();
    if (!model) {
      return { ok: false, message: 'Nothing loaded yet' };
    }
    const epic = model.epics.find((e) => e.id === id);
    let siblings: SeedItem[];
    if (epic) {
      siblings = model.epics.map(epicSeedItem);
    } else {
      const item = model.items.find((i) => i.id === id);
      if (!item || item.epicId === undefined) {
        return { ok: false, message: `${id} is not an epic or a bead of an epic` };
      }
      siblings = seededOrder(model.items.filter((i) => i.epicId === item.epicId && i.issueType !== 'epic').map(beadSeedItem));
    }
    // The list as displayed: an unranked sibling sits at its priority-then-score spot, so a move first stores those
    // places (`seedWrites`) and then moves the one item among the now-ranked siblings (bw-kkqa.2).
    const seeds = seedWrites(siblings);
    const seeded = new Map(seeds.map((w) => [w.id, w.rank]));
    const plan = planMove(
      siblings.map((s): Slot => ({ id: s.id, rank: s.rank ?? seeded.get(s.id) })),
      id,
      before,
      after,
    );
    if (!plan.ok) {
      return { ok: false, message: plan.message };
    }
    const writes = plan.writes.length === 0 ? [] : [...seeds.filter((w) => w.id !== id && !plan.writes.some((p) => p.id === w.id)), ...plan.writes];
    const { backend } = this.deps;
    for (const w of writes) {
      await backend.setMetadata(w.id, META_STACK_RANK, w.rank);
    }
    if (writes.length > 0) {
      this.deps.refresh();
    }
    for (const w of writes) {
      const read = stackRankOf((await backend.show(w.id)).metadata?.[META_STACK_RANK]);
      if (read !== w.rank) {
        throw new BackendError('bad-output', `${w.id} has stack rank ${read ?? '(none)'} when read back, not the ${w.rank} asked for`);
      }
    }
    return { ok: true };
  }

  /**
   * Sort by score (bw-kkqa.2): rewrite the stack rank of exactly one scope -- the open epics (`epicId` absent), or the
   * open beads of one epic -- into priority-then-score order, on the human's ask only. Reads each rank back.
   */
  async sortByScore(epicId?: string): Promise<SortByScoreResult> {
    const model = this.deps.model();
    if (!model) {
      return { ok: false, message: 'Nothing loaded yet' };
    }
    let scope: SeedItem[];
    if (epicId === undefined) {
      scope = model.epics.map(epicSeedItem);
    } else if (model.epics.some((e) => e.id === epicId)) {
      scope = model.items.filter((i) => i.epicId === epicId && i.issueType !== 'epic').map(beadSeedItem);
    } else {
      return { ok: false, message: `${epicId} is not an open epic` };
    }
    const writes = sortWrites(scope);
    const { backend } = this.deps;
    for (const w of writes) {
      await backend.setMetadata(w.id, META_STACK_RANK, w.rank);
    }
    if (writes.length > 0) {
      this.deps.refresh();
    }
    for (const w of writes) {
      const read = stackRankOf((await backend.show(w.id)).metadata?.[META_STACK_RANK]);
      if (read !== w.rank) {
        throw new BackendError('bad-output', `${w.id} has stack rank ${read ?? '(none)'} when read back, not the ${w.rank} asked for`);
      }
    }
    return { ok: true, sorted: writes.map((w) => w.id) };
  }

  /** Undo this session's picker moves: write every epic whose priority no longer matches its baseline back to it. */
  async resetEpicOrder(): Promise<{ ok: true; changed: string[] } | { ok: false; message: string }> {
    const epics = this.deps.model()?.epics;
    if (!epics) {
      return { ok: false, message: 'No epics loaded yet' };
    }
    const baseline = this.deps.epicBaseline();
    const toFix = epics.filter((e) => baseline.has(e.id) && baseline.get(e.id) !== e.priority);
    for (const e of toFix) {
      const r = await this.setEpicPriority(e.id, baseline.get(e.id)!);
      if (!r.ok) {
        return { ok: false, message: r.message };
      }
    }
    return { ok: true, changed: toFix.map((e) => e.id) };
  }
}
