/**
 * The bead page (bw-yzwf.9, rebuilt bw-sjkr; docs/design/bd-ui.md): a bead card, then what came back when there is
 * something, what is asked, the bead's relations and its record. Pure rendering, no `vscode` import. The result is drawn
 * with the Merge screen's own row renderers (decisionHtml.ts) and is read-only here: deciding happens on that screen.
 */
import { BeadComment, Dependent, Issue } from '../backend/types';
import { billOf, whyOf } from '../dispatch/bill';
import { applyPriceMultiplier, validPriceMultiplier } from '../dispatch/apiBudget';
import type { CapacityReading } from '../dispatch/capacity';
import { CapacityCost, isPlanOnly, PLAN_PRICE_LABEL, PLAN_PRICE_NOTE, planShareRows, storedPlanShareOf, usesPlanCapacity } from '../dispatch/capacityCost';
import { ExtraUsageCost, extraUsageOfIssue, extraUsageText } from '../dispatch/extraUsage';
import {
  approvedReviewCriteria, customerValueFor, HANDOFF_KEYS, isFailureWait, LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_QUEUED, LABEL_RUNNING, LABEL_VERIFYING, LABEL_WAITING,
  META_BILLING_MODE, META_DISPATCH_STARTED_AT, META_DISPATCH_USAGE, META_DX_NOTE, META_DX_RATING, META_HANDOFF_AT, META_MERGED_COMMIT, META_RETRY_COUNT,
  META_REVIEW_APPROVAL, META_REVIEW_REJECTION, META_VERIFY, META_VERIFY_OVERRIDE, userLabels, verifyOverrideOf,
} from '../dispatch/conventions';
import { costExplanationOf, META_COST_EXPLANATION } from '../dispatch/costExplanation';
import { eventsFromComments } from '../dispatch/events';
import { MIN_PEERS, OutlierPrefs, outlierOf, PeerBaseline } from '../dispatch/estimate';
import { gateOverrideOf, META_GATE_OVERRIDE } from '../gates/writePolicy';
import { CostTimelineResult } from '../dispatch/costTimeline';
import { META_AI_REVIEW, readAiReview } from '../dispatch/aiReview';
import { CheckResult, checkSummary } from '../dispatch/verify';
import { STATE_PRESENTATION } from '../dispatch/model/dispatch';
import type { RunRecord } from '../dispatch/runRecord';
import type { FilesChanged } from '../dispatch/filesChanged';
import { BeadRunsView, beadRuns, VerifyNote } from './beadRunsModel';
import { RUNS_SCRIPT, RUNS_STYLE, runsSection } from './beadRunsHtml';
import { TestRunRecord, TimelineEntry, TimelineEntryKind } from '../dispatch/model/timeline';
import { dispatchLabelOf, formatTimelineDuration, Handoff, readHandoff, timelineEntriesOf } from './beadPanelModel';
import { BEAD_FORM_STYLE, beadStateBadge, BeadFormMode, BeadLookup, BeadPageParts, DEPENDENCY_WORDS, FORM_SCRIPT, renderBeadForm, STATUS_WORDS } from './beadForm';
import { fieldsOf, inheritedOf } from './beadFormModel';
import { contextAttr } from './beadContext';
import { linkifyBeadIds, MentionResolver, RESOLVE_NONE } from './beadMentions';
import { EXPLAIN_SCRIPT, explanationBlock, ExplanationView } from './costExplanationHtml';
import {
  DecisionData, DecisionDemoItem, FILE_LINK_SCRIPT, foldResultRow, foldRow, group, ic, ICON_DEFS, OPEN_LOG_SCRIPT, RESULT_VARS, resultRowsOf, ROW_STYLE, RUN_LINK_SCRIPT, runSummary,
} from './decisionHtml';
import { formatDuration } from './dispatchGraphModel';
import { PATH_ACTIONS_SCRIPT } from './evidencePathHtml';
import { esc, PANEL_STYLE, ZOOM_SOURCE } from './html';
import { pageStateScript } from './pageState';
import { usd } from './money';
import { shortTime, shortTimesIn } from './shortTime';
import type { StateOf } from './issuesListHtml';

/** What the Bill compares a bead's cost against (bw-stxq.6). */
export interface PeerComparison {
  baseline: PeerBaseline;
  prefs: OutlierPrefs;
}

