/**
 * What the Dispatch panel renders (docs/design/dispatch-views.md §9, §10), as plain data: the
 * model's ledger, slot and held strips, epic rows and the selected bead's column. The page draws
 * this and derives nothing; the host posts all of it each time and acts on an id only if it is in
 * `ids`. No `vscode` import and no DOM, so it is unit-tested without a host and the webview bundle
 * can import its types.
 */

import { Attention, DispatchItem, DispatchModel, DispatchState, GateName, Group, PoolCount, poolHolderText, STATE_PRESENTATION, STATES, waitingWordOf } from '../dispatch/model/dispatch';
import type { WaitingReason } from '../dispatch/conventions';
import type { WhyBar } from '../dispatch/model/whyBar';
import { CapacityReading, CapacityUnavailable, CapacityWindow } from '../dispatch/capacity';
import {
  CapacityReserve,
  DEFAULT_CAPACITY_RESERVE,
  PROJECTION_MIN_ELAPSED,
  WEEK_DURATION_MS,
  WINDOW_DURATION_MS,
  capacityOutlook,
  elapsedFraction,
  projectedUtilization,
} from '../dispatch/capacityOutlook';
import { type CapacityWarning, capacityWarning } from './capacityWarning';
import type { ApiBudgetView } from '../dispatch/apiBudget';
import { batchOpens } from '../dispatch/model/graph';
import { budgetFromWaitReason, poolFromWaitReason } from '../dispatch/conventions';
import { VERB_TABLE, stalledLive, verbOffered } from './beadContext';
import { ResolvedBead, findBeadMentions, resolveBead } from './beadMentions';
import { DependencyView, buildDependencyView } from './dependencyViewModel';
import { LanesView, buildLanesView } from './dispatchGraphModel';
import { QueueList, queueList } from './queueFold';
import { MatrixView, buildMatrixView } from './matrixModel';
import { FocusView, buildFocusView } from './focusModel';
import { MinimapView, buildMinimapView } from './minimapModel';
// Type-only: `nowModel.ts` pulls in `needsYouModel.ts`'s pending-ask plumbing (a `net` import, bw-vkgh.2),
// which must never reach the webview bundle this file is shared with -- `import type` erases this
// reference entirely, so only the host side (`dispatchPanel.ts`, which builds the real `NowView` and
// passes it in) ever actually loads that module.
import type { NowView } from './nowModel';
import type { Centre } from './centreView';
import type { DispatchTab } from './panelState';
import { TraceView, buildTraceView } from './rootCause';

/**
 * The held states with no live session: the handoff's "in flight, no session" (§4.1). Also the
 * states the slot/bar accounting omitted before bw-dkrz was folded into bw-vczt.2 — queued,
 * merging and cleanup-pending have no session either (only `dispatch-running`/`dispatch-retrying`
 * hold a slot), and verifying is the refinery checkout's checks running after the session that
 * made the branch has already exited.
 */
