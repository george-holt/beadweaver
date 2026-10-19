// Render the real bead panel (src/views/beadPanelHtml.ts's renderBeadPanel, via out/ after `npm run compile`)
// outside VS Code, fed a fixture bead with a realistic run of phase/step bw-event comments, so the
// Timeline section (bw-ajwn.5) can be screenshotted without a live VS Code window.
// Usage: node render.js <worktree> <out.html>
const fs = require('fs');
const path = require('path');
const [worktree, outFile] = process.argv.slice(2);
const { renderBeadPanel } = require(path.join(worktree, 'out/views/beadPanelHtml.js'));
const { formatEvent } = require(path.join(worktree, 'out/dispatch/events.js'));

function phase(at, phaseName, over = {}) {
  return { text: formatEvent({ kind: 'phase', phase: phaseName, ...over }, at) };
}
function step(at, stepName, edge, over = {}) {
  return { text: formatEvent({ kind: 'step', step: stepName, edge, ...over }, at) };
}

const issue = {
  id: 'bw-demo',
  title: 'Add retry to the launcher',
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  dependencies: [],
  acceptanceCriteria: '1. Retries a failed launch up to 3 times.\n2. Logs each retry with its backoff.',
};

// scope -> read-source -> seams -> interfaces -> red/green for AC1 (with a verify step each side,
// the first failing) -> red/green for AC2 -> refactor still open: a realistic, varied run.
const comments = [
  phase('2026-10-19T09:00:00.000Z', 'scope'),
  phase('2026-10-19T09:04:00.000Z', 'read-source'),
  phase('2026-10-19T09:09:00.000Z', 'seams'),
  phase('2026-10-19T09:13:00.000Z', 'interfaces'),
  phase('2026-10-19T09:18:00.000Z', 'red', { ac: 1, behavior: 1, name: 'retries three times then fails' }),
  step('2026-10-19T09:24:00.000Z', 'verify', 'started'),
  step('2026-10-19T09:24:08.000Z', 'verify', 'ended', { outcome: 'failed' }),
  phase('2026-10-19T09:26:00.000Z', 'green', { ac: 1, behavior: 1, name: 'retries three times then fails' }),
  step('2026-10-19T09:31:00.000Z', 'verify', 'started'),
  step('2026-10-19T09:31:07.000Z', 'verify', 'ended', { outcome: 'passed' }),
  phase('2026-10-19T09:33:00.000Z', 'red', { ac: 2, behavior: 1, name: 'backoff doubles each retry' }),
  phase('2026-10-19T09:40:00.000Z', 'green', { ac: 2, behavior: 1, name: 'backoff doubles each retry' }),
  phase('2026-10-19T09:46:00.000Z', 'refactor'),
];

const rawHtml = renderBeadPanel({ kind: 'bead', issue, comments, dependents: [] });
// Standalone capture only: plausible values for the VS Code theme custom properties this page
// normally inherits from the webview host, so it reads legibly outside VS Code too.
const FALLBACK_VARS = `:root {
  --vscode-font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  --vscode-foreground: #1e1e1e;
  --vscode-descriptionForeground: #717171;
  --vscode-panel-border: #d4d4d4;
  --vscode-badge-foreground: #ffffff;
  --vscode-badge-background: #007acc;
  --vscode-charts-green: #388a34;
  --vscode-charts-red: #d1332e;
  --vscode-editor-font-family: Consolas, monospace;
}
body { background: #ffffff; }`;
const html = rawHtml.replace('</style>', `${FALLBACK_VARS}</style>`);
fs.writeFileSync(outFile, html);
console.log(`wrote ${outFile}`);
