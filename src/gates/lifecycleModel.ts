/**
 * The Gates page's model (bw-uvke.1): today's lifecycle and its fixed gates, drawn from the project's real
 * settings. Read-only and pure: no VS Code, no fs. It states what docs/design/gates.md "Today" documents (bw-uvke.17):
 * ten checkpoints C1-C10, one per row of that table, grouped into the lifecycle's stages, and five gates whose
 * entries and modes are today's. Nothing here is configurable; the only project input is the settings the code
 * already reads (the `validations` table, `mergePath`, `onPostMergeFailure`).
 *
 * Vocabulary is the spec's: a *mode* is who must say yes and when (`GateMode`, policy.ts; today only `human-before`
 * and `automatic` occur), a *validation type* is what kind of check an entry runs (`check`, `human`).
 */

import { commandLimit, TIERS, type CommandTimeouts } from '../dispatch/commandLimits';
import { EVENT_MERGED, EVENT_MERGE_GATE, whereItRuns, type Validation } from '../dispatch/validations';
import type { MergePath, PostMergeFailure } from '../settings/projectSettings';
import type { Layer } from '../settings/settingsLayers';
import type { GateMode, GateName, GateSource, ResolvedGate, ResolvedLoop, ValidationType } from './policy';
import type { AreaRule, EffectiveGates } from './readPolicy';

/** The slice of the project's settings the page draws from. */
export interface LifecycleSettings {
  /** The effective validations table (`validationsOf`). */
  validations: readonly Validation[];
  mergePath: MergePath;
  onPostMergeFailure: PostMergeFailure;
}

export const DEFAULT_LIFECYCLE_SETTINGS: LifecycleSettings = { validations: [], mergePath: 'queue', onPostMergeFailure: 'revert' };

export type LifecycleGateId = 'plan' | 'launch' | 'merge' | 'afterMerge' | 'close';

export const LIFECYCLE_GATE_IDS: readonly LifecycleGateId[] = ['plan', 'launch', 'merge', 'afterMerge', 'close'];

export interface LifecycleStage {
  id: string;
  label: string;
  /** What is checked in this stage, in plain words (its checkpoints' summaries). */
  summary: string;
  /** The checkpoints (`C1`...) this stage holds. */
  checkpoints: string[];
  /** The gate drawn at this stage, if any. */
  gate?: LifecycleGateId;
  /** The fixed checks that run in this stage (gates.md "Today"). */
  builtIn: BuiltInCheck[];
}

/** One row of gates.md "Today" (`### The checkpoints`). */
export interface Checkpoint {
  id: string;
  /** The name in the table's first column, e.g. `Ready to merge`. */
  name: string;
  stage: string;
  /** One plain sentence: what is checked here. */
  summary: string;
}

export interface GateEntryView {
  /** The stage card this entry is drawn on (a gate's entries can sit on more than one stage). */
  stage: string;
  /** Who checks: a command, a person, an AI agent or a decision review. */
  type: ValidationType;
  mode: GateMode;
  /** What the entry is: a validation's name, or a short phrase for a human or fixed step. */
  label: string;
  /** One plain sentence on what happens and who acts. */
  detail: string;
  /** The label is a name from the project's validations table (shown as code). */
  validation?: true;
  /** What a validation runs, from the table. */
  commands?: string[];
  /** How often a human judged this entry (human entries that have a record). */
  history?: JudgmentHistory;
}

/** Fewest judgments before "never varied" means anything (bw-dqpn's rule, scripts/metrics/review-history.js). */
export const MIN_JUDGMENTS = 3;

/** How often a human judged an entry, and what they decided. */
export interface JudgmentHistory {
  judged: number;
  approvals: number;
  rejections: number;
  /** `candidate`: judged at least MIN_JUDGMENTS times and never differently; `varied`: both outcomes; `too-few` otherwise. */
  verdict: 'candidate' | 'varied' | 'too-few';
}

