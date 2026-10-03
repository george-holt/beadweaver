import { Issue } from '../backend/types';
import { HANDOFF_KEYS, META_FOOTPRINT } from '../dispatch/conventions';
import { dispatchLabelOf, footprintStatus, readHandoff } from './beadPanelModel';
import { esc } from './html';

export type BeadPanelState =
  | { kind: 'bead'; issue: Issue; /** Files changed on the bead's branch, when known. */ changedFiles?: string[] }
  | { kind: 'message'; text: string };

/**
 * Where verify results will live is up to the verify bead (docs/design/conventions.md#verify, not
 * built); until then any `verify` metadata is shown as recorded.
 */
const META_VERIFY = 'verify';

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

function handoffSection(issue: Issue): string {
  const h = readHandoff(issue);
  if (!h) {
    return section('Handoff', empty('No handoff recorded.'));
  }
  const criteria = (issue.acceptanceCriteria ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
  const parts = [
    `<p><span class="badge">${esc(h.outcome ?? 'no outcome')}</span></p>`,
    h.summary ? `<h3>Summary</h3>${textBlock(h.summary, '')}` : '',
    h.question ? `<h3>Question</h3>${textBlock(h.question, '')}` : '',
    h.handoff ? `<h3>Handoff</h3>${textBlock(h.handoff, '')}` : '',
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

function footprintSection(issue: Issue, changedFiles: string[] | undefined): string {
  const f = footprintStatus(issue, changedFiles);
  if (f.kind === 'none') {
    return section('Footprint', empty('No footprint declared.'));
  }
  if (f.kind === 'invalid') {
    return section('Footprint', `<p class="problem">${esc(f.reason)}</p>`);
  }
  const globs = `<p>${f.globs.map((g) => `<code>${esc(g)}</code>`).join(' ')}</p>`;
  const list = (files: string[]): string => `<ul>${files.map((x) => `<li><code>${esc(x)}</code></li>`).join('')}</ul>`;
  const changed = f.changed
    ? `<h3>Inside the footprint (${f.changed.inside.length})</h3>${list(f.changed.inside)}<h3>Outside the footprint (${f.changed.outside.length})</h3>${list(f.changed.outside)}`
    : empty('Changed files not available.');
  return section('Footprint', globs + changed);
}

function verifySection(issue: Issue): string {
  const v = issue.metadata?.[META_VERIFY];
  const shown = typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v);
  return section('Verify', textBlock(shown, 'No verify results recorded.'));
}

function otherMetadata(issue: Issue): string {
  const hidden = new Set<string>([...HANDOFF_KEYS, META_FOOTPRINT, META_VERIFY]);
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

function bead(issue: Issue, changedFiles: string[] | undefined): string {
  const dispatch = dispatchLabelOf(issue);
  const others = (issue.labels ?? []).filter((l) => l !== dispatch);
  return `<h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p class="meta"><span>${esc(issue.status)}</span><span>P${esc(issue.priority)}</span><span>${esc(issue.issueType)}</span>${issue.assignee ? `<span>${esc(issue.assignee)}</span>` : ''}</p>
<p>${dispatch ? `<span class="badge" title="Dispatch state">${esc(dispatch)}</span>` : ''}${others.map((l) => `<span class="badge">${esc(l)}</span>`).join('')}</p>
${section('Description', textBlock(issue.description, 'No description.'))}
${section('Acceptance criteria', textBlock(issue.acceptanceCriteria, 'No acceptance criteria.'))}
${issue.notes?.trim() ? section('Notes', textBlock(issue.notes, '')) : ''}
${dependenciesSection(issue)}
${handoffSection(issue)}
${verifySection(issue)}
${footprintSection(issue, changedFiles)}
${otherMetadata(issue)}`;
}

/** Static page, no script: everything shown is data from the bead store, so nothing here may execute. */
export function renderBeadPanel(state: BeadPanelState): string {
  const title = state.kind === 'bead' ? `${state.issue.id} ${state.issue.title}` : 'Beadweaver Bead';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${state.kind === 'bead' ? bead(state.issue, state.changedFiles) : `<p class="muted">${esc(state.text)}</p>`}
</body></html>`;
}
