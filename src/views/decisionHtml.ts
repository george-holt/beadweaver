import { Issue } from '../backend/types';
import { billOf } from '../dispatch/bill';
import { META_VERIFY } from '../dispatch/conventions';
import { CheckResult, checkSummary, criteriaOf, reviewCriteriaOf } from '../dispatch/verify';
import { readHandoff } from './beadPanelModel';
import { formatDuration } from './dispatchGraphModel';
import { esc, ZOOM_SOURCE } from './html';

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
}

export type DecisionPanelState = DecisionData | { kind: 'message'; text: string };

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1.05em; margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  .badge { padding: 1px 7px; border-radius: 9px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); margin-right: 6px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 3px 10px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 4px 0; }
  .muted { color: var(--vscode-descriptionForeground); }
  .met { color: var(--vscode-charts-green); }
  .unmet, .problem { color: var(--vscode-charts-red); }
  .review-row { background: var(--vscode-editor-selectionBackground); }
  textarea { width: 100%; min-height: 4em; font-family: inherit; }
  img, video { max-width: 100%; display: block; margin: 6px 0; }
  button { margin: 4px 6px 4px 0; }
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

function demoSection(demoMedia: DecisionDemoItem[], rows: CriterionRow[]): string {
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
  return section('Demo', `<ul>${pointers.map((r) => `<li>#${esc(r.n)} ${esc(r.text)}: ${esc(r.reviewNote ?? '')}</li>`).join('')}</ul>`);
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
      `<p>${esc(checkSummary(checks))}</p>` + failing.map((c) => `<p class="problem">${esc(c.name)}:</p><pre>${esc(c.detail)}</pre>`).join(''),
    );
  } catch {
    return section('Checks', empty('No verify results recorded.'));
  }
}

/** Exported for the Scope ask screen (askFormHtml.ts, bw-jmqz.6): the bill so far, same section. */
export function billSection(issue: Issue): string {
  const bill = billOf(issue);
  const rows: string[] = [];
  if (bill.wallClockMs !== undefined) {
    rows.push(`<tr><th>Wall-clock</th><td>${esc(formatDuration(bill.wallClockMs))}</td></tr>`);
  }
  if (bill.retries !== undefined) {
    rows.push(`<tr><th>Retries</th><td>${esc(String(bill.retries))}</td></tr>`);
  }
  rows.push(`<tr><th>Human interactions</th><td>${esc(String(bill.humanInteractions))}</td></tr>`);
  if (bill.usage) {
    const tokens = bill.usage.input_tokens + bill.usage.output_tokens + bill.usage.cache_read_input_tokens + bill.usage.cache_creation_input_tokens;
    rows.push(`<tr><th>Cost</th><td>$${esc(bill.usage.total_cost_usd.toFixed(2))}</td></tr>`);
    rows.push(`<tr><th>Tokens</th><td>${esc(tokens.toLocaleString())}</td></tr>`);
  }
  return section('Bill', `<table>${rows.join('')}</table>`);
}

/** Every criterion with its ac_evidence, [review] ones first; a [review] row on the ready screen gets an
 * "unsatisfied" checkbox so Accept and defer… knows which ones the human means. */
function criteriaSection(rows: CriterionRow[], kind: DecisionKind): string {
  if (rows.length === 0) {
    return section('Acceptance criteria', empty('No acceptance criteria.'));
  }
  const body = rows
    .map((r) => {
      const status = r.met === undefined ? '' : `<span class="${r.met ? 'met' : 'unmet'}">${r.met ? 'met' : 'not met'}</span>`;
      const checkbox = kind === 'ready' && r.review ? `<label><input type="checkbox" class="unsat" data-n="${r.n}"> unsatisfied</label>` : '';
      return `<tr class="${r.review ? 'review-row' : ''}"><td>#${esc(r.n)}${r.review ? ' [review]' : ''}</td><td>${esc(r.text)}</td><td>${status}</td><td>${esc(r.evidence ?? '')}${r.reviewNote ? `<br><em>${esc(r.reviewNote)}</em>` : ''}</td><td>${checkbox}</td></tr>`;
    })
    .join('');
  return section('Acceptance criteria', `<table><tr><th>#</th><th>Criterion</th><th>Evidence</th><th></th><th></th></tr>${body}</table>`);
}

function actionsSection(kind: DecisionKind, hasReviewCriteria: boolean): string {
  if (kind === 'failed') {
    return section(
      'Decide',
      `<textarea id="reason" placeholder="Reason for Send back..."></textarea>
<p>
<button id="btn-retry">Retry</button>
<button id="btn-sendback">Send back...</button>
<button id="btn-takeover">Take over</button>
<button id="btn-setaside">Set aside...</button>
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
<button id="btn-merge">Merge</button>
<button id="btn-reject">Reject with reason...</button>
${hasReviewCriteria ? '<button id="btn-defer">Accept and defer</button>' : ''}
</p>
<p id="hint" class="muted"></p>`,
  );
}

function header(issue: Issue): string {
  return `<header><h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p><span class="badge">${esc(issue.status)}</span><span class="badge">P${esc(issue.priority)}</span>${(issue.labels ?? []).map((l) => `<span class="badge">${esc(l)}</span>`).join('')}</p></header>`;
}

/** Page-script wiring (nonce-tagged): Merge is one confirm when nothing is marked unsatisfied (bw-jmqz.5) --
 * a [review] checkbox ticked steers the human to Accept and defer instead of posting a plain merge. */
function script(kind: DecisionKind): string {
  if (kind === 'failed') {
    return `
const reasonOf = () => (document.getElementById('reason') || {}).value || '';
document.getElementById('btn-retry')?.addEventListener('click', () => vscode.postMessage({ type: 'retry' }));
document.getElementById('btn-sendback')?.addEventListener('click', () => vscode.postMessage({ type: 'sendBack', reason: reasonOf() }));
document.getElementById('btn-takeover')?.addEventListener('click', () => vscode.postMessage({ type: 'takeOver' }));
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
      : `${header(state.issue)}
${customerValueSection(customerValue)}
${demoSection(state.demoMedia, criterionRows(state.issue))}
${checksSection(state.issue)}
${billSection(state.issue)}
${criteriaSection(criterionRows(state.issue), state.kind)}
${actionsSection(state.kind, criterionRows(state.issue).some((r) => r.review))}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${nonce ? `default-src 'none'; img-src https: data: vscode-resource:; media-src https: data: vscode-resource:; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${content}
${nonce && state.kind !== 'message' ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}${script(state.kind)}</script>` : ''}
</body></html>`;
}