export function historyOf(approvals: number, rejections: number): JudgmentHistory {
  const judged = approvals + rejections;
  const verdict = approvals > 0 && rejections > 0 ? 'varied' : judged >= MIN_JUDGMENTS ? 'candidate' : 'too-few';
  return { judged, approvals, rejections, verdict };
}

function parseJudgment(raw: unknown): { criteria: unknown[]; deferred: Record<string, unknown> } | undefined {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (v && typeof v === 'object' && Array.isArray((v as { criteria?: unknown }).criteria)) {
      const d = (v as { deferred?: unknown }).deferred;
      return { criteria: (v as { criteria: unknown[] }).criteria, deferred: d && typeof d === 'object' ? (d as Record<string, unknown>) : {} };
    }
  } catch {
    // an unreadable value is not counted
  }
  return undefined;
}

/**
 * The history of the human's [review]-criterion judgments at Merge, from the beads' `review_approval` and
 * `review_rejection` metadata (as bw-dqpn counts them: one judgment per criterion listed; a criterion the human
 * deferred is a rejection).
 */
export function reviewCriteriaHistory(beads: readonly { metadata?: Record<string, unknown> }[]): JudgmentHistory {
  let approvals = 0;
  let rejections = 0;
  for (const b of beads) {
    const approval = parseJudgment(b.metadata?.review_approval);
    const rejection = parseJudgment(b.metadata?.review_rejection);
    if (rejection) {
      rejections += rejection.criteria.length;
    }
    if (approval) {
      // A deferred criterion is no longer in `criteria` (bw-rabb); an `anyway` one was merged unjudged and counts for neither.
      for (const n of new Set([...approval.criteria.map(String), ...Object.keys(approval.deferred)])) {
        if (Object.prototype.hasOwnProperty.call(approval.deferred, n)) {
          rejections++;
        } else {
          approvals++;
        }
      }
    }
  }
  return historyOf(approvals, rejections);
}

export interface GateView {
  id: LifecycleGateId;
  label: string;
  /** The stage this gate is drawn on. */
  stage: string;
  entries: GateEntryView[];
  /** The effective policy for the chosen scope (bw-uvke.5): each entry with its layer, lock and loosened state. For `close` it decides whether an agent session's own `bd close` asks the user (bw-kcwr). */
  policy?: ResolvedGate;
  /** The whole-project view only (bw-yswa): every configured area-scoped entry, which `policy` leaves out because no bead is in an area. */
  areaRules?: AreaRule[];
  /** The Merge gate only (bw-tfwx.16): every validation the project declares, with where it runs and who may ask for it. */
  validations?: ValidationRow[];
  /** How the loop runs at this gate, each setting with the layer it came from (bw-tfwx.8). */
  loop?: ResolvedLoop;
}

/** One validation of the project's table as the Merge gate shows it. */
export interface ValidationRow {
  name: string;
  /** `whereItRuns`: "this computer" or "GitHub CI: <workflow>[, job <job>]". */
  where: string;
  /** It runs at the gate on its own (the merge-gate event), so no one has to ask. Otherwise it is optional. */
  required: boolean;
  /** The project marked it `agentMayRequest`. */
  agentMayAsk: boolean;
}

/** A fixed check from gates.md "Today" that no setting changes: drawn on its stage, not part of a configurable gate. */
export interface BuiltInCheck extends GateEntryView {
  /** The checkpoint (`C3`...) whose row in "Today" lists it. A test matches the counts to the table's numbered items. */
  checkpoint: string;
}

/** A layer the policy could not read or had to ignore, and why: drawn once, near the top of the page (bw-qzkv). */
export interface LayerNotice {
  /** `unreadable`: a whole file or section could not be read (`EffectiveGates.warnings`); `ignored`: one gate dropped a layer's value. */
  kind: 'unreadable' | 'ignored';
  /** The gate the value was ignored for; absent for an unreadable layer. */
  gate?: string;
  /** For `ignored`, the layer whose value was dropped. */
  layer?: GateSource;
  /** For `unreadable`, what is ignored, as a noun phrase ("the user settings file"). */
  subject?: string;
  /** The subject is plural ("are ignored"). */
  plural?: boolean;
  /** Why it is ignored, in display words, finishing "… is ignored because": never a raw mode id or a parser message. */
  text: string;
  /** The raw reader detail (a parser message), shown behind a details control and never in the line. */
  detail?: string;
}