export type BeadPanelState =
  | {
      kind: 'bead';
      issue: Issue;
      comments?: BeadComment[];
      dependents?: Dependent[];
      testRuns?: TestRunRecord[];
      /** One per session the bead ever ran (bw-uzkw.2), for the Why section; undefined when nothing has read them yet. */
      costTimelines?: CostTimelineResult[];
      /** The bead branch's first commit time, for the Why section's "spend before first commit". */
      firstCommitAt?: string;
      /** The explanation half of the Why section (bw-uzkw.4): the investigation's own cost, a refused launch. */
      explanation?: ExplanationView;
      /** Every user label in the store, offered under the Labels field (bw-mxvu). */
      knownLabels?: string[];
      /** The bead's parent, read for the judgments the form shows as inherited (bw-1wr.16); undefined when it has none or the read failed. */
      epic?: Issue;
      /** `beadweaver.cost.priceMultiplier` (bw-stxq.8), applied to an API-billed bead's figure; 1 (list price) when absent. */
      priceMultiplier?: number;
      /** The bead's issue-type peers and the outlier thresholds (bw-stxq.6); undefined when nothing has read them. */
      peers?: PeerComparison;
      /** What the capacity history says a token costs in the week and the 5-hour window (bw-stxq.2); undefined with no readings kept. */
      capacityCost?: CapacityCost;
      /** The capacity reading history (bw-stxq.4): with the bead's call timelines, says whether its calls crossed into extra usage. */
      readings?: readonly CapacityReading[];
      /** The run records of the project (`listRuns`, bw-vezu): the Runs list picks this bead's own; none when nothing has read them. */
      runs?: RunRecord[];
      /** The commits among `runs` that contain this bead's merged commit (a git ancestry read): the After merge group. */
      coveredCommits?: ReadonlySet<string>;
      /** Epoch ms the page is drawn at: how long a live run has run. Defaults to now; tests fix it. */
      now?: number;
      /** Open scrolled to the Runs list (Show All Runs for This Bead, bw-vezu). */
      focusRuns?: boolean;
      /** Titles and statuses of other beads, for the relation rows. */
      lookup?: BeadLookup;
      /** The result rows' reads, as the Merge screen takes them. */
      files?: FilesChanged | { kind: 'loading' };
      branchTip?: string;
      fileExists?: (rel: string) => boolean;
      folderExists?: (rel: string) => boolean;
      mediaFor?: (rel: string) => DecisionDemoItem | undefined;
    }
  | { kind: 'create'; mode: BeadFormMode & { kind: 'create' }; knownLabels?: string[] }
  | { kind: 'message'; text: string };

type BeadState = Extract<BeadPanelState, { kind: 'bead' }>;

const STYLE = `
  ${PANEL_STYLE}
  :root { --fw-regular: 400; --fw-semibold: 600; --r-chip: var(--r-menu-item, 4px); }
  ${RESULT_VARS}
  ${ROW_STYLE}
  /* Room for the card beside the 900px column on a wide editor. */
  body { max-width: 1360px; }
  .met { color: var(--vscode-testing-iconPassed); }
  code { font-family: var(--vscode-editor-font-family); }
  .tl-source { font-size: var(--fs-meta); }
  .tl-outcome-failed { color: var(--vscode-testing-iconFailed); }
  .row-body h2 { font-size: var(--fs-meta); margin: 10px 0 4px; }
  .result { border: 1px solid var(--bw-line); border-left-width: 3px; border-radius: var(--r-box, 6px); padding: 12px 16px; background: var(--vscode-editorWidget-background, transparent); }
  .result.state-pass { border-left-color: var(--vscode-testing-iconPassed); }
  .result.state-warn { border-left-color: var(--bw-warn); }
  .result.state-fail { border-left-color: var(--vscode-testing-iconFailed); }
  .headline { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
  .headline > span { flex: 1; min-width: 200px; }
  .headline .file-add, .headline .file-del { white-space: nowrap; }
  .result dl { display: grid; grid-template-columns: max-content 1fr; gap: 3px 14px; margin: 10px 0 0; }
  .result dt { color: var(--vscode-descriptionForeground); }
  .result dd { margin: 0; }
  .result blockquote { margin: 8px 0 0; padding: 4px 12px; border-left: 2px solid var(--bw-line); white-space: pre-wrap; }
  .result .rows { margin-top: 12px; }
  .comment { margin: 6px 0 10px; white-space: pre-wrap; }
  ${BEAD_FORM_STYLE}
  ${RUNS_STYLE}
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A stored JSON object, or an already-decoded one; {} for anything else. */
function recordOf(raw: unknown): Record<string, unknown> {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Word + icon per kind (docs/design/progress.md): the word alone already carries the meaning
 * (colour-never-the-only-signal, bd memory); the icon is a glance-level reinforcement of it. */
const TIMELINE_KIND: Record<TimelineEntryKind, { word: string; icon: string }> = {
  phase: { word: 'Phase', icon: '◆' },
  step: { word: 'Step', icon: '▸' },
  'test-run': { word: 'Test run', icon: '▤' },
};

function timelineRow(e: TimelineEntry): string {
  const kind = TIMELINE_KIND[e.kind];
  const name = e.ac !== undefined && e.behavior !== undefined ? `${e.ac}.${e.behavior} ${e.label}` : e.label;
  const duration = e.durationMs !== undefined ? formatTimelineDuration(e.durationMs) : 'in progress';
  const sourceWord = e.source === 'reported' ? 'reported' : 'observed';
  const outcomeClass = e.outcome === 'failed' ? ' class="tl-outcome-failed"' : '';
  return `<tr><td>${kind.icon} ${esc(kind.word)}</td><td>${esc(name)}</td><td>${esc(duration)}</td><td class="tl-source">${esc(sourceWord)}</td><td${outcomeClass}>${e.outcome ? esc(e.outcome) : ''}</td></tr>`;
}

/** The bead's progress timeline (bw-ajwn.5, docs/design/progress.md). */
function timelineSection(entries: TimelineEntry[]): string {
  if (entries.length === 0) {
    return section('Timeline', empty('No progress recorded'));
  }
  return section('Timeline', `<table><tr><th>Kind</th><th>AC.behavior / name</th><th>Duration</th><th>Source</th><th>Outcome</th></tr>${entries.map(timelineRow).join('')}</table>`);
}

/**
 * The Comments row: the bead's comments plus an Add comment box (bw-yzwf.12), wired by `FORM_SCRIPT`. No per-comment
 * Edit or Delete: bd 1.3.1 has neither (`bd comments` offers only `add`), so the panel says so
 * rather than reaching past bd into the database (the comments also carry the `bw-event` journal).
 */
function commentsRow(comments: BeadComment[], now: number): string {
  const rows = comments.length
    ? comments
        .map((c) => `<p class="comment">${c.author ? `<strong>${esc(c.author)}</strong> ` : ''}${c.createdAt ? `<span class="muted">${esc(shortTime(c.createdAt, now))}</span>` : ''}<br>${esc(c.text)}</p>`)
        .join('')
    : empty('No comments.');
  const add = `<div class="comment-add">
