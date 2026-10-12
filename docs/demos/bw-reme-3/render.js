// Render the real Dispatch page (dist/webview/dispatch.js) outside VS Code, fed a small synthetic view model, so the
// one 7-state bar (bw-reme.3) can be screenshotted at a wide and a narrow width without a live VS Code window.
// Adapted from docs/demos/bw-rssg/render.js (same technique: the extension's own deriveDispatch/buildDispatchView,
// a stub acquireVsCodeApi, the built dispatch.js/.css). Usage: node render.js <worktree> <out.html>
const fs = require('fs');
const path = require('path');
const [worktree, outFile] = process.argv.slice(2);
const { deriveDispatch } = require(path.join(worktree, 'out/dispatch/model/dispatch.js'));
const { buildDispatchView } = require(path.join(worktree, 'out/views/dispatchPanelModel.js'));

const now = Date.now();
const mk = (id, over = {}) => ({
  id, title: `Demo bead ${id}`, status: 'open', issueType: 'task', priority: 2, labels: [], dependencies: [],
  createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), metadata: {}, ...over,
});

// One bead in most of the 7 groups, several in "ready"/"blocked", so the bar has real proportional width to show.
const issues = [
  mk('bw-need1', { status: 'in_progress', labels: ['dispatch-needs-input'] }),
  mk('bw-sys01', { status: 'in_progress', labels: ['dispatch-running'] }),
  mk('bw-sys02', { status: 'in_progress', labels: ['dispatch-running'] }),
  mk('bw-que01', { status: 'in_progress', labels: ['dispatch-queued'] }),
  mk('bw-your1', { status: 'in_progress', labels: ['dispatch-human'] }),
  mk('bw-rdy01'), mk('bw-rdy02'), mk('bw-rdy03'), mk('bw-rdy04'),
  mk('bw-blk01', { dependencies: [{ dependsOnId: 'bw-blk02', type: 'blocks' }] }),
  mk('bw-blk02'),
  mk('bw-plan1', { labels: ['needs-design'] }),
];
// liveSessions is a set of bead ids with a live session, not session tokens (src/test/suite/dispatch/model/fixture.ts).
const snapshot = { issues, liveSessions: new Set(['bw-sys01', 'bw-sys02']), now };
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
<link rel="stylesheet" href="${url(path.join(worktree, 'dist/webview/codicon.css'))}">
<link rel="stylesheet" href="${url(path.join(worktree, 'dist/webview/dispatch.css'))}">
</head><body><div id="root"></div>
<script>
  window.acquireVsCodeApi = () => ({
    postMessage(m) { if (m && m.type === 'ready') setTimeout(() => window.postMessage({ type: 'model', view: ${JSON.stringify(view)} }, '*'), 0); },
    getState() { return undefined; },
    setState() {},
  });
</script>
<script src="${url(path.join(worktree, 'dist/webview/dispatch.js'))}"></script>
</body></html>`);
console.log(`stateBar segments -> ${JSON.stringify(view.stateBar.map((s) => [s.group, s.count]))} -> ${outFile}`);