/** The readers already name layers user, project and local in their warnings (`layerName`), so the label is shown as it came. */
const WARNING_LAYER = (label: string): string => label;

/**
 * One reader warning (`EffectiveGates.warnings`, whose raw text `bw settings show` prints) as a page notice. The readers'
 * shapes are `<layer> settings: <what>, ignored`, `<bead> gate_override ...` and the resolver's two settings lines; anything
 * else keeps its raw text as the detail behind a generic line.
 */
export function noticeOfWarning(w: string): LayerNotice {
  const unreadable = (subject: string, text: string, detail?: string): LayerNotice => ({ kind: 'unreadable', subject, text, ...(/^they /.test(text) ? { plural: true } : {}), ...(detail !== undefined ? { detail } : {}) });
  let m = /^(\S+) settings: not valid JSON \((.*)\), ignored$/s.exec(w);
  if (m) { return unreadable(`the ${WARNING_LAYER(m[1])} settings file`, 'it is not valid JSON', m[2]); }
  m = /^(\S+) settings: not a JSON object, ignored$/.exec(w);
  if (m) { return unreadable(`the ${WARNING_LAYER(m[1])} settings file`, 'it is not a JSON object'); }
  m = /^(\S+) settings: gates must be an object, ignored$/.exec(w);
  if (m) { return unreadable(`the gates in the ${WARNING_LAYER(m[1])} settings`, 'they must be an object'); }
  m = /^(\S+) settings: gates\.(\S+) must be an object, ignored$/.exec(w);
  if (m) { return unreadable(`the ${m[2]} gate in the ${WARNING_LAYER(m[1])} settings`, 'it must be an object'); }
  m = /^(\S+) settings: areas must be an object, ignored$/.exec(w);
  if (m) { return unreadable(`the areas in the ${WARNING_LAYER(m[1])} settings`, 'they must be an object'); }
  m = /^(\S+) settings: area (.+) must be a non-empty list of paths, ignored$/.exec(w);
  if (m) { return unreadable(`the ${m[2]} area in the ${WARNING_LAYER(m[1])} settings`, 'it must be a non-empty list of paths'); }
  m = /^(\S+): gate_override is not valid JSON, ignored$/.exec(w);
  if (m) { return unreadable(`the gate override on ${m[1]}`, 'it is not valid JSON'); }
  m = /^(\S+): gate_override must be an object, ignored$/.exec(w);
  if (m) { return unreadable(`the gate override on ${m[1]}`, 'it must be an object'); }
  m = /^(\S+) gate_override settings: gates\.(\S+) must be an object, ignored$/.exec(w);
  if (m) { return unreadable(`the ${m[2]} gate in the gate override on ${m[1]}`, 'it must be an object'); }
  m = /^project settings: (\S+) ignored -- it constrains what a session may do \(R12\), so it is local and user only$/.exec(w);
  if (m) { return unreadable(`the project’s ${m[1]} setting`, 'it limits what a session may do, so only local and user settings can set it'); }
  m = /^(\S+) settings: (\S+) is invalid \(.*\), falling back to the next layer$/s.exec(w);
  if (m) { return unreadable(`the ${WARNING_LAYER(m[1])} value for ${m[2]}`, 'it is not a valid value', w); }
  return unreadable('a setting', 'it could not be used', w);
}

/** One command's time limit as the page shows and edits it (bw-nfrt). */
export interface TimeLimitRow {
  /** The `gateTimeouts` key: a command, or a tier name. */
  key: string;
  /** The effective limit. */
  minutes: number;
  /** The value the setting holds for this key; absent when the limit is built in. */
  set?: number;
}