<label for="bf-comment">Add a comment</label>
<textarea id="bf-comment"></textarea>
<p><button type="button" class="btn btn-secondary" id="bf-add-comment">Add comment</button></p>
<p class="muted">Comments are append-only: bd has no command to edit or delete a comment.</p>
</div>`;
  const last = comments[comments.length - 1];
  const summary = last ? `<strong>${comments.length}</strong>${[last.author, last.createdAt ? shortTime(last.createdAt, now) : ''].filter(Boolean).map((s) => `, ${esc(s as string)}`).join('')}` : 'None';
  return foldRow('comments', 'Comments', ic('note', 'quiet'), summary, `${rows}\n${add}`);
}

const isCheckResult = (e: unknown): e is CheckResult => {
  const c = e as CheckResult | null;
  return !!c && typeof c.name === 'string' && typeof c.ok === 'boolean' && typeof c.detail === 'string';
};

/**
 * What `metadata.verify` says, for the Runs list (bw-vezu): the verdict line the panel always showed, the checks that ran
 * (bw-jmqz.2, e.g. "Verified: rerun, handoff, evidence, integrity (4 of 4)": lets a customer who switched a check off see a
 * green state that is not a full one) and the log it kept. A value that is not JSON is shown as recorded, with no verdict.
 */
function verifyNoteOf(issue: Issue, now: number): VerifyNote | undefined {
  const v = issue.metadata?.[META_VERIFY];
  const raw = typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v);
  if (raw === '') {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as { passed?: unknown; reason?: unknown; at?: unknown; logPath?: unknown; checks?: unknown };
    const when = typeof parsed.at === 'string' ? ` (${shortTime(parsed.at, now)})` : '';
    const checks = Array.isArray(parsed.checks) ? parsed.checks.filter(isCheckResult) : [];
    return {
      passed: parsed.passed === true,
      headline:
        parsed.passed === true
          ? `Verify: passed${when}`
          : `Verify: FAILED${when}${typeof parsed.reason === 'string' && parsed.reason !== '' ? `: ${parsed.reason}` : ''}`,
      ...(checks.length > 0 ? { checks: checkSummary(checks) } : {}),
      ...(typeof parsed.logPath === 'string' && parsed.logPath !== '' ? { logPath: parsed.logPath } : {}),
      ...(typeof parsed.at === 'string' ? { at: parsed.at } : {}),
    };
  } catch {
    return { headline: raw };
  }
}

/**
 * Every run Beadweaver started for this bead, with the verify result and the AI review folded in (bw-vezu): the log opens
 * from the run's row and the review's findings sit under its row, so the panel has no separate Verify or AI review section.
 */
function runsViewOf(state: BeadState, now: number): BeadRunsView {
  const { issue } = state;
  return beadRuns({
    beadId: issue.id,
    now,
    records: state.runs ?? [],
    merged: textOf(issue.metadata?.[META_MERGED_COMMIT]) !== '',
    covers: (commit) => state.coveredCommits?.has(commit) === true,
    verify: verifyNoteOf(issue, now),
    review: readAiReview(issue.metadata?.[META_AI_REVIEW]),
  });
}

/** Timeline and Runs in one row; absent on a bead that has neither. */
function activityRow(state: BeadState, now: number): string {
  const entries = timelineEntriesOf(state.comments ?? [], state.testRuns ?? []);
  const view = runsViewOf(state, now);
  const focus = state.focusRuns === true;
  if (entries.length === 0 && view.empty && !focus) {
    return '';
  }
  const runs = view.groups.flatMap((g) => g.runs);
  const failed = runs.filter((r) => r.state === 'failed').length;
  const summary = [
    runs.length > 0 ? `<strong>${plural(runs.length, 'run')}</strong>${failed > 0 ? ` (${failed} failed)` : ''}` : 'No runs',
    entries.length > 0 ? plural(entries.length, 'progress entry', 'progress entries') : '',
  ].filter(Boolean).join(' · ');
  return foldRow('activity', 'Activity', ic('run', 'quiet'), summary, `${timelineSection(entries)}\n${runsSection(view, focus)}`, focus);
}

/**
 * What a dispatched bead cost (bw-jmqz.3): wall-clock, retries, human interactions, tokens and dollars, each
 * shown only when `billOf` recorded it (human interactions is the exception: always shown, 0 when there were none).
 */
function billSection(issue: Issue, priceMultiplier = 1, peers?: PeerComparison, capacityCost?: CapacityCost, extraUsage?: ExtraUsageCost): string {
  const bill = billOf(issue);
  const rows: string[] = [];
  if (bill.wallClockMs !== undefined) {
    rows.push(`<tr><th>Wall-clock</th><td>${esc(formatDuration(bill.wallClockMs))}</td></tr>`);
  }
  if (bill.retries !== undefined) {
    rows.push(`<tr><th>Retries</th><td>${esc(String(bill.retries))}</td></tr>`);
  }
  rows.push(`<tr><th>User interactions</th><td>${esc(String(bill.humanInteractions))}</td></tr>`);
  if (bill.usage) {
    const tokens = bill.usage.input_tokens + bill.usage.output_tokens + bill.usage.cache_read_input_tokens + bill.usage.cache_creation_input_tokens;
    if (usesPlanCapacity(issue)) {
      // Plan (bw-stxq.2): no dollar charge was paid; the bead's share of the capacity it used. A plan + extra usage bead
      // shows the same rows, plus its extra usage in dollars only when its own calls crossed into it (bw-stxq.4).
      for (const [label, value] of planShareRows(tokens, capacityCost, storedPlanShareOf(issue))) {
        rows.push(`<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`);
      }
      if (extraUsage) {
        rows.push(`<tr><th>Extra usage</th><td>${esc(extraUsageText(extraUsage))}</td></tr>`);
      }
    } else if (issue.metadata?.[META_BILLING_MODE] === 'api') {
      // API billing (bw-stxq.8): the figure is a real charge, at the user's rate.
      const m = validPriceMultiplier(priceMultiplier);
      const note = m === 1 ? '' : ` <span class="muted">(list price ${esc(usd(bill.usage.total_cost_usd))} × ${esc(String(m))})</span>`;
      rows.push(`<tr><th>Charge</th><td>${esc(usd(applyPriceMultiplier(bill.usage.total_cost_usd, m)))}${note}</td></tr>`);
    } else {
      rows.push(`<tr><th>Cost</th><td>${esc(usd(bill.usage.total_cost_usd))}</td></tr>`);
    }
    rows.push(`<tr><th>Tokens</th><td>${esc(tokens.toLocaleString())}</td></tr>`);
  }
  const peerBlock = bill.usage && peers ? peerComparison(issue, bill.usage.total_cost_usd, peers, priceMultiplier) : { row: '', suggestion: '' };
  return section('Costs', `<table>${rows.join('')}${peerBlock.row}</table>${peerBlock.suggestion}`);
}

/**
 * The bead's cost against its issue type's peers (bw-stxq.6): the multiple of the usual cost, shown as that multiple
 * (a plan has no dollars to show), with the usual charge added in API billing. An outlier, with no explanation yet,
 * gets a suggestion and a button to Explain the cost; nothing launches until the user presses it. Below the peer
 * minimum the count is shown and nothing is judged.
 */
function peerComparison(issue: Issue, costUsd: number, { baseline, prefs }: PeerComparison, priceMultiplier: number): { row: string; suggestion: string } {
  const none = { row: '', suggestion: '' };
  if (baseline.basisCount === 0 || baseline.medianUsd === undefined) {
    return none;
  }
  const verdict = outlierOf(costUsd, baseline, prefs);
  if (!verdict) {
    return { row: `<tr><th>Against similar beads</th><td>too few similar beads to judge (${esc(String(baseline.basisCount))}; ${MIN_PEERS} needed)</td></tr>`, suggestion: '' };
  }
  const usual = issue.metadata?.[META_BILLING_MODE] === 'api' ? `, usually ${usd(applyPriceMultiplier(baseline.medianUsd, validPriceMultiplier(priceMultiplier)))}` : '';
  const row = `<tr><th>Against similar beads</th><td>${esc(verdict.multiple.toFixed(1))}× the usual ${esc(baseline.issueType)} (${esc(String(baseline.basisCount))} beads${esc(usual)})</td></tr>`;
  if (!verdict.outlier || costExplanationOf(issue).kind === 'present') {
    return { row, suggestion: '' };
  }
  return {
    row,
    suggestion: `<p class="problem">This is far above similar beads. <button type="button" id="btn-explain-outlier" class="btn btn-secondary" title="Launch an investigation session (/explain-cost) on this bead">Explain the cost</button></p>`,
  };
}

const LIST_PRICE_NOTE =
  'Dollar figures here are list-price estimates. On a Pro/Max plan the 5-hour/7-day window (the capacity meters) is the binding constraint, not list price.';

/**
 * Why a bead cost what it did (bw-uzkw.2, docs/design/dispatch-views.md#why-section): the per-call
 * breakdown from {@link whyOf}, each row shown only when its source is readable. Extends the Bill
 * above rather than replacing it -- the Bill stays a self-reported snapshot; this is the reconstructed,
 * per-call evidence behind it.
 */
function whySection(issue: Issue, timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, explanation: ExplanationView | undefined, withButton: boolean): string {
  // The judgment (bw-uzkw.4) leads; the numbers below it are the same whether or not there is one.
  return section('Why', `${explanationBlock(issue, explanation, 'btn btn-secondary', withButton)}\n${whyNumbers(timelines, firstCommitAt, billOf(issue).retries, isPlanOnly(issue))}`);
}

function whyNumbers(timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, retries: number | undefined, planOnly: boolean): string {
  const why = whyOf(timelines, firstCommitAt);
  if (why.kind === 'none') {
    return empty('No per-call cost data available.');
  }
  if (why.kind === 'unreadable') {
    return `<p class="problem">cannot read this transcript version ${esc(why.version)}</p>`;
  }
  const rows: string[] = [`<p>${esc(planOnly ? PLAN_PRICE_NOTE : LIST_PRICE_NOTE)}</p>`];
  if (why.totalUsd !== undefined) {
    rows.push(`<p>Cumulative cost${planOnly ? PLAN_PRICE_LABEL : ''}: ${esc(usd(why.totalUsd))}${why.reconstructed ? ' (reconstructed from calls)' : ''}</p>`);
    if (why.totalsDiffer) {
      rows.push(`<p>Reported ${esc(usd(why.reportedUsd as number))} vs. reconstructed ${esc(usd(why.reconstructedUsd))}</p>`);
    }
  }
  if (why.modelSplit.length > 0) {
    rows.push(
      `<h3>Model and thinking split</h3><table><tr><th>Model</th><th>Calls</th><th>Cost</th><th>Thinking tokens</th></tr>${why.modelSplit
        .map((m) => `<tr><td>${esc(m.model)}</td><td>${esc(String(m.calls))}</td><td>${m.costUsd !== undefined ? esc(usd(m.costUsd)) : 'no price'}</td><td>${esc(String(m.thinkingTokens))}</td></tr>`)
        .join('')}</table>`,
    );
  }
  if (why.topTools.length > 0) {
    rows.push(
      `<h3>Top tool calls by context added</h3><table><tr><th>Tool</th><th>Context added</th></tr>${why.topTools
        .map((t) => `<tr><td>${esc(t.tool)}</td><td>${esc(String(t.contextAdded))}</td></tr>`)
        .join('')}</table>`,
    );
  }
  if (why.turnsPerTool.length > 0) {
    rows.push(
      `<h3>Turns per tool</h3><table><tr><th>Tool</th><th>Turns</th></tr>${why.turnsPerTool.map((t) => `<tr><td>${esc(t.tool)}</td><td>${esc(String(t.turns))}</td></tr>`).join('')}</table>`,
    );
  }
  if (why.idleMs !== undefined) {
    rows.push(`<p>Idle time: ${esc(formatDuration(why.idleMs))}</p>`);
  }
  rows.push(`<p>Sessions: ${esc(String(why.sessionsCount))}${retries !== undefined ? `, retries: ${esc(String(retries))}` : ''}</p>`);
  if (why.spendBeforeFirstCommitUsd !== undefined) {
    rows.push(`<p>Spend before first commit: ${esc(usd(why.spendBeforeFirstCommitUsd))}</p>`);
  }
  return rows.join('\n');
}

/** Costs and Why in one row; absent on a bead that recorded no cost, time or interaction and has no explanation. */
function costRow(state: BeadState, withButton: boolean): string {
  const { issue } = state;
  const bill = billOf(issue);
  const recorded =
    bill.usage !== undefined || bill.wallClockMs !== undefined || bill.retries !== undefined || bill.humanInteractions > 0 || textOf(issue.metadata?.claude_session_id) !== '' ||
    whyOf(state.costTimelines, state.firstCommitAt).kind !== 'none' || costExplanationOf(issue).kind !== 'missing' || !!state.explanation?.asked || !!state.explanation?.refusal;
  if (!recorded) {
    return '';
  }
  const charged = bill.usage && issue.metadata?.[META_BILLING_MODE] === 'api' ? `<strong>${esc(usd(applyPriceMultiplier(bill.usage.total_cost_usd, validPriceMultiplier(state.priceMultiplier ?? 1))))}</strong> charged` : undefined;
  const body = `${billSection(issue, state.priceMultiplier, state.peers, state.capacityCost, extraUsageOfIssue(issue, state.readings, state.costTimelines))}
