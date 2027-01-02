/**
 * The dispatch display model (docs/design/dispatch-views.md §4, §9, §10): one pure function from a
 * snapshot of the bead store and live sessions to everything the cockpit surfaces render. No I/O
 * and no clock (`now` is in the snapshot), and the output order depends only on the input's
 * content, so it is unit-tested without VS Code. Each item carries a WSJF `score` (bw-1wr.14, §4.8) for seeding the stack rank; it orders no view: ranking uses
 * stack rank, effective priority, unblock count, age and id.
 */

import { BackendChoice, beadBackend } from '../../backend/backendSelection';
import { Issue } from '../../backend/types';
import { usesSlot } from '../slots';
import { deriveWaitReason, waitReasonContext } from '../waitReason';
import { CapacityReading, CapacityUnavailable } from '../capacity';
import { BillingMismatch, BillingMode, billingMismatch as billingMismatchOf } from '../billingMode';
import { ApiBudgetView, ApiCostPrefs, DEFAULT_API_COST, apiSpendThisMonth, buildApiBudget, latestBillingMode } from '../apiBudget';
import { CapacityReserve, DEFAULT_CAPACITY_RESERVE } from '../capacityOutlook';
import { beadRunsOf } from '../capacityCost';
import { CapacityStatement, buildCapacityStatement } from '../capacityStatement';
import { CityJoinRow, DEFAULT_CITY_SKEW_STALE_MS, joinCityFacts } from '../cityJoin';
import { checkEligibility, poolOccupancy, poolUsage } from '../eligibility';
import { verifyOwed } from '../reconcile';
import { verifyNowDecision, verifyNowHint } from '../verifyNow';
import { ActivityAction, SessionActivity } from '../sessionActivity';
import { RunawayAlert } from '../stall';
import { StoredEvent } from '../events';
import { timelineOf, TimelineEntryKind } from './timeline';
import { landedBeads, LandedBead } from './landed';
import { judgmentStale, whyBarOf, WhyBar, WhyTerm } from './whyBar';
import { stateToken } from './stateColours';
import {
  decodeSling,
  isDispatchLabel,
  isAnswerReason,
  isHeld,
  LABEL_CLEANUP_PENDING,
  LABEL_MERGING,
  LABEL_NEEDS_MERGE,
  LABEL_PARKED,
  LABEL_PR_OPEN,
  LABEL_QUEUED,
  LABEL_RETRYING,
  LABEL_REVIEW,
  LABEL_RUNNING,
  LABEL_VERIFYING,
  LABEL_WAITING,
  LEGACY_LABEL_HUMAN,
  LEGACY_LABEL_SUBMITTED,
  META_DISPATCH_SESSION,
  isSessionless,
  META_BILLING_MODE,
  META_DISPATCH_STARTED_AT,
  poolFromWaitReason,
  poolHolderFromWaitReason,
  readJudgment,
  META_JUDGED_CHILDREN,
  META_HANDOFF_AT,
  META_MERGE_FIX_COUNT,
  META_CLEANUP_TERMINAL,
  META_MERGED_COMMIT,
  META_MERGED_UNVERIFIED,
  META_PR_URL,
  META_PUSH_PENDING,
  META_RETRY_COUNT,
  META_SESSION_LOG,
  META_SESSION_ID,
  META_SLING,
  META_STACK_RANK,
  META_VERIFY,
  WaitingReason,
  waitingReasonOf,
} from '../conventions';
import { humanAfterDecisionOf, recordedDecisionsOf } from '../../gates/mergeDecision';
import { afterMergeCriteriaOf, criteriaOf, verifyLogPathOf } from '../verify';
import { measuredSizeOf } from '../estimate';
import { compareStackRank, stackRankOf } from './stackRank';
import { ageTie, seededOrder } from './stackRankSeed';
import { computeFixPreview, computeGraph } from './graph';

export type RankMode = 'epic' | 'priority';

export interface DispatchPrefs {
  rankMode: RankMode;
  /** Concurrent-session cap; slots in use are the `dispatch-running` labels (§4.2). */
  cap: number;
  /** Labels that hold an open bead back until a human clears them (§4.4). */
  gateLabels: readonly string[];
  /** A hatched held bead untouched this many days is stale (§4.1). */
  staleAfterDays: number;
  /** A `dispatch-queued` bead waiting longer than this joins Needs you (bw-hjrn.3, `beadweaver.dispatch.waitAlertMinutes`). Optional so every existing `DispatchPrefs` literal still compiles; `DEFAULT_WAIT_ALERT_MINUTES` applies when unset. */
  waitAlertMinutes?: number;
  /** `beadweaver.lite.verifyRetries` (the `m` in a Retry card's "n/m", bw-vczt.12): the budget `retryFailedVerify` checks against. Optional so every existing `DispatchPrefs` literal still compiles; `DEFAULT_RETRY_BUDGET` applies when unset. */
  retryBudget?: number;
  /** `beadweaver.lite.mergeFixRetries` (the `m` in "fixing: conflict with main (n of m)", bw-xncg.5). Optional so every existing `DispatchPrefs` literal still compiles; `DEFAULT_MERGE_FIX_BUDGET` applies when unset. */
  mergeFixBudget?: number;
  /** `beadweaver.lite.verifyCommands`: what verify's rerun step runs, named in "Verifying · running npm test" (bw-xncg.5). Unset or empty: "running the checks". */
  verifyCommands?: readonly string[];
  /**
   * `beadweaver.pools` (bw-hjrn.4, rule 4): resource pool name -> max concurrent beads, including the
   * implicit `sessions` entry (`preferences.ts`'s `readPools`). Optional so every existing `DispatchPrefs`
   * literal still compiles; no pools chip beyond Sessions when unset.
   */
  pools?: Readonly<Record<string, number>>;
  /**
   * `beadweaver.dispatch.citySkewStaleMs` (bw-hs8.4, gas-city-bridge.md section 5 item 3): a
   * skew between the `U` and `C` store reads at or under this is tolerated and never reported;
   * past it, the older store's read is flagged stale on every joined row. Optional so every
   * existing `DispatchPrefs` literal still compiles; `DEFAULT_CITY_SKEW_STALE_MS` applies when unset.
   */
  citySkewStaleMs?: number;
  /**
   * `beadweaver.capacity.windowReservePercent` / `weekReservePercent` (bw-hjrn.7), carried onto the model for the
   * low-fuel warning and the meters' reserve zone (bw-hjrn.9) only: nothing in eligibility or the launcher reads it.
   * Optional so every existing `DispatchPrefs` literal still compiles; `DEFAULT_CAPACITY_RESERVE` applies when unset.
   */
  capacityReserve?: CapacityReserve;
  /** `beadweaver.ranking.weights` (bw-1wr.14): the WSJF score's weights. Optional so every existing `DispatchPrefs` literal still compiles; `DEFAULT_RANK_WEIGHTS` applies when unset. */
  rankWeights?: RankWeights;
  /** `beadweaver.cost.*` (bw-stxq.8): price multiplier and the optional API monthly budget. Optional so every existing literal compiles; defaults apply when unset. */
  apiCost?: ApiCostPrefs;
  /** `beadweaver.capacity.planMonthlyPrice` (bw-stxq.3); absent when unset. */
  planMonthlyPrice?: number;
}

/** The five weights of the WSJF score (bw-1wr.13, docs/design/dispatch-views.md §4.8), one per cost-of-delay term. */
export interface RankWeights {
  value: number;
  flywheel: number;
  unblocks: number;
  inflight: number;
  age: number;
}

export type RankPresetName = 'value-first' | 'equal' | 'unblock-first';

/** `beadweaver.ranking.weights` presets; `inflight` (up to 5) always outweighs `age` (up to 2.5). */
export const RANK_WEIGHT_PRESETS: Readonly<Record<RankPresetName, RankWeights>> = {
  'value-first': { value: 2, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 },
  equal: { value: 1, flywheel: 1, unblocks: 1, inflight: 1, age: 0.5 },
  'unblock-first': { value: 1, flywheel: 1, unblocks: 2, inflight: 1, age: 0.5 },
};

export const DEFAULT_RANK_WEIGHTS: RankWeights = RANK_WEIGHT_PRESETS['value-first'];

/** What the score is computed from: the judged terms (undefined = unjudged, counts as 3) and the measured ones. */
export interface ScoreInputs {
  value: number | undefined;
  flywheel: number | undefined;
  /** 1-5, already resolved: the human's, else the measured default. */
  size: number;
  unblocks: number;
  /** The bead's epic has a child running or ready to merge. */
  inflight: boolean;
  ageDays: number | undefined;
}

/** A bead's WSJF score and what it was made of, exposed on every item for seeding the stack rank. */
export interface Score {
  score: number;
  /** Each term's weighted contribution before the division by size (bw-1wr.15): the why-bar's segments. */
  terms: Record<WhyTerm, number>;
  /** `rank_value` or `rank_flywheel` was unset (neither own nor inherited), so a 3 stood in. */
  unjudged: boolean;
  size: number;
  /** The value term as scored: `rank_value`, or 3 when unset (bw-1wr.17: the ledger sizes its blocks by it). */
  value: number;
}

export const UNJUDGED_VALUE = 3;
const INFLIGHT_TERM = 5;
const AGE_DAYS_PER_POINT = 7;
const AGE_TERM_CAP = 5;

/** score = (w_v*value + w_f*flywheel + w_u*log2(1+unblocks) + w_e*inflight + w_a*age) / size (decision "The WSJF score", bw-1wr.13). */
export function wsjfScore(i: ScoreInputs, w: RankWeights = DEFAULT_RANK_WEIGHTS): Score {
  const value = i.value ?? UNJUDGED_VALUE;
  const flywheel = i.flywheel ?? UNJUDGED_VALUE;
  const age = Math.min(AGE_TERM_CAP, (i.ageDays ?? 0) / AGE_DAYS_PER_POINT);
  const terms: Record<WhyTerm, number> = {
    value: w.value * value,
    flywheel: w.flywheel * flywheel,
    unblocks: w.unblocks * Math.log2(1 + i.unblocks),
    inflight: w.inflight * (i.inflight ? INFLIGHT_TERM : 0),
    age: w.age * age,
  };
  const delay = terms.value + terms.flywheel + terms.unblocks + terms.inflight + terms.age;
  return { score: delay / i.size, terms, unjudged: i.value === undefined || i.flywheel === undefined, size: i.size, value };
}

/** The ledger's pools chip (bw-hjrn.4): one entry per `beadweaver.pools` name other than the implicit `sessions` one (already shown via `Ledger.cap`/`slotsUsed`). */
export interface PoolCount {
  name: string;
  size: number;
  used: number;
}

/** `beadweaver.dispatch.waitAlertMinutes`'s own default (package.json); kept here too since `DispatchPrefs.waitAlertMinutes` is optional. */
export const DEFAULT_WAIT_ALERT_MINUTES = 120;

/** `beadweaver.lite.verifyRetries`'s own default (`preferences.ts`'s `DEFAULT_VERIFY_RETRIES`); kept here too since `DispatchPrefs.retryBudget` is optional. */
export const DEFAULT_RETRY_BUDGET = 1;

/** `beadweaver.lite.mergeFixRetries`'s own default (`preferences.ts`'s `DEFAULT_MERGE_FIX_RETRIES`); kept here too since `DispatchPrefs.mergeFixBudget` is optional. */
export const DEFAULT_MERGE_FIX_BUDGET = 2;

