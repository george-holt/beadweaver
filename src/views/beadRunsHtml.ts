/**
 * The Runs section of the bead panel (bw-vezu): `beadRuns`' groups as a keyboard-driven tree. A flat list of
 * `role="treeitem"` rows with `aria-level` (1 a group, 2 a run, 3 a step, a detail line or a finding), expanded and
 * collapsed by `aria-expanded`; the page's script (`RUNS_SCRIPT`) moves focus by `treeMove` (the tested rules), and opens a run's
 * log with a `openRunLog` message. A state is always written in words, never shown by colour alone.
 */

import { esc } from './html';
import { stepDescription } from './backgroundRunsModel';
import { BeadRunRow, BeadRunsView, BeadRunState, TREE_MOVE_SOURCE } from './beadRunsModel';

export const RUNS_ANCHOR = 'runs';

/** A glyph beside the words: a glance-level aid, the words carry the meaning. */
const ICON: Record<BeadRunState, string> = { running: '◔', passed: '✓', failed: '✗', stopped: '■', 'could-not-run': '⚠', recorded: '·' };
const STEP_ICON: Record<string, string> = { done: '✓', running: '◔', waiting: '…', failed: '✗', 'not-run': '–', cancelled: '–' };

interface ItemOptions {
  level: number;
  expanded?: boolean;
  /** Present when the item has children. */
  expandable?: boolean;
  log?: { path: string; line?: number };
  hidden?: boolean;
  className?: string;
  title?: string;
}

function item(text: string, o: ItemOptions): string {
  const attrs = [
    'role="treeitem"',
    `aria-level="${o.level}"`,
    ...(o.expandable ? [`aria-expanded="${o.expanded ? 'true' : 'false'}"`] : []),
    ...(o.log ? [`data-log="${esc(o.log.path)}"`, ...(o.log.line !== undefined ? [`data-line="${o.log.line}"`] : [])] : []),
    ...(o.title ? [`title="${esc(o.title)}"`] : []),
    ...(o.hidden ? ['hidden'] : []),
    'tabindex="-1"',
    `class="run-item run-l${o.level}${o.className ? ` ${o.className}` : ''}"`,
  ];
  return `<div ${attrs.join(' ')}>${o.expandable ? '<span class="twisty" aria-hidden="true"></span>' : '<span class="twisty-none" aria-hidden="true"></span>'}${text}</div>`;
}

/** A run is open by default when it is live or failed: the user came to see what went wrong, so its steps are already there. */
const openByDefault = (r: BeadRunRow): boolean => r.kind !== 'session' && (r.state === 'failed' || r.state === 'running' || r.state === 'could-not-run');

/** The agent's command (bw-dnek): the command as code, its state in words, and, when it ran more than once, each run beneath it. */
function sessionItems(r: BeadRunRow): string[] {
  const runs = r.sessionRuns ?? [];
  const row = [
    `<span class="run-icon" aria-hidden="true">${ICON[r.state]}</span>`,
    `<code>${esc(r.label)}</code>`,
    `<span class="run-state run-state-${esc(r.state)}">${esc(r.stateWords)}</span>`,
  ].join(' ');
  return [
    item(row, { level: 2, expandable: runs.length > 0, expanded: false, ...(r.logPath ? { log: { path: r.logPath }, title: 'Enter opens the log of the latest run' } : {}), className: 'run-session' }),
    ...runs.map((s) =>
      item(`<span class="run-icon" aria-hidden="true">${ICON[s.state]}</span>${esc(s.stateWords)}`, { level: 3, hidden: true, log: { path: s.logPath }, title: 'Enter opens this run\'s log', className: 'run-session' }),
    ),
  ];
}

function runItems(r: BeadRunRow): string[] {
  if (r.kind === 'session') {
    return sessionItems(r);
  }
  const children = r.steps.length + r.details.length + (r.findings?.length ?? 0);
  const row = [
    `<span class="run-icon" aria-hidden="true">${ICON[r.state]}</span>`,
    `<span class="run-label">${esc(r.label)}</span>`,
    `<span class="run-state run-state-${esc(r.state)}">${esc(r.stateWords)}</span>`,
    ...(r.stepWords ? [`<span class="run-steps muted">${esc(r.stepWords)}</span>`] : []),
    ...(r.coversWords ? [`<span class="run-covers muted">${esc(r.coversWords)}</span>`] : []),
  ].join(' ');
  const open = openByDefault(r);
  return [
    item(row, { level: 2, expandable: children > 0, expanded: open, ...(r.logPath ? { log: { path: r.logPath }, title: 'Enter opens the log' } : {}) }),
    ...r.steps.map((s) =>
      item(`<span class="run-icon" aria-hidden="true">${STEP_ICON[s.state] ?? ''}</span>${s.n}. <code>${esc(s.command)}</code> <span class="muted">${esc(stepDescription(s))}</span>`, {
        level: 3,
        hidden: !open,
        ...(r.logPath ? { log: { path: r.logPath, ...(s.logLine !== undefined ? { line: s.logLine } : {}) }, title: 'Enter opens the log at this step' } : {}),
      }),
    ),
    ...r.details.map((d) => item(`<span class="muted">${esc(d)}</span>`, { level: 3, hidden: !open })),
    ...(r.findings ?? []).map((f) =>
      item(`<strong>${esc(f.severity)}</strong>${f.place ? ` <code>${esc(f.place)}</code>` : ''}: ${esc(f.summary)}`, { level: 3, hidden: !open, className: f.severity === 'high' ? 'run-finding-high' : 'run-finding' }),
    ),
  ];
}