${whySection(issue, state.costTimelines, state.firstCommitAt, state.explanation, withButton)}`;
  return foldRow('cost', 'Cost', ic('info', 'quiet'), charged ?? runSummary(issue, state.capacityCost), body);
}

/**
 * Gates for this bead (bw-uvke.6, docs/design/gates.md): the bead's own `gate_override`, if any, with who set it and when, and
 * the verb that sets one. The override is read through `gateOverrideOf` (the resolver's reader), never parsed here.
 */
function gatesRow(issue: Issue, now: number): string {
  const set = gateOverrideOf(issue);
  const entries = set ? Object.entries(set) : [];
  const rows = entries
    .map(([gate, v]) => `<tr><th>${esc(gate)}</th><td>${esc((v?.entries ?? []).map((e) => `${e.type} ${e.mode}`).join(', '))}</td><td class="muted">by ${esc(v?.by ?? '?')} at ${esc(v?.at ? shortTime(v.at, now) : '?')}</td></tr>`)
    .join('');
  const body = `${rows ? `<table>${rows}</table>` : empty('No gate is changed for this bead alone.')}
<p><button type="button" id="btn-bead-gates" class="btn btn-secondary" title="Change how strictly a gate checks this bead only">Gates for this bead…</button></p>`;
  const summary = entries.length > 0 ? `<strong>${plural(entries.length, 'gate')}</strong> changed for this bead alone` : 'The project’s rules apply. Nothing is changed for this bead alone.';
  return foldRow('gates', 'Gates', ic('info', 'quiet'), summary, body);
}

function otherMetadataRow(issue: Issue, now: number): string {
  const hidden = new Set<string>([META_GATE_OVERRIDE, ...HANDOFF_KEYS, META_VERIFY, META_AI_REVIEW, META_DISPATCH_STARTED_AT, META_HANDOFF_AT, META_RETRY_COUNT, META_DISPATCH_USAGE, META_COST_EXPLANATION]);
  const rows = Object.entries(issue.metadata ?? {}).filter(([k]) => !hidden.has(k));
  if (!rows.length) {
    return '';
  }
  const cell = (v: unknown): string => esc(shortTimesIn(typeof v === 'string' ? v : JSON.stringify(v), now));
  return foldRow(
    'metadata', 'Other metadata', ic('info', 'quiet'),
    `${plural(rows.length, 'value')} Beadweaver does not show elsewhere`,
    `<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${cell(v)}</td></tr>`).join('')}</table>`,
  );
}