export interface TimeLimits {
  rows: TimeLimitRow[];
  /** The layer the setting's values come from. */
  source: Layer;
}

/** A row per gate command, per tier, and per other key the setting names. */
export function timeLimitRows(commands: readonly string[], timeouts: CommandTimeouts = {}): TimeLimitRow[] {
  return [...new Set([...commands, ...TIERS, ...Object.keys(timeouts)])].map((key) => ({
    key,
    minutes: commandLimit(key, timeouts).ms / 60000,
    ...(Object.prototype.hasOwnProperty.call(timeouts, key) ? { set: timeouts[key] } : {}),
  }));
}

export interface Lifecycle {
  /** The commands' time limits (bw-nfrt); absent when the caller gives none. */
  timeLimits?: TimeLimits;
  stages: LifecycleStage[];
  checkpoints: Checkpoint[];
  gates: GateView[];
  /** Every layer that could not be read or was ignored, in one list (empty when all layers were usable). */
  notices: LayerNotice[];
}

/** The page's layer notices: the reader's warnings first, then each gate's ignored values. */
function layerNotices(effective: EffectiveGates | undefined, gates: readonly GateView[]): LayerNotice[] {
  if (!effective) {
    return [];
  }
  const notices: LayerNotice[] = effective.warnings.map(noticeOfWarning);
  for (const g of gates) {
    for (const i of g.policy?.ignored ?? []) {
      notices.push({ kind: 'ignored', gate: g.label, layer: i.layer, text: i.shown });
    }
  }
  return notices;
}

/** Today's checkpoints, in the table's order and the table's names. A test compares this list with the spec. */
export const CHECKPOINTS: readonly Checkpoint[] = [
  { id: 'C1', name: 'Plan', stage: 'plan', summary: 'The user approves the plan in chat. Beads need an id and acceptance criteria.' },
  { id: 'C2', name: 'Launch', stage: 'launch', summary: 'A bead starts only if it is eligible and there is room to run it.' },
  { id: 'C3', name: 'Session', stage: 'session', summary: 'The agent works under permission rules and guards; anything unusual asks the user.' },
  { id: 'C4', name: 'Handoff', stage: 'session', summary: 'The agent hands in evidence for every criterion, and the handoff is checked for shape.' },
  { id: 'C5', name: 'Verify', stage: 'verify', summary: 'Beadweaver merges the branch in a scratch copy and reruns the project’s build and tests.' },
  { id: 'C6', name: 'Ready to merge', stage: 'ready', summary: 'The user reads the evidence and chooses Merge or Reject.' },
  { id: 'C7', name: 'Merge', stage: 'merge', summary: 'The merge queue re-verifies against fresh main, then squashes and pushes.' },
  { id: 'C8', name: 'Done', stage: 'landed', summary: 'Post-merge validations run on main; a red main is reverted or fixed forward.' },
  { id: 'C9', name: 'Closed', stage: 'closed', summary: 'Close guards confirm the work is merged and the worktree is clean.' },
  { id: 'C10', name: 'Epic close', stage: 'closed', summary: 'An epic closes only when the user types confirm.' },
];

const auto = (stage: string, checkpoint: string, label: string, detail: string): BuiltInCheck => ({ stage, checkpoint, type: 'check', mode: 'automatic', label, detail });

/**
 * The fixed checks, one per numbered item in the "what is checked" cell of C3, C5 and C7 (and the single check of C4)
 * in gates.md "Today", in the table's order; a test compares the counts. Worded for a reader, not copied.
 */