export interface DispatchSnapshot {
  /** Every bead including closed ones (`bd list --all`): closed beads feed the epics' done counts. */
  issues: readonly Issue[];
  /**
   * Closed beads `issues` leaves out (bw-mmqk): the fresh-snapshot read serves `issues` as the open beads only, and hands
   * the closed ones over here for the landed model alone -- nothing else in the derivation reads them. Absent: none.
   */
  closed?: readonly Issue[];
  /** Ids with a live `bead ‹id›` terminal. */
  liveSessions: ReadonlySet<string>;
  /**
   * Ids of beads waiting on the user whose recorded dispatcher session never wrote a transcript (bw-jrmm, sessionStarted.ts):
   * nothing to resume, so Relaunch is offered for them. Absent means none.
   */
  neverStarted?: ReadonlySet<string>;
  /** Ids whose live session is mid-turn (Claude Code's `busy`); a subset of what is live. Absent means unknown, so none. */
  workingSessions?: ReadonlySet<string>;
  /**
   * Ids whose live session reports it is waiting on the human (Claude Code's `waiting`, bw-eptd.2): an in-session
   * bead among these joins Needs You as `session-waiting`, and its notification offers Show session. Absent means none.
   */
  waitingSessions?: ReadonlySet<string>;
  /**
   * Ids whose live session has read `idle` for the whole grace period (bw-dxyw, `IDLE_GRACE_MS`). An in-session bead among
   * these with no handoff since its last start/send joins Needs You as `session-stopped`. Absent means none.
   */
  stoppedSessions?: ReadonlySet<string>;
  /**
   * Beads whose live session has written no status file a minute after its launch (bw-jaqs, `StartupWatch`), by id, with
   * the launch time (ms since epoch). Such a bead joins Needs You as `session-startup`. Absent means none.
   */
  stuckStarts?: ReadonlyMap<string, number>;
  /** Ids with a registered `bead ‹id›` terminal that has not ended (bw-zfkb.5): Attach is offered only to these. Absent means none. */
  terminalSessions?: ReadonlySet<string>;
  /** Ids whose own `dispatch_session` is running in some terminal or VS Code Claude window (bw-mzcx): Connect is disabled for these. Absent means none. */
  sessionShown?: ReadonlySet<string>;
  /** The StallMonitor's answer: `dispatch-running` beads with no worktree change or bead update within the stall window. Absent means none. */
  stalledIds?: ReadonlySet<string>;
  /** The StallMonitor's runaway alerts (bw-jbnb.8): live spend past the limit, or no commit while the transcript grows. Absent means none. */
  runaway?: ReadonlyMap<string, RunawayAlert>;
  /**
   * The reconciler's offers (bw-rzuv.3): `dispatch-running`/`dispatch-retrying` beads that are not live past grace with no fresh handoff,
   * and (bw-hbeg) `dispatch-cleanup-pending` beads whose cleanup it cannot retry on its own (`cleanupRetryable`).
   * Passed in as data so the model stays pure; a stale offer (the bead went live, or moved on) is ignored. Absent means none.
   */
  reconcileOffers?: ReadonlySet<string>;
  /** The latest capacity reading (bw-hjrn.1), independent of any bead's session. Absent means none yet. */
  capacity?: CapacityReading;
  /** The kept capacity readings, oldest first (bw-stxq.3, `CapacityStore.history`): the weekly statement is built from them. Absent means none. */
  capacityReadings?: readonly CapacityReading[];
  /** Why there is no capacity reading, when known (bw-hjrn.15, `CapacityStore.unavailable`). Absent means not known. */
  capacityUnavailable?: CapacityUnavailable;
  /**
   * Backends known unreachable right now (bw-hs8.6): a held bead whose own `dispatch_backend` is one of
   * these shows `runner-offline` instead of whatever its label would otherwise say -- unreachable means the
   * dispatcher cannot tell session-lost from merely offline, so it says neither. `lite` is never in here
   * (docs/decisions.md#backend-choice-is-explicit-a-bead-finishes-on-the-backend-that-launched-it-2026-10-14-bw-nqdy):
   * it runs natively, with no daemon to lose. Absent means none known unreachable.
   */
  unreachableBackends?: ReadonlySet<BackendChoice>;
  /**
   * Gas City beads read this pass (bw-hs8.4, gas-city-bridge.md section 5 items 2-3), each read via
   * `CityStore.status()` (bw-hs8.3): those carrying `bw_origin` are joined onto the matching `U` row as
   * `city` facts. Absent means no city backend is configured for this snapshot, so no row carries `city`.
   */
  city?: {
    issues: readonly Issue[];
    /** Epoch ms when `city.issues` was read; compared against `userReadAt` for per-store staleness. */
    readAt: number;
  };
  /** Epoch ms when `issues` (the `U` store) was read, for the same comparison; defaults to `now` when `city` is set but this is omitted. Ignored when `city` is unset. */
  userReadAt?: number;
  /** Each ready bead's epic-mode queue position when the human last looked (bw-1wr.15); a different position now sets the why-bar's `moved` mark. Absent: nothing has moved. */
  rankSeen?: ReadonlyMap<string, number>;
  /**
   * Ids whose session-end verify is running right now (bw-nagq), straight from `sessionEndChain`'s
   * `InFlightGuard` (`SessionEndChain.inFlightIds`, the same signal the Reconciler already reads via
   * `ReconcileFacts.verifyInFlight`). A session ending fires `SessionRegistry`'s own change event, which
   * triggers a refresh, before the real label swap to `dispatch-verifying` lands on disk; without this, that
   * refresh sees "still dispatch-running, not live" and reads it as `session-lost`, moments before the swap
   * lands and it moves on -- the spurious notification this fixes. Absent means none in flight.
   */
  verifyInFlight?: ReadonlySet<string>;
  /** Admission is holding session starts back (bw-szyr.2): a queued bead with a free slot reads "waiting for headroom". Absent: no. */
  headroomWait?: boolean;
  /**
   * The session activity tail (bw-jzjz.1), keyed by bead id, from `SessionActivityWatcher.snapshot()`:
   * the latest tool call and last-output time read from a live dispatched bead's own transcript.
   * Applied only to `in-session`/`retrying` items (`dispatch.ts`'s `working` field uses the same pair);
   * absent means none read yet.
   */
  sessionActivity?: ReadonlyMap<string, SessionActivity>;
  /**
   * Phase/step events for live beads (bw-ajwn.6, docs/design/progress.md), read from `src/dispatch/store.ts`'s
   * own `comments(id)` call and parsed with `eventsFromComments` -- raw per-id event lists, not the timeline
   * itself, so `derive()` stays the one place that calls `timelineOf`. Absent (or an id missing from it) means
   * no events were read for that bead this pass, same as an empty list: no `currentPhase`.
   */
  events?: ReadonlyMap<string, StoredEvent[]>;
  /** Live test-run progress by bead id (bw-awcj, scripts/test-progress.js), read fresh each refresh. Absent: none running. */
  testProgress?: ReadonlyMap<string, TestProgress>;
  /** The live run's step for a bead, as "step 2 of 3: npm test" (bw-wrwc, `stepSummary`), read fresh each refresh. Absent: none live. */
  runSteps?: ReadonlyMap<string, string>;
  /** How many of the agent's own runs are going, by bead id (bw-dnek, `agentRunsInProgress`): the card word says "Working · 2 runs in progress". Absent: none. */
  sessionRuns?: ReadonlyMap<string, number>;
  now: number;
}

/** A test run's live progress for one bead (bw-awcj): `total` is absent where the runner cannot know it (mocha --parallel). */
export interface TestProgress {
  done: number;
  failed: number;
  total?: number;
  startedAt: number;
  /** The file of the test that ended last. */
  file?: string;
}

/** How long after dispatch_started_at a dispatch-running bead with no registered session still counts as starting (bw-aakp). */
export const SESSION_START_GRACE_MS = 30_000;

export const STATES = [
  'in-session',
  'session-lost',
  'runner-offline',
  'needs-input',
  'failed',
  'awaiting-merge',
  'review',
  'yours',
  'outside',
  'queued',
  'retrying',
  'verifying',
  'merging',
  'pr-open',
  'cleanup-pending',
  'parked',
  'deferred',
  'waiting',
  'gated',
  'ready',
] as const;
export type DispatchState = (typeof STATES)[number];

/**
 * Every state Hold/Release hold apply to (bw-eptd.5): "any non-closed bead" -- every `DispatchState` but
 * `cleanup-pending`, which (unlike every other state) only ever names a *closed* bead (a merged one whose
 * worktree/branch removal failed); Hold's own backend action already refuses a closed bead, so neither the
 * webview menu (`beadContext.ts`) nor the tree QuickPick (`dispatchTreeModel.ts`) offers it there.
 */
export const HOLDABLE_STATES: readonly DispatchState[] = STATES.filter((s) => s !== 'cleanup-pending');

/**
 * The states a bead can have a dispatched session in, live or recorded (bw-eptd.2): Show session and Hide session are
 * offered in these. A session now stays alive after its handoff, through verify and Ready to merge, until the bead lands.
 */
export const SESSION_STATES: readonly DispatchState[] = ['in-session', 'session-lost', 'retrying', 'verifying', 'needs-input', 'failed', 'awaiting-merge', 'merging', 'yours'];

/** Held: someone or something owns the bead's work. */
const HELD: ReadonlySet<DispatchState> = new Set([
  'in-session', 'session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'review', 'yours', 'outside', 'queued', 'retrying', 'verifying', 'merging', 'pr-open', 'parked',
]);

/**
 * Gas City's own fields the held state comes from on that backend (docs/decisions.md "On Gas City,
 * follow Gas City's model: pull work, read native state" bw-nqdy): never a `dispatch-*` label.
 * `gc.routed_to` names the agent/session a bead is routed to; `gc.work_outcome` is set once Gas
 * City's own run of it ends (`shipped`, `no-op`, `blocked` or `abandoned`); `hold:mayor`/
 * `hold:external` mark a bead Gas City excludes from automatic pickup but still counts as owned
 * (bw-dtsm research).
 */
export const META_GC_ROUTED_TO = 'gc.routed_to';
export const META_GC_WORK_OUTCOME = 'gc.work_outcome';
export const LABEL_HOLD_MAYOR = 'hold:mayor';
export const LABEL_HOLD_EXTERNAL = 'hold:external';

/** The Held flag (bw-hfze.9): Lite's `hold` overlay or Gas City's `hold:mayor`/`hold:external`; never a state of its own. */
export function isOnHold(i: { labels?: readonly string[] }): boolean {
  const labels = i.labels ?? [];
  return isHeld(i) || labels.includes(LABEL_HOLD_MAYOR) || labels.includes(LABEL_HOLD_EXTERNAL);
}
function sessionOf(metadata: Issue['metadata']): string | undefined {
  for (const key of [META_DISPATCH_SESSION, META_SESSION_ID]) {
    const v = String(metadata?.[key] ?? '').trim();
    if (v !== '') {
      return v;
    }
  }
  return undefined;
}

/** The §4.1 "hatched" states: held, but not in a live session. Stale applies to these. */
const HATCHED: ReadonlySet<DispatchState> = new Set(['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours']);

/**
 * `dispatch-waiting` (and its legacy labels) is not here: `heldStateOf` reads it through `waitingReasonOf` first. The two
 * labels bw-eptd.6 retired read as they did until the reconciler migrates them to `dispatch-running`: legacy
 * `dispatch-human` as Yours (also Gas City's held-by-a-human state), legacy `dispatch-submitted` as Verifying, since its
 * fresh handoff is verified as soon as it is migrated.
 */
const LABEL_STATE: Record<string, DispatchState> = {
  [LABEL_VERIFYING]: 'verifying',
  [LABEL_NEEDS_MERGE]: 'awaiting-merge',
  [LEGACY_LABEL_HUMAN]: 'yours',
  [LABEL_QUEUED]: 'queued',
  [LABEL_RETRYING]: 'retrying',
  [LABEL_MERGING]: 'merging',
  [LABEL_PR_OPEN]: 'pr-open',
  [LEGACY_LABEL_SUBMITTED]: 'verifying',
  [LABEL_PARKED]: 'parked',
  // bw-uvke.20: merged to main, bead kept open for its [after-merge] steps (the "Review" state; not the [review] criterion tag).
  [LABEL_REVIEW]: 'review',
};

/** rev-4 §1: how much attention a card needs. */
export type Attention = 'act' | 'glance' | 'ignore';
/** rev-4 §2 ledger row: the legend chip (and graph lane) a state belongs to. */
export type Group = 'you' | 'system' | 'queue' | 'yours' | 'ready' | 'blocked' | 'plan';

/**
 * The five groups every view puts a bead in (bw-hfze.8; words from docs/design/conventions.md "Vocabulary", bw-hfze.1).
 * Backlog is not shown in the active views (Active Beads, Now); Queued is waiting for a free session, not Working;
 * Working is only what is actually moving; Needs the user is what only a person can move; Done is what landed.
 */
export type StateGroup = 'backlog' | 'queued' | 'working' | 'needsYou' | 'done';

export const STATE_GROUP_ORDER: readonly StateGroup[] = ['backlog', 'queued', 'working', 'needsYou', 'done'];

export const STATE_GROUP_WORD: Record<StateGroup, string> = { backlog: 'Backlog', queued: 'Queued', working: 'Working', needsYou: 'Needs the user', done: 'Done' };

/** The six looks of a graph card (`views/cardAnatomy.ts` draws them): each state collapses to one. */
export type CardKind = 'ready' | 'running' | 'decision' | 'blocked' | 'failed' | 'done';

/** The detail inside a group the Active Beads pane orders rows by: Working's Verifying and Merging, Needs the user's Ready to merge. */
export type ActiveBeadsNode = 'queued' | 'working' | 'verifying' | 'needsYou' | 'readyToMerge' | 'merging';

export interface StateRow {
  /** The one group every view puts a bead in this state in, before the overrides of {@link stateGroupOf}. */
  group: StateGroup;
  /** The ledger/strip chip (and graph lane) the state belongs to: a refinement of `group` ({@link STRIP_STATE_GROUP}). */
  strip: Group;
  /** rev-4 §1: how much attention a card needs. */
  attention: Attention;
  /** The Active Beads row detail, where the state has one. */
  node?: ActiveBeadsNode;
  /** The graph card's look. */
  kind: CardKind;
}

/**
 * THE state-to-group table (bw-hfze.8): every `DispatchState` in exactly one group, read by `attentionGroupOf`,
 * `sidebarGroupOf`, `activeNodeOf`, `visibleGroupOf`, `activeBeadsGroupOf` and the graph card's `cardKindOf`. A `Record`
 * over `DispatchState` so a new state fails the build here, not silently. Do not add a per-view state set elsewhere.
 *
 * Judgement calls, documented where made: `outside` (a human already has it by hand, same as `yours`) is Working; `parked`
 * (main is red) is Working, as the bw-hfze.1 table says, and no longer a Failed card; `waiting` and `deferred` and
 * `gated` are Backlog -- a bead waiting on other beads is Queued only once enqueued, which is the `queued` state itself.
 */
export const STATE_TABLE: Record<DispatchState, StateRow> = {
  'in-session': { group: 'working', strip: 'system', attention: 'glance', node: 'working', kind: 'running' },
  'session-lost': { group: 'needsYou', strip: 'you', attention: 'act', node: 'needsYou', kind: 'failed' },
  'runner-offline': { group: 'needsYou', strip: 'you', attention: 'act', node: 'needsYou', kind: 'failed' },
  'needs-input': { group: 'needsYou', strip: 'you', attention: 'act', node: 'needsYou', kind: 'decision' },
  failed: { group: 'needsYou', strip: 'you', attention: 'act', node: 'needsYou', kind: 'failed' },
  'awaiting-merge': { group: 'needsYou', strip: 'you', attention: 'act', node: 'readyToMerge', kind: 'decision' },
  review: { group: 'needsYou', strip: 'you', attention: 'act', node: 'needsYou', kind: 'decision' },
  yours: { group: 'working', strip: 'yours', attention: 'glance', node: 'working', kind: 'running' },
  outside: { group: 'working', strip: 'yours', attention: 'glance', node: 'working', kind: 'blocked' },
  queued: { group: 'queued', strip: 'queue', attention: 'glance', node: 'queued', kind: 'running' },
  retrying: { group: 'working', strip: 'system', attention: 'glance', node: 'working', kind: 'running' },
  verifying: { group: 'working', strip: 'system', attention: 'glance', node: 'verifying', kind: 'running' },
  merging: { group: 'working', strip: 'system', attention: 'glance', node: 'merging', kind: 'running' },
  'pr-open': { group: 'working', strip: 'system', attention: 'glance', node: 'merging', kind: 'running' },
  'cleanup-pending': { group: 'needsYou', strip: 'you', attention: 'act', node: 'needsYou', kind: 'running' },
  parked: { group: 'working', strip: 'system', attention: 'glance', node: 'working', kind: 'running' },
  deferred: { group: 'backlog', strip: 'blocked', attention: 'ignore', kind: 'blocked' },
  waiting: { group: 'backlog', strip: 'blocked', attention: 'ignore', kind: 'blocked' },
  gated: { group: 'backlog', strip: 'plan', attention: 'ignore', kind: 'blocked' },
  ready: { group: 'backlog', strip: 'ready', attention: 'ignore', kind: 'ready' },
};

/** The group each ledger/strip chip belongs to: the chips are a refinement of the five groups, never a second grouping. */
export const STRIP_STATE_GROUP: Record<Group, StateGroup> = {
  you: 'needsYou',
  system: 'working',
  yours: 'working',
  queue: 'queued',
  ready: 'backlog',
  blocked: 'backlog',
  plan: 'backlog',
};

