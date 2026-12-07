'use strict';
// bw-fhcx: renders the real Ready to merge page (Stealth off, Stealth on, send-nothing) and the Gates page note to static
// HTML beside this file, plus the commit message each mode writes. Run after `npm run compile:tests`:
//   node docs/demos/bw-fhcx/render.js
// then screenshot the .html files with any browser (see README.md). A VS Code theme is faked with a few CSS variables.
const fs = require('fs');
const os = require('os');
const path = require('path');
const out = path.join(__dirname);
const { renderDecisionPanel } = require('../../../out/views/decisionHtml');
const { renderGatesPage } = require('../../../out/views/gatesHtml');
const { buildLifecycle } = require('../../../out/gates/lifecycleModel');
const { effectiveForScope } = require('../../../out/gates/scope');
const { projectSettingsPath } = require('../../../out/settings/projectSettings');
const { prBody } = require('../../../out/dispatch/prLanding');

const THEME = `<style>:root{--vscode-foreground:#cccccc;--vscode-editor-foreground:#cccccc;--vscode-editor-background:#1e1e1e;--vscode-font-family:Segoe UI,sans-serif;--vscode-font-size:14px;--vscode-descriptionForeground:#9d9d9d;--vscode-panel-border:#454545;--vscode-button-background:#0e639c;--vscode-button-foreground:#fff;--vscode-button-secondaryBackground:#3a3d41;--vscode-button-secondaryForeground:#fff;--vscode-input-background:#3c3c3c;--vscode-input-foreground:#ccc;--vscode-input-border:#555;--vscode-textLink-foreground:#3794ff}html,body{background:#1e1e1e;color:#ccc;font-family:Segoe UI,sans-serif;max-width:900px;margin:0 auto;padding:12px}textarea{width:100%;background:#3c3c3c;color:#ccc;border:1px solid #555}</style>`;

// A sample bead unrelated to Beadweaver, so the pages read as they would for a user's own project.
const { ID, TITLE, criteria, evidence, summary } = require('./sample');
const bead = (extra = {}) => ({
  id: ID,
  title: TITLE,
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  dependencies: [],
  labels: ['dispatch-needs-merge'],
  acceptanceCriteria: criteria,
  metadata: { outcome: 'done', summary, handoff: 'Built and tested.', ac_evidence: JSON.stringify(evidence), ...extra },
});
const page = (name, html) => fs.writeFileSync(path.join(out, name), html.replace('</head>', `${THEME}</head>`));
const ready = (extra, state) => renderDecisionPanel({ kind: 'ready', issue: bead(extra), demoMedia: [], summaryEditable: true, ...state }, 'Reads the forecast in Fahrenheit and mph without converting in their head.');

page('ready-stealth-off.html', ready({}, {}));
page('ready-stealth-on.html', ready({}, { stealth: true }));
page('ready-send-nothing.html', ready({ commit_body: 'none' }, { stealth: true }));

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fhcx-demo-'));
fs.mkdirSync(path.join(home, 'repo'));
fs.mkdirSync(path.dirname(projectSettingsPath(path.join(home, 'h'), 'proj')), { recursive: true });
fs.writeFileSync(projectSettingsPath(path.join(home, 'h'), 'proj'), JSON.stringify({ gates: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } }));
const eff = effectiveForScope({ home: path.join(home, 'h'), name: 'proj', repoRoot: path.join(home, 'repo'), showRepo: () => undefined }, 'project', []);
page('gates-merge-automatic.html', renderGatesPage(buildLifecycle(undefined, eff), {}));
fs.rmSync(home, { recursive: true, force: true });

// The commit messages themselves come from a real queue run over real git: see real-commit.js.
