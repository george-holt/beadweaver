import { BeadComment, Dependent, Issue } from '../backend/types';
import { billOf } from '../dispatch/bill';
import { HANDOFF_KEYS, META_DISPATCH_STARTED_AT, META_DISPATCH_USAGE, META_HANDOFF_AT, META_RETRY_COUNT, META_VERIFY } from '../dispatch/conventions';
import { CheckResult, checkSummary, reviewCriteriaOf } from '../dispatch/verify';
import { dispatchLabelOf, readHandoff } from './beadPanelModel';
import type { EditableField } from './beadFieldDocs';
import { contextAttr, fieldContextAttr } from './beadContext';
import { formatDuration } from './dispatchGraphModel';
import { esc, ZOOM_SOURCE } from './html';
import type { StateOf } from './issuesListHtml';

export type BeadPanelState =
  | { kind: 'bead'; issue: Issue; comments?: BeadComment[]; dependents?: Dependent[] }
  | { kind: 'message'; text: string };

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1.05em; margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  .meta span { margin-right: 14px; }
  .badge { padding: 1px 7px; border-radius: 9px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); margin-right: 6px; }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 4px 0; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 3px 10px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  code { font-family: var(--vscode-editor-font-family); }
  .muted { color: var(--vscode-descriptionForeground); }
  .met { color: var(--vscode-charts-green); }
  .unmet, .problem { color: var(--vscode-charts-red); }
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;
const textBlock = (value: string | undefined, none: string): string => (value?.trim() ? `<pre>${esc(value)}</pre>` : empty(none));

/**
 * Description, Acceptance criteria, Design and Notes (bw-yzwf.9): each wrapped so a right-click
 * offers only its own Edit <field>… (`fieldContextAttr`), whether or not it currently has a value --
 * reach matters most on an empty field, since that is exactly when a person needs to fill it in.
 */
const fieldSection = (title: string, field: EditableField, id: string, value: string | undefined, none: string): string =>
  `<div${fieldContextAttr(id, field)}>${section(title, textBlock(value, none))}</div>`;

