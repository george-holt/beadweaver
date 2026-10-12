// Render the real sidebar strip page (dist/webview/strip.js) outside VS Code, fed a small synthetic view model,
// so the strip's shared 7-state bar (bw-reme.4) can be screenshotted without a live VS Code window.
// Adapted from docs/demos/bw-reme-5/render.js (same technique: the extension's own deriveDispatch/
// buildStripView, a stub acquireVsCodeApi, the built strip bundle, headless Edge). Usage:
// node render.js <worktree> <out.html>
const fs = require('fs');
const path = require('path');
const [worktree, outFile] = process.argv.slice(2);
const { deriveDispatch } = require(path.join(worktree, 'out/dispatch/model/dispatch.js'));
const { buildStripView } = require(path.join(worktree, 'out/views/dispatchStripModel.js'));

const now = Date.now();
const mk = (id, over = {}) => ({
  id, title: `Demo bead ${id}`, status: 'open', issueType: 'task', priority: 2, labels: [], dependencies: [],
  acceptanceCriteria: 'does the thing',
  createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), metadata: {}, ...over,
});

// A spread across every group: needs-you, system working, queued, yours, ready, blocked, needs-planning.
const issues = [
  mk('bw-s1', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
  mk('bw-s2', { status: 'in_progress', labels: ['dispatch-failed'] }),
  mk('bw-s3', { status: 'in_progress', labels: ['dispatch-running'] }),
  mk('bw-s4', { status: 'in_progress', labels: ['dispatch-running'] }),
  mk('bw-s5', { status: 'in_progress', labels: ['dispatch-queued'] }),
  mk('bw-s6', { status: 'in_progress', labels: ['dispatch-human'] }),
  mk('bw-r1'), mk('bw-r2'), mk('bw-r3'), mk('bw-r4'), mk('bw-r5'), mk('bw-r6'), mk('bw-r7'),
  mk('bw-w1', { dependencies: [{ dependsOnId: 'bw-r1', type: 'blocks' }] }),
  mk('bw-w2', { dependencies: [{ dependsOnId: 'bw-r1', type: 'blocks' }, { dependsOnId: 'bw-r2', type: 'blocks' }] }),
  mk('bw-p1', { labels: ['needs-design'] }),
];
// liveSessions is a set of bead ids with a live session, not session tokens (src/test/suite/dispatch/model/fixture.ts).
const snapshot = { issues, liveSessions: new Set(['bw-s3', 'bw-s4']), now };
const model = deriveDispatch(snapshot, { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 3 });
const view = buildStripView(model);

const url = (f) => 'file:///' + path.resolve(f).replace(/\\/g, '/');
// A light VS Code theme's variables, so the page's --vscode-* reads resolve to something like the real sidebar.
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
  --vscode-button-border: transparent; --vscode-button-hoverBackground: #004f98;
  --vscode-button-secondaryBackground: #e5e5e5; --vscode-button-secondaryForeground: #3b3b3b;
  --vscode-charts-red: #e51400; --vscode-charts-green: #388a34; --vscode-charts-blue: #1a85ff;
  --vscode-charts-yellow: #bf8803; --vscode-charts-orange: #d18616; --vscode-charts-purple: #652d90;
  --vscode-dropdown-background: #ffffff; --vscode-dropdown-foreground: #3b3b3b; --vscode-dropdown-border: #cecece;
}
body { background: var(--vscode-sideBar-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: 13px; }`;

fs.writeFileSync(outFile, `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<style>${theme}</style>
<link rel="stylesheet" href="${url(path.join(worktree, 'dist/webview/codicon.css'))}">
<link rel="stylesheet" href="${url(path.join(worktree, 'dist/webview/strip.css'))}">
</head><body><div id="root"></div>
<script>
  window.acquireVsCodeApi = () => ({
    postMessage(m) { if (m && m.type === 'ready') setTimeout(() => window.postMessage({ type: 'strip', view: ${JSON.stringify(view)} }, '*'), 0); },
    getState() { return undefined; },
    setState() {},
  });
</script>
<script src="${url(path.join(worktree, 'dist/webview/strip.js'))}"></script>
</body></html>`);
console.log(`strip state bar -> ${JSON.stringify(view.stateBar.map((s) => [s.group, s.count]))} -> ${outFile}`);