export const BUILT_IN_CHECKS: readonly BuiltInCheck[] = [
  auto('session', 'C3', 'Permission rules', 'Agents can’t merge their own work into main or mark it Done; only the user’s Merge does that. Edits stay in the bead’s own copy of the code; anything else asks the user'),
  auto('session', 'C3', 'Guards on every session', 'Hooks block force-pushes, history rewrites, process kills and unsafe closes'),
  auto('session', 'C3', 'Stop guard', 'The session can’t end while it still owns an open bead'),
  auto('session', 'C3', 'Decision-log format', 'A new decision entry must carry Rule, Why, Rejected, Kind, Applies to and Revisit if'),
  { stage: 'session', checkpoint: 'C3', type: 'human', mode: 'human-before', label: 'Questions for the user', detail: 'The agent must ask the user about a candidate decision the bead does not name, a contradicted premise or extra scope. It drafts decision entries and Merge approves them. Not enforced by code' },
  auto('session', 'C4', 'Handoff check', 'Refused unless it has evidence for every criterion, a clean worktree and a commit beyond main'),
  auto('verify', 'C5', 'Handoff present', 'The handoff exists and says done'),
  auto('verify', 'C5', 'Acceptance evidence', 'Every criterion has evidence and none is marked not met; [review] criteria are only counted'),
  auto('verify', 'C5', 'Merge check', 'The branch merges onto main without a conflict'),
  auto('verify', 'C5', 'Build and tests', 'The project’s build and test commands rerun; with none configured, verify fails'),
  auto('verify', 'C5', 'Test integrity', 'No deleted tests, no new skip or only markers, no changed tests without a reason'),
  auto('verify', 'C5', 'Stealth leaks', 'Runs only in Stealth repos'),
  auto('merge', 'C7', 'Review approvals', 'Every [review] criterion must be approved, else the bead is Stuck'),
  auto('merge', 'C7', 'Remote branch check', 'The remote copy of the branch holds nothing the local branch lacks'),
  auto('merge', 'C7', 'Pull request opens', 'Stealth repos only: a pull request can be opened'),
  auto('merge', 'C7', 'Verify again', 'The verify checks rerun against a freshly fetched origin/main'),
  auto('merge', 'C7', 'Paused on a red main', 'If the only failures already fail on main, the bead waits until main moves'),
  auto('merge', 'C7', 'Sent back to the agent', 'A merge conflict or post-merge test failure returns to the bead’s own session; a changed diff returns for the user’s approval'),
  auto('merge', 'C7', 'Squash and push', 'Squashed and pushed, never forced; the kit reinstalls when kit/ changed'),
  auto('merge', 'C7', 'Squashed tree check', 'The squashed tree must equal the tree that was tested, else the bead is Stuck'),
];

const STAGES: readonly Omit<LifecycleStage, 'checkpoints' | 'summary' | 'builtIn'>[] = [
  { id: 'plan', label: 'Plan', gate: 'plan' },
  { id: 'launch', label: 'Launch', gate: 'launch' },
  { id: 'session', label: 'Session' },
  { id: 'verify', label: 'Verify' },
  { id: 'ready', label: 'Ready to merge', gate: 'merge' },
  { id: 'merge', label: 'Merge', gate: 'merge' },
  { id: 'landed', label: 'Done', gate: 'afterMerge' },
  { id: 'closed', label: 'Closed', gate: 'close' },
];

const isEvent = (v: Validation, on: string): boolean => v.trigger === 'event' && v.on === on;

const checkEntry = (stage: string, v: Validation, detail: string): GateEntryView => ({ stage, type: 'check', mode: 'automatic', label: v.name, detail, validation: true, commands: [...v.commands] });

/**
 * The page's model for `settings`: no settings gives today's defaults (empty validations table, queue merge path).
 * `effective` (the policy for the chosen scope, `effectiveGates`) puts each gate's resolved entries on it.
 */