/** The facts, beyond its state, that move a bead out of its table group. All are definite signals; heuristics (stalled, stale, still queued) never do (bw-hbeg). */
export interface GroupFacts {
  state: DispatchState;
  mergedUnverified?: boolean;
  endedNoHandoff?: boolean;
  /** A manual claim whose owning session has no live process (bw-vsnu). */
  sessionDead?: boolean;
  /** A live session waiting on the user (bw-eptd.2), or stopped without a handoff (bw-dxyw). */
  sessionWaiting?: boolean;
  sessionStopped?: boolean;
  /** A live session that has not started its first turn a minute after launch (bw-jaqs), whatever the bead's state. */
  stuckAtStartup?: boolean;
  /** An in-session bead over its spend limit (bw-jbnb.8): money is being spent past a limit the user set. */
  overSpend?: boolean;
  /** A merged bead whose cleanup the reconciler will retry on its own: its work landed, so Done (bw-hbeg). */
  cleanupRetryable?: boolean;
}

/** Whether a fact moves the bead into Needs the user regardless of its state (rev-4 §1; merged-unverified and ended-no-handoff win over any state). */
function movedToNeedsYou(f: GroupFacts): boolean {
  return (
    f.mergedUnverified === true ||
    f.endedNoHandoff === true ||
    f.stuckAtStartup === true ||
    (f.state === 'in-session' && (f.sessionWaiting === true || f.sessionStopped === true || f.overSpend === true)) ||
    (f.state === 'yours' && f.sessionDead === true)
  );
}

/** The one group a bead is in: its state's {@link STATE_TABLE} group, after the definite-signal overrides. */
export function stateGroupOf(f: GroupFacts): StateGroup {
  if (movedToNeedsYou(f)) {
    return 'needsYou';
  }
  if (f.state === 'cleanup-pending' && f.cleanupRetryable === true) {
    return 'done';
  }
  return STATE_TABLE[f.state].group;
}

/** The facts of a built item, for {@link stateGroupOf}. */
function factsOf(i: GroupedItem): GroupFacts {
  return {
    state: i.state,
    mergedUnverified: i.mergedUnverified,
    endedNoHandoff: i.endedNoHandoff,
    sessionDead: i.sessionDead,
    sessionWaiting: i.sessionWaiting,
    sessionStopped: i.sessionStopped,
    stuckAtStartup: i.stuckAtStartupMs !== undefined,
    overSpend: i.runaway?.kind === 'over-spend',
    cleanupRetryable: i.cleanupRetryable,
  };
}

/**
 * The attention and ledger/strip chip of a bead: its state's table row, moved to Needs you by the same overrides
 * {@link stateGroupOf} applies (rev-4 §1; `merged-unverified` and a dead manual claim are Act-now). bw-hbeg: only definite
 * human-only signals move a bead; a stalled or no-commit session, a stale `yours` claim and a queued bead past
 * `waitAlertMinutes` stay in their base group, flagged on the row instead.
 */
function attentionGroupOf(f: GroupFacts): { attention: Attention; group: Group } {
  if (movedToNeedsYou(f)) {
    return { attention: 'act', group: 'you' };
  }
  const row = STATE_TABLE[f.state];
  return { attention: row.attention, group: row.strip };
}

/**
 * The sidebar's group for an item: its ledger/strip chip's group ({@link STRIP_STATE_GROUP}). Reads the item's `group`,
 * already overridden by `attentionGroupOf`, so the moves into Needs the user are folded in and never re-derived here.
 */
export function sidebarGroupOf(i: Pick<DispatchItem, 'state' | 'group'>): StateGroup {
  return STRIP_STATE_GROUP[i.group];
}

/**
 * Whether a dispatcher session is attached to the bead right now (docs/decisions.md's §4.12 table):
 * `live` (a process is running), `ended` (one ran and finished), `none` (never had one), or
 * `unknown` (the backend can't be observed at all, `runner-offline`). Independent of `attention`/
 * `group`: unlike those, this never changes under an override -- a merged-unverified bead's session
 * is exactly as live or ended as its base state already says.
 */
export type SessionPresence = 'live' | 'ended' | 'none' | 'unknown';

export function sessionPresenceOf(i: Pick<DispatchItem, 'state' | 'manualClaim' | 'sessionDead' | 'endedNoHandoff'>): SessionPresence {
  switch (i.state) {
    case 'runner-offline':
      return 'unknown';
    case 'in-session':
    case 'retrying':
      // A dead bead the reconciler offers (no live process, no fresh handoff: a dead retrying bead, bw-rzuv.3, or a
      // stalled in-session one, bw-zsxw) is a definite "ended" (bw-hgxk); otherwise the session is still running or resuming.
      return i.endedNoHandoff ? 'ended' : 'live';
    case 'session-lost':
    case 'needs-input':
    case 'failed':
    case 'awaiting-merge':
      return 'ended';
    case 'verifying':
      // The agent's own session has already exited; this is the refinery's own check running after it (bw-xuxj).
      return 'ended';
    case 'yours':
      // A definite sessionDead signal reads as ended, not none, even though `manualClaim` alone would say none
      // (the dispatcher attaches no terminal to a manual claim at all).
      return i.sessionDead ? 'ended' : i.manualClaim ? 'none' : 'live';
    default:
      return 'none';
  }
}

/**
 * Active Beads' own lifecycle node (docs/decisions.md's "Attention hierarchy" entry, amended by
 * bw-nzzt.1 to supersede bw-fvas's sidebar grouping): the Active Beads pane groups every open bead
 * by what is happening to it, not by session presence. `Queued`, `Working`,
 * `Verifying`, `Needs you`, `Ready to merge`, `Merging` -- `ACTIVE_BEADS_NODE_ORDER` is the pane's
 * own display order. The type is declared with `STATE_TABLE` above.
 */
export const ACTIVE_BEADS_NODE_ORDER: readonly ActiveBeadsNode[] = ['queued', 'working', 'verifying', 'needsYou', 'readyToMerge', 'merging'];

export const ACTIVE_BEADS_NODE_LABEL: Record<ActiveBeadsNode, string> = {
  queued: 'Queued',
  working: 'Working',
  verifying: 'Verifying',
  needsYou: 'Needs the user',
  readyToMerge: 'Ready to merge',
  merging: 'Merging',
};

/** The item fields {@link stateGroupOf} reads. */
type GroupedItem = Pick<DispatchItem, 'state' | 'mergedUnverified' | 'endedNoHandoff' | 'sessionDead'> & Partial<Pick<DispatchItem, 'sessionWaiting' | 'sessionStopped' | 'stuckAtStartupMs' | 'runaway' | 'cleanupRetryable'>>;

/**
 * The item's Active Beads node: its table row's `node` (`STATE_TABLE`), or `needsYou` when a definite signal moved it
 * there (see {@link stateGroupOf}). Past `waitAlertMinutes`, stalled, no commit and stale are heuristics and change
 * nothing (bw-hbeg). Backlog states (`waiting`, `gated`, `deferred`, `ready`) have no node: they are not in the active views.
 */
export function activeNodeOf(i: GroupedItem): ActiveBeadsNode | undefined {
  const facts = factsOf(i);
  if (movedToNeedsYou(facts)) {
    return 'needsYou';
  }
  const group = stateGroupOf(facts);
  return group === 'backlog' || group === 'done' ? undefined : STATE_TABLE[i.state].node;
}

export interface ActiveBeadsGroup {
  node: ActiveBeadsNode;
  ids: string[];
}

/**
 * The Active Beads pane's own grouping (bw-nzzt.1): every item bucketed by `activeNodeOf`, in
 * `ACTIVE_BEADS_NODE_ORDER`, empty nodes omitted. Backlog beads (waiting on other beads, gated, deferred, ready) are in no
 * node (bw-hfze.8). Pure data only -- no labels, icons or tree shape; the UI wiring is bw-nzzt.2.
 */
export function activeBeadsGroupsOf(items: readonly DispatchItem[]): ActiveBeadsGroup[] {
  const byNode = new Map<ActiveBeadsNode, string[]>();
  for (const i of items) {
    const node = activeNodeOf(i);
    if (node === undefined) {
      continue;
    }
    byNode.set(node, [...(byNode.get(node) ?? []), i.id]);
  }
  return ACTIVE_BEADS_NODE_ORDER.filter((n) => (byNode.get(n) ?? []).length > 0).map((n) => ({ node: n, ids: byNode.get(n)! }));
}

/**
 * The groups every active view shows (bw-eptd.7, D4 in docs/decisions.md; Queued split out of Working, bw-hfze.8):
 * **Queued** waits for a free session, **Working** is the system's move (running, retrying, verifying, merging, parked),
 * **Waiting on you** is yours, with a reason (`waitingOnYouReasonOf`), and **Done** is what landed (`model.landed`, closed
 * beads, so never an item). The `dispatch-*` labels underneath are unchanged -- the merge queue and merge gate still key on
 * `dispatch-needs-merge` -- only the presentation groups them.
 */
export type VisibleGroup = 'queued' | 'working' | 'waitingOnYou' | 'done';

export const VISIBLE_GROUP_ORDER: readonly VisibleGroup[] = ['queued', 'working', 'waitingOnYou', 'done'];

export const VISIBLE_GROUP_LABEL: Record<VisibleGroup, string> = { queued: 'Queued', working: 'Working', waitingOnYou: 'Needs the user', done: 'Done' }; // literals: scripts/check-demo-labels.js reads them from source; stateGroups.test.ts pins them to STATE_GROUP_WORD

/**
 * An open item's visible group, read off `stateGroupOf` so every view agrees. Undefined for a bead in the Backlog
 * (ready, waiting on other beads, gated, deferred) or already Done: the views that show these groups leave it out.
 */
export function visibleGroupOf(i: GroupedItem): Exclude<VisibleGroup, 'done'> | undefined {
  switch (stateGroupOf(factsOf(i))) {
    case 'queued':
      return 'queued';
    case 'working':
      return 'working';
    case 'needsYou':
      return 'waitingOnYou';
    default:
      return undefined;
  }
}

/** Why a bead is Waiting on you, as every view says it (bw-eptd.7): its `waiting_reason`, or `ready-to-merge` for `dispatch-needs-merge`. */
export type WaitingOnYouReason = WaitingReason | 'ready-to-merge';

/** The states a Waiting-on-you reason's bead is in (bw-eptd.7): `dispatch-waiting`'s two verb families, and Ready to merge. Each offers the same five verbs. */
export const WAITING_STATES: readonly DispatchState[] = ['needs-input', 'failed', 'awaiting-merge'];

/** The reason a Waiting-on-you item names; undefined for one that waits on you with no `waiting_reason` (a lost or stalled session, a stale claim, …). */
export function waitingOnYouReasonOf(i: Pick<DispatchItem, 'state' | 'waitingReason'>): WaitingOnYouReason | undefined {
  return i.state === 'awaiting-merge' ? 'ready-to-merge' : i.waitingReason;
}

/** The ids in each open visible group, in model order (bw-eptd.7). */
export function visibleGroupsOf(items: readonly DispatchItem[]): Record<Exclude<VisibleGroup, 'done'>, string[]> {
  const out: Record<Exclude<VisibleGroup, 'done'>, string[]> = { queued: [], working: [], waitingOnYou: [] };
  for (const i of items) {
    const g = visibleGroupOf(i);
    if (g !== undefined) {
      out[g].push(i.id);
    }
  }
  return out;
}

/**
 * The Active Beads pane's flat groups (bw-hbeg; Queued split out, bw-hfze.8): `stateGroupOf`, plus a label conflict, which
 * only a person can repair (Needs repair) and which no state carries. `cleanup-pending` splits by who moves next: one the
 * reconciler will retry itself is Done (its work landed), one it cannot (`cleanupRetryable` false) is Needs You. A gate
 * label is Backlog, not Needs You (bw-hfze.8). Undefined for a bead the pane does not show.
 */
export type ActiveBeadsGroupKey = 'queued' | 'working' | 'needsYou' | 'done';

export function activeBeadsGroupOf(i: GroupedItem & Pick<DispatchItem, 'labelConflict' | 'cleanupRetryable'>): ActiveBeadsGroupKey | undefined {
  const g = stateGroupOf(factsOf(i));
  if (i.labelConflict !== undefined && g !== 'done' && i.state !== 'cleanup-pending') {
    return 'needsYou';
  }
  return g === 'backlog' ? undefined : g;
}

/**
 * One word and codicon per state (docs/decisions.md's §4.12 table; "one shared presentation table
 * reused by graph, inspector and trees rather than a third vocabulary"), shared by `dispatchPanelModel.ts`'s
 * inspector and `dispatchTreeModel.ts`'s trees. Words are the inspector's existing `STATE_LABEL`
 * vocabulary; icons for the 8 states the Sessions tree already drew are its existing ones, and for
 * the rest are `dispatchGraphModel.ts`'s `cardLook` base icons (e.g. `verifying` -> beaker) -- the
 * graph itself is out of this bead's scope and keeps its own dynamic, duration-bearing word.
 */
export const STATE_PRESENTATION: Record<DispatchState, { word: string; icon: string; color?: string }> = {
  // One colour per state (bw-hfze.7, `stateColours.ts`, conventions.md "State colours"): the colour is the state's row,
  // the icon is the state's own shape. The words are the state words (bw-hfze.9).
  'in-session': { word: 'Running', icon: 'pulse', color: stateToken('working') },
  'session-lost': { word: 'Session ended', icon: 'debug-disconnect', color: stateToken('needs-user') },
  'runner-offline': { word: 'Runner offline', icon: 'debug-disconnect', color: stateToken('needs-user') },
  // bw-eptd.3: one state to the user, Waiting on you; `needs-input` and `failed` are its two verb families
  // (`waitingFamilyOf`), and `WAITING_REASON_PRESENTATION` says why it waits.
  'needs-input': { word: 'Needs the user', icon: 'bell', color: stateToken('needs-user') },
  failed: { word: 'Needs the user', icon: 'bell', color: stateToken('needs-user') },
  'awaiting-merge': { word: 'Ready to merge', icon: 'git-merge', color: stateToken('needs-user') },
  // bw-uvke.20: the bead landed; a person still does its [after-merge] steps. The word and the icon both say so, never colour alone.
  review: { word: 'Review', icon: 'eye', color: stateToken('needs-user') },
  yours: { word: 'Working', icon: 'account', color: stateToken('human-only') },
  outside: { word: 'In progress elsewhere', icon: 'circle-outline', color: stateToken('human-only') },
  queued: { word: 'Queued', icon: 'clock', color: stateToken('queued') },
  retrying: { word: 'Running', icon: 'refresh', color: stateToken('working') },
  verifying: { word: 'Verifying', icon: 'beaker', color: stateToken('working') },
  merging: { word: 'Merging', icon: 'git-merge', color: stateToken('working') },
  'pr-open': { word: 'Merging', icon: 'git-pull-request', color: stateToken('working') },
  'cleanup-pending': { word: 'Cleanup pending', icon: 'trash', color: stateToken('done') },
  parked: { word: 'Merging', icon: 'circle-slash', color: stateToken('working') },
  deferred: { word: 'Later', icon: 'circle-slash', color: stateToken('later') },
  waiting: { word: 'Waiting on other beads', icon: 'circle-slash', color: stateToken('waiting') },
  gated: { word: 'Needs setup', icon: 'lock', color: stateToken('needs-setup') },
  ready: { word: 'Ready', icon: 'circle-large-outline', color: stateToken('ready') },
};

