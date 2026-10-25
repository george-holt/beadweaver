import { Issue } from '../backend/types';
import { billOf, whyOf } from '../dispatch/bill';
import { META_VERIFY, META_VERIFY_OVERRIDE, verifyOverrideOf } from '../dispatch/conventions';
import { CostTimelineResult } from '../dispatch/costTimeline';
import { CheckResult, checkSummary, criteriaOf, reviewCriteriaOf } from '../dispatch/verify';
import { readHandoff } from './beadPanelModel';
import { EXPLAIN_SCRIPT, explanationBlock, ExplanationView } from './costExplanationHtml';
import { formatDuration } from './dispatchGraphModel';
import { esc, TOKEN_STYLE, ZOOM_SOURCE } from './html';

/** One piece of demo media, already resolved to a webview-servable URI by the panel (fs access stays out of this pure module). */
export interface DecisionDemoItem {
  rel: string;
  uri: string;
  kind: 'image' | 'video';
}

export type DecisionKind = 'ready' | 'failed';

export interface DecisionData {
  kind: DecisionKind;
  issue: Issue;
  /** The bead's epic, when it has one; its `customerValueOf` is the fallback for the bead's own. */
  epic?: Issue;
  demoMedia: DecisionDemoItem[];
  /** One per session the bead ever ran (bw-uzkw.2), for the Why section; undefined when nothing has read them yet. */
  costTimelines?: CostTimelineResult[];
  /** The bead branch's first commit time, for the Why section's "spend before first commit". */
  firstCommitAt?: string;
  /**
   * Whether a repo-relative path names a real file inside the root the panel resolves against (bw-tqme); a path
   * in evidence or a review note is linked only when this says so. Undefined: nothing is linked.
   */
  fileExists?: (rel: string) => boolean;
  /** The explanation half of the Why section (bw-uzkw.4): the investigation's own cost, a refused launch. */
  explanation?: ExplanationView;
}

/** A run of path-ish characters; trailing sentence punctuation is trimmed off before it is judged. */
const PATH_RUN = /[\w./\\:~-]+/g;

/** Only repo-relative paths can link: absolute, drive-letter and `..` paths never do, whatever exists. */
const relativeInside = (p: string): boolean =>
  !/^[/\\~]/.test(p) && !/^[A-Za-z]:/.test(p) && !p.split(/[/\\]/).includes('..') && /[/\\.]/.test(p);

/**
 * Agent-written text with every repo-relative path token (optionally `path:line`) that `exists` vouches for
 * turned into a `.file-link` the page posts back as `openFile` (bw-tqme); everything else, links included, escaped.
 */
export function linkPaths(text: string, exists: (rel: string) => boolean): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(PATH_RUN)) {
    const token = m[0].replace(/[.,;:]+$/, '');
    const parsed = /^(.+?)(?::(\d+)(?::\d+)?)?$/.exec(token);
    const rel = parsed?.[1];
    if (!rel || !relativeInside(rel) || !exists(rel)) {
      continue;
    }
    const line = parsed?.[2];
    const start = m.index ?? 0;
    out += `${esc(text.slice(last, start))}<a href="#" class="file-link" data-path="${esc(rel)}"${line ? ` data-line="${esc(line)}"` : ''}>${esc(token)}</a>`;
    last = start + token.length;
  }
  return out + esc(text.slice(last));
}

/** {@link linkPaths} when the panel supplied an existence check, plain escaping otherwise. */
const evidenceHtml = (text: string, exists: ((rel: string) => boolean) | undefined): string => (exists ? linkPaths(text, exists) : esc(text));

export type DecisionPanelState = DecisionData | { kind: 'message'; text: string };

