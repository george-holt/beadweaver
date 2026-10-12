// Render the real Dispatch page (dist/webview/dispatch.js) outside VS Code, fed the view model the extension's own
// code derives from the live bead store, so the epic list can be screenshotted before and after bw-rssg.
// Usage: node render.js <worktree> <issues.json> <css-file> <out.html>
const fs = require('fs');
const path = require('path');
const [worktree, issuesFile, cssFile, outFile] = process.argv.slice(2);
const { deriveDispatch } = require(path.join(worktree, 'out/dispatch/model/dispatch.js'));
const { buildDispatchView } = require(path.join(worktree, 'out/views/dispatchPanelModel.js'));

// The same raw -> Issue mapping as toIssue in src/backend/bdBackend.ts (not exported).
const issues = JSON.parse(fs.readFileSync(issuesFile, 'utf8')).map((raw) => ({
  id: raw.id, title: raw.title, description: raw.description, acceptanceCriteria: raw.acceptance_criteria, notes: raw.notes,
  status: raw.status, priority: raw.priority, issueType: raw.issue_type, assignee: raw.assignee, parent: raw.parent,
  createdAt: raw.created_at, updatedAt: raw.updated_at, metadata: raw.metadata, labels: raw.labels,
  dependencies: (raw.dependencies ?? []).map((d) => ({ dependsOnId: d.depends_on_id, type: d.type })),
}));
const snapshot = { issues, liveSessions: new Set(), now: Date.now() };
const model = deriveDispatch(snapshot, { rankMode: 'epic', cap: 3, gateLabels: ['gated'], staleAfterDays: 3 });
const view = buildDispatchView(model, undefined, undefined);

const url = (f) => 'file:///' + path.resolve(f).replace(/\\/g, '/');
// A light VS Code theme's variables, so the page's --vscode-* reads resolve to something like the real panel.
const theme = `
:root {
  --vscode-font-family: 'Segoe UI', sans-serif; --vscode-font-size: 13px;
  --vscode-editor-background: #f8f8f8; --vscode-foreground: #3b3b3b; --vscode-editor-foreground: #3b3b3b;
  --vscode-descriptionForeground: #717171; --vscode-disabledForeground: #9e9e9e;
  --vscode-panel-border: #e5e5e5; --vscode-widget-border: #e5e5e5; --vscode-editorWidget-background: #ffffff;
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
<link rel="stylesheet" href="${url(cssFile)}">
</head><body><div id="root"></div>
<script>
  window.acquireVsCodeApi = () => ({
    postMessage(m) { if (m && m.type === 'ready') setTimeout(() => window.postMessage({ type: 'model', view: ${JSON.stringify(view)} }, '*'), 0); },
    getState() { return ${JSON.stringify(process.env.RENDER_CENTRE ? { centre: process.env.RENDER_CENTRE } : undefined)}; },
    setState() {},
  });
</script>
<script src="${url(path.join(worktree, 'dist/webview/dispatch.js'))}"></script>
</body></html>`);
console.log(`${view.epics?.length ?? '?'} epics -> ${outFile}`);
