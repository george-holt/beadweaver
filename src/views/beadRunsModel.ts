/**
 * The bead panel's Runs list (bw-vezu, docs/design/checks.md "Runs on the bead panel"): every run Beadweaver started for
 * a bead, in time order, in two groups -- Merge gate (Build and tests, Re-check, the AI review, the verify the bead was
 * handed off through) and After merge (each run on main that covered the bead's commit). Each run expands to its steps as
 * in the Checks view; a failed run names its failed step on the row, so it needs no click. The separate Verify and AI review
 * sections of the panel are folded in: a run row opens its log, the findings sit under the AI review row.
 * Pure, no `vscode` import: it is unit-tested without a host.
 */

import type { AiReviewRecord } from '../dispatch/aiReview';
import { LIVE_RUN_MS, type RunRecord } from '../dispatch/runRecord';
import { runSteps, stepSummary, type RunStep } from '../dispatch/runSteps';
import { agentRunsOf, foldAgentRuns, isAgentRun, SESSION_GROUP_TITLE, type AgentRun, type AgentRunFold } from '../dispatch/sessionRuns';
import { formatDuration, kindLabel } from './backgroundRunsModel';

export type BeadRunGroupId = 'merge-gate' | 'after-merge' | 'session';

/** `session` (bw-dnek) is what the agent ran in its own session: listed, never evidence, and headed so. */
export const GROUP_TITLE: Record<BeadRunGroupId, string> = { 'merge-gate': 'Merge gate', 'after-merge': 'After merge', session: SESSION_GROUP_TITLE };

/** The checks that gate a merge: what their record's `check` or `source` says. Every other run Beadweaver starts is on main. */
const GATE_CHECKS: ReadonlySet<string> = new Set(['verify', 'queue', 'batch']);

/** `recorded`: a verify result that is only text (written before verify kept a structured result), so it has no verdict to state. */
export type BeadRunState = 'running' | 'passed' | 'failed' | 'stopped' | 'could-not-run' | 'recorded';

export interface BeadRunFinding {
  severity: string;
  summary: string;
  place?: string;
}

export interface BeadRunRow {
  /** `run:<record id>`, `verify`, or `ai-review`: the page's stable key for the row. */
  id: string;
  group: BeadRunGroupId;
  kind: 'run' | 'verify' | 'ai-review' | 'session';
  /** What the run is called (the Checks view's names: Build and tests, Re-check, Post-merge check ...). */
  label: string;
  state: BeadRunState;
  /** The state in words: "passed in 4m", "failed in 1m", "running 3m", "could not run: ...". Never colour alone. */
  stateWords: string;
  /** Epoch ms the run started: the list's order. */
  at: number;
  logPath?: string;
  steps: RunStep[];
  /** "failed at step 3 of 5: npm test" or "step 3 of 5: npm test": shown on the row, so a failed step needs no click. */
  stepWords?: string;
  /** Lines of detail under the row's words: the verify reason and its checks, the review's effort and cost. */
  details: string[];
  /** After merge: "covers 3 beads" for a run that covered several. */
  coversWords?: string;
  /** The AI review's findings, shown under its row. */
  findings?: BeadRunFinding[];
  /** Session group: how many times the agent ran this command (one row per command). */
  count?: number;
  /** Session group: each run of a command the agent ran more than once, oldest first, shown when the row expands. */
  sessionRuns?: Array<Pick<AgentRun, 'id' | 'state' | 'logPath'> & { stateWords: string }>;
}

export interface BeadRunGroup {
  id: BeadRunGroupId;
  title: string;
  runs: BeadRunRow[];
}

export interface BeadRunsView {
  groups: BeadRunGroup[];
  /** Whether there is nothing to list. */
  empty: boolean;
}

/** What `metadata.verify` held, parsed by the caller (the page keeps showing a verify with no run record). */
export interface VerifyNote {
  passed?: boolean;
  /** The line the panel always showed: "Verify: passed (at)" or "Verify: FAILED (at): reason". */
  headline: string;
  /** `checkSummary` of the checks that ran, when any were recorded. */
  checks?: string;
  logPath?: string;
  at?: string;
}

export interface BeadRunsInput {
  beadId: string;
  now: number;
  /** Every run record in the project's run directory (`listRuns`); this picks the bead's own. */
  records: readonly RunRecord[];
  /** Whether a run on main covered the bead's merged commit (a git ancestry check, done by the host); absent, only a run that names the bead counts. */
  covers?: (commit: string) => boolean;
  /** Whether the bead has merged (its `merged_commit` is recorded): the After merge group is empty until it has. */
  merged?: boolean;
  verify?: VerifyNote;
  review?: AiReviewRecord;
}

