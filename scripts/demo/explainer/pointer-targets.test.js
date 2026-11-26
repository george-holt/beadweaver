'use strict';
// Run: node --test scripts/demo/explainer/pointer-targets.test.js  (bw-ccnp)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { visibleActions, unloggedActions, SCENARIOS, sidebarTargets, closesSidebar, assertNoSidebarClicks } = require('./pointer-targets.js');

const repoRoot = path.join(__dirname, '..', '..', '..');

test('the takes record with the sidebar closed: each closes it before capture and logs no sidebar target (bw-vjme)', () => {
  for (const file of SCENARIOS) {
    const source = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.ok(closesSidebar(source), `${file} closes the sidebar before its capture starts`);
    assert.deepStrictEqual(sidebarTargets(source), [], `${file} names no sidebar row, pane or part as a pointer target`);
  }
  // The checks themselves: a sidebar row target is found, the palette's own rows and a setup line are not.
  assert.deepStrictEqual(sidebarTargets("await clicks.around({ page: activeRow(askRow) }, 'Talk', () => run());").length, 1);
  assert.deepStrictEqual(sidebarTargets("await clicks.around({ page: row }, 'Open Dispatch', () => run()); // quick-input-widget .monaco-list-row.focused"), []);
  assert.strictEqual(closesSidebar("await vscode.commands.executeCommand('workbench.action.closeSidebar');"), false, 'a close that is not marked setup is a step a viewer would see');
});

test("a take's pointer log naming the sidebar is refused (bw-vjme)", () => {
  assertNoSidebarClicks([{ label: 'Talk bw-x.3' }, { label: 'Merge… bw-x.1' }, { label: 'Dependencies tab' }]);
  assert.throws(() => assertNoSidebarClicks([{ label: 'Click Active Beads row' }]), /sidebar, which is closed/);
});

test("no pointer-target label in the takes names the window title or the status-bar badge (bw-mxgh)", () => {
  const { HIDDEN_CHROME, assertNoHiddenChrome } = require('./pointer-targets.js');
  for (const file of SCENARIOS) {
    const labels = [...fs.readFileSync(path.join(repoRoot, file), 'utf8').matchAll(/clicks\.\w+\([^\n]*?'([^']+)'/g)].map((m) => m[1]);
    assert.ok(labels.length > 0, `${file} has pointer labels to search`);
    for (const l of labels) assert.ok(!HIDDEN_CHROME.test(l), `${file}: ${l}`);
  }
  assertNoHiddenChrome([{ label: 'Talk bw-x.3' }]);
  assert.throws(() => assertNoHiddenChrome([{ label: '7 metric alerts (2d old)' }]), /hidden chrome/);
  assert.throws(() => assertNoHiddenChrome([{ label: '[Extension Development Host] bw-demo' }]), /hidden chrome/);
});

test('a take step that runs a command with no pointer target is listed', () => {
  const src = [
    "await vscode.commands.executeCommand('x.setup'); // setup: before the capture",
    "await vscode.commands.executeCommand('beadweaver.activeBeads.focus');",
    "await vscode.commands.executeCommand('beadweaver.openBead', id);",
    "await clicks.around({ page: row }, 'Open', () => vscode.commands.executeCommand('beadweaver.openBead', id));",
    "await clicks.typed({ page: input }, '>x', () => vscode.commands.executeCommand('workbench.action.quickOpen', '>x'));",
    "session.sendText('1');",
    "// vscode.commands.executeCommand('in.a.comment')",
  ].join('\n');
  assert.deepStrictEqual(
    visibleActions(src).map((a) => a.line),
    [3, 4, 5, 6],
    'the setup line, the harness-only focus poll and the comment are not visible actions',
  );
  assert.deepStrictEqual(
    unloggedActions(src).map((a) => a.line),
    [3, 6],
  );
});

test('a logged user action that runs a Beadweaver command directly is refused (bw-baqd)', () => {
  const { directCommandActions } = require('./pointer-targets.js');
  const src = [
    "await clicks.around({ webview: D, element: card }, `Merge… ${id}`, () => vscode.commands.executeCommand('beadweaver.mergeReviewBead', id));",
    "await clicks.landed({ webview: D, element: tabs }, 'Open Dispatch', () => vscode.commands.executeCommand('beadweaver.openDispatch'));",
    "await clicks.around({ page: row }, title, () => vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'));",
    "await clicks.around({ page: panel }, 'Close the panel', () => vscode.commands.executeCommand('workbench.action.closePanel'));",
    "await vscode.commands.executeCommand('beadweaver.openDispatch'); // setup: before the capture starts",
    "// await clicks.around(x, 'y', () => vscode.commands.executeCommand('beadweaver.openBead'));",
  ].join('\n');
  assert.deepStrictEqual(directCommandActions(src).map((a) => a.line), [1, 2], 'only the logged actions that run a beadweaver.* command are refused');
});

for (const file of SCENARIOS) {
  test(`${file}: no logged user action runs a Beadweaver command directly (bw-baqd)`, () => {
    const { directCommandActions } = require('./pointer-targets.js');
    const src = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.deepStrictEqual(directCommandActions(src).map((a) => `${file}:${a.line} ${a.text}`), []);
  });
}

for (const file of SCENARIOS) {
  test(`${file}: every visible action logs a pointer target`, () => {
    const src = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.ok(visibleActions(src).length > 0, 'the scan finds the take\'s actions');
    assert.deepStrictEqual(
      unloggedActions(src).map((a) => `${file}:${a.line} ${a.text}`),
      [],
    );
  });
}
