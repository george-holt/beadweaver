import { BeadComment, Dependent, Issue } from '../backend/types';
import { billOf, whyOf } from '../dispatch/bill';
import { applyPriceMultiplier, validPriceMultiplier } from '../dispatch/apiBudget';
import type { CapacityReading } from '../dispatch/capacity';
import { CapacityCost, isPlanOnly, PLAN_PRICE_LABEL, PLAN_PRICE_NOTE, planShareRows, storedPlanShareOf, usesPlanCapacity } from '../dispatch/capacityCost';
import { ExtraUsageCost, extraUsageOfIssue, extraUsageText } from '../dispatch/extraUsage';
import { HANDOFF_KEYS, META_BILLING_MODE, META_DISPATCH_STARTED_AT, META_DISPATCH_USAGE, META_HANDOFF_AT, META_MERGED_COMMIT, META_RETRY_COUNT, META_VERIFY, userLabels } from '../dispatch/conventions';
import { costExplanationOf, META_COST_EXPLANATION } from '../dispatch/costExplanation';
import { MIN_PEERS, OutlierPrefs, outlierOf, PeerBaseline } from '../dispatch/estimate';
import { gateOverrideOf, META_GATE_OVERRIDE } from '../gates/writePolicy';
import { CostTimelineResult } from '../dispatch/costTimeline';
import { META_AI_REVIEW, readAiReview } from '../dispatch/aiReview';
import { CheckResult, afterMergeCriteriaOf, checkSummary, reviewCriteriaOf } from '../dispatch/verify';
import type { RunRecord } from '../dispatch/runRecord';
import { beadRuns, VerifyNote } from './beadRunsModel';
import { RUNS_SCRIPT, RUNS_STYLE, runsSection } from './beadRunsHtml';
import { TestRunRecord, TimelineEntry, TimelineEntryKind } from '../dispatch/model/timeline';
import { dispatchLabelOf, formatTimelineDuration, readHandoff, timelineEntriesOf } from './beadPanelModel';
import { BEAD_FORM_STYLE, BeadFormMode, FORM_SCRIPT, renderBeadForm } from './beadForm';
import { fieldsOf, inheritedOf } from './beadFormModel';
import { contextAttr } from './beadContext';
import { linkifyBeadIds, MentionResolver, RESOLVE_NONE } from './beadMentions';
import { EXPLAIN_SCRIPT, explanationBlock, ExplanationView } from './costExplanationHtml';
import { formatDuration } from './dispatchGraphModel';
import { esc, PANEL_STYLE, ZOOM_SOURCE } from './html';
import { mediaGoneHtml, mediaPathsIn } from './mediaGone';
import { pageStateScript } from './pageState';
import { usd } from './money';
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
      /** Whether a repo-relative media path is still on this machine (bw-vbsy.2); absent, no media is claimed gone. */
      mediaExists?: (rel: string) => boolean;
      /** The run records of the project (`listRuns`, bw-vezu): the Runs list picks this bead's own; none when nothing has read them. */
      runs?: RunRecord[];
      /** The commits among `runs` that contain this bead's merged commit (a git ancestry read): the After merge group. */
      coveredCommits?: ReadonlySet<string>;
      /** Epoch ms the page is drawn at: how long a live run has run. Defaults to now; tests fix it. */
      now?: number;
      /** Open scrolled to the Runs list (Show All Runs for This Bead, bw-vezu). */
      focusRuns?: boolean;
    }
  | { kind: 'create'; mode: BeadFormMode & { kind: 'create' }; knownLabels?: string[] }
  | { kind: 'message'; text: string };

