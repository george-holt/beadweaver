import { BeadComment, Dependent, Issue } from '../backend/types';
import { billOf } from '../dispatch/bill';
import { HANDOFF_KEYS, META_DISPATCH_STARTED_AT, META_DISPATCH_USAGE, META_HANDOFF_AT, META_RETRY_COUNT, META_VERIFY } from '../dispatch/conventions';
import { CheckResult, checkSummary, reviewCriteriaOf } from '../dispatch/verify';
import { TestRunRecord, TimelineEntry, TimelineEntryKind } from '../dispatch/model/timeline';
import { dispatchLabelOf, formatTimelineDuration, readHandoff, timelineEntriesOf } from './beadPanelModel';
import { BEAD_FORM_STYLE, BeadFormMode, FORM_SCRIPT, renderBeadForm } from './beadForm';
import { fieldsOf } from './beadFormModel';
import { contextAttr } from './beadContext';
import { formatDuration } from './dispatchGraphModel';
import { esc, ZOOM_SOURCE } from './html';
import type { StateOf } from './issuesListHtml';

export type BeadPanelState =
  | { kind: 'bead'; issue: Issue; comments?: BeadComment[]; dependents?: Dependent[]; testRuns?: TestRunRecord[] }
  | { kind: 'create'; mode: BeadFormMode & { kind: 'create' } }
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
  .tl-source { font-size: 0.9em; }
  .tl-outcome-failed { color: var(--vscode-charts-red); }
  ${BEAD_FORM_STYLE}
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;
const textBlock = (value: string | undefined, none: string): string => (value?.trim() ? `<pre>${esc(value)}</pre>` : empty(none));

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

function bead(issue: Issue, comments: BeadComment[], dependents: Dependent[], testRuns: TestRunRecord[], stateOf: StateOf): string {
  const dispatch = dispatchLabelOf(issue);
  return `<header${contextAttr(issue.id, stateOf(issue.id), undefined, issue.issueType === 'epic')}><h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p class="meta">${issue.createdAt ? `<span>Created ${esc(issue.createdAt)}</span>` : ''}${issue.updatedAt ? `<span>Updated ${esc(issue.updatedAt)}</span>` : ''}</p>
${dispatch ? `<p><span class="badge" title="Dispatch state (managed by Beadweaver; also listed in Labels below)">${esc(dispatch)}</span></p>` : ''}</header>
${renderBeadForm(fieldsOf(issue), { kind: 'edit', id: issue.id })}
${childrenSection(dependents)}
${dependentsSection(dependents)}
${timelineSection(comments, testRuns)}
${commentsSection(comments)}
${handoffSection(issue)}
${verifySection(issue)}
${billSection(issue)}
${otherMetadata(issue)}`;
}

/**
 * The bead panel is a single editable form (bw-yzwf.11, docs/decisions.md "The bead panel is a
 * single editable form and posts messages"): given a nonce it carries one nonce-tagged script —
 * the form's save/delete/confirm wiring (`FORM_SCRIPT`) plus the Ctrl+wheel zoom — and posts
 * messages through `vscode.postMessage`; without a nonce (tests only) it is static and
 * script-free, so the inputs render but nothing is wired up. `stateOf` is the dispatch state of a
 * bead, for the header's context menu.
 */
export function renderBeadPanel(state: BeadPanelState, nonce?: string, stateOf: StateOf = () => undefined): string {
  const title = state.kind === 'bead' ? `${state.issue.id} ${state.issue.title}` : state.kind === 'create' ? 'New Bead' : 'Beadweaver Bead';
  const body =
    state.kind === 'bead'
      ? bead(state.issue, state.comments ?? [], state.dependents ?? [], state.testRuns ?? [], stateOf)
      : state.kind === 'create'
        ? renderBeadForm({ title: '', issueType: 'task', priority: 2, status: 'open', assignee: '', description: '', acceptanceCriteria: '', design: '', notes: '', labels: [], parent: '', dependencies: [] }, state.mode)
        : `<p class="muted">${esc(state.text)}</p>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${body}
${nonce ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}${FORM_SCRIPT}</script>` : ''}
</body></html>`;
}