const HATCHED: readonly DispatchState[] = ['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'queued', 'verifying', 'merging', 'pr-open', 'cleanup-pending', 'parked'];
const HELD: readonly DispatchState[] = ['in-session', ...HATCHED, 'outside'];

/** The tile label for every state (§4.1 for the held ones): `STATE_PRESENTATION`'s word, the one
 * shared table also used by the sidebar trees (bw-fvas, bw-xuxj). */
export const STATE_LABEL: Record<DispatchState, string> = Object.fromEntries(STATES.map((s) => [s, STATE_PRESENTATION[s].word])) as Record<DispatchState, string>;

/**
 * `STATE_LABEL`'s word, suffixed `" - held"` while the hold overlay (bw-eptd.5) is set: `state` itself is
 * untouched by Hold (the bead's own dispatch-* label stays, so Release can restore it), so the overlay is
 * shown this way instead of as a new state. Distinct from the pre-existing "held" vocabulary above (`HELD`,
 * `HATCHED`), which names which *states* mean someone owns the work, not this hold/release overlay.
 */
export function stateLabelOf(state: DispatchState, onHold: boolean, waitingReason?: WaitingReason): string {
  // bw-eptd.3: a Waiting-on-you bead names its reason too ("Waiting on you · Question").
  const word = waitingWordOf({ waitingReason }) ?? STATE_LABEL[state];
  return onHold ? `${word} - on hold` : word;
}

/** One short line of what a state's colour/pattern means, for a tooltip alongside `STATE_LABEL` (bw-fnjd). */
export const STATE_MEANING: Record<DispatchState, string> = {
  'in-session': 'a live session is working on it',
  'session-lost': 'marked running, but its terminal is gone — needs the user',
  'runner-offline': 'its backend is unreachable right now — wait for it, or Set aside',
  'needs-input': 'waiting on the user: the session asked a question',
  failed: 'waiting on the user: a check failed, the session needs a decision, or a conflict',
  'awaiting-merge': 'finished and verified, waiting on the user to merge — needs the user',
  review: 'merged to main; do its after-merge steps, then Done or Didn’t work… — needs the user',
  yours: 'claimed by the user outside the dispatcher; Show Session or Set aside',
  outside: 'in progress, but not started by the dispatcher',
  queued: 'queued, waiting for a session slot',
  retrying: 'a check failed; the failure went back to its session',
  verifying: 'the session has ended; its checks are running before it can merge',
  merging: 'in the merge queue',
  'pr-open': 'a pull request is open; it merges when GitHub merges it',
  'cleanup-pending': 'merged, but its worktree or branch is still there — needs the user',
  parked: 'tests already fail on main; paused until main changes',
  deferred: 'deferred',
  waiting: 'waiting on other beads',
  gated: 'needs the user before it can start',
  ready: 'eligible to start now',
};

/**
 * Whether a held state needs the user's attention rather than being an expected, quiet wait
 * (the same rule `needsYouOf` applies to the Needs-you tree, src/dispatch/model/dispatch.ts:386):
 * session-lost, needs-input and failed always do; awaiting-merge and cleanup-pending always do; `yours`
 * once stale, or once its manual claim's owning session has no live process (bw-vsnu); `outside` never does.
 */
export function needsAttention(state: DispatchState, stale: boolean, sessionDead = false): boolean {
  switch (state) {
    case 'session-lost':
    case 'runner-offline':
    case 'needs-input':
    case 'failed':
    case 'awaiting-merge':
    case 'review':
    case 'cleanup-pending':
      return true;
    case 'yours':
      return stale || sessionDead;
    default:
      return false;
  }
}

export interface BarView {
  inSession: number;
  heldNoSession: number;
  eligible: number;
  gated: number;
  blocked1: number;
  blocked2plus: number;
}

export interface SlotCell {
  /** Unset for a free slot. */
  id?: string;
  title?: string;
  state?: DispatchState;
  /** The bead's session is mid-turn; the page animates the cell. */
  working?: boolean;
}

export interface HeldCell {
  id: string;
  title: string;
  state: DispatchState;
  stale: boolean;
  /** A manual claim (bw-vsnu): its context menu offers no verb that is certain to refuse or do nothing. */
  manualClaim: boolean;
  /** Needs the user's action now, vs an expected wait (§4.1; `needsAttention`). */
  attention: boolean;
}

/** Epic identity is the rank number and a thin stripe; the stripe never carries state (§5). */
export type Stripe = 'orange' | 'purple' | 'neutral';
const STRIPES: readonly Stripe[] = ['orange', 'purple', 'neutral'];

export interface EpicRow {
  id: string;
  title: string;
  /** The epic's description, its story (bw-wwfh): unset when it has none. */
  description?: string;
  rank: number;
  /** The epic's own bd priority (P1, P2), printed on its row instead of the rank number (bw-reme.1). */
  priority: number;
  stripe: Stripe;
  inSession: number;
  held: number;
  eligible: number;
  open: number;
  done: number;
  /** The epic's open items by state group: the mini 7-state bar on the row's second line (bw-reme.5), same segment
   * shape and order as the panel's bar (`DispatchView.stateBar`), counts scoped to this epic. */
  stateBar: StateBarSegment[];
}

/**
 * A bead id in free text the page shows (bw-suxd.6, docs/design/bead-mentions.md): what the page needs to render it as
 * a pill whose context menu gives that bead's verbs. Every flag is explicit, so the pill inherits none of the
 * enclosing bead's (bw-suxd.1). `state` is unset for an epic or a closed bead.
 */
export interface MentionRef {
  title: string;
  state?: string;
  session: boolean;
  terminal: boolean;
  manual: boolean;
  epic: boolean;
  held: boolean;
}

/** A run of free text: plain, or one bead id the model knows (`mention` set). The runs rejoin to the whole text. */
export interface TextSegment {
  text: string;
  mention?: MentionRef;
}

/**
 * `text` split into plain runs and the ids `resolveBead` finds in `model` (the resolve-only rule), leaving `selfId`, the
 * bead the text is about, plain (never your own id). Split here so the page needs no id set of its own.
 */
export function mentionSegments(text: string, model: DispatchModel, selfId: string): TextSegment[] {
  const store = { model };
  const segments: TextSegment[] = [];
  let at = 0;
  for (const m of findBeadMentions(text, (id) => id !== selfId && resolveBead(store, id).kind !== 'unknown')) {
    if (m.start > at) {
      segments.push({ text: text.slice(at, m.start) });
    }
    const r = resolveBead(store, m.id) as Exclude<ResolvedBead, { kind: 'unknown' }>;
    segments.push({
      text: m.id,
      mention:
        r.kind === 'open'
          ? { title: r.title, state: r.state, session: r.session, terminal: r.terminal, manual: r.manual, epic: false, held: r.held }
          : { title: r.title, session: false, terminal: false, manual: false, epic: r.kind === 'epic', held: false },
    });
    at = m.end;
  }
  if (at < text.length) {
    segments.push({ text: text.slice(at) });
  }
  return segments;
}

export interface BeadRow {
  id: string;
  /** A Start is pending: the row is in Working already and the page keeps "Starting…" on it until the launch ends (bw-gyke.1). */
  starting?: true;
  /** The user's last action on the bead failed, and why ("Start failed: …"); the bead is under Needs you until a new attempt (bw-gyke.4). */
  failure?: string;
  title: string;
  state: DispatchState;
  stateLabel: string;
  priority: number;
  effectivePriority: number;
  epicId?: string;
  /** 1-based position in the queue; set only for an eligible bead. */
  rank?: number;
  /** The bead's stack rank within its epic (bw-aggm); absent = unranked. Orders the list where `rank` is not set. */
  stackRank?: string;
  stale: boolean;
  /** A manual claim (dispatch-human, no sling/session record, bw-vsnu): visibly different from a taken-over `yours` bead, and its context menu offers no verb that is certain to refuse or do nothing. */
  manualClaim: boolean;
  /** `manualClaim` whose owning `claude_session_id` has no live process (bw-vsnu). */
  sessionDead: boolean;
  /** The session id the bead records; shown on a manual claim so the card names which chat session holds it (bw-vsnu). */
  session?: string;
  /** In session with a registered session terminal: its context menu offers Attach (bw-zfkb.5). Set only when true. */
  terminal?: true;
  /** The hold overlay (bw-eptd.5) is set: its context menu offers Release hold instead of Hold. */
  held: boolean;
  /** Ended without a handoff (bw-rzuv.3): its context menu offers Set aside on a dead retrying bead (bw-cmmw). Set only when true. */
  ended?: true;
  /** A live stalled bead (`stalledLive`): its context menu offers Connect (bw-cmmw). Set only when true. */
  stalled?: true;
  /** Its recorded session never wrote a transcript (`DispatchItem.neverStarted`, bw-jrmm): its context menu offers Relaunch. Set only when true. */
  neverStarted?: true;
  /** Its session stopped with no handoff (bw-cymg): its context menu offers Set aside and Relaunch. Set only when true. */
  stopped?: true;
  /** The pull request a `pr-open` bead waits on (bw-dfsv.7). */
  prUrl?: string;
}

/** What the bead column can ask the host to do. */
export type ActionKind = 'sling' | 'startSession' | 'stop' | 'relaunch' | 'showSession' | 'verifyNow' | 'setAside' | 'merge' | 'mergeReview' | 'viewDecision' | 'viewOutput' | 'openDiff' | 'openDetails' | 'select' | 'hold' | 'releaseHold';

export interface PanelAction {
  kind: ActionKind;
  label: string;
  /** `select` only: the bead to select. */
  target?: string;
}

export type UnblockGroup = 'start' | 'in-flight' | 'gated' | 'blocked';
export const UNBLOCK_GROUP_LABEL: Record<UnblockGroup, string> = {
  start: 'Start now',
  'in-flight': 'Working',
  gated: 'Needs setup',
  blocked: 'Waiting on other beads',
};

export interface BeadColumn {
  id: string;
  title: string;
  state: DispatchState;
  stateLabel: string;
  /** The pull request a `pr-open` bead waits on (bw-dfsv.7). */
  prUrl?: string;
  issueType: string;
  epicId?: string;
  priority: number;
  effectivePriority: number;
  priorityFrom?: string;
  rank?: number;
  /** The score's why-bar (bw-1wr.15): the model's value, the same one the Queue tooltip renders. */
  whyBar?: WhyBar;
  /** REACH: transitive open dependents. */
  unblockCount: number;
  /** OPENS: direct waiters that become eligible once this bead closes. */
  opens: string[];
  /** ADVANCES: the rest of this bead's dependents whose wait would drop, but stay blocked. */
  advances: string[];
  stale: boolean;
  /** A manual claim (bw-vsnu): see `BeadRow.manualClaim`. */
  manualClaim: boolean;
  /** `manualClaim` whose owning `claude_session_id` has no live process (bw-vsnu). */
  sessionDead: boolean;
  /** The hold overlay (bw-eptd.5) is set: see `BeadRow.held`. */
  held: boolean;
  /** See `BeadRow.ended`. */
  ended?: true;
  /** See `BeadRow.stalled`. */
  stalled?: true;
  /** See `BeadRow.neverStarted`. */
  neverStarted?: true;
  /** See `BeadRow.stopped`. */
  stopped?: true;
  gates: Array<{ gate: GateName; ok: boolean; detail?: string }>;
  reason: string;
  /** `reason` as mention segments (bw-suxd.6): the bead's own id stays plain. */
  reasonText: TextSegment[];
  unblockPath: Array<{ group: UnblockGroup; beads: Array<{ id: string; title: string; state: DispatchState; fix?: string }> }>;
  actions: PanelAction[];
  /** rev-4 §3 Peek: the attention level, the session it records, and its two neighbour columns. */
  attention: Attention;
  session?: string;
  /** In session with a registered session terminal (bw-zfkb.5). Set only when true. */
  terminal?: true;
  /** Its unmet blockers. */
  waitingOn: PeekRef[];
  /** What it opens, then what it advances. */
  unblocks: PeekRef[];
}

/** A neighbour named in Peek; `state` is unset for an id the model does not hold as a work item. */
export interface PeekRef {
  id: string;
  title: string;
  state?: DispatchState;
}

/** One row of the planner's candidate table. */
export interface Candidate {
  id: string;
  title: string;
  /** 1-based position in the queue. */
  rank: number;
  effectivePriority: number;
  epicId?: string;
  /** OPENS: the waiters that become eligible once this bead closes; `batchLands` unions them over the batch. */
  opens: string[];
}

/** One row of "Your queue is the release valve" (bw-1wr.10): a held bead and how many beads finishing it frees. */
export interface ValveEntry {
  id: string;
  title: string;
  state: DispatchState;
  /** Its OPENS count, the same figure as the bead panel's "frees N". */
  frees: number;
}

/** The slot planner (§9): the top of the queue, and the batch the free slots suggest. Slot and held cards come from `slots` and `held`. */
export interface PlannerView {
  /** The top `CANDIDATE_LIMIT` of the queue, or the whole suggested batch if that is longer. */
  candidates: Candidate[];
  /** The top of the queue, one per free slot: the page starts from it and the user adds or removes. */
  batch: string[];
  /** The active rank mode, so the page can say how the suggestion was ranked (bw-zbuj). */
  rankMode: 'epic' | 'priority';
  /** The held cards (`DispatchView.held`), most beads freed first; ties keep the held order. */
  valve: ValveEntry[];
}

export const CANDIDATE_LIMIT = 18;

/** One segment of the state bar (bw-reme.3, rev-4 §2 ledger row): a group, its count, and the attention level it is drawn at. */
export interface StateBarSegment {
  group: Group;
  label: string;
  count: number;
  attention: Attention;
}

/** The bar's seven segments, in the stated order, before each gets its count. Same groups, labels and attention
 * levels as the legend chips bw-reme.3 replaced, now drawn as one proportional bar instead of seven standalone chips. */
export const STATE_BAR_GROUPS: ReadonlyArray<{ group: Group; label: string; attention: Attention }> = [
  { group: 'you', label: 'Needs the user', attention: 'act' },
  { group: 'system', label: 'Working', attention: 'glance' },
  { group: 'queue', label: 'Queued', attention: 'glance' },
  { group: 'yours', label: 'In progress elsewhere', attention: 'glance' },
  { group: 'ready', label: 'Ready', attention: 'ignore' },
  { group: 'blocked', label: 'Waiting on other beads', attention: 'ignore' },
  { group: 'plan', label: 'Needs setup', attention: 'ignore' },
];

/**
 * Per-segment width an "icon + count + word" label needs, at the ledger row's body font size: an estimate, not a
 * measurement, so `stateBarLabelsFit` stays pure and unit-testable with a fixture of counts (bw-reme.3 AC2).
 */
const SEG_ICON_PX = 20;
const SEG_CHAR_PX = 6.4;
const SEG_GAP_PX = 12;

/** The pixel width one visible segment's label ("$(icon) <count> <word>") needs. */
function stateBarLabelWidth(segment: Pick<StateBarSegment, 'label' | 'count'>): number {
  return SEG_ICON_PX + SEG_GAP_PX + String(segment.count).length * SEG_CHAR_PX + SEG_GAP_PX + segment.label.length * SEG_CHAR_PX;
}

/**
 * Whether the state bar's segment labels (count + word; the icon, colour and position are the non-hover channel and
 * always show) fit inline at `width` px, or must move to mouseover instead as secondary detail (docs/decisions/
 * product.md "A view detail may move to mouseover only when it is secondary to that view...", bw-reme.3). Zero-count
 * segments take no width and need no label. A bar with every segment at zero always fits (there is nothing to show).
 */
export function stateBarLabelsFit(width: number, segments: ReadonlyArray<Pick<StateBarSegment, 'label' | 'count'>>): boolean {
  const visible = segments.filter((s) => s.count > 0);
  if (visible.length === 0) {
    return true;
  }
  const needed = visible.reduce((sum, s) => sum + stateBarLabelWidth(s), 0);
  return width >= needed;
}

/** A Graph scoped to one bead's neighbourhood (bw-vkgh.3): the bead, and every id the canvas shows (it among them). */
export interface GraphScope {
  id: string;
  ids: string[];
}

export interface DispatchView {
  /** Any `DispatchItem.sessionBusy` true (a bead's session is mid-turn, whatever its state: in session, retrying,
   * or still busy while its bead verifies or merges, bw-pfru): the header lockup's own animation signal
   * (docs/design/dispatch-views.md §5 "Header lockup"). Never derived in the webview. */
  working: boolean;
  bar: BarView;
  slots: { cap: number; used: number; free: number; cells: SlotCell[] };
  held: HeldCell[];
  /** rev-4 §2 ledger row: the seven state-bar segments, each drawn at its attention level. */
  stateBar: StateBarSegment[];
  /** The ledger row's two capacity mini-meters, window then week (bw-hjrn.2, rev-4 §6 UI). */
  capacityMeters: MiniMeter[];
  /** The low-fuel warning beside the meters (bw-hjrn.9; `needsYouModel.ts`'s `capacityWarning`); absent while neither period is running low. */
  capacityWarning?: CapacityWarning;
  /** API billing only (bw-stxq.8): the monthly budget meter, or the one-line hint when no budget is set. Replaces the capacity meters. */
  apiBudget?: ApiBudgetView;
  /** The weekly capacity statement (bw-stxq.3, bw-yhzq; capacityStatement.ts): the collapsed `row` and the `detail` lines shown when opened; dollars only "of your plan". Absent until a week reading is kept, and in API mode. */
  capacityStatement?: { row: string; detail: string[] };
  /** The ledger row's pools chip beyond Sessions (bw-hjrn.4, rule 4): `model.ledger.pools`, unchanged. Empty when no extra pool is configured. */
  pools: PoolCount[];
  epics: EpicRow[];
  beads: BeadRow[];
  /** The canvas: a lane per epic then No epic, with the selected bead's unblock path. */
  lanes: LanesView;
  /** Set while the Graph is scoped to one bead and its one hop (the Now tab's Show in graph, bw-vkgh.3): `lanes` holds exactly `ids`. */
  graphScope?: GraphScope;
  /** The Dependencies/Focus/Matrix views' shared slice (bw-uczr.3): every open bead with its look and epic group, and the blocks edges between them. */
  dependencies: DependencyView;
  /** The Matrix view (bw-uczr.10), built from `dependencies`: every open bead as both a row and a column. */
  matrix: MatrixView;
  /** The Focus view (bw-uczr.7): the selected bead's neighbourhood, {@link DEFAULT_FOCUS_HOPS} hops each way. Empty (no centre) with nothing selected. */
  focus: FocusView;
  /** The Focus mini-map (bw-uczr.9): every open bead classified focus/upstream/downstream/other, unbounded, grouped by epic for its List mode. */
  minimap: MinimapView;
  /** The trace panel beside it (bw-uczr.8): the selected bead's root causes (`rootCause.ts`'s `rootCauses`, uncapped), grouped by whose move. Empty (no centre) with nothing selected. */
  trace: TraceView;
  planner: PlannerView;
  /** The Now tab (docs/design/dispatch-views.md "Now view", bw-vkgh.2), the panel's default: Waiting on
   * you, Working and Done (bw-eptd.7, the same three groups as the sidebar's Active Beads pane); the Up
   * next strip reuses `planner` above. */
  nowView: NowView;
  /** Every queued bead, grouped by epic with its wait reason (bw-szyr.5): the queue list a sidebar fold row opens; `queueFold.ts` is the fold the sidebar reads too. */
  queue: QueueList;
  /** Every bead id above (an epic is page-local focus, never named to the host): the host acts on an id only if it is in the model it last posted. */
  ids: string[];
  selected?: BeadColumn;
}

/**
 * Host → page. The full view model each time (docs/design/dispatch-views.md §10): the page derives nothing.
 * `showGraph` is a one-shot nudge (the Planning panel's "open Dispatch on the graph"), not part of the model.
 */
/**
 * `showGraph`, `peek`, `spotlight` and `reveal` are one-shot nudges, not part of the model: the Planning panel's "open on
 * the graph", Peek / Spotlight chosen from a bead's context menu (bw-vczt.7), and Show Bead… scrolling to the bead's
 * card (bw-twjg).
 */
export type HostMessage =
  // `stale` (bw-mysd.2): the last read failed; `view` is the last good one, kept on screen with this why.
  | { type: 'model'; view: DispatchView; stale?: string }
  | { type: 'message'; text: string }
  // bw-mysd.2: a test seam. The page answers with a `viewProbe` (below); nothing else asks.
  | { type: 'probeView'; nonce: number; act?: ProbeAct }
  | { type: 'showGraph' }
  | { type: 'showCentre'; centre: Centre }
  | { type: 'peek'; id: string }
  | ({ type: 'spotlight' } & SpotlightRequest)
  | { type: 'reveal'; id: string }
  // bw-szyr.5: a sidebar fold row opened this epic's queue (undefined: the queued beads with no epic, or every group).
  | { type: 'showQueue'; epicId?: string }
  // bw-1wr.12: the tab the page had before a reload, sent once before the first model.
  | { type: 'restoreView'; tab: DispatchTab }
  | SlingProgressMessage
  | SlingDoneMessage;

/** What a test asks the page to do before it answers `probeView` (bw-mysd.3): click one element, scroll the pane; (bw-mysd.4) Ctrl+wheel the graph by `zoomDeltaY`, focus one element. */
export interface ProbeAct {
  click?: string;
  focus?: string;
  zoomDeltaY?: number;
  scrollTop?: number;
}

/**
 * The page's answer to `probeView` (bw-mysd.2): where its viewport is, so a test can tell a refresh left the
 * user's place alone -- the extension-host suite cannot read a webview's DOM. Offsets are `null` when that
 * element is not on screen (no graph viewport in the List view, say).
 */
export interface ViewProbe {
  type: 'viewProbe';
  nonce: number;
  /** The Dependencies view's layout bookkeeping (bw-mysd.3); `null` when that view is not drawn. */
  dep: {
    beadLayouts: number;
    /** Times a "Laying out…" placeholder was drawn after that level's first layout. */
    placeholders: number;
    /** The bead a re-layout holds still, and how far below the top of `.page-scroll` it is drawn. */
    anchor: { id: string; top: number } | null;
  } | null;
  /** `.page-scroll`'s scroll offsets. */
  page: { left: number; top: number } | null;
  /** The graph's own scrolling viewport (`.tree-viewport`). */
  graph: { left: number; top: number } | null;
  /** The graph's zoom factor, from the page's zoom control (1 when none). */
  zoom: number;
  /** The focused element: its id and `data-id`, when it has them. */
  focus: { id: string; dataId: string } | null;
  /** The centre of the visible area of the scrolling viewport, in its content's coordinates. */
  centre: { x: number; y: number } | null;
  stale: boolean;
  /** (bw-qsau) How many elements of the removed epic column (`.epic-col`, `.col-splitter`, `.epic-select`, `.epic-list`) the page draws; always 0. */
  epicColumnParts: number;
  /** The page's one tab bar (bw-rdad): every `[role=tab]` label in order, the selected one, and how many tablists and `.views` toggles the page draws. */
  tabs: { labels: string[]; selected: string | null; tablists: number; toggles: number };
}

/**
 * Pending sling (bw-xuhh): the launcher's own phase text for a sling in flight, relayed to whichever surface
 * (Dispatch panel, Planner, the sidebar strip) is open for `id` right now. Not part of the model -- these are
 * one-shot nudges a page folds into its own local pending state (`views/pendingSling.ts`), same as `peek`/`reveal`.
 */
export interface SlingProgressMessage {
  type: 'slingProgress';
  id: string;
  phase: string;
}

/** The host's terminal word on one sling attempt (bw-xuhh), always sent once per attempt, success or failure (a `finally`), so a page's pending mark can never be orphaned. */
export interface SlingDoneMessage {
  type: 'slingDone';
  id: string;
  ok: boolean;
  /** Set when a successful launch left the bead `dispatch-queued` rather than starting it (the session cap, or an open blocker). */
  queued?: boolean;
  /** The refusal's reason, when `ok` is false. */
  message?: string;
}

/** A context-menu spotlight: the bead's epic, or its state group (a state-bar segment). */
export interface SpotlightRequest {
  epic?: string;
  group?: Group;
}

/**
 * The ledger's two capacity mini-meters (bw-hjrn.2, bw-rnhf's pace-projection redesign): window (5-hour
 * rolling) and week (7-day rolling), from `model.capacity` (bw-hjrn.1) alone -- no new backend reads, no
 * dispatcher change. The projection helpers live in dispatch/capacityOutlook.ts (bw-hjrn.7), shared with the
 * capacity outlook so the meters and every capacity warning agree; re-exported here for the meters' callers.
 */
export { PROJECTION_MIN_ELAPSED, WEEK_DURATION_MS, WINDOW_DURATION_MS, projectedUtilization };

/**
 * The spec's own duration rule (bw-rnhf): `<60m` -> plain minutes (`45m`); `<24h` -> hours, with minutes
 * dropped when they are 0 (`2h 10m` / `3h`); else the total rounded to whole hours first, then days and
 * hours, with hours dropped when 0 (`2d 5h` / `4d`). A clock-style duration, not `dispatchGraphModel`'s own
 * `formatDuration` (whole days only past 24h) -- the two have never needed to agree.
 */
export function formatPaceDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const totalHoursExact = ms / 3_600_000;
  if (totalHoursExact < 24) {
    const hours = Math.floor(totalHoursExact);
    const minutes = totalMinutes - hours * 60;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  }
  const roundedHours = Math.round(totalHoursExact);
  const days = Math.floor(roundedHours / 24);
  const hours = roundedHours % 24;
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}

