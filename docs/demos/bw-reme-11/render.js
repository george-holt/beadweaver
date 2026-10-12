// Render the real Dispatch page (dist/webview/dispatch.js) outside VS Code, fed a small synthetic view model, so the
// Graph's fit to its box (bw-reme.11, adapted from bw-reme.9/.5) can be screenshotted without a live VS Code window.
// Adapted from docs/demos/bw-rssg/render.js (same technique: the extension's own deriveDispatch/buildDispatchView,
// a stub acquireVsCodeApi, the built dispatch.js/.css). Usage: node render.js <worktree> <out.html> [distDir] (distDir defaults to <worktree>/dist/webview)
const fs = require('fs');
const path = require('path');
const [worktree, outFile, distArg] = process.argv.slice(2);
const dist = distArg || path.join(worktree, 'dist/webview');
const { deriveDispatch } = require(path.join(worktree, 'out/dispatch/model/dispatch.js'));
const { buildDispatchView } = require(path.join(worktree, 'out/views/dispatchPanelModel.js'));

const now = Date.now();
const mk = (id, over = {}) => ({
  id, title: `Demo bead ${id}`, status: 'open', issueType: 'task', priority: 2, labels: [], dependencies: [],
  createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), metadata: {}, ...over,
});

// Two epics (P1 first), each with beads across several groups, so every mini bar has proportional segments.
const epic = (id, title, priority) => mk(id, { issueType: 'epic', title, priority });
const kid = (id, parent, over = {}) => mk(id, { parent, acceptanceCriteria: 'does the thing', ...over });
const issues = [
  epic('bw-ea', 'Alpha epic: a long title that wraps onto a second line to show the bar sits below it', 1),
  epic('bw-eb', 'Beta epic', 2),
  kid('bw-a1', 'bw-ea', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
  kid('bw-a2', 'bw-ea', { status: 'in_progress', labels: ['dispatch-running'] }),
  kid('bw-a3', 'bw-ea', { status: 'in_progress', labels: ['dispatch-running'] }),
  kid('bw-a4', 'bw-ea', { status: 'in_progress', labels: ['dispatch-queued'] }),
  kid('bw-a5', 'bw-ea'), kid('bw-a6', 'bw-ea'), kid('bw-a7', 'bw-ea'),
  kid('bw-a8', 'bw-ea', { dependencies: [{ dependsOnId: 'bw-a7', type: 'blocks' }] }),
  epic('bw-ec', 'Gamma epic', 2), epic('bw-ed', 'Delta epic', 3),
  ...[1,2,3,4,5,6].map((n) => kid('bw-c' + n, 'bw-ec')), kid('bw-c7', 'bw-ec', { dependencies: [{ dependsOnId: 'bw-c1', type: 'blocks' }] }),
  ...[1,2,3].map((n) => kid('bw-d' + n, 'bw-ed')),
  kid('bw-b1', 'bw-eb', { status: 'in_progress', labels: ['dispatch-human'] }),
  kid('bw-b2', 'bw-eb'), kid('bw-b3', 'bw-eb', { labels: ['needs-design'] }), kid('bw-b4', 'bw-eb', { labels: ['needs-design'] }),
];
// liveSessions is a set of bead ids with a live session, not session tokens (src/test/suite/dispatch/model/fixture.ts).
const snapshot = { issues, liveSessions: new Set(['bw-a2', 'bw-a3']), now };
const model = deriveDispatch(snapshot, { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 3 });
const view = buildDispatchView(model, undefined, undefined);

const url = (f) => 'file:///' + path.resolve(f).replace(/\\/g, '/');
// A light VS Code theme's variables, so the page's --vscode-* reads resolve to something like the real panel.
const theme = `
:root {
  --vscode-font-family: 'Segoe UI', sans-serif; --vscode-font-size: 13px;
  --vscode-editor-background: #f8f8f8; --vscode-foreground: #3b3b3b; --vscode-editor-foreground: #3b3b3b;
  --vscode-descriptionForeground: #717171; --vscode-disabledForeground: #9e9e9e;
  --vscode-panel-border: #e5e5e5; --vscode-widget-border: #e5e5e5; --vscode-editorWidget-background: #ffffff;
  --vscode-editorHoverWidget-background: #ffffff; --vscode-sideBar-background: #f3f3f3;
  --vscode-editorIndentGuide-background: #d3d3d3;
  --vscode-list-hoverBackground: #f2f2f2; --vscode-focusBorder: #005fb8;
  --vscode-button-background: #005fb8; --vscode-button-foreground: #ffffff;
  --vscode-button-secondaryBackground: #e5e5e5; --vscode-button-secondaryForeground: #3b3b3b;
  --vscode-charts-red: #e51400; --vscode-charts-green: #388a34; --vscode-charts-blue: #1a85ff;
  --vscode-charts-yellow: #bf8803; --vscode-charts-orange: #d18616; --vscode-charts-purple: #652d90;
  --vscode-dropdown-background: #ffffff; --vscode-dropdown-foreground: #3b3b3b; --vscode-dropdown-border: #cecece;
}
body { background: var(--vscode-editor-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: 13px; margin: 0; padding: 0 16px; }`;

fs.writeFileSync(outFile, `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<style>${theme}</style>
<link rel="stylesheet" href="${url(path.join(dist, 'codicon.css'))}">
<link rel="stylesheet" href="${url(path.join(dist, 'dispatch.css'))}">
</head><body><div id="root"></div>
<script>
  window.acquireVsCodeApi = () => ({
    postMessage(m) { if (m && m.type === 'ready') setTimeout(() => window.postMessage({ type: 'model', view: ${JSON.stringify(view)} }, '*'), 0); },
    getState() { return undefined; },
    setState() {},
  });
</script>
<script src="${url(path.join(dist, 'dispatch.js'))}"></script>
</body></html>`);
console.log(`epic bars -> ${JSON.stringify(view.epics.map((e) => [e.id, e.stateBar.map((s) => [s.group, s.count])]))} -> ${outFile}`);