const stateOfRecord = (r: RunRecord): BeadRunState => (r.couldNotRun !== undefined && r.state === 'failed' ? 'could-not-run' : r.state);

function words(r: RunRecord, now: number): string {
  const state = stateOfRecord(r);
  if (state === 'running') {
    return `running ${formatDuration(now - Date.parse(r.startedAt))}`;
  }
  if (state === 'could-not-run') {
    return `could not run: ${r.couldNotRun}`;
  }
  const took = r.endedAt ? ` in ${formatDuration(Date.parse(r.endedAt) - Date.parse(r.startedAt))}` : '';
  return `${state}${took}`;
}

function runRow(r: RunRecord, group: BeadRunGroupId, now: number): BeadRunRow {
  const steps = runSteps(r, now);
  const stepWords = r.couldNotRun !== undefined ? undefined : stepSummary(steps, r.state);
  const covered = r.beads.length > 1 ? `covers ${r.beads.length} beads` : undefined;
  return {
    id: `run:${r.id}`,
    group,
    kind: 'run',
    label: kindLabel(GATE_CHECKS.has(r.source) ? r.source : r.check || r.source),
    state: stateOfRecord(r),
    stateWords: words(r, now),
    at: Date.parse(r.startedAt),
    logPath: r.log,
    steps,
    ...(stepWords ? { stepWords } : {}),
    details: [],
    ...(group === 'after-merge' && covered ? { coversWords: covered } : {}),
  };
}

/** A run is live only for a day: a record still marked running after that is a host that died, shown as stopped. */
function settle(r: RunRecord, now: number): RunRecord {
  return r.state === 'running' && now - Date.parse(r.startedAt) >= LIVE_RUN_MS ? { ...r, state: 'stopped' } : r;
}

function verifyRow(v: VerifyNote): BeadRunRow {
  const at = v.at ? Date.parse(v.at) : NaN;
  return {
    id: 'verify',
    group: 'merge-gate',
    kind: 'verify',
    label: 'Build and tests',
    state: v.passed === undefined ? 'recorded' : v.passed ? 'passed' : 'failed',
    stateWords: v.passed === undefined ? 'recorded' : v.passed ? 'passed' : 'failed',
    at: Number.isNaN(at) ? 0 : at,
    ...(v.logPath ? { logPath: v.logPath } : {}),
    steps: [],
    details: [v.headline, ...(v.checks ? [v.checks] : [])],
  };
}

function reviewRow(review: AiReviewRecord, after: number): BeadRunRow {
  const at = Date.parse(review.at);
  const high = review.findings.some((f) => f.severity === 'high');
  const state: BeadRunState = review.error ? 'could-not-run' : high ? 'failed' : 'passed';
  const stateWords = review.error
    ? `could not run: ${review.error}`
    : review.findings.length === 0
      ? 'passed: found nothing'
      : `${high ? 'failed' : 'passed'}: ${review.findings.length} finding${review.findings.length === 1 ? '' : 's'}`;
  return {
    id: 'ai-review',
    group: 'merge-gate',
    kind: 'ai-review',
    label: 'AI review',
    state,
    stateWords,
    at: Number.isNaN(at) ? after : at,
    steps: [],
    details: [`Effort ${review.effort}, holds at ${review.holdAt}. Cost: $${review.cost.toFixed(2)}`],
    findings: review.findings.map((f) => ({ severity: f.severity, summary: f.summary, ...(f.file ? { place: `${f.file}${f.line !== undefined ? `:${f.line}` : ''}` } : {}) })),
  };
}

/** One command the agent ran: a row with its own log, or, when it ran it more than once, a row with a count that expands to each run. */
function sessionRow(f: AgentRunFold): BeadRunRow {
  return {
    id: `session:${f.command}`,
    group: 'session',
    kind: 'session',
    label: f.command,
    state: f.latest.state,
    stateWords: f.words,
    at: f.latest.at,
    logPath: f.latest.logPath,
    steps: [],
    details: [],
    count: f.count,
    ...(f.count > 1 ? { sessionRuns: f.runs.map((r) => ({ id: r.id, state: r.state, logPath: r.logPath, stateWords: r.words })) } : {}),
  };
}