const STYLE = `
  ${TOKEN_STYLE}
  body { font-family: var(--vscode-font-family); font-size: var(--fs-body); color: var(--vscode-foreground); padding: 0 18px 18px; max-width: 900px; }
  h1 { font-size: var(--fs-title); font-weight: var(--fw-semibold); margin: 14px 0 4px; }
  h2 { font-size: var(--fs-meta); font-weight: var(--fw-semibold); margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  .badge { padding: 1px 7px; border-radius: var(--r-chip); color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); margin-right: 6px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 3px 10px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .bill { display: inline-grid; grid-template-columns: max-content max-content; column-gap: 14px; row-gap: 2px; }
  .bill-label { color: var(--vscode-descriptionForeground); }
  .bill-value { font-weight: var(--fw-semibold); }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 4px 0; }
  .muted { color: var(--vscode-descriptionForeground); }
  .met { color: var(--vscode-charts-green); }
  .unmet, .problem { color: var(--vscode-charts-red); }
  .review-row { background: var(--vscode-editor-selectionBackground); }
  a { color: var(--vscode-textLink-foreground); }
  textarea { width: 100%; box-sizing: border-box; min-height: 4em; margin: 4px 0; padding: 4px 6px; font-family: inherit; }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  img, video { max-width: 100%; display: block; margin: 6px 0; }
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;

interface CriterionRow {
  n: number;
  text: string;
  review: boolean;
  met?: boolean;
  evidence?: string;
  reviewNote?: string;
}

/** Every criterion with its ac_evidence (bw-jmqz.5): [review] criteria first, each group in its own order. */
function criterionRows(issue: Issue): CriterionRow[] {
  const texts = criteriaOf(issue.acceptanceCriteria);
  const reviewSet = new Set(reviewCriteriaOf(issue.acceptanceCriteria));
  const evidence = readHandoff(issue)?.acEvidence ?? [];
  const evidenceByN = new Map(evidence.map((e) => [e.criterion, e]));
  const rows = texts.map((text, i): CriterionRow => {
    const n = i + 1;
    const e = evidenceByN.get(n);
    return { n, text, review: reviewSet.has(n), met: e?.met, evidence: e?.evidence, reviewNote: e?.review };
  });
  return [...rows.filter((r) => r.review), ...rows.filter((r) => !r.review)];
}

/** Exported for the Scope ask screen (askFormHtml.ts, bw-jmqz.6), which shows the same section mid-work. */
export function customerValueSection(value: string | undefined): string {
  return section('Customer value', value ? `<p>${esc(value)}</p>` : empty('No customer value recorded on the bead or its epic.'));
}

function demoSection(demoMedia: DecisionDemoItem[], rows: CriterionRow[], exists: ((rel: string) => boolean) | undefined): string {
  if (demoMedia.length > 0) {
    const tags = demoMedia
      .map((m) => (m.kind === 'video' ? `<video src="${esc(m.uri)}" controls></video>` : `<img src="${esc(m.uri)}" alt="${esc(m.rel)}">`))
      .join('');
    return section('Demo', tags);
  }
  const pointers = rows.filter((r) => r.review && r.reviewNote);
  if (pointers.length === 0) {
    return section('Demo', empty('No demo evidence on the branch and no review pointers recorded.'));
  }
  return section('Demo', `<ul>${pointers.map((r) => `<li>#${esc(r.n)} ${esc(r.text)}: ${evidenceHtml(r.reviewNote ?? '', exists)}</li>`).join('')}</ul>`);
}

const isCheckResult = (e: unknown): e is CheckResult => {
  const c = e as CheckResult | null;
  return !!c && typeof c.name === 'string' && typeof c.ok === 'boolean' && typeof c.detail === 'string';
};

/** The checks line (`checkSummary`), every result including failures (bw-jmqz.2, bw-jmqz.5): a failing
 * check's full detail follows below its name, since the one-line summary only carries its first line. */
function checksSection(issue: Issue): string {
  const raw = issue.metadata?.[META_VERIFY];
  if (raw === undefined || raw === '') {
    return section('Checks', empty('No verify results recorded.'));
  }
  try {
    const parsed = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw)) as { checks?: unknown };
    const checks = Array.isArray(parsed.checks) ? parsed.checks.filter(isCheckResult) : [];
    if (checks.length === 0) {
      return section('Checks', empty('No verify results recorded.'));
    }
    const failing = checks.filter((c) => !c.ok);
    return section(
      'Checks',
      `<p>${esc(checkSummary(checks))}</p>` + failing.map((c) => `<p class="problem">${esc(c.name)}:</p><pre>${esc(c.detail)}</pre>`).join('') + overrideHtml(issue),
    );
  } catch {
    return section('Checks', empty('No verify results recorded.'));
  }
}

/** The human's Merge with override, when the bead carries one (bw-eptd.4): which failed checks, why, who and when. */
function overrideHtml(issue: Issue): string {
  const o = verifyOverrideOf(issue.metadata?.[META_VERIFY_OVERRIDE]);
  if (!o) {
    return '';
  }
  const who = [o.by, o.at].filter((s) => s !== '').join(', ');
  return `<p class="override"><strong>Overridden at Merge:</strong> ${esc(o.checks.join(', '))}${who ? ` <span class="muted">(${esc(who)})</span>` : ''}</p><pre>${esc(o.reason)}</pre>`;
}

/** Exported for the Scope ask screen (askFormHtml.ts, bw-jmqz.6): the bill so far, same section.
 * Aligned label-value pairs, not a full-width table (rev-4 tokens): the bill is a handful of short
 * numbers, not tabular data. */
export function billSection(issue: Issue): string {
  const bill = billOf(issue);
  const rows: Array<[string, string]> = [];
  if (bill.wallClockMs !== undefined) {
    rows.push(['Wall-clock', formatDuration(bill.wallClockMs)]);
  }
  if (bill.retries !== undefined) {
    rows.push(['Retries', String(bill.retries)]);
  }
  rows.push(['Human interactions', String(bill.humanInteractions)]);
  if (bill.usage) {
    const tokens = bill.usage.input_tokens + bill.usage.output_tokens + bill.usage.cache_read_input_tokens + bill.usage.cache_creation_input_tokens;
    rows.push(['Cost', `$${bill.usage.total_cost_usd.toFixed(2)}`]);
    rows.push(['Tokens', tokens.toLocaleString()]);
  }
  const body = rows.map(([label, value]) => `<span class="bill-label">${esc(label)}</span><span class="bill-value">${esc(value)}</span>`).join('');
  return section('Bill', `<div class="bill">${body}</div>`);
}

const LIST_PRICE_NOTE =
  'Dollar figures here are list-price estimates. On a Pro/Max plan the 5-hour/7-day window (the capacity meters) is the binding constraint, not list price.';

/**
 * Why a bead cost what it did (bw-uzkw.2, docs/design/dispatch-views.md#why-section): the per-call
 * breakdown from {@link whyOf}, each row shown only when its source is readable. Extends the Bill
 * above rather than replacing it.
 */
function whySection(issue: Issue, timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, explanation: ExplanationView | undefined): string {
  // The judgment (bw-uzkw.4) leads; the numbers below it are the same whether or not there is one.
  return section('Why', `${explanationBlock(issue, explanation)}\n${whyNumbers(timelines, firstCommitAt, billOf(issue).retries)}`);
}

function whyNumbers(timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, retries: number | undefined): string {
  const why = whyOf(timelines, firstCommitAt);
  if (why.kind === 'none') {
    return empty('No per-call cost data available.');
  }
  if (why.kind === 'unreadable') {
    return `<p class="problem">cannot read this transcript version ${esc(why.version)}</p>`;
  }
  const rows: string[] = [`<p>${esc(LIST_PRICE_NOTE)}</p>`];
  if (why.totalUsd !== undefined) {
    rows.push(`<p>Cumulative cost: $${esc(why.totalUsd.toFixed(4))}${why.reconstructed ? ' (reconstructed from calls)' : ''}</p>`);
    if (why.totalsDiffer) {
      rows.push(`<p>Reported $${esc((why.reportedUsd as number).toFixed(4))} vs. reconstructed $${esc(why.reconstructedUsd.toFixed(4))}</p>`);
    }
  }
  if (why.modelSplit.length > 0) {
    rows.push(
      `<h3>Model and thinking split</h3><table><tr><th>Model</th><th>Calls</th><th>Cost</th><th>Thinking tokens</th></tr>${why.modelSplit
        .map((m) => `<tr><td>${esc(m.model)}</td><td>${esc(String(m.calls))}</td><td>${m.costUsd !== undefined ? `$${esc(m.costUsd.toFixed(4))}` : 'no price'}</td><td>${esc(String(m.thinkingTokens))}</td></tr>`)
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
    rows.push(`<p>Spend before first commit: $${esc(why.spendBeforeFirstCommitUsd.toFixed(4))}</p>`);
  }
  return rows.join('\n');
}