function commentsSection(comments: BeadComment[]): string {
  if (comments.length === 0) {
    return section('Comments', empty('No comments.'));
  }
  const rows = comments
    .map((c) => `<p>${c.author ? `<strong>${esc(c.author)}</strong> ` : ''}${c.createdAt ? `<span class="muted">${esc(c.createdAt)}</span>` : ''}<br>${esc(c.text)}</p>`)
    .join('');
  return section('Comments', rows);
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

function handoffSection(issue: Issue): string {
  const h = readHandoff(issue);
  if (!h) {
    return section('Handoff', empty('No handoff recorded.'));
  }
  const criteria = (issue.acceptanceCriteria ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
  const reviewNumbers = reviewCriteriaOf(issue.acceptanceCriteria);
  const parts = [
    `<p><span class="badge">${esc(h.outcome ?? 'no outcome')}</span></p>`,
    h.summary ? `<h3>Summary</h3>${textBlock(h.summary, '')}` : '',
    h.question ? `<h3>Question</h3>${textBlock(h.question, '')}` : '',
    h.handoff ? `<h3>Handoff</h3>${textBlock(h.handoff, '')}` : '',
    reviewNumbers.length
      ? `<h3>Awaiting your review (Merge approves these)</h3><table>${reviewNumbers
          .map((n) => {
            const r = h.acEvidence.find((e) => e.criterion === n)?.review;
            return `<tr><td>#${esc(n)} ${esc(criteria[n - 1] ?? '')}</td><td>${r ? esc(r) : '<span class="muted">No review pointer recorded for this criterion.</span>'}</td></tr>`;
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

function verifySection(issue: Issue): string {
  const v = issue.metadata?.[META_VERIFY];
  const raw = typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v);
  if (raw === '') {
    return section('Verify', empty('No verify results recorded.'));
  }
  let shown = raw;
  try {
    const parsed = JSON.parse(raw) as { passed?: unknown; reason?: unknown; at?: unknown; logPath?: unknown; checks?: unknown };
    const when = typeof parsed.at === 'string' ? ` (${parsed.at})` : '';
    shown =
      parsed.passed === true
        ? `Verify: passed${when}`
        : `Verify: FAILED${when}${typeof parsed.reason === 'string' && parsed.reason !== '' ? `: ${parsed.reason}` : ''}`;
    // Which checks ran and how they ended (bw-jmqz.2), e.g. "Verified: rerun, handoff, evidence, integrity
    // (4 of 4)": lets a customer who switched a check off see a green state that is not a full one.
    const checks = Array.isArray(parsed.checks) ? parsed.checks.filter(isCheckResult) : [];
    if (checks.length > 0) {
      shown += `\n${checkSummary(checks)}`;
    }
    if (typeof parsed.logPath === 'string' && parsed.logPath !== '') {
      shown += `\nLog: ${parsed.logPath}`;
    }
  } catch {
    // not JSON: show the raw value as recorded
  }
  return section('Verify', textBlock(shown, ''));
}

/**
 * What a dispatched bead cost (bw-jmqz.3): wall-clock, retries, human interactions, tokens and dollars, each
 * shown only when `billOf` recorded it (human interactions is the exception: always shown, 0 when there were none).
 */
function billSection(issue: Issue): string {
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

function otherMetadata(issue: Issue): string {
  const hidden = new Set<string>([...HANDOFF_KEYS, META_VERIFY, META_DISPATCH_STARTED_AT, META_HANDOFF_AT, META_RETRY_COUNT, META_DISPATCH_USAGE]);
  const rows = Object.entries(issue.metadata ?? {}).filter(([k]) => !hidden.has(k));
  if (!rows.length) {
    return '';
  }
  const cell = (v: unknown): string => esc(typeof v === 'string' ? v : JSON.stringify(v));
  return section('Metadata', `<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${cell(v)}</td></tr>`).join('')}</table>`);
}

function dependenciesSection(issue: Issue): string {
  const rows = [
    ...(issue.parent ? [`<tr><td>parent</td><td>${esc(issue.parent)}</td></tr>`] : []),
    ...issue.dependencies.map((d) => `<tr><td>${esc(d.type)}</td><td>${esc(d.dependsOnId)}</td></tr>`),
  ];
  return rows.length ? section('Dependencies', `<table>${rows.join('')}</table>`) : '';
}

function bead(issue: Issue, comments: BeadComment[], dependents: Dependent[], stateOf: StateOf): string {
  const dispatch = dispatchLabelOf(issue);
  const others = (issue.labels ?? []).filter((l) => l !== dispatch);
  return `<header${contextAttr(issue.id, stateOf(issue.id), undefined, issue.issueType === 'epic')}><h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p class="meta"><span>${esc(issue.status)}</span><span>P${esc(issue.priority)}</span><span>${esc(issue.issueType)}</span>${issue.assignee ? `<span>${esc(issue.assignee)}</span>` : ''}${issue.createdAt ? `<span>Created ${esc(issue.createdAt)}</span>` : ''}${issue.updatedAt ? `<span>Updated ${esc(issue.updatedAt)}</span>` : ''}</p>
<p>${dispatch ? `<span class="badge" title="Dispatch state">${esc(dispatch)}</span>` : ''}${others.map((l) => `<span class="badge">${esc(l)}</span>`).join('')}</p></header>
${fieldSection('Description', 'description', issue.id, issue.description, 'No description.')}
${fieldSection('Acceptance criteria', 'acceptanceCriteria', issue.id, issue.acceptanceCriteria, 'No acceptance criteria.')}
${fieldSection('Design', 'design', issue.id, issue.design, 'No design notes.')}
${fieldSection('Notes', 'notes', issue.id, issue.notes, 'No notes.')}
${dependenciesSection(issue)}
${childrenSection(dependents)}
${dependentsSection(dependents)}
${commentsSection(comments)}
${handoffSection(issue)}
${verifySection(issue)}
${billSection(issue)}
${otherMetadata(issue)}`;
}

/**
 * Everything shown is data from the bead store, so the page is treated as untrusted: no message is ever
 * posted to the host. Given a nonce it carries one nonce-tagged script, the Ctrl+wheel zoom and nothing
 * else; without one it is static and script-free. `stateOf` is the dispatch state of a bead, for the header's context menu.
 */
export function renderBeadPanel(state: BeadPanelState, nonce?: string, stateOf: StateOf = () => undefined): string {
  const title = state.kind === 'bead' ? `${state.issue.id} ${state.issue.title}` : 'Beadweaver Bead';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${state.kind === 'bead' ? bead(state.issue, state.comments ?? [], state.dependents ?? [], stateOf) : `<p class="muted">${esc(state.text)}</p>`}
${nonce ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}</script>` : ''}
</body></html>`;
}