const STYLE = `
  ${PANEL_STYLE}
  .meta span { margin-right: 14px; }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 4px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  .met { color: var(--vscode-testing-iconPassed); }
  .unmet, .problem { color: var(--vscode-testing-iconFailed); }
  .tl-source { font-size: var(--fs-meta); }
  .tl-outcome-failed { color: var(--vscode-testing-iconFailed); }
  ${BEAD_FORM_STYLE}
  ${RUNS_STYLE}
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;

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

/** The bead's progress timeline (bw-ajwn.5, docs/design/progress.md), built from `timelineOf`
 * against the bead's own `phase`/`step` events and its joined test runs, when given one. */
function timelineSection(comments: BeadComment[], testRuns: TestRunRecord[]): string {
  const entries = timelineEntriesOf(comments, testRuns);
  if (entries.length === 0) {
    return section('Timeline', empty('No progress recorded'));
  }
  const rows = entries.map(timelineRow).join('');
  return section(
    'Timeline',
    `<table><tr><th>Kind</th><th>AC.behavior / name</th><th>Duration</th><th>Source</th><th>Outcome</th></tr>${rows}</table>`,
  );
}

/**
 * The bead's comments plus an Add comment box (bw-yzwf.12), wired by `FORM_SCRIPT`. No per-comment
 * Edit or Delete: bd 1.3.1 has neither (`bd comments` offers only `add`), so the panel says so
 * rather than reaching past bd into the database (the comments also carry the `bw-event` journal).
 */
function commentsSection(comments: BeadComment[]): string {
  const rows = comments.length
    ? comments
        .map((c) => `<p>${c.author ? `<strong>${esc(c.author)}</strong> ` : ''}${c.createdAt ? `<span class="muted">${esc(c.createdAt)}</span>` : ''}<br>${esc(c.text)}</p>`)
        .join('')
    : empty('No comments.');
  const add = `<div class="bead-form comment-add">