/** Every criterion with its ac_evidence, [review] ones first; a [review] row on the ready screen gets an
 * "unsatisfied" checkbox so Accept and defer… knows which ones the human means. */
function criteriaSection(rows: CriterionRow[], kind: DecisionKind, exists: ((rel: string) => boolean) | undefined): string {
  if (rows.length === 0) {
    return section('Acceptance criteria', empty('No acceptance criteria.'));
  }
  const body = rows
    .map((r) => {
      const status = r.met === undefined ? '' : `<span class="${r.met ? 'met' : 'unmet'}">${r.met ? 'met' : 'not met'}</span>`;
      const checkbox = kind === 'ready' && r.review ? `<label><input type="checkbox" class="unsat" data-n="${r.n}"> unsatisfied</label>` : '';
      return `<tr class="${r.review ? 'review-row' : ''}"><td>#${esc(r.n)}${r.review ? ' [review]' : ''}</td><td>${esc(r.text)}</td><td>${status}</td><td>${evidenceHtml(r.evidence ?? '', exists)}${r.reviewNote ? `<br><em>${evidenceHtml(r.reviewNote, exists)}</em>` : ''}</td><td>${checkbox}</td></tr>`;
    })
    .join('');
  return section('Acceptance criteria', `<table><tr><th>#</th><th>Criterion</th><th>Evidence</th><th></th><th></th></tr>${body}</table>`);
}