/** `focus`: the page opens scrolled to this list with its first row focused (Show All Runs for This Bead). */
export function runsSection(view: BeadRunsView, focus = false): string {
  const heading = `<h2 id="${RUNS_ANCHOR}"${focus ? ' data-focus="1"' : ''}>Runs</h2>`;
  if (view.empty) {
    return `${heading}\n<p class="muted">No runs recorded for this bead.</p>`;
  }
  const items: string[] = [];
  for (const g of view.groups) {
    if (g.runs.length === 0) {
      continue;
    }
    items.push(item(`<strong>${esc(g.title)}</strong> <span class="muted">(${g.runs.length} run${g.runs.length === 1 ? '' : 's'})</span>`, { level: 1, expandable: true, expanded: true }));
    for (const r of g.runs) {
      items.push(...runItems(r));
    }
  }
  return `${heading}
<div role="tree" id="runs-tree" aria-label="Runs for this bead, oldest first">
${items.join('\n')}
</div>
<p class="muted">Arrow keys move and expand, Enter opens the log.</p>`;
}

export const RUNS_STYLE = `
  #runs-tree { margin: 4px 0; }
  .run-item { padding: 2px 4px; cursor: default; border-radius: var(--r-button); }
  .run-item[hidden] { display: none; }
  .run-item:focus { outline: 1px solid var(--vscode-focusBorder); }
  .run-l2 { padding-left: 18px; } .run-l3 { padding-left: 40px; }
  .run-item[data-log] { cursor: pointer; }
  .twisty, .twisty-none { display: inline-block; width: 14px; }
  .twisty::before { content: '▸'; }
  [aria-expanded="true"] > .twisty::before { content: '▾'; }
  .run-state-failed, .run-state-could-not-run, .run-finding-high { color: var(--vscode-testing-iconFailed); }
  .run-state-passed { color: var(--vscode-testing-iconPassed); }
`;

/** Wires the tree: keys by `treeMove`, a click on a row with a log opens it, a click on the twisty or a group toggles it. */
export const RUNS_SCRIPT = `
(function () {
  var tree = document.getElementById('runs-tree');
  // The list sits in the folded Activity row: open what folds around it before scrolling to it.
  function unfold(el) { for (var p = el.parentElement; p; p = p.parentElement) { if (p.tagName === 'DETAILS') { p.open = true; } } }
  if (!tree) {
    var bare = document.getElementById('${RUNS_ANCHOR}');
    var scrollBare = function () { if (bare) { unfold(bare); bare.scrollIntoView(); } };
    window.addEventListener('message', function (e) { if (e.data && e.data.type === 'showRuns') { scrollBare(); } });
    if (bare && bare.getAttribute('data-focus') === '1') { scrollBare(); }
    return;
  }
  ${TREE_MOVE_SOURCE}
  function items() { return Array.prototype.slice.call(tree.querySelectorAll('[role=treeitem]')); }
  function layout() {
    var shown = [];
    var closedAt = 0;
    items().forEach(function (el) {
      var level = +el.getAttribute('aria-level');
      if (closedAt && level > closedAt) { el.hidden = true; return; }
      closedAt = 0;
      el.hidden = false;
      shown.push(el);
      if (el.getAttribute('aria-expanded') === 'false') { closedAt = level; }
    });
    return shown;
  }
  function state(shown) {
    return shown.map(function (el) {
      var ex = el.getAttribute('aria-expanded');
      return { level: +el.getAttribute('aria-level'), expandable: ex !== null, expanded: ex === 'true', opensLog: el.hasAttribute('data-log') };
    });
  }
  function focusEl(el) {
    items().forEach(function (e) { e.setAttribute('tabindex', '-1'); });
    el.setAttribute('tabindex', '0');
    el.focus();
  }
  function open(el) {
    var line = el.getAttribute('data-line');
    vscode.postMessage({ type: 'openRunLog', logPath: el.getAttribute('data-log'), line: line === null ? undefined : +line });
  }
  var shown = layout();
  if (shown[0]) { shown[0].setAttribute('tabindex', '0'); }
  tree.addEventListener('keydown', function (e) {
    shown = layout();
    var at = shown.indexOf(document.activeElement);
    var move = treeMove(state(shown), at, e.key);
    if (!move) { return; }
    e.preventDefault();
    if ('focus' in move) { focusEl(shown[move.focus]); }
    else if ('expand' in move) { shown[move.expand].setAttribute('aria-expanded', 'true'); layout(); }
    else if ('collapse' in move) { shown[move.collapse].setAttribute('aria-expanded', 'false'); layout(); }
    else if ('open' in move) { open(shown[move.open]); }
  });
  tree.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[role=treeitem]') : null;
    if (!el) { return; }
    focusEl(el);
    var ex = el.getAttribute('aria-expanded');
    var onTwisty = e.target.classList && e.target.classList.contains('twisty');
    if (ex !== null && (onTwisty || !el.hasAttribute('data-log'))) {
      el.setAttribute('aria-expanded', ex === 'true' ? 'false' : 'true');
      layout();
    } else if (el.hasAttribute('data-log')) {
      open(el);
    }
  });
  function showRuns() {
    var h = document.getElementById('${RUNS_ANCHOR}');
    if (h) { unfold(h); h.scrollIntoView(); var first = layout()[0]; if (first) { focusEl(first); } }
  }
  window.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'showRuns') { showRuns(); }
  });
  var heading = document.getElementById('${RUNS_ANCHOR}');
  if (heading && heading.getAttribute('data-focus') === '1') { showRuns(); }
})();
`;