export type ResultKind = 'merged' | 'sent-back' | 'ready' | 'stuck' | 'returned';

/** What the Result group says: nothing without a handoff; else the latest thing that happened to it. */
export function resultKindOf(issue: Issue): ResultKind | undefined {
  if (!readHandoff(issue)) {
    return undefined;
  }
  if (textOf(issue.metadata?.[META_MERGED_COMMIT]) !== '') {
    return 'merged';
  }
  const rejected = Date.parse(textOf(recordOf(issue.metadata?.[META_REVIEW_REJECTION]).at));
  const handedOff = Date.parse(textOf(issue.metadata?.[META_HANDOFF_AT]));
  if (!Number.isNaN(rejected) && !(handedOff >= rejected)) {
    return 'sent-back';
  }
  if (issue.labels?.includes(LABEL_NEEDS_MERGE)) {
    return 'ready';
  }
  return isFailureWait(issue) ? 'stuck' : 'returned';
}

/** Who merged, from what was recorded at Merge: the approval, the override, else whoever wrote the Merge event. */
function mergedByOf(issue: Issue, comments: BeadComment[]): string | undefined {
  const approved = textOf(recordOf(issue.metadata?.[META_REVIEW_APPROVAL]).by);
  const overrode = verifyOverrideOf(issue.metadata?.[META_VERIFY_OVERRIDE])?.by;
  const event = [...comments].reverse().find((c) => eventsFromComments([c]).some((e) => e.kind === 'verb' && ['merge', 'merge-override', 'accept-and-defer'].includes(e.name)));
  return approved || overrode || event?.author || undefined;
}