export function beadRuns(input: BeadRunsInput): BeadRunsView {
  // The agent's own runs are a group of their own: never in the Merge gate, never After merge (they are not evidence).
  const mine = input.records.filter((r) => !isAgentRun(r)).map((r) => settle(r, input.now));
  const gate = mine.filter((r) => (GATE_CHECKS.has(r.source) || GATE_CHECKS.has(r.check)) && r.beads.includes(input.beadId));
  // A run on main belongs to the bead when it names it, or covered the commit the bead merged as.
  const onMain = input.merged
    ? mine.filter((r) => !GATE_CHECKS.has(r.source) && !GATE_CHECKS.has(r.check) && (r.beads.includes(input.beadId) || (r.commit !== undefined && input.covers?.(r.commit) === true)))
    : [];
  const sessionRows = foldAgentRuns(agentRunsOf(input.records, input.beadId, input.now)).map(sessionRow);
  const gateRows = gate.map((r) => runRow(r, 'merge-gate', input.now));
  // A verify with no run record of its own (one from before records were kept) keeps its row; with one, the record is the row.
  const hasVerifyRun = gate.some((r) => r.source === 'verify' || r.check === 'verify');
  if (input.verify && !hasVerifyRun) {
    gateRows.push(verifyRow(input.verify));
  } else if (input.verify) {
    const last = [...gateRows].reverse().find((r) => r.label === 'Build and tests');
    last?.details.push(input.verify.headline, ...(input.verify.checks ? [input.verify.checks] : []));
  }
  if (input.review) {
    gateRows.push(reviewRow(input.review, Math.max(0, ...gateRows.map((r) => r.at))));
  }
  const byTime = (a: BeadRunRow, b: BeadRunRow): number => a.at - b.at;
  const groups: BeadRunGroup[] = [
    { id: 'merge-gate', title: GROUP_TITLE['merge-gate'], runs: gateRows.sort(byTime) },
    { id: 'after-merge', title: GROUP_TITLE['after-merge'], runs: onMain.map((r) => runRow(r, 'after-merge', input.now)).sort(byTime) },
    // Only when the agent ran something: the other two groups are always there, this one is not a gate.
    ...(sessionRows.length > 0 ? [{ id: 'session' as const, title: GROUP_TITLE.session, runs: sessionRows }] : []),
  ];
  return { groups, empty: groups.every((g) => g.runs.length === 0) };
}

/** A key the list answers. */
export type TreeKey = 'ArrowDown' | 'ArrowUp' | 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End' | 'Enter';

export interface TreeItemState {
  /** The item's depth: 1 a group, 2 a run, 3 a step. */
  level: number;
  expandable: boolean;
  expanded: boolean;
  /** Whether Enter on it opens a log. */
  opensLog: boolean;
}

export type TreeMove = { focus: number } | { expand: number } | { collapse: number } | { open: number } | undefined;

/**
 * The keyboard rules of the Runs list as the page's script carries them (the script embeds this text, so what is tested
 * here is what runs there, with no browser): arrow keys move, Right opens a group or run and then steps into it, Left
 * closes it and then steps out to its parent, Enter opens the log of a run or step (a group it opens or closes).
 * `items` are the visible items in document order; `at` is the focused one.
 */
export const TREE_MOVE_SOURCE = `function treeMove(items, at, key) {
  var item = items[at];
  if (!item) { return items.length > 0 ? { focus: 0 } : undefined; }
  if (key === 'ArrowDown') { return at + 1 < items.length ? { focus: at + 1 } : undefined; }
  if (key === 'ArrowUp') { return at > 0 ? { focus: at - 1 } : undefined; }
  if (key === 'Home') { return { focus: 0 }; }
  if (key === 'End') { return { focus: items.length - 1 }; }
  if (key === 'ArrowRight') {
    if (item.expandable && !item.expanded) { return { expand: at }; }
    return item.expandable && items[at + 1] && items[at + 1].level > item.level ? { focus: at + 1 } : undefined;
  }
  if (key === 'ArrowLeft') {
    if (item.expandable && item.expanded) { return { collapse: at }; }
    for (var i = at - 1; i >= 0; i--) { if (items[i].level < item.level) { return { focus: i }; } }
    return undefined;
  }
  if (key === 'Enter') {
    if (item.opensLog) { return { open: at }; }
    return item.expandable ? (item.expanded ? { collapse: at } : { expand: at }) : undefined;
  }
  return undefined;
}`;

export const treeMove = new Function(`return ${TREE_MOVE_SOURCE}`)() as (items: readonly TreeItemState[], at: number, key: TreeKey) => TreeMove;