/** The `reason`/metadata `verify` text to show for a needs-input or failed bead (rev-4 §2 inspector "why"): the
 * session's question, or the verify failure, already computed and stored by `verifyBead`. Undefined for any other
 * state, or when the bead has no (or an unparseable) verify record. */
function whyOf(state: DispatchState, metadata: Record<string, unknown> | undefined): string | undefined {
  if (state !== 'needs-input' && state !== 'failed') {
    return undefined;
  }
  const raw = metadata?.[META_VERIFY];
  if (typeof raw !== 'string' || raw.trim() === '') {
    return undefined;
  }
  try {
    const reason = (JSON.parse(raw) as { reason?: unknown }).reason;
    return typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Why a bead is Waiting on you (bw-eptd.3), one word and codicon per `waiting_reason`, shown beside the state's own
 * word on every surface (`stateWordOf`). `blocked` is never the bare word "Blocked": that names the unrelated
 * `waiting`-on-blockers state (bw-nzzt.1). `ready-to-merge` (bw-eptd.7) is `dispatch-needs-merge`, which keeps its
 * own state word, Ready to merge.
 */
export const WAITING_REASON_PRESENTATION: Record<WaitingOnYouReason, { word: string; icon: string }> = {
  question: { word: 'Question', icon: 'question' },
  blocked: { word: 'Decision needed', icon: 'debug-pause' },
  'checks-failed': { word: 'Checks failed', icon: 'error' },
  'criteria-unmet': { word: 'Acceptance criteria not met', icon: 'checklist' },
  conflict: { word: 'Merge conflict', icon: 'git-compare' },
  permission: { word: 'Permission', icon: 'shield' },
  'ai-review': { word: 'AI review found a problem', icon: 'comment-discussion' },
  'loop-stopped': { word: 'Validation loop stopped', icon: 'debug-stop' },
  'timed-out': { word: 'Checks timed out', icon: 'watch' },
  'ready-to-merge': { word: 'Ready to merge', icon: 'git-merge' },
};

/** "Waiting on you · Question" for a waiting item; undefined for any other (bw-eptd.3). */
export function waitingWordOf(i: Pick<DispatchItem, 'waitingReason'>): string | undefined {
  return i.waitingReason === undefined ? undefined : `Needs the user · ${WAITING_REASON_PRESENTATION[i.waitingReason].word}`;
}

/** The state's word, or for a waiting item "Waiting on you · <reason>" (bw-eptd.3): what tree rows and the inspector show. */
export function stateWordOf(i: Pick<DispatchItem, 'state' | 'waitingReason'>): string {
  return waitingWordOf(i) ?? STATE_PRESENTATION[i.state].word;
}

/** The state's codicon and colour, or for a waiting item its reason's codicon in the state's colour (bw-eptd.3). */
export function stateIconOf(i: Pick<DispatchItem, 'state' | 'waitingReason'>): { icon: string; color?: string } {
  const p = STATE_PRESENTATION[i.state];
  return i.waitingReason === undefined ? { icon: p.icon, color: p.color } : { icon: WAITING_REASON_PRESENTATION[i.waitingReason].icon, color: stateToken('needs-user') };
}

/**
 * The verb family a Waiting-on-you reason belongs to (bw-eptd.3): `needs-input` for one the human answers in words
 * (Answer resumes the session), `failed` for a failure (Retry, the logs, Confirm Already Merged…). Both read "Waiting
 * on you"; the split only picks which verbs apply.
 */
export function waitingFamilyOf(reason: WaitingReason): 'needs-input' | 'failed' {
  return isAnswerReason(reason) ? 'needs-input' : 'failed';
}

export type GateName = 'deps' | 'label' | 'criteria';

export interface GateResult {
  gate: GateName;
  ok: boolean;
  /** Why the gate fails; unset when it passes. */
  detail?: string;
}

/**
 * The timeline's `current` entry (bw-ajwn.6, docs/design/progress.md), trimmed to what a card, tree row or
 * strip word needs: `kind` and `source` tell a reported phase (the agent's own announcement) from an observed
 * step (verify, merge, rebase, …); `ac`/`behavior` place a red/green on its `<AC>.<behavior>` numbering.
 */
export interface CurrentPhase {
  kind: TimelineEntryKind;
  label: string;
  ac?: number;
  behavior?: number;
  outcome?: string;
  /** This step's own retry context (bw-ajwn.7), carried straight from `TimelineEntry.retry`: undefined for a step's first attempt. */
  retry?: { attempt: number; cap: number };
}

/** `DispatchItem.fixing` (bw-xncg.5): what the sent-back session is fixing, and how much of that budget it has used. */
export interface Fixing {
  what: 'conflict' | 'main-tests' | 'failed-check';
  attempt: number;
  budget: number;
}

export interface DispatchItem {
  id: string;
  /** Set by the store, never by `deriveDispatch`: a Start is pending, so this item is in Working (`in-session`) ahead of the bead store (bw-gyke.1). */
  starting?: true;
  /** Set by the store, never by `deriveDispatch`: the user's last action on this bead failed; `why` says what and why (bw-gyke.4). */
  actionFailed?: true;
  title: string;
  issueType: string;
  /** The bead's own priority (0 most urgent). */
  priority: number;
  effectivePriority: number;
  /** Set when effectivePriority is more urgent than priority: the waiting bead it comes from. */
  priorityFrom?: string;
  epicId?: string;
  /** The bead's stack rank within its epic (bw-aggm); absent = unranked. */
  stackRank?: string;
  state: DispatchState;
  /** rev-4 §1 "Attention levels": act now, glance, or ignore. */
  attention: Attention;
  /** rev-4 §2 ledger row: the legend chip this bead's card belongs to. */
  group: Group;
  /**
   * rev-4 §2 "Columns by depth": 0 (Ready or In flight), 1 (Next: every blocker is depth 0) or 2
   * (Later, 2+). From `GraphMetrics.depth`; 0 for a held bead, since the graph has no blockers to
   * measure for one.
   */
  depth: number;
  /** `GraphMetrics.steps`: the longest chain of open blockers behind this bead, uncapped and cycle-guarded. */
  steps: number;
  /** `GraphMetrics.epicWaits`: the members of `unmet` that are themselves whole open epics rather than a concrete blocking bead. */
  epicWaits: string[];
  /** The session's question (needs-input) or the verify failure (failed), from the `verify` metadata record; unset otherwise, or with no usable record. */
  why?: string;
  /** `state === 'failed'` with `waitingReason === 'blocked'` (bw-fdpq, bw-eptd.3): a human decision point, not a
   * crash or a malformed handoff. Always false for every other state. */
  blocked: boolean;
  /**
   * Why the bead is Waiting on you (bw-eptd.3): `dispatch-waiting`'s `waiting_reason`, or what a legacy
   * `dispatch-needs-input`/`dispatch-failed` label meant. Set for `needs-input` and `failed`, and for an `in-session`
   * bead whose live session R8 moved to `dispatch-waiting` (always `question`); unset otherwise.
   */
  waitingReason?: WaitingReason;
  /** In a live session that is mid-turn, not waiting at a prompt. Only ever true for `in-session` or `retrying`. */
  working: boolean;
  /**
   * A Claude session attributed to this bead is mid-turn, whatever the bead's state (bw-pfru): the panel header's
   * "an agent is spending tokens" signal, which also covers a session still busy after its bead moved to verifying
   * or merging. Set only when true.
   */
  sessionBusy?: true;
  /** In a live session that reports it is waiting on the human (Claude Code's `waiting`, bw-eptd.2): Needs You's `session-waiting`. Only ever true for `in-session`. */
  sessionWaiting?: boolean;
  /**
   * A live session that stopped (idle past the grace) with no handoff since its last start or send (bw-dxyw). A dispatched
   * session gets one prompt, so nothing continues it but the human: Needs You's `session-stopped`. Only ever true for `in-session`.
   */
  sessionStopped?: boolean;
  /** Its live session has not started its first turn (bw-jaqs): how long since launch (ms). Needs You's `session-startup`. */
  stuckAtStartupMs?: number;
  /**
   * The session activity tail (bw-jzjz.1), from the transcript watched for this bead: the latest
   * tool call's verb (Editing/Reading/Running/Searching, or the tool's own name) and target. Set
   * only for `in-session`/`retrying` or a live `manualClaim` (bw-jztr), and only once a transcript
   * with a tool call has been read.
   */
  latestAction?: ActivityAction;
  /** The same transcript's last few tool calls, newest first (bw-hgdz); set with `latestAction`, which is its first. */
  recentActions?: ActivityAction[];
  /** The bead's description as one short line for its graph card ({@link descriptionExcerpt}, bw-hgdz); unset when it has none. */
  descriptionExcerpt?: string;
  /**
   * Epoch ms of the newest assistant/user row in that transcript (bw-jzjz.1). Set only for
   * `in-session`/`retrying` or a live `manualClaim` (bw-jztr: its transcript is found through the
   * cwd Claude Code records for its session), and only once a readable transcript has been seen --
   * a bead with no usable transcript carries neither this nor `latestAction`.
   */
  lastOutputAt?: number;
  /** In session with a registered session terminal, so Attach (take over) has something to focus (bw-zfkb.5). Only ever true for `in-session`. */
  terminal: boolean;
  /** Its own `dispatch_session` is already running in a terminal or a VS Code Claude window (bw-mzcx), so Connect is disabled. */
  sessionShown: boolean;
  /** Where the dispatcher saved the output of the bead's last background session (`dispatch_session_log`, bw-rdcs.18); unset when none was saved. */
  sessionLog?: string;
  /** The full-output log of the verify run that failed this bead (`verify.logPath`, bw-fgum); unset when the failure recorded none. */
  verifyLog?: string;
  /** The session id it records: the dispatched session (`dispatch_session`), else a manual `/bead` one (`claude_session_id`). Unset when neither. */
  session?: string;
  /**
   * Carries a usable `dispatch_session` (bw-rdcs.19 AC3): a manual `/bead` bead's own `claude_session_id` does
   * not count, since its transcript belongs to the cwd it started in, not the worktree a resume would run in
   * (decision bw-nekn). A `failed` bead with this false gets no retry and is told to take over and run `/bead`
   * again instead of being offered a resume.
   */
  hasDispatchSession: boolean;
  /** The bead carries more than one `dispatch-*` label (a convention violation): all of them, sorted. The state shown is still one, deterministically. Unset otherwise. */
  labelConflict?: string[];
  /**
   * Offered by the reconciler: `session-lost` or `retrying`, no live session, no fresh handoff (bw-rzuv.3); or
   * `in-session` and stalled, no live session, no fresh handoff (bw-zsxw: a stalled session whose process/terminal
   * is gone, so Stop would kill nothing and fail a bead whose work may already be done). Verify now always
   * applies; Connect and Set aside only for the first two.
   */
  endedNoHandoff: boolean;
  /**
   * Owed a verify (`verifyOwed`, reconcile.ts, bw-bzdf): a fresh handoff since its last verify record (or an unfinished
   * verify), whatever its dispatch-* label. Verify now is offered on it so a human can force the verify the reconciler
   * would run once its grace is out. False while a verify is already showing (`verifying`).
   */
  verifyOwed: boolean;
  /**
   * What Verify now would do, in words (`verifyNowHint` of `verifyNowDecision`, src/dispatch/verifyNow.ts, bw-eptd.11): the
   * row tooltip and the palette picker show it, and the notification Verify now raises reads the same function.
   * Optional only so a hand-built fixture need not carry it; derive always sets it.
   */
  verifyNowHint?: string;
  /** Counts against the cap: carries `dispatch-running`, with or without a live session. */
  usesSlot: boolean;
  /** Held and hatched and untouched for `staleAfterDays`. */
  stale: boolean;
  /**
   * The hold overlay (bw-eptd.5) is set: Beadweaver's own machinery (the reconciler, verify, the
   * merge queue, the wait queue, the stall monitor) is pausing for it. Independent of `state`,
   * which is untouched while held -- distinct from the pre-existing "held" vocabulary (`HELD`,
   * `HATCHED`) naming which *states* mean someone owns the work.
   */
  onHold: boolean;
  /**
   * `yours`, carrying no `dispatch_sling`/`dispatch_session` metadata: a human claimed it directly
   * (`/bead`, the global claim hooks), never through the dispatcher, so it was never taken over from a
   * live session (bw-vsnu). False for every other state, and for a taken-over `yours` bead.
   */
  manualClaim: boolean;
  /**
   * A bead Beadweaver wrote itself (an auto-revert, `reverts_commit`) that records no `dispatch_session` by design (bw-dagv):
   * the cockpit treats it like a manual claim for the verbs that resume a session (Show Session is not offered), leaving Merge.
   * Set only when true.
   */
  sessionless?: true;
  /**
   * Waiting on the user, with a recorded dispatcher session that never wrote a transcript (bw-jrmm): Show Session and
   * the verify retry have nothing to resume, so Relaunch is offered in these states for it (`VerbSpec.neverStartedStates`).
   */
  neverStarted: boolean;
  /**
   * A `manualClaim` bead whose `claude_session_id` matches no live Claude Code process (bw-vsnu): the
   * chat session that claimed it is gone, with no sign of that on the card otherwise. Always false
   * outside `manualClaim`, since a taken-over bead's liveness is tracked by its dispatcher session instead.
   */
  sessionDead: boolean;
  /**
   * `sessionDead` with no `claude_session_id` ever stamped (bw-seub): Take over on a failed manual-submit
   * bead (no `dispatch_session`) relabels it `dispatch-human` without anything actually claiming it, which
   * looks identical to a genuine dead claim except for this. Needs You must tell the human to run `/bead
   * <id>` and Submit again, not to set it aside -- that would only lose the finished work already on the
   * branch. Always false outside `sessionDead`.
   */
  neverClaimed: boolean;
  /**
   * `cleanup-pending` only (bw-hbeg): the reconciler will retry the cleanup itself -- it has made no offer for this
   * bead (`snapshot.reconcileOffers`; its retry-cleanup rule offers one when the worktree is dirty, there is no
   * `merged_commit`, or it is not on main) and a `merged_commit` is recorded. Unset for every other state.
   */
  cleanupRetryable?: boolean;
  /**
   * `review` only (bw-uvke.20): the step text of each `[after-merge]` criterion, tag stripped, in criteria order -- what the
   * person does now that the work is on main. Unset for every other state.
   */
  afterMergeSteps?: string[];
  /**
   * `review` only (bw-uvke.9): the Merge gate's human-after rule that queued this bead, and the handoff summary -- what the
   * person reviews (the diff, the summary, the evidence). Unset when the bead is in Review for `[after-merge]` steps alone.
   */
  gateReview?: { rule: string; summary?: string; /** Decision entries the bead added, to approve (bw-uvke.11). */ decisions?: string[] };
  /** In session, per the StallMonitor, with no worktree change or bead update within the stall window. */
  stalled: boolean;
  /** In session with a runaway alert from the StallMonitor (bw-jbnb.8). Unset otherwise. */
  runaway?: RunawayAlert;
  /** Carries `META_MERGED_UNVERIFIED`: its branch reached main, but it was not `dispatch-needs-merge` so verify never ran. */
  mergedUnverified: boolean;
  /** In session, and its recorded `billing_mode` differs from what the capacity probe says now (bw-stxq.1). Unset otherwise. */
  billingMismatch?: BillingMismatch;
  /** `dispatch_wait_reason` (bw-hjrn.3): why a `queued` bead is still waiting (`sessions` today). Unset for any other state. */
  waitReason?: string;
  /**
   * The bead holding the pool a `queued` bead waits on, and its dispatch state, derived from the snapshot (bw-ayyu):
   * never read from `dispatch_wait_reason`, so it is current on every draw. Unset when the reason names no pool or no one holds it.
   */
  poolHolder?: { id: string; state: DispatchState };
  /** The pull request a Stealth land opened (`pr_url`, bw-dfsv.7); set only for `pr-open`, for the views to show as a link. */
  prUrl?: string;
  /** When this wait began, from `dispatch_sling` (bw-hjrn.3): the ISO time it was slung, i.e. queued. Unset for any other state, or with no usable sling record. */
  queuedAt?: string;
  /** `queued`, `queuedAt` set, and waiting longer than `waitAlertMinutes`: joins Needs you (bw-hjrn.3). Always false for any other state. */
  queueStale: boolean;
  /**
   * Milliseconds since `dispatch_started_at` (bw-vczt.12, rev-4 §1's card durations), for the Working/Running/
   * Stalled word's duration. Snapshot-accurate, not live (docs/design/dispatch-views.md's Why): a ms figure, not the
   * raw stamp, since the model carries no clock past `derive`. Set only for `in-session`, and only when the stamp
   * parses.
   */
  sessionAgeMs?: number;
  /** Milliseconds since `queuedAt`, for the Queued word's duration. Set only when `queuedAt` is. */
  queuedAgeMs?: number;
  /**
   * Milliseconds since this bead was last touched (`updatedAt`, falling back to `createdAt`) -- the same figure
   * `stale` is judged against -- for the `yours`+stale card's "Stale 5d". Set whenever one of those timestamps
   * parses, regardless of state; only the `yours` card word reads it.
   */
  touchedAgeMs?: number;
  /**
   * The timeline's current entry (bw-ajwn.6), from `snapshot.events` via `timelineOf`: a reported phase the
   * agent announced (`red`, `green`, …) or an observed step the system timed (`verify`, `merge`, …). Unset
   * when no events were read for this bead this pass, or none are still open -- the card, tree row and strip
   * word all fall back to their own plain wording in that case, unchanged from before this bead.
   */
  currentPhase?: CurrentPhase;
  /** Milliseconds since `currentPhase`'s own `startedAt`, for its duration suffix ("Green 3.2 · 4m"). Snapshot-accurate like every other age on this type. Set only alongside `currentPhase`. */
  currentPhaseAgeMs?: number;
  /**
   * What verify is doing right now (bw-xncg.5), in words: "starting" before its first step since `handoff_at`, then the
   * latest started step's own phrase ("rebasing onto main", "running npm test", …). Set only for `verifying`, and only
   * when `snapshot.events` was read this pass -- a bead missing from it has no step yet, so "starting".
   */
  verifyStep?: string;
  /** The test run under this bead's verifying/merging step, live (bw-awcj); unset when none is running. */
  testProgress?: TestProgress;
  /** Which step of its live run this bead's check is on, "step 2 of 3: npm test" (bw-wrwc); unset when no run is live. */
  runStep?: string;
  /** The agent's own runs going right now (bw-dnek); set only for `in-session`/`retrying`, and only when above zero. Never a verdict: they are not evidence. */
  sessionRuns?: number;
  /**
   * What a session sent back to work again is fixing (bw-xncg.5): a merge-queue integration failure (`merge_fix_count` of
   * `mergeFixBudget`) when the queue's own `send-to-session` step brackets this start's `dispatch_started_at`, else a
   * failed verify (`dispatch_retry_count` of `retryBudget`). Set only for `in-session`.
   */
  fixing?: Fixing;
  /** `dispatch_retry_count` (the `n` in a Retry card's "n/m"). Set only for `retrying`, and only when the metadata parses as a number. */
  retryCount?: number;
  /** `prefs.retryBudget` (the `m` in a Retry card's "n/m"), carried onto the item so `cardLook` stays a pure function of `DispatchItem`. Set only for `retrying`. */
  retryBudget?: number;
  /** deps, label, criteria, in that order; empty for a held bead. */
  gates: GateResult[];
  firstFailedGate?: GateName;
  /** The `gateLabels` this bead carries. */
  gateLabels: string[];
  unmet: string[];
  wait: number;
  tier: number;
  blockerCount: number;
  unblockCount: number;
  /** Direct waiters that become eligible once this bead closes (OPENS, docs/design/dispatch-views.md §9). */
  opens: string[];
  /** The rest of this bead's transitive dependents whose wait would drop, but that stay blocked (ADVANCES). */
  advances: string[];
  /** Whole days since creation; unset when bd gave no creation time. */
  ageDays?: number;
  /** The WSJF score (bw-1wr.14). Seeds the stack rank; it does not itself order any view. */
  score?: Score;
  /** The score as stacked contributions with its trust marks (bw-1wr.15); the Queue tooltip and the panel both render this. */
  whyBar?: WhyBar;
  /** 1-based position among the ready beads in each mode; set only for a ready bead. */
  rank?: Record<RankMode, number>;
  /**
   * Facts joined from this `U` bead's matching Gas City bead `C` (bw-hs8.4, gas-city-bridge.md
   * section 5 items 2-3): unset when no `C` points at this one, or `snapshot.city` was not given.
   * `CityJoinRow` carries no city id -- "views keep seeing bw- ids only" holds by construction.
   */
  city?: CityJoinRow;
}

/** A closed work item, kept only for the bead graph's Show-done tiles (§9): its own `blocks` deps, open or closed. */
export interface ClosedItem {
  id: string;
  title: string;
  issueType: string;
  epicId?: string;
  blocks: string[];
}

export interface EpicSummary {
  id: string;
  title: string;
  /** The first line of the description (there is no outcome layer, §4.5). */
  capstone: string;
  /** The whole description: the epic's story, read under its header in the Dependencies view (bw-wwfh). */
  description?: string;
  priority: number;
  /** 1-based position in epic order: ranked epics by stack rank, then unranked by (epic bd priority, created_at, id). */
  order: number;
  /** The epic's stack rank among epics (bw-aggm); absent = unranked. */
  stackRank?: string;
  /** The epic's own WSJF score (bw-kkqa.2): places an unranked epic and orders Sort by score. */
  score?: number;
  /** Closed work items. */
  done: number;
  /** Open work items. */
  open: number;
  /** Open work items in a held state. */
  inFlight: number;
  eligible: number;
}

export type NeedsYouKind = 'session-lost' | 'runner-offline' | 'stalled' | 'over-spend' | 'no-commit' | 'failed' | 'blocked' | 'criteria-unmet' | 'needs-input' | 'awaiting-merge' | 'review' | 'merged-unverified' | 'cleanup-pending' | 'session-dead' | 'stale' | 'queue-stale' | 'gate-label' | 'ended-no-handoff' | 'label-conflict' | 'session-startup' | 'session-waiting' | 'session-stopped' | 'billing-mismatch';

export interface NeedsYouEntry {
  id: string;
  kind: NeedsYouKind;
}

export interface Ledger {
  byState: Record<DispatchState, number>;
  cap: number;
  slotsUsed: number;
  free: number;
  needsYou: number;
  /** Open, unheld beads that fail the criteria gate. */
  noCriteria: number;
  /** The pools chip (bw-hjrn.4): `prefs.pools` beyond the implicit `sessions` entry, sorted by name, each with its live usage. */
  pools: PoolCount[];
}

export interface DispatchModel {
  /** Every open work item, sorted by id. */
  items: DispatchItem[];
  /** Closed work items, sorted by id: only what the bead graph's Show-done tiles need. */
  closedItems: ClosedItem[];
  /** Closed beads whose land is on the local integration ref but not yet on origin (`push_pending`, bw-mjzh.2). */
  pushPending?: number;
  /** Work items closed within the landed window (bw-vkgh.1's `landedBeads`, default 4h), newest first. */
  landed: LandedBead[];
  /** Epics that are not closed, in epic order. */
  epics: EpicSummary[];
  /** Ready bead ids in each rank mode. */
  order: Record<RankMode, string[]>;
  /** `order` for the active mode. */
  queue: string[];
  /** The active rank mode (`prefs.rankMode`): the planner names it beside the suggested batch (bw-zbuj). */
  rankMode: RankMode;
  needsYou: NeedsYouEntry[];
  /** The top of `queue`, one per free slot. */
  batch: string[];
  ledger: Ledger;
  /** Passed through from the snapshot (bw-hjrn.1). Absent means no reading yet. */
  capacity?: CapacityReading;
  /** Passed through from `prefs.capacityReserve` (bw-hjrn.9); display only. */
  capacityReserve?: CapacityReserve;
  /** Passed through from the snapshot (bw-hjrn.15). */
  capacityUnavailable?: CapacityUnavailable;
  /** How sessions are billed now (bw-stxq.8): the most recently started bead's `billing_mode`. `api` replaces the capacity meters with the budget meter. */
  billingMode?: BillingMode;
  /** API mode only: the budget meter, or the one-line hint when no budget is set. */
  apiBudget?: ApiBudgetView;
  /** The weekly capacity statement (bw-stxq.3), outside API mode, once a week reading is kept. */
  capacityStatement?: CapacityStatement;
}

export interface DeriveOptions {
  /** Milliseconds, monotonic. Injectable for tests. */
  clock?: () => number;
  warn?: (message: string) => void;
}

export const SLOW_DERIVE_MS = 50;

const WORK_TYPES: ReadonlySet<string> = new Set(['task', 'bug', 'feature', 'chore', 'spike']);
const DAY_MS = 24 * 60 * 60 * 1000;
const NEEDS_YOU_ORDER: readonly NeedsYouKind[] = [
  'session-lost',
  'runner-offline',
  'ended-no-handoff',
  'stalled',
  'session-startup',
  'session-waiting',
  'session-stopped',
  'over-spend',
  'no-commit',
  'failed',
  'blocked',
  'criteria-unmet',
  'needs-input',
  'awaiting-merge',
  'review',
  'merged-unverified',
  'cleanup-pending',
  'session-dead',
  'stale',
  'queue-stale',
  'gate-label',
  'label-conflict',
  'billing-mismatch',
];

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The longest {@link descriptionExcerpt}, ellipsis included: about three lines of a graph card's meta text (bw-hgdz). */
export const EXCERPT_CHARS = 180;

/**
 * A bead's description as its graph card shows it (bw-hgdz): whitespace collapsed to single spaces, and cut at the last
 * word boundary that fits {@link EXCERPT_CHARS} with an ellipsis. Cut here rather than in the view, so the full
 * description never rides along in every model the webview is sent. Undefined for no description, or a blank one.
 */
export function descriptionExcerpt(description: string | undefined): string | undefined {
  const text = (description ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') {
    return undefined;
  }
  if (text.length <= EXCERPT_CHARS) {
    return text;
  }
  const head = text.slice(0, EXCERPT_CHARS);
  const cut = head.lastIndexOf(' ');
  return `${(cut > 0 ? head.slice(0, cut) : head.slice(0, EXCERPT_CHARS - 1)).replace(/[\s.,;:]+$/, '')}…`;
}

export function deriveDispatch(snapshot: DispatchSnapshot, prefs: DispatchPrefs, opts: DeriveOptions = {}): DispatchModel {
  const clock = opts.clock ?? (() => performance.now());
  const started = clock();
  const model = derive(snapshot, prefs);
  const elapsed = clock() - started;
  if (elapsed > SLOW_DERIVE_MS) {
    (opts.warn ?? console.warn)(`deriveDispatch took ${Math.round(elapsed)} ms (> ${SLOW_DERIVE_MS} ms) for ${snapshot.issues.length} beads`);
  }
  return model;
}

function derive(snapshot: DispatchSnapshot, prefs: DispatchPrefs): DispatchModel {
  // bw-ygpf: the JSONL read path puts closed beads in `snapshot.closed`, the bd-spawn fallback in `snapshot.issues`.
  // A closed cleanup-pending bead must read the same from either, so those join the issues here.
  const inIssues = new Set(snapshot.issues.map((i) => i.id));
  const pendingClosed = (snapshot.closed ?? []).filter((i) => !inIssues.has(i.id) && i.status === 'closed' && (i.labels ?? []).includes(LABEL_CLEANUP_PENDING));
  const issues = [...snapshot.issues, ...pendingClosed].sort(byId);
  const known = new Map(issues.map((i) => [i.id, i]));
  const isWork = (i: Issue): boolean => WORK_TYPES.has(i.issueType);
  // A closed bead whose cleanup is pending stays on screen until its worktree and branch are gone.
  const open = issues.filter((i) => isWork(i) && (i.status !== 'closed' || (i.labels ?? []).includes(LABEL_CLEANUP_PENDING)));

  // Pass 1: the held states need no graph. The graph's wait/tier rule needs to know what is held.
  const heldState = new Map<string, DispatchState>();
  for (const i of open) {
    const backend = beadBackend(i.metadata);
    // bw-hs8.10: a Gas City-backend bead's held state comes from Gas City's own fields, never from
    // a mirrored dispatch-* label (docs/decisions.md "On Gas City, follow Gas City's model").
    const s = backend === 'gasCity' ? cityHeldStateOf(i, snapshot.liveSessions) : heldStateOf(i, snapshot.liveSessions, snapshot.now, snapshot.verifyInFlight);
    if (s) {
      // bw-hs8.6: a held bead whose own recorded backend is unreachable shows Runner offline instead -- the
      // dispatcher cannot tell session-lost from merely offline when it cannot reach the backend at all.
      const offline = backend !== 'lite' && (snapshot.unreachableBackends?.has(backend) ?? false);
      heldState.set(i.id, offline ? 'runner-offline' : s);
    }
  }
  const graph = computeGraph(issues, (id) => heldState.has(id));

  const cityFacts = snapshot.city
    ? joinCityFacts({
        cityIssues: snapshot.city.issues,
        userReadAt: snapshot.userReadAt ?? snapshot.now,
        cityReadAt: snapshot.city.readAt,
        staleAfterMs: prefs.citySkewStaleMs ?? DEFAULT_CITY_SKEW_STALE_MS,
      })
    : undefined;

  const epicOf = (i: Issue): string | undefined => resolveEpic(i, known);
  const poolHolders = poolOccupancy(issues).holders; // bw-ayyu: who holds each plan pool, from the snapshot
  const waitCtx = waitReasonContext(issues, snapshot.liveSessions, prefs.cap, prefs.pools ?? {}, snapshot.headroomWait === true);
  // bw-1wr.14 (WSJF): epics with a child running or ready to merge, and the merged beads the measured size default reads.
  const inflightEpics = new Set<string>();
  for (const i of open) {
    const labels = i.labels ?? [];
    const epic = epicOf(i);
    if (epic !== undefined && (labels.includes(LABEL_RUNNING) || labels.includes(LABEL_NEEDS_MERGE))) {
      inflightEpics.add(epic);
    }
  }
  const sizePool = [...issues, ...(snapshot.closed ?? []).filter((c) => !known.has(c.id))];
  const measuredSizes = new Map<string, number>();
  const measuredSize = (epic: string | undefined): number => {
    const key = epic ?? '';
    let n = measuredSizes.get(key);
    if (n === undefined) {
      n = measuredSizeOf(sizePool, epic, epicOf);
      measuredSizes.set(key, n);
    }
    return n;
  };
  const rankWeights = prefs.rankWeights ?? DEFAULT_RANK_WEIGHTS;
  const childIds = new Map<string, string[]>();
  for (const c of sizePool) {
    const parentId = c.parent ?? c.dependencies.find((d) => d.type === 'parent-child')?.dependsOnId;
    if (parentId !== undefined) {
      childIds.set(parentId, [...(childIds.get(parentId) ?? []), c.id]);
    }
  }
  const scoreOf = (i: Issue, epic: string | undefined, unblocks: number, ageDays: number | undefined): { score: Score; whyBar: WhyBar } => {
    const epicIssue = epic === undefined ? undefined : known.get(epic);
    const j = readJudgment(i, epicIssue);
    const score = wsjfScore(
      { value: j.value.value, flywheel: j.flywheel.value, size: j.size.value ?? measuredSize(epic), unblocks, inflight: epic !== undefined && inflightEpics.has(epic), ageDays },
      rankWeights,
    );
    const own = [j.value, j.flywheel, j.size].some((r) => r.source === 'own');
    // The judged bead whose judgment counts: this bead when it holds one, else the epic it inherits from.
    const judged = own ? i : epicIssue;
    const unjudgedTerms: WhyTerm[] = [...(j.value.source === 'unset' ? (['value'] as const) : []), ...(j.flywheel.source === 'unset' ? (['flywheel'] as const) : [])];
    const stale = judged !== undefined && judgmentStale(judged.metadata?.[META_JUDGED_CHILDREN], childIds.get(judged.id) ?? []);
    return { score, whyBar: whyBarOf(score.terms, score.size, { unjudgedTerms, stale, humanSet: own, moved: false }) };
  };
  const items: DispatchItem[] = open.map((i) => {
    // The graph covers open beads only: a closed bead (cleanup pending) has no dependents to free.
    const closed = i.status === 'closed';
    const g = graph.get(i.id) ?? { unmet: [], wait: 0, tier: 0, blockerCount: 0, unblocks: [], unblockCount: 0, effectivePriority: i.priority, depth: 0, steps: 0, epicWaits: [] };
    const preview = closed ? { opens: [], advances: [] } : computeFixPreview(issues, (id) => heldState.has(id), i.id);
    const gates = heldState.has(i.id) || i.status === 'closed' ? [] : gatesOf(i, g.unmet, prefs.gateLabels);
    const failed = gates.find((x) => !x.ok);
    const state = heldState.get(i.id) ?? (i.status === 'closed' ? 'cleanup-pending' : openStateOf(i, gates, g.unmet.length > 0));
    const created = i.createdAt ? Date.parse(i.createdAt) : NaN;
    const ageDays = Number.isNaN(created) ? undefined : Math.max(0, Math.floor((snapshot.now - created) / DAY_MS));
    const touched = Date.parse(i.updatedAt ?? i.createdAt ?? '');
    const stale = HATCHED.has(state) && !Number.isNaN(touched) && snapshot.now - touched > prefs.staleAfterDays * DAY_MS;
    const stalled = state === 'in-session' && (snapshot.stalledIds?.has(i.id) ?? false);
    const runaway = state === 'in-session' ? snapshot.runaway?.get(i.id) : undefined;
    // bw-wjdd: a bead the queue already owns shows the queue's step; a merged_unverified stamped on it (a
    // stale or false flag, since the queue itself verifies before it merges) would hide that step behind Needs you.
    const mergedUnverified = hasMergedUnverified(i) && !QUEUE_OWNED.has(state);
    const endedNoHandoff =
      (state === 'session-lost' || (state === 'retrying' && !snapshot.liveSessions.has(i.id)) || (state === 'in-session' && stalled && !snapshot.liveSessions.has(i.id))) &&
      (snapshot.reconcileOffers?.has(i.id) ?? false);
    const billingMismatch = state === 'in-session' ? billingMismatchOf(i.metadata?.[META_BILLING_MODE], snapshot.capacity) : undefined;
    // bw-szyr.1: derived from the snapshot (blockers, full pool, full cap), not read back from the store.
    const waitReason = state === 'queued' ? deriveWaitReason(i, waitCtx) : undefined;
    const waitPool = poolFromWaitReason(waitReason);
    const heldBy = waitPool === undefined ? undefined : poolHolders[waitPool]?.find((h) => h.id !== i.id);
    const poolHolder = heldBy === undefined ? undefined : { id: heldBy.id, state: heldState.get(heldBy.id) ?? ('in-session' as DispatchState) };
    const queuedAt = state === 'queued' ? decodeSling(asText(i.metadata?.[META_SLING]))?.at : undefined;
    const queuedMs = queuedAt ? snapshot.now - Date.parse(queuedAt) : NaN;
    const queueStale = state === 'queued' && !Number.isNaN(queuedMs) && queuedMs > (prefs.waitAlertMinutes ?? DEFAULT_WAIT_ALERT_MINUTES) * 60_000;
    const manualClaim = state === 'yours' && i.metadata?.[META_SLING] === undefined && i.metadata?.[META_DISPATCH_SESSION] === undefined;
    const sessionDead = manualClaim && !snapshot.liveSessions.has(i.id);
    const neverClaimed = sessionDead && String(i.metadata?.[META_SESSION_ID] ?? '').trim() === '';
    const sessionAgeMs = state === 'in-session' ? ageMsOf(i.metadata?.[META_DISPATCH_STARTED_AT], snapshot.now) : undefined;
    const queuedAgeMs = Number.isNaN(queuedMs) ? undefined : queuedMs;
    const touchedAgeMs = Number.isNaN(touched) ? undefined : Math.max(0, snapshot.now - touched);
    const retryCount = state === 'retrying' ? asNumber(i.metadata?.[META_RETRY_COUNT]) : undefined;
    const retryBudget = state === 'retrying' ? prefs.retryBudget ?? DEFAULT_RETRY_BUDGET : undefined;
    const why = whyOf(state, i.metadata);
    // A Gas City bead carries no dispatch-* label: its `failed` comes from gc.work_outcome (cityHeldStateOf).
    const cityReason = (): WaitingReason => (asText(i.metadata?.[META_GC_WORK_OUTCOME]) === 'blocked' ? 'blocked' : 'checks-failed');
    const waitingReason =
      state === 'needs-input' || state === 'failed' || (state === 'in-session' && (i.labels ?? []).includes(LABEL_WAITING))
        ? waitingReasonOf(i) ?? (state === 'failed' ? cityReason() : 'question')
        : undefined;
    const blocked = state === 'failed' && waitingReason === 'blocked';
    const session = sessionOf(i.metadata);
    const hasDispatchSession = String(i.metadata?.[META_DISPATCH_SESSION] ?? '').trim() !== '';
    const log = i.metadata?.[META_SESSION_LOG];
    const sessionLog = typeof log === 'string' && log.trim() !== '' ? log.trim() : undefined;
    const verifyLog = state === 'failed' || state === 'awaiting-merge' ?verifyLogPathOf(i.metadata?.[META_VERIFY]) : undefined;
    // bw-jztr: a live manual /bead claim is tailed too, from the transcript under its session's own cwd.
    const activity = state === 'in-session' || state === 'retrying' || (manualClaim && !sessionDead) ? snapshot.sessionActivity?.get(i.id) : undefined;
    const excerpt = descriptionExcerpt(i.description);
    const events = snapshot.events?.get(i.id);
    const current = events && events.length > 0 ? timelineOf(events).current : undefined;
    const currentPhase: CurrentPhase | undefined = current
      ? {
          kind: current.kind,
          label: current.label,
          ...(current.ac !== undefined ? { ac: current.ac } : {}),
          ...(current.behavior !== undefined ? { behavior: current.behavior } : {}),
          ...(current.outcome !== undefined ? { outcome: current.outcome } : {}),
          ...(current.retry !== undefined ? { retry: current.retry } : {}),
        }
      : undefined;
    const currentPhaseAgeMs = current ? Math.max(0, snapshot.now - Date.parse(current.startedAt)) : undefined;
    // bw-eptd.3: dispatch-waiting on a live session is the same signal, recorded on the bead by the reconciler (R8).
    const sessionWaiting = state === 'in-session' && ((snapshot.waitingSessions?.has(i.id) ?? false) || waitingReason !== undefined);
    // bw-dxyw: idle past the grace, still in-session, and no handoff newer than the last start/send (every send restamps dispatch_started_at).
    const sessionStopped = state === 'in-session' && !sessionWaiting && (snapshot.stoppedSessions?.has(i.id) ?? false) && !handedOffSinceStart(i.metadata);
    const stuckSince = i.status === 'closed' ? undefined : snapshot.stuckStarts?.get(i.id);
    const stuckAtStartupMs = stuckSince === undefined ? undefined : Math.max(0, snapshot.now - stuckSince);
    const { attention, group } = attentionGroupOf({ state, overSpend: runaway?.kind === 'over-spend', mergedUnverified, endedNoHandoff, sessionDead, sessionWaiting, sessionStopped, stuckAtStartup: stuckAtStartupMs !== undefined });
    const verifyStep = state === 'verifying' && snapshot.events ? verifyStepOf(i.metadata, events ?? [], prefs.verifyCommands) : undefined;
    const fixing = state === 'in-session' ? fixingOf(i.metadata, events ?? [], prefs) : undefined;
    const scored = scoreOf(i, epicOf(i), g.unblockCount, ageDays);
    return {
      id: i.id,
      title: i.title,
      issueType: i.issueType,
      priority: i.priority,
      effectivePriority: g.effectivePriority,
      priorityFrom: g.priorityFrom,
      epicId: epicOf(i),
      ...(stackRankOf(i.metadata?.[META_STACK_RANK]) !== undefined ? { stackRank: stackRankOf(i.metadata?.[META_STACK_RANK]) } : {}),
      state,
      attention,
      group,
      depth: g.depth,
      steps: g.steps,
      epicWaits: g.epicWaits,
      ...(why !== undefined ? { why } : {}),
      blocked,
      ...(waitingReason !== undefined ? { waitingReason } : {}),
      terminal: state === 'in-session' && (snapshot.terminalSessions?.has(i.id) ?? false),
      sessionShown: snapshot.sessionShown?.has(i.id) ?? false,
      working: (state === 'in-session' || state === 'retrying') && (snapshot.workingSessions?.has(i.id) ?? false),
      ...(snapshot.workingSessions?.has(i.id) ? { sessionBusy: true as const } : {}),
      sessionWaiting,
      ...(sessionStopped ? { sessionStopped: true } : {}),
      ...(stuckAtStartupMs !== undefined ? { stuckAtStartupMs } : {}),
      ...(activity?.latestAction !== undefined ? { latestAction: activity.latestAction } : {}),
      ...(activity?.recentActions !== undefined ? { recentActions: activity.recentActions } : {}),
      ...(excerpt !== undefined ? { descriptionExcerpt: excerpt } : {}),
      ...(activity?.lastOutputAt !== undefined ? { lastOutputAt: activity.lastOutputAt } : {}),
      ...(session !== undefined ? { session } : {}),
      hasDispatchSession,
      ...(sessionLog !== undefined ? { sessionLog } : {}),
      ...(verifyLog !== undefined ? { verifyLog } : {}),
      ...(labelConflictOf(i) ? { labelConflict: labelConflictOf(i) } : {}),
      ...(state === 'cleanup-pending'
        ? // bw-mjzh.5: a cleanup that ended terminal is never retried, so it is the human's from the moment it is recorded (before the next pass offers it)
          { cleanupRetryable: asText(i.metadata?.[META_MERGED_COMMIT]) !== undefined && asText(i.metadata?.[META_CLEANUP_TERMINAL]) === undefined && !(snapshot.reconcileOffers?.has(i.id) ?? false) }
        : {}),
      ...(state === 'review' ? { afterMergeSteps: afterMergeStepsOf(i.acceptanceCriteria) } : {}),
      ...(state === 'review' && humanAfterDecisionOf(i)
        ? {
            gateReview: {
              rule: humanAfterDecisionOf(i)!.rule,
              ...(asText(i.metadata?.summary) !== undefined ? { summary: asText(i.metadata?.summary)! } : {}),
              ...(recordedDecisionsOf(i).length > 0 ? { decisions: recordedDecisionsOf(i) } : {}),
            },
          }
        : {}),
      endedNoHandoff,
      verifyOwed: state !== 'verifying' && verifyOwed(i),
      verifyNowHint: verifyNowHint(verifyNowDecision(i, { state, endedNoHandoff, sessionWaiting })),
      // bw-eptd.2: a registered session terminal still alive (idle after its handoff, or waiting on the human) holds its slot too.
      usesSlot: usesSlot(i, snapshot.terminalSessions),
      stale,
      onHold: isOnHold(i),
      manualClaim,
      ...(isSessionless(i.metadata) ? { sessionless: true as const } : {}),
      neverStarted: (state === 'needs-input' || state === 'failed') && (snapshot.neverStarted?.has(i.id) ?? false),
      sessionDead,
      neverClaimed,
      stalled,
      ...(runaway !== undefined ? { runaway } : {}),
      mergedUnverified,
      ...(billingMismatch !== undefined ? { billingMismatch } : {}),
      ...(waitReason !== undefined ? { waitReason } : {}),
      ...(poolHolder !== undefined ? { poolHolder } : {}),
      ...(state === 'pr-open' && asText(i.metadata?.[META_PR_URL]) !== undefined ? { prUrl: asText(i.metadata?.[META_PR_URL]) } : {}),
      ...(queuedAt !== undefined ? { queuedAt } : {}),
      queueStale,
      ...(sessionAgeMs !== undefined ? { sessionAgeMs } : {}),
      ...(queuedAgeMs !== undefined ? { queuedAgeMs } : {}),
      ...(touchedAgeMs !== undefined ? { touchedAgeMs } : {}),
      ...(currentPhase !== undefined ? { currentPhase } : {}),
      ...(currentPhaseAgeMs !== undefined ? { currentPhaseAgeMs } : {}),
      ...(verifyStep !== undefined ? { verifyStep } : {}),
      ...((state === 'verifying' || state === 'merging') && snapshot.testProgress?.has(i.id) ? { testProgress: snapshot.testProgress.get(i.id) } : {}),
      ...((state === 'verifying' || state === 'merging') && snapshot.runSteps?.has(i.id) ? { runStep: snapshot.runSteps.get(i.id) } : {}),
      ...((state === 'in-session' || state === 'retrying') && (snapshot.sessionRuns?.get(i.id) ?? 0) > 0 ? { sessionRuns: snapshot.sessionRuns!.get(i.id) } : {}),
      ...(fixing !== undefined ? { fixing } : {}),
      ...(retryCount !== undefined ? { retryCount } : {}),
      ...(retryBudget !== undefined ? { retryBudget } : {}),
      gates,
      firstFailedGate: failed?.gate,
      gateLabels: (i.labels ?? []).filter((l) => prefs.gateLabels.includes(l)),
      unmet: g.unmet,
      wait: g.wait,
      tier: g.tier,
      blockerCount: g.blockerCount,
      unblockCount: g.unblockCount,
      opens: preview.opens,
      advances: preview.advances,
      ageDays,
      ...scored,
      ...(cityFacts?.get(i.id) !== undefined ? { city: cityFacts.get(i.id) } : {}),
    };
  });

  const closedItems: ClosedItem[] = issues
    .filter((i) => i.status === 'closed' && isWork(i))
    .map((i) => ({
      id: i.id,
      title: i.title,
      issueType: i.issueType,
      epicId: epicOf(i),
      blocks: i.dependencies.filter((d) => d.type === 'blocks').map((d) => d.dependsOnId),
    }))
    .sort(byId);
  // Closed beads whose land stands locally but has not reached origin (bw-mjzh.2): the status bar's pending-push count.
  const pushPending = issues.filter((i) => i.status === 'closed' && String(i.metadata?.[META_PUSH_PENDING] ?? '').trim() !== '').length;

  const landed = landedBeads([...issues, ...(snapshot.closed ?? []).filter((i) => !known.has(i.id))].filter(isWork), snapshot.now);

  const epics = epicSummaries(issues, items, epicOf, isWork, (e) => scoreOf(e, e.id, 0, undefined).score.score);
  const epicRank = new Map(epics.all.map((e) => [e.id, e.order]));

  const ready = items.filter((i) => i.state === 'ready');
  const age = (i: DispatchItem): number => i.ageDays ?? -1;
  const epicPos = (i: DispatchItem): number => (i.epicId !== undefined ? epicRank.get(i.epicId) ?? Infinity : Infinity);
  const tail = (a: DispatchItem, b: DispatchItem): number => b.unblockCount - a.unblockCount || age(b) - age(a) || byId(a, b);
  const beadRank = new Map(issues.map((i) => [i.id, stackRankOf(i.metadata?.[META_STACK_RANK])]));
  // A bead's place among its epic's beads (bw-kkqa.2): ranked ones by rank, an unranked one at its priority-then-score spot among them.
  const beadPos = new Map<string, number>();
  const byEpic = new Map<string, DispatchItem[]>();
  for (const i of items) {
    byEpic.set(i.epicId ?? '', [...(byEpic.get(i.epicId ?? '') ?? []), i]);
  }
  for (const group of byEpic.values()) {
    seededOrder(group.map((i) => ({ id: i.id, rank: beadRank.get(i.id), priority: i.effectivePriority, score: i.score?.score ?? 0, tie: ageTie(i.ageDays) }))).forEach((s, n) => beadPos.set(s.id, n));
  }
  const rankCmp = (a: DispatchItem, b: DispatchItem): number => (beadPos.get(a.id) ?? 0) - (beadPos.get(b.id) ?? 0);
  const order: Record<RankMode, DispatchItem[]> = {
    // Stack rank is the order (bw-aggm): epic rank, then child rank; unranked sort after ranked by today's order.
    epic: [...ready].sort((a, b) => cmp(epicPos(a), epicPos(b)) || rankCmp(a, b) || a.effectivePriority - b.effectivePriority || tail(a, b)),
    priority: [...ready].sort((a, b) => a.effectivePriority - b.effectivePriority || cmp(epicPos(a), epicPos(b)) || tail(a, b)),
  };
  const position = (mode: RankMode): Map<string, number> => new Map(order[mode].map((i, n) => [i.id, n + 1]));
  const epicPositions = position('epic');
  const priorityPositions = position('priority');
  for (const i of ready) {
    i.rank = { epic: epicPositions.get(i.id)!, priority: priorityPositions.get(i.id)! };
    const seen = snapshot.rankSeen?.get(i.id);
    if (i.whyBar !== undefined && seen !== undefined && seen !== i.rank.epic) {
      i.whyBar = { ...i.whyBar, moved: true };
    }
  }
  const ids: Record<RankMode, string[]> = { epic: order.epic.map((i) => i.id), priority: order.priority.map((i) => i.id) };

  const needsYou = needsYouOf(items);
  const byState = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<DispatchState, number>;
  for (const i of items) {
    byState[i.state]++;
  }
  const slotsUsed = items.filter((i) => i.usesSlot).length;
  const free = Math.max(0, prefs.cap - slotsUsed);
  const queue = ids[prefs.rankMode];

  // The pools chip (bw-hjrn.4): every `beadweaver.pools` name but the implicit `sessions` one (already
  // `cap`/`slotsUsed` above), paired with how many slot-holding beads currently carry its `pool:<name>` label.
  const activeForPools = open.filter((i) => i.status !== 'closed' && (i.labels ?? []).some((l) => l === LABEL_RUNNING || l === LABEL_RETRYING));
  const poolSizes = prefs.pools ?? {};
  const poolUsed = poolUsage(activeForPools);
  const pools: PoolCount[] = Object.keys(poolSizes)
    .filter((name) => name !== 'sessions')
    .sort()
    .map((name) => ({ name, size: poolSizes[name], used: poolUsed[name] ?? 0 }));

  const allIssues = [...snapshot.issues, ...(snapshot.closed ?? [])];
  const billingMode = latestBillingMode(allIssues);
  const apiCost = prefs.apiCost ?? DEFAULT_API_COST;
  const apiFields: { billingMode?: BillingMode; apiBudget?: ApiBudgetView } =
    billingMode === undefined
      ? {}
      : { billingMode, ...(billingMode === 'api' ? { apiBudget: buildApiBudget(apiCost, apiSpendThisMonth(allIssues, apiCost.priceMultiplier, snapshot.now), snapshot.now) } : {}) };

  const statement =
    billingMode === 'api' || !snapshot.capacityReadings?.length
      ? undefined
      : buildCapacityStatement(snapshot.capacityReadings, beadRunsOf(allIssues), (prefs.capacityReserve ?? DEFAULT_CAPACITY_RESERVE).weekPercent, prefs.planMonthlyPrice, snapshot.now);

  return {
    items,
    closedItems,
    pushPending,
    landed,
    epics: epics.open,
    order: ids,
    queue,
    rankMode: prefs.rankMode,
    needsYou,
    batch: queue.slice(0, free),
    ledger: {
      byState,
      cap: prefs.cap,
      slotsUsed,
      free,
      needsYou: needsYou.length,
      noCriteria: items.filter((i) => i.gates.some((g) => g.gate === 'criteria' && !g.ok)).length,
      pools,
    },
    capacity: snapshot.capacity,
    ...apiFields,
    ...(statement ? { capacityStatement: statement } : {}),
    ...(prefs.capacityReserve ? { capacityReserve: prefs.capacityReserve } : {}),
    ...(snapshot.capacityUnavailable ? { capacityUnavailable: snapshot.capacityUnavailable } : {}),
  };
}

const cmp = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);

/** States in which the merge queue is verifying or merging the bead itself, so `merged_unverified` does not apply. */
const QUEUE_OWNED: ReadonlySet<DispatchState> = new Set(['verifying', 'awaiting-merge', 'merging', 'pr-open']);

/** The MergeWatch flagged this bead: its branch reached main but it was not `dispatch-needs-merge`, so verify never ran. */
function hasMergedUnverified(i: Issue): boolean {
  const v = i.metadata?.[META_MERGED_UNVERIFIED];
  return typeof v === 'string' && v.trim() !== '';
}

function asText(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** A metadata scalar as a number: bd stores a numeric-looking value as a JSON number (bw-rdcs.14), so a number or numeric string counts; anything else, or NaN, is undefined. */
function asNumber(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** Milliseconds since an ISO metadata stamp; undefined when it is missing, unparsable, or in the future (bw-vczt.12). */
/** Verify's own check names (`verify.ts`'s `runCheck` steps) as what the system is doing (bw-xncg.5); the rerun is worded from the commands. */
const VERIFY_STEP_PHRASE: Readonly<Record<string, string>> = {
  handoff: 'reading the handoff',
  acceptance: 'checking the criteria',
  rebase: 'rebasing onto main',
  merge: 'merging the ref into the branch',
  'test-integrity': 'checking test integrity',
};

/**
 * `DispatchItem.verifyStep` (bw-xncg.5): the latest `step` started at or after `handoff_at` -- so an earlier verify's
 * steps (a retried bead's) never show -- or "starting" when there is none yet. No usable `handoff_at`: every step counts.
 */
function verifyStepOf(meta: Issue['metadata'], events: readonly StoredEvent[], commands: readonly string[] | undefined): string {
  const since = Date.parse(asText(meta?.[META_HANDOFF_AT]) ?? '');
  const last = events.filter((e): e is StoredEvent & { kind: 'step' } => e.kind === 'step' && e.edge === 'started' && (Number.isNaN(since) || Date.parse(e.at) >= since)).pop();
  if (!last) {
    return 'starting';
  }
  if (last.step === 'rerun') {
    return commands && commands.length > 0 ? `running ${commands.join(', ')}` : 'running the checks';
  }
  return VERIFY_STEP_PHRASE[last.step] ?? last.step;
}

/**
 * `DispatchItem.fixing` (bw-xncg.5). Both send-backs (`retry.ts`) stamp a fresh `dispatch_started_at`, and both counters
 * outlive their own send-back, so the stamp decides which one this start is: the merge queue's `send-to-session` step
 * brackets its own stamp (started before `sendMergeFix`, ended passed after it). A conflict is the event the queue
 * records just before that step; anything else it sends back is tests failing on main. Otherwise a nonzero
 * `dispatch_retry_count` -- reset to 0 at every launch -- means a failed verify was sent back.
 */
function fixingOf(meta: Issue['metadata'], events: readonly StoredEvent[], prefs: DispatchPrefs): Fixing | undefined {
  const startedAt = Date.parse(asText(meta?.[META_DISPATCH_STARTED_AT]) ?? '');
  const mergeFixes = asNumber(meta?.[META_MERGE_FIX_COUNT]) ?? 0;
  if (mergeFixes > 0 && !Number.isNaN(startedAt)) {
    const isSend = (e: StoredEvent, edge: 'started' | 'ended'): boolean => e.kind === 'step' && e.step === 'send-to-session' && e.edge === edge;
    let k = -1;
    events.forEach((e, n) => {
      if (isSend(e, 'started') && Date.parse(e.at) <= startedAt) {
        k = n;
      }
    });
    const sent = k >= 0 && events.slice(k + 1).some((e) => isSend(e, 'ended') && e.kind === 'step' && e.outcome === 'passed' && Date.parse(e.at) >= startedAt);
    if (sent) {
      return { what: events[k - 1]?.kind === 'conflict' ? 'conflict' : 'main-tests', attempt: mergeFixes, budget: prefs.mergeFixBudget ?? DEFAULT_MERGE_FIX_BUDGET };
    }
  }
  const retries = asNumber(meta?.[META_RETRY_COUNT]) ?? 0;
  return retries > 0 ? { what: 'failed-check', attempt: retries, budget: prefs.retryBudget ?? DEFAULT_RETRY_BUDGET } : undefined;
}

function ageMsOf(raw: unknown, now: number): number | undefined {
  const started = typeof raw === 'string' ? Date.parse(raw) : NaN;
  return Number.isNaN(started) ? undefined : Math.max(0, now - started);
}

/** `handoff_at` is later than `dispatch_started_at` (bw-dxyw): the session wrote a handoff since it last started or was sent to. */
function handedOffSinceStart(metadata: Record<string, unknown> | undefined): boolean {
  const handoff = Date.parse(String(metadata?.[META_HANDOFF_AT] ?? ''));
  const started = Date.parse(String(metadata?.[META_DISPATCH_STARTED_AT] ?? ''));
  return !Number.isNaN(handoff) && (Number.isNaN(started) || handoff > started);
}

/**
 * `, held by bw-y (Waiting on you)` for a queued bead's pool (bw-ayyu): the holder derived from the snapshot; failing
 * that, a legacy stored `pool:<name> held by <id> (<state>)` value is still read (never written). Empty when neither names one.
 */
export function poolHolderText(holder: DispatchItem['poolHolder'], reason?: string): string {
  if (holder !== undefined) {
    return `, held by ${holder.id} (${STATE_PRESENTATION[holder.state]?.word ?? holder.state})`;
  }
  const legacy = poolHolderFromWaitReason(reason);
  const m = legacy === undefined ? undefined : /^(\S+) \((.+)\)$/.exec(legacy);
  if (m) {
    return `, held by ${m[1]} (${(STATE_PRESENTATION as Record<string, { word: string } | undefined>)[m[2]]?.word ?? m[2]})`;
  }
  return legacy !== undefined ? `, held by ${legacy}` : '';
}

/**
 * What a `queued` bead is waiting for, as a phrase (bw-yjdk.5): "a session slot (3 of 3 in use)", "bw-x to land",
 * "pool plan-jbnb-1, held by bw-y (Waiting on you)", "the usage window, resets 14:20". Undefined for any other
 * state. The pool holder's state is shown as the user sees it: a holder Waiting on you frees the pool once answered.
 */
export function waitingFor(
  i: Pick<DispatchItem, 'state' | 'waitReason' | 'unmet'> & { poolHolder?: DispatchItem['poolHolder'] },
  slots?: { inUse: number; max: number },
): string | undefined {
  if (i.state !== 'queued') {
    return undefined;
  }
  const reason = i.waitReason;
  // bw-pbhb: Sling epic's one write gives every child `blocked`; one with no open blocker is waiting for a slot, whatever it says.
  if (reason === 'blocked' && i.unmet.length > 0) {
    return `${i.unmet[0]} to land`;
  }
  const pool = poolFromWaitReason(reason);
  if (pool !== undefined) {
    return `pool ${pool}${poolHolderText(i.poolHolder, reason)}`;
  }
  const budget = /^(window|week):(.+)$/.exec(reason ?? '');
  if (budget) {
    const at = new Date(budget[2]);
    const label = budget[1] === 'window' ? 'the usage window' : 'the weekly limit';
    return Number.isNaN(at.getTime())
      ? label
      : `${label}, resets ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  }
  if (reason === 'headroom') {
    return 'headroom (the cockpit is busy)';
  }
  if (reason === undefined || reason === 'sessions' || reason === 'blocked') {
    return `a session slot${slots ? ` (${slots.inUse} of ${slots.max} in use)` : ''}`;
  }
  return reason;
}

function labelConflictOf(i: Issue): string[] | undefined {
  const found = (i.labels ?? []).filter(isDispatchLabel);
  return found.length > 1 ? [...found].sort() : undefined;
}

/**
 * Milliseconds of start grace left for a `dispatch-running` bead with no registered session: positive only while
 * `dispatch_started_at` (written before the label) is within SESSION_START_GRACE_MS of `now`. No stamp, an
 * unparseable one or a future one gives none, so a bead lost long ago is session-lost at once.
 */
export function startGraceLeftMs(i: Issue, live: ReadonlySet<string>, now: number): number {
  if (live.has(i.id) || !(i.labels ?? []).includes(LABEL_RUNNING) || i.status === 'closed') {
    return 0;
  }
  const raw = i.metadata?.[META_DISPATCH_STARTED_AT];
  const started = typeof raw === 'string' ? Date.parse(raw) : NaN;
  if (Number.isNaN(started) || started > now + SESSION_START_GRACE_MS) {
    return 0;
  }
  return Math.max(0, started + SESSION_START_GRACE_MS - now);
}

/** The held state a bead is in, or undefined if it is not held. A `dispatch-*` label decides; else in_progress alone is "outside". */
function heldStateOf(i: Issue, live: ReadonlySet<string>, now: number, verifyInFlight: ReadonlySet<string> | undefined): DispatchState | undefined {
  if (i.status === 'closed') {
    return undefined;
  }
  const labels = i.labels ?? [];
  // Checked before LABEL_RUNNING/LABEL_RETRYING: verifyFinishedSession adds dispatch-verifying before removing
  // either, so the two can briefly coexist, and verifying is what should show.
  if (labels.includes(LABEL_VERIFYING)) {
    return 'verifying';
  }
  if (labels.includes(LABEL_RUNNING)) {
    // The launcher labels the bead before the session is registered: inside the grace it is starting, not lost (bw-aakp).
    if (live.has(i.id) || startGraceLeftMs(i, live, now) > 0) {
      return 'in-session';
    }
    // bw-nagq: a verify for this bead is already running -- the session really did end, and the label swap
    // to dispatch-verifying just has not landed yet. Show that instead of guessing the session is lost.
    return verifyInFlight?.has(i.id) ? 'verifying' : 'session-lost';
  }
  // bw-eptd.3: Waiting on you. A live session waiting at its prompt (R8 put it there) is still in session: Show session
  // reaches it, and resuming it would start a second process on its transcript.
  const reason = waitingReasonOf(i);
  if (reason !== undefined) {
    if (reason === 'question' && labels.includes(LABEL_WAITING) && live.has(i.id)) {
      return 'in-session';
    }
    return waitingFamilyOf(reason);
  }
  const label = Object.keys(LABEL_STATE).find((l) => labels.includes(l));
  if (label) {
    return LABEL_STATE[label];
  }
  return i.status === 'in_progress' ? 'outside' : undefined;
}

/**
 * The held state a Gas City-backend bead is in, read from Gas City's own fields alone (never a
 * `dispatch-*` label, which only a Lite-launched bead ever carries): `hold:mayor`/`hold:external` are
 * not a state but the Held flag ({@link isOnHold}, bw-hfze.9), over whatever state the bead is otherwise in;
 * `gc.work_outcome`, once Gas City's run ends, says whether the result is ready for
 * Beadweaver's own verify (`shipped`/`no-op` -> `verifying`) or needs a human first (`blocked`/
 * `abandoned` -> `failed`); otherwise `gc.routed_to` says whether anything has claimed the bead at
 * all, and `live` -- standing in for Gas City's session-event stream -- says whether that claim
 * still has a running session behind it.
 */
function cityHeldStateOf(i: Issue, live: ReadonlySet<string>): DispatchState | undefined {
  if (i.status === 'closed') {
    return undefined;
  }
  const outcome = asText(i.metadata?.[META_GC_WORK_OUTCOME]);
  if (outcome !== undefined) {
    return outcome === 'shipped' || outcome === 'no-op' ? 'verifying' : 'failed';
  }
  const routedTo = asText(i.metadata?.[META_GC_ROUTED_TO]);
  if (routedTo === undefined) {
    return i.status === 'in_progress' ? 'outside' : undefined;
  }
  if (i.status !== 'in_progress') {
    return 'queued';
  }
  return live.has(i.id) ? 'in-session' : 'session-lost';
}

function openStateOf(i: Issue, gates: readonly GateResult[], hasUnmet: boolean): DispatchState {
  if (i.status === 'deferred') {
    return 'deferred';
  }
  if (hasUnmet) {
    return 'waiting';
  }
  return gates.every((g) => g.ok) ? 'ready' : 'gated';
}

/** All three gates, in the handoff's order; the label and criteria rules are `checkEligibility`'s, plus `gateLabels`. */
function gatesOf(i: Issue, unmet: readonly string[], gateLabels: readonly string[]): GateResult[] {
  const verdict = checkEligibility([i]).ineligible[0];
  const messages = (rule: string): string[] => (verdict?.reasons ?? []).filter((r) => r.rule === rule).map((r) => r.message);
  const labelMessages = [
    ...messages('labelled'),
    ...messages('status'),
    ...(i.labels ?? []).filter((l) => gateLabels.includes(l)).map((l) => `carries the "${l}" label`),
  ];
  const gate = (name: GateName, problems: string[]): GateResult =>
    problems.length === 0 ? { gate: name, ok: true } : { gate: name, ok: false, detail: problems.join('; ') };
  return [
    gate('deps', unmet.length === 0 ? [] : [`waiting on ${unmet.join(', ')}`]),
    gate('label', labelMessages),
    gate('criteria', messages('acceptance')),
  ];
}

/** The nearest epic up the `parent` chain (or a parent-child dependency); a cycle or a missing parent ends the walk. */
export function resolveEpic(issue: Issue, known: ReadonlyMap<string, Issue>): string | undefined {
  const seen = new Set<string>([issue.id]);
  let cur: Issue | undefined = issue;
  while (cur) {
    const parentId: string | undefined = cur.parent ?? cur.dependencies.find((d) => d.type === 'parent-child')?.dependsOnId;
    if (parentId === undefined || seen.has(parentId)) {
      return undefined;
    }
    seen.add(parentId);
    cur = known.get(parentId);
    if (cur?.issueType === 'epic') {
      return cur.id;
    }
  }
  return undefined;
}

function epicSummaries(
  issues: readonly Issue[],
  items: readonly DispatchItem[],
  epicOf: (i: Issue) => string | undefined,
  isWork: (i: Issue) => boolean,
  scoreOf: (epic: Issue) => number,
): { all: EpicSummary[]; open: EpicSummary[] } {
  const done = new Map<string, number>();
  for (const i of issues) {
    const epic = i.status === 'closed' && isWork(i) ? epicOf(i) : undefined;
    if (epic !== undefined) {
      done.set(epic, (done.get(epic) ?? 0) + 1);
    }
  }
  const epicIssues = issues.filter((i) => i.issueType === 'epic');
  const byEpicId = new Map(epicIssues.map((e) => [e.id, e]));
  const scores = new Map(epicIssues.map((e) => [e.id, scoreOf(e)]));
  // Ranked epics keep their order; an unranked one sits at its priority-then-score place among them (bw-kkqa.2).
  const all = seededOrder(
    epicIssues.map((e) => ({ id: e.id, rank: stackRankOf(e.metadata?.[META_STACK_RANK]), priority: e.priority, score: scores.get(e.id)!, tie: e.createdAt })),
  )
    .map((s) => byEpicId.get(s.id)!)
    .map((e, n): EpicSummary => {
      const stackRank = stackRankOf(e.metadata?.[META_STACK_RANK]);
      const mine = items.filter((i) => i.epicId === e.id && i.state !== 'cleanup-pending');
      return {
        id: e.id,
        title: e.title,
        capstone: (e.description ?? '').split('\n')[0].trim(),
        ...((e.description ?? '').trim() !== '' ? { description: e.description } : {}),
        priority: e.priority,
        order: n + 1,
        ...(stackRank !== undefined ? { stackRank } : {}),
        score: scores.get(e.id)!,
        done: done.get(e.id) ?? 0,
        open: mine.length,
        inFlight: mine.filter((i) => HELD.has(i.state)).length,
        eligible: mine.filter((i) => i.state === 'ready').length,
      };
    });
  const closed = new Set(issues.filter((i) => i.issueType === 'epic' && i.status === 'closed').map((i) => i.id));
  return { all, open: all.filter((e) => !closed.has(e.id)) };
}

/** The step text of each `[after-merge]` criterion, `[after-merge]` stripped (bw-uvke.20): what the Review row lists. */
export function afterMergeStepsOf(criteria: string | undefined): string[] {
  const all = criteriaOf(criteria);
  return afterMergeCriteriaOf(criteria).map((n) => all[n - 1].replace(/^\[after-merge\]\s*/i, '').trim());
}

function needsYouOf(items: readonly DispatchItem[]): NeedsYouEntry[] {
  const out: NeedsYouEntry[] = [];
  for (const i of items) {
    // Merged, unverified takes priority: whatever label state the bead is otherwise in, the merge is the thing to act on.
    if (i.mergedUnverified) {
      out.push({ id: i.id, kind: 'merged-unverified' });
    } else if (i.stuckAtStartupMs !== undefined) {
      // bw-jaqs: ahead of every state and session kind; nothing else about the bead can move until the launch does.
      out.push({ id: i.id, kind: 'session-startup' });
    } else if (i.endedNoHandoff) {
      out.push({ id: i.id, kind: 'ended-no-handoff' });
    } else if (i.state === 'failed') {
      // Well-formed `outcome: blocked` is a human decision point, not a crash: its own kind (bw-fdpq), same `dispatch-failed` label.
      // A handoff that failed its acceptance criteria is its own kind too (bw-derz), not a verify, merge or session failure.
      out.push({ id: i.id, kind: i.blocked ? 'blocked' : i.waitingReason === 'criteria-unmet' ? 'criteria-unmet' : 'failed' });
    } else if (i.state === 'session-lost' || i.state === 'runner-offline' || i.state === 'needs-input' || i.state === 'awaiting-merge' || i.state === 'review' || i.state === 'cleanup-pending') {
      out.push({ id: i.id, kind: i.state });
    } else if (i.state === 'in-session' && i.sessionWaiting) {
      // bw-eptd.2: the live (hidden) session is waiting on the human; ahead of stalled, since that is why it went quiet.
      out.push({ id: i.id, kind: 'session-waiting' });
    } else if (i.state === 'in-session' && i.sessionStopped) {
      // bw-dxyw: the session went idle with no handoff; only the human continues it. Ahead of stalled, which is why it went quiet.
      out.push({ id: i.id, kind: 'session-stopped' });
    } else if (i.state === 'in-session' && i.stalled) {
      out.push({ id: i.id, kind: 'stalled' });
    } else if (i.state === 'in-session' && i.runaway !== undefined) {
      out.push({ id: i.id, kind: i.runaway.kind });
    } else if (i.state === 'yours' && i.sessionDead) {
      out.push({ id: i.id, kind: 'session-dead' });
    } else if (i.state === 'yours' && i.stale) {
      out.push({ id: i.id, kind: 'stale' });
    } else if (i.state === 'queued' && i.queueStale) {
      out.push({ id: i.id, kind: 'queue-stale' });
    } else if (!HELD.has(i.state) && i.gateLabels.length > 0) {
      out.push({ id: i.id, kind: 'gate-label' });
    }
    // A convention violation, shown beside whatever the bead's own state says (the state shown is one, deterministically).
    if (i.labelConflict !== undefined) {
      out.push({ id: i.id, kind: 'label-conflict' });
    }
    // Likewise beside the state: a session billed otherwise than the probe says (bw-stxq.1), one row per bead.
    if (i.billingMismatch !== undefined) {
      out.push({ id: i.id, kind: 'billing-mismatch' });
    }
  }
  const priority = new Map(items.map((i) => [i.id, i.priority]));
  return out.sort(
    (a, b) =>
      NEEDS_YOU_ORDER.indexOf(a.kind) - NEEDS_YOU_ORDER.indexOf(b.kind) || priority.get(a.id)! - priority.get(b.id)! || byId(a, b),
  );
}