/** What the handoff holds that the Merge screen's rows do not: its question, the tests it touched, what did not parse. */
function handoffExtras(h: Handoff, resolve: MentionResolver, selfId: string): string {
  const mention = (value: string): string => `<p class="note">${linkifyBeadIds(value, resolve, selfId)}</p>`;
  return [
    h.question ? `<h3>Question</h3>${mention(h.question)}` : '',
    h.testsTouched.length ? `<h3>Tests touched</h3><ul>${h.testsTouched.map((t) => `<li><code>${esc(t.test)}</code>: ${esc(t.reason)}</li>`).join('')}</ul>` : '',
  ].join('');
}

/** The data the Merge screen's renderers take, for a page that only reads. */
function decisionDataOf(state: BeadState, now: number): DecisionData {
  return {
    // Not 'ready': that kind draws the boxes the user ticks on the Merge screen.
    kind: 'failed',
    issue: state.issue,
    epic: state.epic,
    demoMedia: [],
    now,
    runs: state.runs,
    ...(state.files ? { files: state.files } : {}),
    ...(state.branchTip ? { branchTip: state.branchTip } : {}),
    ...(state.fileExists ? { fileExists: state.fileExists } : {}),
    ...(state.folderExists ? { folderExists: state.folderExists } : {}),
    ...(state.mediaFor ? { mediaFor: state.mediaFor } : {}),
    ...(state.capacityCost ? { capacityCost: state.capacityCost } : {}),
    ...(state.readings ? { readings: state.readings } : {}),
    ...(state.costTimelines ? { costTimelines: state.costTimelines } : {}),
    ...(state.firstCommitAt ? { firstCommitAt: state.firstCommitAt } : {}),
    ...(state.explanation ? { explanation: state.explanation } : {}),
  };
}

const RESULT_HINTS: Record<ResultKind, string> = {
  ready: 'waiting for the user',
  stuck: 'waiting for the user',
  merged: 'what came back and what the user decided',
  'sent-back': 'what the user decided last time',
  returned: 'what came back',
};