<label for="bf-comment">Add a comment</label>
<textarea id="bf-comment"></textarea>
<div class="actions"><button type="button" class="btn btn-secondary" id="bf-add-comment">Add comment</button></div>
<p class="muted">Comments are append-only: bd has no command to edit or delete a comment.</p>
</div>`;
  return section('Comments', `${rows}\n${add}`);
}

/** Children (`parent-child` dependents) and other dependents, in both directions alongside `dependenciesSection`'s "blocked by" (bw-yzwf.9). */
function childrenSection(dependents: Dependent[]): string {
  const children = dependents.filter((d) => d.type === 'parent-child');
  return children.length ? section('Children', `<table>${children.map((c) => `<tr><td>${esc(c.id)}</td></tr>`).join('')}</table>`) : '';
}

function dependentsSection(dependents: Dependent[]): string {
  const others = dependents.filter((d) => d.type !== 'parent-child');
  return others.length ? section('Dependents', `<table>${others.map((d) => `<tr><td>${esc(d.id)}</td><td>${esc(d.type)}</td></tr>`).join('')}</table>`) : '';
}

/** The handoff's free text, each other bead it mentions a pill (bw-suxd.5); the panel's own id stays plain. */
function handoffSection(issue: Issue, resolve: MentionResolver, mediaExists?: (rel: string) => boolean): string {
  const mentionBlock = (value: string): string => `<pre>${linkifyBeadIds(value, resolve, issue.id)}</pre>`;
  const h = readHandoff(issue);
  if (!h) {
    return section('Handoff', empty('No handoff recorded.'));
  }
  const criteria = (issue.acceptanceCriteria ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
  const reviewNumbers = reviewCriteriaOf(issue.acceptanceCriteria);
  const afterMergeNumbers = afterMergeCriteriaOf(issue.acceptanceCriteria);
  const parts = [
    `<p><span class="badge">${esc(h.outcome ?? 'no outcome')}</span></p>`,
    h.summary ? `<h3>Summary</h3>${mentionBlock(h.summary)}` : '',
    h.question ? `<h3>Question</h3>${mentionBlock(h.question)}` : '',
    h.handoff ? `<h3>Handoff</h3>${mentionBlock(h.handoff)}` : '',
    reviewNumbers.length
      ? `<h3>Awaiting the user's review (Merge approves these)</h3><table>${reviewNumbers
          .map((n) => {
            const r = h.acEvidence.find((e) => e.criterion === n)?.review;
            const gone = r && mediaExists ? mediaPathsIn(r).filter((m) => !mediaExists(m)) : [];
            return `<tr><td>#${esc(n)} ${esc(criteria[n - 1] ?? '')}</td><td>${r ? esc(r) : '<span class="muted">No review pointer recorded for this criterion.</span>'}${gone.map((m) => ` ${mediaGoneHtml(m)}`).join('')}</td></tr>`;
          })
          .join('')}</table>`
      : '',
    afterMergeNumbers.length
      ? `<h3>After merge, the user will need to</h3><table>${afterMergeNumbers
          .map((n) => {
            const r = h.acEvidence.find((e) => e.criterion === n)?.after_merge;
            return `<tr><td>#${esc(n)} ${esc(criteria[n - 1] ?? '')}</td><td>${r ? esc(r) : '<span class="muted">No step recorded for this criterion.</span>'}</td></tr>`;
          })
          .join('')}</table>`
      : '',
    h.acEvidence.length
      ? `<h3>Acceptance criteria evidence</h3><table>${h.acEvidence
          .map(
            (e) =>
              `<tr><td class="${e.met ? 'met' : 'unmet'}">${e.met ? 'met' : 'not met'}</td><td>#${esc(e.criterion)} ${esc(criteria[e.criterion - 1] ?? '')}</td><td>${esc(e.evidence)}</td></tr>`,
          )
          .join('')}</table>`
      : '',
    h.testsTouched.length
      ? `<h3>Tests touched</h3><table>${h.testsTouched.map((t) => `<tr><td><code>${esc(t.test)}</code></td><td>${esc(t.reason)}</td></tr>`).join('')}</table>`
      : '',
    ...h.problems.map((p) => `<p class="problem">${esc(p)}</p>`),
  ];
  return section('Handoff', parts.join('\n'));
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
function verifyNoteOf(issue: Issue): VerifyNote | undefined {
  const v = issue.metadata?.[META_VERIFY];
  const raw = typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v);
  if (raw === '') {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as { passed?: unknown; reason?: unknown; at?: unknown; logPath?: unknown; checks?: unknown };
    const when = typeof parsed.at === 'string' ? ` (${parsed.at})` : '';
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
function runsSectionOf(issue: Issue, runs: RunRecord[], now: number, covered: ReadonlySet<string> | undefined, focus: boolean): string {
  return runsSection(
    beadRuns({
      beadId: issue.id,
      now,
      records: runs,
      merged: typeof issue.metadata?.[META_MERGED_COMMIT] === 'string' && issue.metadata[META_MERGED_COMMIT] !== '',
      covers: (commit) => covered?.has(commit) === true,
      verify: verifyNoteOf(issue),
      review: readAiReview(issue.metadata?.[META_AI_REVIEW]),
    }),
    focus,
  );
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
  }  const peerBlock = bill.usage && peers ? peerComparison(issue, bill.usage.total_cost_usd, peers, priceMultiplier) : { row: '', suggestion: '' };
  return section('Costs',`<table>${rows.join('')}${peerBlock.row}</table>${peerBlock.suggestion}`);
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
function whySection(issue: Issue, timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, explanation: ExplanationView | undefined): string {
  // The judgment (bw-uzkw.4) leads; the numbers below it are the same whether or not there is one.
  return section('Why', `${explanationBlock(issue, explanation, 'btn btn-secondary')}\n${whyNumbers(timelines, firstCommitAt, billOf(issue).retries, isPlanOnly(issue))}`);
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

/**
 * Gates for this bead (bw-uvke.6, docs/design/gates.md): the bead's own `gate_override`, if any, with who set it and when, and
 * the verb that sets one. The override is read through `gateOverrideOf` (the resolver's reader), never parsed here.
 */
function gatesSection(issue: Issue): string {
  const set = gateOverrideOf(issue);
  const rows = set
    ? Object.entries(set).map(([gate, v]) => `<tr><th>${esc(gate)}</th><td>${esc((v?.entries ?? []).map((e) => `${e.type} ${e.mode}`).join(', '))}</td><td class="muted">by ${esc(v?.by ?? '?')} at ${esc(v?.at ?? '?')}</td></tr>`).join('')
    : '';
  const body = `${rows ? `<table>${rows}</table>` : empty('No gate is changed for this bead alone.')}
<p><button type="button" id="btn-bead-gates" class="btn btn-secondary" title="Change how strictly a gate checks this bead only">Gates for this bead…</button></p>`;
  return section('Gates', body);
}

function otherMetadata(issue: Issue): string {
  const hidden = new Set<string>([META_GATE_OVERRIDE, ...HANDOFF_KEYS, META_VERIFY, META_AI_REVIEW, META_DISPATCH_STARTED_AT, META_HANDOFF_AT, META_RETRY_COUNT, META_DISPATCH_USAGE, META_COST_EXPLANATION]);
  const rows = Object.entries(issue.metadata ?? {}).filter(([k]) => !hidden.has(k));
  if (!rows.length) {
    return '';
  }
  const cell = (v: unknown): string => esc(typeof v === 'string' ? v : JSON.stringify(v));
  return section('Metadata', `<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${cell(v)}</td></tr>`).join('')}</table>`);
}

