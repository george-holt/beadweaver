'use strict';
// Run: node --test scripts/demo/explainer/pointer-targets.test.js  (bw-ccnp)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { visibleActions, unloggedActions, SCENARIOS } = require('./pointer-targets.js');

const repoRoot = path.join(__dirname, '..', '..', '..');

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