function resultGroup(state: BeadState, resolve: MentionResolver, now: number): string {
  const { issue } = state;
  const kind = resultKindOf(issue);
  const h = readHandoff(issue);
  if (!kind || !h) {
    return '';
  }
  const rows = resultRowsOf(decisionDataOf(state, now), customerValueFor(issue, state.epic));
  const problems = h.problems.map((p) => `<p class="problem">${esc(p)}</p>`).join('');
  const summary = h.summary ? `<div class="card-summary">${linkifyBeadIds(h.summary, resolve, issue.id).split(/\r?\n/).filter((l) => l.trim() !== '').map((l) => `<p class="note">${l}</p>`).join('')}</div>` : '';
  const headline = (icon: string, html: string, button = ''): string => `<div class="headline">${icon}<span>${html}</span>${button}</div>`;
  const open = (label: string): string => `<button type="button" class="btn btn-primary" id="btn-open-decision">${label}</button>`;
  const folded = (list: string[]): string => `<div class="rows">${list.join('\n')}</div>`;
  const handoffRow = { ...rows.handoff, body: rows.handoff.body + handoffExtras(h, resolve, issue.id) };
  let card: string;
  let tone = '';
  if (kind === 'ready' || kind === 'stuck') {
    tone = kind === 'ready' ? 'warn' : 'fail';
    const review = rows.reviewNumbers;
    const note = kind === 'ready' && review.length > 0
      ? `<p class="muted">${review.length === 1 ? 'Criterion' : 'Criteria'} ${review.join(', ')} ${review.length === 1 ? 'is' : 'are'} for the user to review. Merge and Reject are on the Merge screen.</p>`
      : '';
    card = `${headline(ic(tone as 'warn' | 'fail', tone), `<strong>${kind === 'ready' ? 'Ready to merge.' : 'Stuck.'}</strong> ${[rows.words.criteria, rows.words.checks, rows.words.files].map((w) => w.replace(/\.$/, '')).join('. ')}.`, open(kind === 'ready' ? 'Open Merge screen' : 'Open decision screen'))}
${summary}${rows.userLists}${note}`;
  } else if (kind === 'sent-back') {
    const r = recordOf(issue.metadata?.[META_REVIEW_REJECTION]);
    const when = [textOf(r.at) ? shortTime(textOf(r.at), now) : '', textOf(r.by) ? `by ${textOf(r.by)}` : ''].filter(Boolean).join(', ');
    card = `${headline(ic('run', 'quiet'), `<strong>Sent back to the agent</strong> ${esc(when)}`, '<button type="button" class="btn btn-secondary" id="btn-show-session">Show Session</button>')}
<blockquote>${esc(textOf(r.reason))}</blockquote>
<p class="muted">The handoff that was sent back is not kept, only this reason.</p>`;
  } else if (kind === 'merged') {
    tone = 'pass';
    const by = mergedByOf(issue, state.comments ?? []);
    const approval = recordOf(issue.metadata?.[META_REVIEW_APPROVAL]);
    const deferred = Object.entries(recordOf(approval.deferred));
    const approved = approvedReviewCriteria(issue.metadata?.[META_REVIEW_APPROVAL]).filter((n) => !deferred.some(([d]) => Number(d) === n));
    const override = verifyOverrideOf(issue.metadata?.[META_VERIFY_OVERRIDE]);
    // bd hands a digit-only value back as a number.
    const rating = String(issue.metadata?.[META_DX_RATING] ?? '');
    const note = textOf(issue.metadata?.[META_DX_NOTE]);
    const at = issue.closedAt ?? textOf(approval.at);
    const facts: [string, string][] = [['Commit', `<code>${esc(textOf(issue.metadata?.[META_MERGED_COMMIT]).slice(0, 9))}</code>`]];
    if (approved.length > 0) {
      facts.push(['Approved', `${approved.length === 1 ? 'Criterion' : 'Criteria'} ${approved.map((n) => esc(n)).join(', ')}, for the user to review`]);
    }
    const anyway = Array.isArray(approval.anyway) ? approval.anyway : [];
    if (anyway.length > 0) {
      facts.push(['Merged anyway', `${anyway.length === 1 ? 'Criterion' : 'Criteria'} ${anyway.map((n) => esc(n)).join(', ')}, not marked Looks right`]);
    }
    if (deferred.length > 0) {
      facts.push(['Deferred',deferred.map(([n, follow]) => `Criterion ${esc(n)} to ${linkifyBeadIds(textOf(follow), resolve, issue.id)}`).join(', ')]);
    }
    if (override) {
      facts.push(['Override', `Failed ${esc(override.checks.join(', '))}: ${esc(override.reason)}`]);
    }
    if (rating !== '') {
      facts.push(['Rating', `${esc(rating)} of 5`]);
    }
    if (note !== '') {
      facts.push(['Note', esc(note)]);
    }
    const when = [at ? shortTime(at, now) : '', by ? `by ${by}` : ''].filter(Boolean).join(', ');
    card = `${headline(ic('pass', 'pass'), `<strong>Merged</strong> ${esc(when)}`)}
<dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
${summary}
${folded([foldResultRow(rows.criteria), foldResultRow(handoffRow), foldResultRow(rows.checks), foldResultRow(rows.files), foldResultRow(rows.run)])}`;
  } else {
    card = `${headline(ic('note', 'quiet'), '<strong>Handed back by the agent.</strong>')}
${summary}${rows.userLists}
${folded([foldResultRow(rows.criteria), foldResultRow(handoffRow), foldResultRow(rows.checks)])}`;
  }
  return `<section class="group"><h2 class="group-title">Result<span class="group-hint">${RESULT_HINTS[kind]}</span></h2>
<div class="result${tone ? ` state-${tone}` : ''}" data-result="${kind}">${card}${problems}</div></section>`;
}

const DISPATCH_WORDS: Record<string, string> = {
  [LABEL_RUNNING]: 'Running',
  [LABEL_VERIFYING]: 'Verifying',
  [LABEL_WAITING]: 'Needs the user',
  [LABEL_MERGING]: 'Merging',
  [LABEL_QUEUED]: 'Queued',
};

/** Where the bead stands, in the words the other views use. */
function stateBadge(issue: Issue, stateOf: StateOf): string {
  const label = dispatchLabelOf(issue);
  const state = stateOf(issue.id);
  const [icon, word] =
    textOf(issue.metadata?.[META_MERGED_COMMIT]) !== '' ? [ic('pass', 'pass'), 'Merged']
    : label === LABEL_NEEDS_MERGE ? [ic('warn', 'warn'), 'Ready to merge']
    : isFailureWait(issue) ? [ic('fail', 'fail'), 'Stuck']
    : state ? [ic('run', 'quiet'), STATE_PRESENTATION[state as keyof typeof STATE_PRESENTATION]?.word ?? state]
    : label ? [ic('run', 'quiet'), DISPATCH_WORDS[label] ?? label]
    : [ic('info', 'quiet'), issue.status === 'open' ? 'Not started' : (STATUS_WORDS[issue.status] ?? issue.status)];
  return `<span class="badge state-badge"${label ? ` title="${esc(label)}: dispatch state, managed by Beadweaver"` : ''}>${icon} ${esc(word)}</span>`;
}