/** `HH:MM`, the viewer's own local clock -- the tooltip names the wall-clock time a window resets. */
function formatClockTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * One pace-projection mini-meter (bw-rnhf, replacing bw-hjrn.2's reserve-zone design): a label/value row above
 * a 6px bar showing used and projected-by-reset. `hasReading` false means the snapshot carries no capacity
 * reading for this window yet (AC: "with no reading the meters say so instead of showing zero").
 * `projection` is absent before `PROJECTION_MIN_ELAPSED` of the period has elapsed -- a reading that young is
 * too noisy to extrapolate from, so only the used mark shows. `reserve` brings back a reserve zone (bw-hjrn.9), now
 * that the low-fuel warning gives it something real to stand for.
 */
export interface MiniMeter {
  label: string;
  hasReading: boolean;
  usedPct: number;
  /** Row 2: "{u}% used" when there is a reading, "No reading" otherwise. */
  usedLabel: string;
  /** Row 1, right: "{timeLeft} left"; empty when there is no reading. */
  timeLeftLabel: string;
  projection?: {
    /** `pc` in the spec: min(p, 100), the projected mark/segment's position, 0-100. */
    pct: number;
    /** `p > 100`: the window is on pace to exceed its cap before it resets. */
    over: boolean;
    /** Row 4: "{p}% at reset" under pace, "runs out in {t}" over pace. */
    label: string;
  };
  /**
   * The user's reserve for their own Claude use (bw-hjrn.9, `beadweaver.capacity.*ReservePercent`): the bar is
   * shaded from `startPct` to the end. Absent with no reading (no bar to shade) or when no reserve was given.
   */
  reserve?: {
    /** Where the reserve begins on the bar: 100 minus the reserve percent. */
    startPct: number;
    /** In words, for hover and screen readers: "Your 15% reserve starts at 85%". */
    label: string;
  };
  tooltip: string;
}

function paceMeter(label: string, longName: string, w: CapacityWindow | undefined, durationMs: number, now: number, reservePercent?: number, unavailable?: CapacityUnavailable): MiniMeter {
  if (!w && unavailable === 'claude-not-found') {
    return {
      label,
      hasReading: false,
      usedPct: 0,
      usedLabel: 'claude not found',
      timeLeftLabel: '',
      tooltip: `${longName}: no reading. Beadweaver could not find the user's claude CLI on the PATH VS Code started with, nor in ~/.local/bin, Homebrew, npm's global prefix or nvm/fnm. Install Claude Code, or start VS Code from a terminal where \`claude\` runs, then reload the window.`,
    };
  }
  if (!w) {
    return {
      label,
      hasReading: false,
      usedPct: 0,
      usedLabel: 'No reading',
      timeLeftLabel: '',
      tooltip: `${longName}: no capacity reading yet. One appears once a dispatched session makes its first API call.`,
    };
  }
  const used = Math.max(0, Math.min(100, w.utilization));
  const frac = elapsedFraction(w.resetsAt, durationMs, now);
  const timeLeftMs = Math.max(0, durationMs - frac * durationMs);
  const timeLeftText = formatPaceDuration(timeLeftMs);
  const resetClock = formatClockTime(Date.parse(w.resetsAt));

  let projection: MiniMeter['projection'];
  let paceText: string;
  if (frac >= PROJECTION_MIN_ELAPSED) {
    const p = Math.round(projectedUtilization(w, durationMs, now));
    const pc = Math.min(p, 100);
    const over = p > 100;
    if (over) {
      const runsOutInMs = Math.max(0, ((frac * 100) / used - frac) * durationMs);
      const runsOutInText = formatPaceDuration(runsOutInMs);
      projection = { pct: pc, over: true, label: `runs out in ${runsOutInText}` };
      paceText = `running out in ${runsOutInText}`;
    } else {
      projection = { pct: pc, over: false, label: `${p}% at reset` };
      paceText = `on pace for ${p}%`;
    }
  } else {
    paceText = 'too early to project';
  }

  return {
    label,
    hasReading: true,
    usedPct: used,
    usedLabel: `${Math.round(used)}% used`,
    timeLeftLabel: `${timeLeftText} left`,
    ...(projection ? { projection } : {}),
    ...(reservePercent !== undefined ? { reserve: { startPct: 100 - reservePercent, label: `The user's ${reservePercent}% reserve starts at ${100 - reservePercent}%` } } : {}),
    tooltip: `${longName} · ${Math.round(used)}% used · resets ${resetClock} (in ${timeLeftText}) · ${paceText}`,
  };
}

/**
 * The ledger row's two meters, in order: window then week (bw-rnhf); with `reserve`, each carries its reserve zone
 * (bw-hjrn.9); `unavailable` (bw-hjrn.15) names why a meter has no reading.
 */
export function buildCapacityMeters(capacity: CapacityReading | undefined, now: number, reserve?: CapacityReserve, unavailable?: CapacityUnavailable): MiniMeter[] {
  return [
    paceMeter('Window', '5-hour window', capacity?.window, WINDOW_DURATION_MS, now, reserve?.windowPercent, unavailable),
    paceMeter('Week', '7-day window', capacity?.week, WEEK_DURATION_MS, now, reserve?.weekPercent, unavailable),
  ];
}

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A caller with nothing to show on the Now tab yet (every existing `buildDispatchView` call site but
 * `dispatchPanel.ts`'s own, bw-vkgh.2): empty columns, never undefined, so the page always has a `NowView`
 * to render even where the real one (`nowModel.ts`'s `buildNowView`) was never built for it. */
const EMPTY_NOW_VIEW: NowView = {
  needsYou: [],
  queued: { kind: 'activeBeadsGroup', id: 'active.queued', group: 'queued', label: 'Queued (0)', icon: 'clock', children: [] },
  working: { kind: 'activeBeadsGroup', id: 'active.working', group: 'working', label: 'Working (0)', icon: 'pulse', children: [] },
  done: [],
  cleanups: [],
  cards: {},
};

/** `graphScope` (Show in graph, bw-vkgh.3) narrows the canvas to one bead's neighbourhood while it is set; otherwise every epic is drawn. */
export function buildDispatchView(model: DispatchModel, selectedId: string | undefined, now: number = Date.now(), nowView: NowView = EMPTY_NOW_VIEW, graphScope?: GraphScope): DispatchView {
  const { ledger } = model;
  const items = new Map(model.items.map((i) => [i.id, i]));
  const waiting = model.items.filter((i) => i.state === 'waiting');

  const using = model.items.filter((i) => i.usesSlot).sort(byId);
  const cells: SlotCell[] = using.map((i) => ({ id: i.id, title: i.title, state: i.state, working: i.working }));
  while (cells.length < ledger.cap) {
    cells.push({});
  }

  const held = model.items
    .filter((i) => HELD.includes(i.state) && !i.usesSlot)
    .sort((a, b) => HELD.indexOf(a.state) - HELD.indexOf(b.state) || a.priority - b.priority || byId(a, b))
    .map((i): HeldCell => ({ id: i.id, title: i.title, state: i.state, stale: i.stale, manualClaim: i.manualClaim, attention: needsAttention(i.state, i.stale, i.sessionDead) }));
  const stale = held.filter((h) => h.stale).length;

  const rankOf = new Map(model.queue.map((id, n) => [id, n + 1]));
  const beads = model.items.map(
    (i): BeadRow => ({
      id: i.id,
      ...(i.starting ? { starting: true as const } : {}),
      ...(i.actionFailed && i.why !== undefined ? { failure: i.why } : {}),
      title: i.title,
      state: i.state,
      stateLabel: stateLabelOf(i.state, i.onHold, i.waitingReason),
      priority: i.priority,
      effectivePriority: i.effectivePriority,
      epicId: i.epicId,
      rank: rankOf.get(i.id),
      ...(i.stackRank !== undefined ? { stackRank: i.stackRank } : {}),
      stale: i.stale,
      manualClaim: i.manualClaim,
      sessionDead: i.sessionDead,
      held: i.onHold,
      ...(i.endedNoHandoff ? { ended: true as const } : {}),
      ...(stalledLive(i) ? { stalled: true as const } : {}),
      ...(i.neverStarted ? { neverStarted: true as const } : {}),
      ...(i.sessionStopped ? { stopped: true as const } : {}),
      ...(i.prUrl !== undefined ? { prUrl: i.prUrl } : {}),
      ...(i.session !== undefined ? { session: i.session } : {}),
      ...(i.terminal ? { terminal: true as const } : {}),
    }),
  );

  const epics = model.epics.map(
    (e): EpicRow => {
      const mine = model.items.filter((i) => i.epicId === e.id);
      return {
        id: e.id,
        title: e.title,
        ...(e.description !== undefined ? { description: e.description } : {}),
        rank: e.order,
        priority: e.priority,
        stripe: STRIPES[(e.order - 1) % STRIPES.length],
        inSession: mine.filter((i) => i.state === 'in-session').length,
        held: mine.filter((i) => HATCHED.includes(i.state)).length,
        eligible: e.eligible,
        open: e.open,
        done: e.done,
        stateBar: STATE_BAR_GROUPS.map((c) => ({ ...c, count: mine.filter((i) => i.group === c.group).length })),
      };
    },
  );

  const idle = Math.max(0, ledger.cap - ledger.slotsUsed);
  const heldNoSession = HATCHED.reduce((n, s) => n + ledger.byState[s], 0);
  const dependencies = buildDependencyView(model);
  const reserve = model.capacityReserve ?? DEFAULT_CAPACITY_RESERVE;
  const lowFuel = capacityWarning(capacityOutlook(model.capacity, reserve, now));
  const apiMode = model.billingMode === 'api';
  return {
    working: model.items.some((i) => i.working || i.sessionBusy === true),
    bar: {
      inSession: ledger.byState['in-session'],
      heldNoSession,
      eligible: ledger.byState.ready,
      gated: ledger.byState.gated,
      blocked1: waiting.filter((i) => i.unmet.length === 1).length,
      blocked2plus: waiting.filter((i) => i.unmet.length >= 2).length,
    },
    slots: { cap: ledger.cap, used: ledger.slotsUsed, free: idle, cells },
    held,
    stateBar: STATE_BAR_GROUPS.map((c) => ({ ...c, count: model.items.filter((i) => i.group === c.group).length })),
    // API mode (bw-stxq.8) has no capacity window: no meters and no low-fuel warning; the budget meter (or its hint) stands in.
    capacityMeters: apiMode ? [] : buildCapacityMeters(model.capacity, now, reserve, model.capacityUnavailable),
    ...(lowFuel && !apiMode ? { capacityWarning: lowFuel } : {}),
    ...(apiMode && model.apiBudget ? { apiBudget: model.apiBudget } : {}),
    ...(!apiMode && model.capacityStatement ? { capacityStatement: { row: model.capacityStatement.row, detail: model.capacityStatement.detail } } : {}),
    pools: ledger.pools,
    epics,
    beads,
    lanes: buildLanesView(model, graphScope ? { scopeIds: graphScope.ids, selectedId } : { selectedId }),
    ...(graphScope ? { graphScope } : {}),
    dependencies,
    matrix: buildMatrixView(dependencies),
    focus: buildFocusView(model, selectedId),
    minimap: buildMinimapView(dependencies, selectedId),
    trace: buildTraceView(model, selectedId),
    planner: {
      candidates: model.queue.slice(0, Math.max(CANDIDATE_LIMIT, model.batch.length)).map((id, n): Candidate => {
        const i = items.get(id)!;
        return { id, title: i.title, rank: n + 1, effectivePriority: i.effectivePriority, epicId: i.epicId, opens: i.opens };
      }),
      batch: model.batch,
      rankMode: model.rankMode,
      // Array.prototype.sort is stable, so equal counts keep the held cards' own order.
      valve: held.map((h): ValveEntry => ({ id: h.id, title: h.title, state: h.state, frees: items.get(h.id)!.opens.length })).sort((a, b) => b.frees - a.frees),
    },
    nowView,
    queue: queueList(model.items, new Map(model.epics.map((e) => [e.id, e.title]))),
    ids: model.items.map((i) => i.id),
    selected: selectedId === undefined ? undefined : column(items.get(selectedId), items, rankOf, model),
  };
}

function column(item: DispatchItem | undefined, items: ReadonlyMap<string, DispatchItem>, rankOf: ReadonlyMap<string, number>, model: DispatchModel): BeadColumn | undefined {
  if (!item) {
    return undefined;
  }
  const reason = reasonOf(item, rankOf.get(item.id));
  return {
    id: item.id,
    title: item.title,
    state: item.state,
    stateLabel: stateLabelOf(item.state, item.onHold, item.waitingReason),
    ...(item.prUrl !== undefined ? { prUrl: item.prUrl } : {}),
    issueType: item.issueType,
    epicId: item.epicId,
    priority: item.priority,
    effectivePriority: item.effectivePriority,
    priorityFrom: item.priorityFrom,
    rank: rankOf.get(item.id),
    ...(item.whyBar !== undefined ? { whyBar: item.whyBar } : {}),
    unblockCount: item.unblockCount,
    opens: item.opens,
    advances: item.advances,
    stale: item.stale,
    manualClaim: item.manualClaim,
    sessionDead: item.sessionDead,
    held: item.onHold,
    ...(item.endedNoHandoff ? { ended: true as const } : {}),
    ...(stalledLive(item) ? { stalled: true as const } : {}),
    ...(item.neverStarted ? { neverStarted: true as const } : {}),
    ...(item.sessionStopped ? { stopped: true as const } : {}),
    gates: item.gates,
    reason,
    reasonText: mentionSegments(reason, model, item.id),
    unblockPath: unblockPath(item, items),
    actions: actionsOf(item),
    attention: item.attention,
    ...(item.session !== undefined ? { session: item.session } : {}),
    ...(item.terminal ? { terminal: true as const } : {}),
    waitingOn: item.unmet.map((id) => peekRef(id, items)),
    unblocks: [...item.opens, ...item.advances].map((id) => peekRef(id, items)),
  };
}

function peekRef(id: string, items: ReadonlyMap<string, DispatchItem>): PeekRef {
  const i = items.get(id);
  return i ? { id, title: i.title, state: i.state } : { id, title: id };
}

function reasonOf(i: DispatchItem, rank: number | undefined): string {
  // The user's last action on the bead failed (bw-gyke.4): say that first, whatever state the bead is otherwise in.
  if (i.actionFailed && i.why !== undefined) {
    return i.why;
  }
  switch (i.state) {
    case 'ready':
      return `Ready: #${rank} in the queue`;
    case 'gated':
      return `Needs the user first: ${i.gates.filter((g) => !g.ok).map((g) => g.detail).join('; ')}`;
    case 'waiting':
      return `Waiting on ${i.unmet.join(', ')}`;
    case 'in-session':
      return 'A session is working on it';
    case 'session-lost':
      return 'Marked running, but its terminal is gone';
    case 'runner-offline':
      return 'Its backend is unreachable right now; wait for it, or Set aside';
    case 'needs-input':
      return i.why ?? 'The session stopped to ask a question';
    case 'failed':
      return i.why ?? 'The session ended without finishing; see its handoff';
    case 'awaiting-merge':
      return 'Finished and verified; its branch is waiting for a merge';
    case 'review':
      return `Merged to main; waiting for its after-merge steps${(i.afterMergeSteps ?? []).length > 0 ? `: ${i.afterMergeSteps!.join('; ')}` : ''}`;
    case 'yours':
      if (i.manualClaim) {
        return i.sessionDead ? `Claimed in a chat session (${i.session ?? 'unknown'}) that is no longer running` : `Claimed in a chat session (${i.session ?? 'unknown'})`;
      }
      return 'Claimed by the user outside the dispatcher';
    case 'outside':
      return 'In progress, but not started by the dispatcher';
    case 'queued': {
      // bw-hjrn.3: `sessions` is the cap, `blocked` a bead slung behind open blockers (bw-fuzw); `pool:<name>`
      // (bw-hjrn.4) names the full pool; a budget reason (bw-hjrn.1/.2) names itself instead.
      if (i.waitReason === 'blocked') {
        return 'Queued: waiting for its blockers to close';
      }
      const pool = poolFromWaitReason(i.waitReason);
      if (pool !== undefined) {
        // bw-sstr.2: a plan pool's reason also names the bead holding it until it lands.
        return `Queued: waiting for a free unit in pool "${pool}"${poolHolderText(i.poolHolder, i.waitReason)}`;
      }
      const budget = budgetFromWaitReason(i.waitReason);
      if (budget !== undefined) {
        return `Held for capacity: starts by itself when the ${budget.period} resets (${budget.resetISO})`;
      }
      return i.waitReason === undefined || i.waitReason === 'sessions' ? 'Queued: waiting for a session slot' : `Waiting for ${i.waitReason}`;
    }
    case 'retrying':
      return 'A check failed: the failure was sent back to its session';
    case 'verifying':
      return 'The session has ended; its checks are running before it can merge';
    case 'merging':
      return 'In the merge queue';
    case 'pr-open':
      return i.prUrl ? `A pull request is open: ${i.prUrl}. The bead closes when it is merged.` : 'A pull request is open; the bead closes when it is merged';
    case 'cleanup-pending':
      return 'Merged, but its worktree or branch has not been removed';
    case 'parked':
      return 'Main itself already fails the same tests; paused until main changes';
    case 'deferred':
      return 'Deferred';
  }
}

/** Everything that must clear before `item` can start: its unmet blockers, transitively, grouped by what to do about each. */
function unblockPath(item: DispatchItem, items: ReadonlyMap<string, DispatchItem>): BeadColumn['unblockPath'] {
  const seen = new Set<string>([item.id]);
  const queue = [...item.unmet];
  const found: DispatchItem[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const b = items.get(id);
    if (b) {
      found.push(b);
      queue.push(...b.unmet);
    }
  }
  const groupOf = (b: DispatchItem): UnblockGroup =>
    b.state === 'ready' ? 'start' : HELD.includes(b.state) ? 'in-flight' : b.state === 'gated' ? 'gated' : 'blocked';
  return (['start', 'in-flight', 'gated', 'blocked'] as const)
    .map((group) => ({
      group,
      beads: found
        .filter((b) => groupOf(b) === group)
        .sort(byId)
        .map((b) => ({ id: b.id, title: b.title, state: b.state, fix: group === 'in-flight' ? fixLabel(b) : undefined })),
    }))
    .filter((g) => g.beads.length > 0);
}

/**
 * The in-flight blocker's own named fix, naming how many beads it frees (OPENS) once resolved. Unset for a
 * blocker with no fix action (e.g. in progress outside the dispatcher) -- Hold/Release hold (bw-eptd.5) never
 * count as one: they pause or resume Beadweaver's own machinery, not a step toward unblocking anything, even
 * though `HOLDABLE_STATES` gives one of them to almost every state (including every one of `HELD` above).
 */
function fixLabel(b: DispatchItem): string | undefined {
  // A ready-to-merge blocker is freed by merging it, though Show Session leads its verbs (bw-eptd.7).
  const actions = actionsOf(b);
  const primary = (b.state === 'awaiting-merge' ? actions.find((a) => a.kind === 'merge') : undefined) ?? actions.find((a) => a.kind !== 'hold' && a.kind !== 'releaseHold');
  return primary ? `${primary.label}, unblocks ${b.opens.length}` : undefined;
}

/** `VERB_TABLE`'s kind, per state, to the inspector's own wording. */
const PANEL_LABEL: Record<Exclude<PanelAction['kind'], 'viewOutput' | 'openDetails' | 'select' | 'mergeReview' | 'viewDecision' | 'openDiff'>, string> = {
  sling: 'Start',
  startSession: 'Start & show',
  stop: 'Stop',
  showSession: 'Show Session',
  merge: 'Merge',
  relaunch: 'Relaunch',
  verifyNow: 'Verify now',
  setAside: 'Set aside…',
  hold: 'Hold',
  releaseHold: 'Release hold',
};

/** Looking before deciding (bw-eptd.7): the decision screen and the diff, after a waiting bead's five verbs, never one of them. */
const MERGE_REVIEW: PanelAction = { kind: 'mergeReview', label: 'Merge…' };
const OPEN_DIFF: PanelAction = { kind: 'openDiff', label: 'Open diff' };
const VIEW_DECISION: PanelAction = { kind: 'viewDecision', label: 'View decision…' };

/** `VERB_TABLE`'s entries offered in `i.state`, in the inspector's own order (its first button is primary). */
export function verbsOf(i: Pick<DispatchItem, 'state'> & { endedNoHandoff?: boolean; terminal?: boolean; manualClaim?: boolean; sessionless?: boolean; onHold?: boolean; stalled?: boolean; neverStarted?: boolean; sessionStopped?: boolean }): PanelAction[] {
  const stalled = i.stalled === true && i.endedNoHandoff !== true;
  return VERB_TABLE.filter((v) => verbOffered(v, i.state, i.endedNoHandoff, i.terminal, i.manualClaim || i.sessionless, i.onHold, stalled, i.neverStarted, i.sessionStopped)).map((v) => ({
    kind: v.kind,
    label: PANEL_LABEL[v.kind as keyof typeof PANEL_LABEL],
  }));
}

/** Splices `toInsert` right before the first entry of `kind` (or at the end, were it ever absent). */
function insertBefore(actions: PanelAction[], kind: ActionKind, toInsert: PanelAction): PanelAction[] {
  const at = actions.findIndex((a) => a.kind === kind);
  return at === -1 ? [...actions, toInsert] : [...actions.slice(0, at), toInsert, ...actions.slice(at)];
}

/** View output (bw-eekp): a read-only transcript, ahead of Show Session, to watch a session without bringing it forward. */
const VIEW_OUTPUT: PanelAction = { kind: 'viewOutput', label: 'View output' };

/** Verify now (bw-eptd.11), for a state whose branch below does not go through `verbsOf`: it is on every open bead. */
const VERIFY_NOW: PanelAction = { kind: 'verifyNow', label: 'Verify now' };

/**
 * Hold / Release hold (bw-eptd.5), for a state whose branch below does not already go through `verbsOf`
 * (which already carries it, VERB_TABLE being state-gated the same way): every state but `cleanup-pending`
 * (HOLDABLE_STATES, `beadContext.ts`) is holdable, so each of those branches appends this.
 */
function holdAction(i: Pick<DispatchItem, 'onHold'>): PanelAction {
  return i.onHold ? { kind: 'releaseHold', label: 'Release hold' } : { kind: 'hold', label: 'Hold' };
}

/** The action that names the fix (§4.1 for held beads; the failing gate or first blocker for the rest). */
export function actionsOf(i: DispatchItem): PanelAction[] {
  switch (i.state) {
    case 'in-session':
    case 'session-lost':
      return insertBefore(verbsOf(i), 'showSession', VIEW_OUTPUT);
    case 'needs-input':
    case 'yours':
    case 'ready':
    // Wait (doing nothing) or Set aside (Retry is gone, bw-eptd.7); its backend being unreachable is exactly what makes View output (Lite-specific:
    // a local session file) and Relaunch (would start a local claude process for what may be a gasCity bead) unsafe to
    // offer here (bw-hs8.6).
    case 'runner-offline':
      return verbsOf(i);
    case 'awaiting-merge':
      return [...verbsOf(i), MERGE_REVIEW, OPEN_DIFF];
    case 'failed':
      return [{ kind: 'openDetails', label: 'Open handoff' }, ...verbsOf(i), VIEW_DECISION];
    case 'retrying':
      // Nothing to do while its resumed session runs but Verify now, which says so (bw-eptd.11) -- not even Hold
      // (bw-eptd.5: the webview menu's own Hold entry still applies there, the same pre-existing asymmetry Show Session
      // has, VERB_TABLE's own doc comment); a dead one that wrote no handoff is offered its verbs (bw-rzuv.3), as is one
      // owed a verify (bw-bzdf).
      return i.endedNoHandoff || i.verifyOwed ? verbsOf(i) : [VERIFY_NOW];
    case 'review':
    case 'verifying':
    case 'merging':
    case 'pr-open':
      // Show Session (bw-eptd.7): the session stays alive through verify and the merge queue, so it can be talked to there too.
      return verbsOf(i);
    case 'outside':
    case 'queued':
    case 'parked':
      return [VERIFY_NOW, holdAction(i)];
    case 'cleanup-pending':
      // Only ever a closed bead (heldStateOf): not holdable (HOLDABLE_STATES excludes it), nothing to verify.
      return [];
    case 'gated': {
      const criteria = i.gates.find((g) => g.gate === 'criteria' && !g.ok);
      const label = i.gates.find((g) => g.gate === 'label' && !g.ok);
      return [
        { kind: 'openDetails', label: label ? `Resolve: ${i.gateLabels[0] ?? label.detail}` : criteria ? 'Write acceptance criteria' : 'Open details' },
        VERIFY_NOW,
        holdAction(i),
      ];
    }
    case 'waiting': {
      const first = i.unmet[0];
      // verbsOf: Sling (bw-vddu, queued behind its blockers) and Hold, VERB_TABLE's verbs for `waiting`.
      return [...(first ? [{ kind: 'select' as const, label: `Open ${first}`, target: first }] : []), ...verbsOf(i)];
    }
    case 'deferred':
      return [{ kind: 'openDetails', label: 'Open details' }, VERIFY_NOW, holdAction(i)];
  }
}

/**
 * The batch the planner shows: the suggestion until the user edits it, then their ids, minus any no longer a
 * candidate (it was slung or taken elsewhere), plus `add` and minus `remove`, in rank order and no longer than
 * the free slots. Pure, so the page holds only the user's edit and derives the rest from the posted view.
 */
export function editBatch(view: DispatchView, edited: readonly string[] | undefined, change: { add?: string; remove?: string }): string[] {
  const chosen = new Set(edited ?? view.planner.batch);
  if (change.add !== undefined) {
    chosen.add(change.add);
  }
  if (change.remove !== undefined) {
    chosen.delete(change.remove);
  }
  return view.planner.candidates.map((c) => c.id).filter((id) => chosen.has(id)).slice(0, view.slots.free);
}

/**
 * "When this batch lands" (bw-1wr.10): the beads `batch` would open, `batchOpens` over the candidates'
 * posted OPENS, each with its title and state from `view.beads`. Pure, so the page re-derives it on every
 * edit of the batch.
 */
export function batchLands(view: DispatchView, batch: readonly string[]): PeekRef[] {
  const opens = new Map(view.planner.candidates.map((c) => [c.id, c.opens]));
  const rows = new Map(view.beads.map((b) => [b.id, b]));
  return batchOpens((id) => opens.get(id) ?? [], batch).map((id) => {
    const b = rows.get(id);
    return b ? { id, title: b.title, state: b.state } : { id, title: '' };
  });
}