/** Rev-4 state words (design handoff README, "State → icon + word"): the decision screen shows
 * only one of these, never the bead's raw status or its `dispatch-*` label. */
const STATE_WORD: Record<DecisionKind, string> = { ready: 'Ready to merge', failed: 'Stuck' };

function actionsSection(kind: DecisionKind, hasReviewCriteria: boolean): string {
  if (kind === 'failed') {
    return section(
      'Decide',
      `<textarea id="reason" placeholder="Reason for Send back..."></textarea>
<p>
<button id="btn-retry" class="btn-secondary">Retry</button>
<button id="btn-sendback" class="btn-secondary">Send back...</button>
<button id="btn-setaside" class="btn-secondary">Set aside...</button>
</p>
<p id="hint" class="muted"></p>`,
    );
  }
  const ratingLabels = [1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="dx-rating" value="${n}"> ${n}</label>`).join(' ');
  return section(
    'Decide',
    `<p id="dx-rating-row">Experience rating (optional, one click, never blocks Merge): ${ratingLabels}</p>
<textarea id="dx-note" placeholder="Note on this merge (optional)"></textarea>
<textarea id="reason" placeholder="Reason (for Reject with reason or Accept and defer)"></textarea>
<p>
<button id="btn-merge" class="btn-primary">Merge</button>
<button id="btn-reject" class="btn-secondary">Reject with reason...</button>
${hasReviewCriteria ? '<button id="btn-defer" class="btn-secondary">Accept and defer</button>' : ''}
</p>
<p id="hint" class="muted"></p>`,
  );
}

function header(issue: Issue, kind: DecisionKind): string {
  const labels = (issue.labels ?? []).filter((l) => !l.startsWith('dispatch-'));
  return `<header><h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p><span class="badge">${esc(STATE_WORD[kind])}</span><span class="badge">P${esc(issue.priority)}</span>${labels.map((l) => `<span class="badge">${esc(l)}</span>`).join('')}</p></header>`;
}

/** A `.file-link` click (bw-tqme) posts the path and line; the panel resolves and checks it, the page trusts nothing. */
const FILE_LINK_SCRIPT = `
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('.file-link') : null;
  if (!a) { return; }
  e.preventDefault();
  const line = Number(a.getAttribute('data-line'));
  vscode.postMessage({ type: 'openFile', path: a.getAttribute('data-path'), line: line > 0 ? line : undefined });
});
`;

/** Page-script wiring (nonce-tagged): Merge is one confirm when nothing is marked unsatisfied (bw-jmqz.5) --
 * a [review] checkbox ticked steers the human to Accept and defer instead of posting a plain merge. */
function script(kind: DecisionKind): string {
  if (kind === 'failed') {
    return `