const POINTS_HERE_WORDS: Record<string, string> = { 'parent-child': 'Child', blocks: 'Waits for this', 'discovered-from': 'Discovered from this', related: 'Related', 'relates-to': 'Related' };

/** Children and dependents, with titles and states. */
function pointsHereRow(dependents: Dependent[], lookup: BeadLookup | undefined, idHtml: (id: string) => string): string {
  if (dependents.length === 0) {
    return '';
  }
  const ordered = [...dependents.filter((d) => d.type === 'parent-child'), ...dependents.filter((d) => d.type !== 'parent-child')];
  const rows = ordered
    .map((d) => {
      const other = lookup?.(d.id);
      const kind = POINTS_HERE_WORDS[d.type] ?? `${DEPENDENCY_WORDS[d.type] ?? d.type} this`;
      return `<tr><td class="muted">${esc(kind)}</td><td>${idHtml(d.id)}</td><td>${other ? esc(other.title) : ''}</td><td>${other ? beadStateBadge(other.status) : ''}</td></tr>`;
    })
    .join('');
  return foldRow('points-here', 'Points here', ic('note', 'quiet'), `<strong>${plural(dependents.length, 'bead')}</strong>`, `<table>${rows}</table>`);
}

function bead(state: BeadState, stateOf: StateOf, resolve: MentionResolver): string {
  const { issue } = state;
  const now = state.now ?? Date.now();
  const idHtml = (id: string): string => `<code>${linkifyBeadIds(id, resolve, issue.id)}</code>`;
  const dates = [
    ['Created', issue.createdAt],
    ['Started', textOf(issue.metadata?.[META_DISPATCH_STARTED_AT]) || undefined],
    ['Updated', issue.updatedAt],
  ]
    .flatMap(([label, at]) => (at ? [`${label} ${esc(shortTime(at, now))}`] : []))
    .join(' · ');
  const kind = resultKindOf(issue);
  const parts: BeadPageParts = {
    headerAttr: contextAttr(issue.id, stateOf(issue.id), undefined, issue.issueType === 'epic'),
    crumb: `<div class="crumb"><code>${esc(issue.id)}</code><button type="button" class="btn link" id="bf-copy-id" title="Copy the bead id">Copy</button>${stateBadge(issue, stateOf)}</div>`,
    dates: dates ? `<p class="dates muted">${dates}</p>` : '',
    result: resultGroup(state, resolve, now),
    pointsHere: pointsHereRow(state.dependents ?? [], state.lookup, idHtml),
    lookup: state.lookup,
    idHtml,
    record: [
      commentsRow(state.comments ?? [], now),
      activityRow(state, now),
      // A merged bead's Run details row already offers Explain the cost; one button, one id.
      costRow(state, kind !== 'merged'),
      gatesRow(issue, now),
      otherMetadataRow(issue, now),
    ],
  };
  return `${ICON_DEFS}\n${renderBeadForm(fieldsOf(issue), { kind: 'edit', id: issue.id }, state.knownLabels ?? [], inheritedOf(issue, state.epic), parts)}`;
}

/** The Gates row's verb posts one message; the host asks the questions (quick picks) and writes. */
const BEAD_GATES_SCRIPT = `
document.getElementById('btn-bead-gates')?.addEventListener('click', () => vscode.postMessage({ type: 'editBeadGates' }));
`;

/** Place only (scroll, open sections, focus): the form's fields are the store's data, so restoring old values would undo a real change. */
const BEAD_PAGE_STATE_SCRIPT = pageStateScript({ inputs: false });

/**
 * The bead panel is a single editable form (bw-yzwf.11, docs/decisions.md "The bead panel is a
 * single editable form and posts messages"): given a nonce it carries one nonce-tagged script —
 * the form's save/delete/confirm wiring (`FORM_SCRIPT`) plus the Ctrl+wheel zoom — and posts
 * messages through `vscode.postMessage`; without a nonce (tests only) it is static and
 * script-free, so the inputs render but nothing is wired up. `stateOf` is the dispatch state of a
 * bead, for the state badge and context menu; `resolve`, what the store knows of a bead id mentioned in the text.
 */
export function renderBeadPanel(state: BeadPanelState, nonce?: string, stateOf: StateOf = () => undefined, resolve: MentionResolver = RESOLVE_NONE): string {
  const title = state.kind === 'bead' ? `${state.issue.id} ${state.issue.title}` : state.kind === 'create' ? 'New Bead' : 'Beadweaver Bead';
  const body =
    state.kind === 'bead'
      ? bead(state, stateOf, resolve)
      : state.kind === 'create'
        ? `${ICON_DEFS}\n${renderBeadForm({ value: '', flywheel: '', size: '', title: '', issueType: 'task', priority: 2, status: 'open', assignee: '', description: '', acceptanceCriteria: '', design: '', notes: '', labels: [], parent: '', dependencies: [] }, state.mode, state.knownLabels ?? [])}`
        : `<p class="muted">${esc(state.text)}</p>`;
  const csp = nonce ? `default-src 'none'; img-src https: data: vscode-resource:; media-src https: data: vscode-resource:; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`;
  const beadScripts = state.kind === 'bead' ? EXPLAIN_SCRIPT + BEAD_GATES_SCRIPT + RUNS_SCRIPT + FILE_LINK_SCRIPT + PATH_ACTIONS_SCRIPT + OPEN_LOG_SCRIPT + RUN_LINK_SCRIPT : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${body}
${nonce ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}${FORM_SCRIPT}${beadScripts}${BEAD_PAGE_STATE_SCRIPT}</script>` : ''}
</body></html>`;
}