function bead(
  issue: Issue,
  comments: BeadComment[],
  dependents: Dependent[],
  testRuns: TestRunRecord[],
  stateOf: StateOf,
  costTimelines: CostTimelineResult[] | undefined,
  firstCommitAt: string | undefined,
  resolve: MentionResolver,
  explanation: ExplanationView | undefined,
  knownLabels: readonly string[],
  epic: Issue | undefined,
  priceMultiplier?: number,
  peers?: PeerComparison,
  capacityCost?: CapacityCost,
  extraUsage?: ExtraUsageCost,
  mediaExists?: (rel: string) => boolean,
  runs = '',
): string {
  const dispatch = dispatchLabelOf(issue);
  const labels = userLabels(issue.labels);
  return `<header${contextAttr(issue.id, stateOf(issue.id), undefined, issue.issueType === 'epic')}><h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p class="meta">${issue.createdAt ? `<span>Created ${esc(issue.createdAt)}</span>` : ''}${issue.updatedAt ? `<span>Updated ${esc(issue.updatedAt)}</span>` : ''}</p>
${dispatch ? `<p><span class="badge" title="Dispatch state (managed by Beadweaver; not editable as a label)">${esc(dispatch)}</span></p>` : ''}
${labels.length ? `<p class="bead-labels">${labels.map((l) => `<span class="chip" title="A label on this bead; edit it in Labels below">${esc(l)}</span>`).join(' ')}</p>` : ''}</header>
${renderBeadForm(fieldsOf(issue), { kind: 'edit', id: issue.id }, knownLabels, inheritedOf(issue, epic))}
${childrenSection(dependents)}
${dependentsSection(dependents)}
${timelineSection(comments, testRuns)}
${commentsSection(comments)}
${handoffSection(issue, resolve, mediaExists)}
${runs}
${billSection(issue, priceMultiplier, peers, capacityCost, extraUsage)}
${whySection(issue, costTimelines, firstCommitAt, explanation)}
${gatesSection(issue)}
${otherMetadata(issue)}`;
}

/** The Gates section's verb posts one message; the host asks the questions (quick picks) and writes. */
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
 * bead, for the header's context menu; `resolve`, what the store knows of a bead id mentioned in the handoff text.
 */
export function renderBeadPanel(state: BeadPanelState, nonce?: string, stateOf: StateOf = () => undefined, resolve: MentionResolver = RESOLVE_NONE): string {
  const title = state.kind === 'bead' ? `${state.issue.id} ${state.issue.title}` : state.kind === 'create' ? 'New Bead' : 'Beadweaver Bead';
  const body =
    state.kind === 'bead'
      ? bead(state.issue, state.comments ?? [], state.dependents ?? [], state.testRuns ?? [], stateOf, state.costTimelines, state.firstCommitAt, resolve, state.explanation, state.knownLabels ?? [], state.epic, state.priceMultiplier, state.peers, state.capacityCost, extraUsageOfIssue(state.issue, state.readings, state.costTimelines), state.mediaExists, runsSectionOf(state.issue, state.runs ?? [], state.now ?? Date.now(), state.coveredCommits, state.focusRuns === true))
      : state.kind === 'create'
        ? renderBeadForm({ value: '', flywheel: '', size: '', title: '', issueType: 'task', priority: 2, status: 'open', assignee: '', description: '', acceptanceCriteria: '', design: '', notes: '', labels: [], parent: '', dependencies: [] }, state.mode, state.knownLabels ?? [])
        : `<p class="muted">${esc(state.text)}</p>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${body}
${nonce ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}${FORM_SCRIPT}${state.kind === 'bead' ? EXPLAIN_SCRIPT + BEAD_GATES_SCRIPT + RUNS_SCRIPT : ''}${BEAD_PAGE_STATE_SCRIPT}</script>` : ''}
</body></html>`;
}