const reasonOf = () => (document.getElementById('reason') || {}).value || '';
document.getElementById('btn-retry')?.addEventListener('click', () => vscode.postMessage({ type: 'retry' }));
document.getElementById('btn-sendback')?.addEventListener('click', () => vscode.postMessage({ type: 'sendBack', reason: reasonOf() }));
document.getElementById('btn-setaside')?.addEventListener('click', () => vscode.postMessage({ type: 'setAside' }));
`;
  }
  return `
const reasonOf = () => (document.getElementById('reason') || {}).value || '';
const unsatisfied = () => Array.from(document.querySelectorAll('.unsat:checked')).map((el) => Number(el.getAttribute('data-n')));
document.getElementById('btn-merge')?.addEventListener('click', () => {
  const marked = unsatisfied();
  if (marked.length > 0) {
    const hint = document.getElementById('hint');
    if (hint) { hint.textContent = 'Criteria are marked unsatisfied: use Accept and defer instead of Merge.'; }
    return;
  }
  const checkedRating = document.querySelector('input[name="dx-rating"]:checked');
  const msg = { type: 'merge', note: (document.getElementById('dx-note') || {}).value || '' };
  if (checkedRating) { msg.rating = Number(checkedRating.value); }
  vscode.postMessage(msg);
});
document.getElementById('btn-reject')?.addEventListener('click', () => vscode.postMessage({ type: 'reject', reason: reasonOf() }));
document.getElementById('btn-defer')?.addEventListener('click', () => vscode.postMessage({ type: 'acceptAndDefer', deferred: unsatisfied(), reason: reasonOf() }));
`;
}

/**
 * The decision screen (bw-jmqz.5), shown both at Merge (a Ready-to-merge bead) and at Stuck (a Failed
 * one): customer value, demo media or review pointers, the checks line with every result including
 * failures, the bill, every criterion with its ac_evidence ([review] first), and the state's own
 * actions. Everything shown is bead-store data, so the page is untrusted: besides the button wiring,
 * it posts nothing and runs no script without a nonce.
 */
export function renderDecisionPanel(state: DecisionPanelState, customerValue: string | undefined, nonce?: string): string {
  const title = state.kind === 'message' ? 'Beadweaver Decision' : `${state.issue.id} ${state.issue.title}`;
  const content =
    state.kind === 'message'
      ? `<p class="muted">${esc(state.text)}</p>`
      : `${header(state.issue, state.kind)}
${customerValueSection(customerValue)}
${demoSection(state.demoMedia, criterionRows(state.issue), state.fileExists)}
${checksSection(state.issue)}
${billSection(state.issue)}
${whySection(state.issue, state.costTimelines, state.firstCommitAt, state.explanation)}
${criteriaSection(criterionRows(state.issue), state.kind, state.fileExists)}
${actionsSection(state.kind, criterionRows(state.issue).some((r) => r.review))}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${nonce ? `default-src 'none'; img-src https: data: vscode-resource:; media-src https: data: vscode-resource:; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${content}
${nonce && state.kind !== 'message' ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}${FILE_LINK_SCRIPT}${script(state.kind)}${EXPLAIN_SCRIPT}</script>` : ''}
</body></html>`;
}