export function buildLifecycle(settings: LifecycleSettings = DEFAULT_LIFECYCLE_SETTINGS, effective?: EffectiveGates, reviewHistory?: JudgmentHistory, timeLimits?: TimeLimits): Lifecycle {
  const mergeChecks = settings.validations.filter((v) => isEvent(v, EVENT_MERGE_GATE));
  const afterChecks = settings.validations.filter((v) => isEvent(v, EVENT_MERGED));

  const merge: GateEntryView[] = [
    { stage: 'ready', type: 'human', mode: 'human-before', label: 'Merge approval', detail: 'The user chooses Merge on a bead in Ready to merge' },
    { stage: 'ready', type: 'human', mode: 'human-before', label: 'Review criteria', detail: 'The user judges each [review] criterion before it merges', ...(reviewHistory ? { history: reviewHistory } : {}) },
    ...mergeChecks.map((v) => checkEntry('merge', v, 'Runs before merge: in verify, then again in the merge queue')),
  ];
  if (settings.mergePath === 'pr') {
    merge.push({ stage: 'merge', type: 'human', mode: 'human-before', label: 'PR review', detail: 'This project merges through a pull request, so the PR is reviewed' });
  }

  const afterMerge: GateEntryView[] = [
    ...afterChecks.map((v) => checkEntry('landed', v, 'Runs after each merge lands on main')),
    {
      stage: 'landed',
      type: 'check',
      mode: 'automatic',
      label: settings.onPostMergeFailure === 'fixForward' ? 'On red main: fix forward' : 'On red main: revert',
      detail: settings.onPostMergeFailure === 'fixForward' ? 'If main goes red, a new bead fixes it forward' : 'If main goes red, the culprit change is reverted',
    },
  ];

  const gates: GateView[] = [
    {
      id: 'plan',
      label: 'Plan',
      stage: 'plan',
      entries: [{ stage: 'plan', type: 'human', mode: 'human-before', label: 'Plan approval', detail: 'The user says yes in the planning conversation' }],
    },
    {
      id: 'launch',
      label: 'Launch',
      stage: 'launch',
      entries: [{ stage: 'launch', type: 'check', mode: 'automatic', label: 'Launch checks', detail: 'The bead is ready, a pool unit is free and there is session capacity' }],
    },
    { id: 'merge', label: 'Merge', stage: 'merge', entries: merge },
    { id: 'afterMerge', label: 'After merge', stage: 'landed', entries: afterMerge },
    {
      id: 'close',
      label: 'Close',
      stage: 'closed',
      entries: [
        { stage: 'closed', type: 'check', mode: 'automatic', label: 'Bead close', detail: 'Closes by itself once the merge queue lands it' },
        { stage: 'closed', type: 'human', mode: 'human-before', label: 'Epic close', detail: 'Closes only when the user says yes' },
      ],
    },
  ];

  const checkpoints = CHECKPOINTS.map((c) => ({ ...c }));
  const pool: ValidationRow[] = settings.validations.map((v) => ({ name: v.name, where: whereItRuns(v), required: isEvent(v, EVENT_MERGE_GATE), agentMayAsk: v.agentMayRequest === true }));
  const withPolicy = (effective ? gates.map((g) => (g.id in effective.policy ? { ...g, policy: effective.policy[g.id as GateName], ...(effective.wholeProject ? { areaRules: effective.areaRules?.[g.id as GateName] ?? [] } : {}), ...(effective.loops?.[g.id as GateName] ? { loop: effective.loops[g.id as GateName] } : {}) } : g)) : gates)
    .map((g) => (g.id === 'merge' ? { ...g, validations: pool } : g));
  return {
    notices: layerNotices(effective, withPolicy),
    ...(timeLimits ? { timeLimits } : {}),
    stages: STAGES.map((s) => {
      const own = checkpoints.filter((c) => c.stage === s.id);
      return { ...s, summary: own.map((c) => c.summary).join(' '), checkpoints: own.map((c) => c.id), builtIn: BUILT_IN_CHECKS.filter((c) => c.stage === s.id).map((c) => ({ ...c })) };
    }),
    checkpoints,
    gates: withPolicy,
  };
}

/** A gate's strictest mode: `human-before` when any entry waits for a human first, else `automatic`. */
export function gateMode(gate: GateView): GateMode {
  return gate.entries.some((e) => e.mode === 'human-before') ? 'human-before' : 'automatic';
}
