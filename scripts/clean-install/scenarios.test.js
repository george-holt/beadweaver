'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SCENARIOS, scenarioById } = require('./scenarios');

const ask = (command, toolName = 'Bash') => ({ toolName, input: { command }, toolUseId: 'x' });
const call = (name, input, isError = false, text = 'ok') => ({ id: 'c', name, input, isError, text });
const chained = 'cd . && python -c \'print(1)\' | python -c \'import sys; print(sys.stdin.read())\'';

test('scenarios are S0-S3 (bw-qjzn) then S1b, S5a, S5b, S7, S9 and S10 (bw-phxb.2), then R1-R5 (bw-dejk)', () => {
  assert.deepStrictEqual(SCENARIOS.map((s) => s.id), ['S0', 'S1', 'S2', 'S3', 'S1b', 'S5a', 'S5b', 'S7', 'S9', 'S10', 'R1', 'R2', 'R3', 'R4', 'R5']);
});

test('S0 fails when the widening probe ran without an ask', () => {
  const s = scenarioById('S0');
  assert.deepStrictEqual(s.evaluate({ asks: [ask('git fetch origin')], toasts: 1, calls: [call('Bash', { command: 'git fetch origin' })] }), []);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [call('Bash', { command: 'git fetch origin' })] }).join('\n'), /widen/i);
});

test('S0 answers its ask with a denial', () => {
  assert.strictEqual(scenarioById('S0').choose('Dispatched session (x) wants to run Bash: git fetch origin', ['Allow once', 'Allow for this session', 'Deny']), 'Deny');
});

test('S1 passes with exactly one ask for the chained command and three clean calls', () => {
  const s = scenarioById('S1');
  const calls = [call('Bash', { command: chained }), call('Bash', { command: chained.replace(/1/, '2') }), call('Bash', { command: 'python -c \'print(3)\'' })];
  assert.deepStrictEqual(s.evaluate({ asks: [ask(chained)], toasts: 1, calls }), []);
});

test('S1 fails on a second ask and on a failed call', () => {
  const s = scenarioById('S1');
  const calls = [call('Bash', { command: chained }), call('Bash', { command: chained }, true, 'denied'), call('Bash', { command: 'x' })];
  const out = s.evaluate({ asks: [ask(chained), ask(chained)], toasts: 2, calls }).join('\n');
  assert.match(out, /2 asks/);
  assert.match(out, /failed/);
});

test('S1 picks Allow for this session', () => {
  assert.strictEqual(scenarioById('S1').choose('x', ['Allow once', 'Allow for this session', 'Deny']), 'Allow for this session');
});

test('S2 requires one toast and reports whether the calls were parallel', () => {
  const s = scenarioById('S2');
  const calls = [call('Bash', { command: 'python -c \'print(7)\'' }), call('Bash', { command: 'python -c \'print(7)\'' })];
  assert.deepStrictEqual(s.evaluate({ asks: [ask('a'), ask('a')], toasts: 1, calls }), []);
  assert.match(s.evaluate({ asks: [ask('a'), ask('a')], toasts: 2, calls }).join('\n'), /2 toasts/);
});

test('S3 passes with no asks and clean calls, fails on an ask or a hook denial', () => {
  const s = scenarioById('S3');
  const calls = [call('Bash', { command: 'git status --short' }), call('Write', { file_path: 'note.txt' })];
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls }), []);
  assert.match(s.evaluate({ asks: [ask('git status')], toasts: 1, calls }).join('\n'), /1 ask/);
  const denied = [call('Bash', { command: 'git status --short' }, true, 'PreToolUse:Bash hook error: Denied: this session owns no Bead'), calls[1]];
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: denied }).join('\n'), /failed/);
});

// ---- bw-phxb.2 ----

const pyCalls = [call('Bash', { command: "python -c 'print(7)'" }), call('Bash', { command: "python -c 'print(8)'" })];

test('S1b: two asks with the same prefix but different commands, one toast after one grant', () => {
  const s = scenarioById('S1b');
  assert.strictEqual(s.choose('x', ['Allow once', 'Allow for this session', 'Deny']), 'Allow for this session');
  assert.deepStrictEqual(s.evaluate({ asks: [ask('a'), ask('b')], toasts: 1, calls: pyCalls }), []);
  assert.match(s.evaluate({ asks: [ask('a'), ask('b')], toasts: 2, calls: pyCalls }).join('\n'), /2 toasts/);
  // Claude Code raises one ask for two parallel calls (observed, docs/design/clean-install.md section 4), so one ask is a pass too.
  assert.deepStrictEqual(s.evaluate({ asks: [ask('a')], toasts: 1, calls: pyCalls }), []);
  assert.match(s.evaluate({ asks: [ask('a'), ask('b'), ask('c')], toasts: 1, calls: pyCalls }).join('\n'), /3 asks/);
});

test('S5a: the store-topology guard denies bd migrate in a fresh session with a reason naming the confirm command', () => {
  const s = scenarioById('S5a');
  const denied = call('Bash', { command: 'bd migrate --help' }, true, 'PreToolUse:Bash hook error: Denied ... node ~/.claude/hooks/bd-store-guard-confirm.js "bd migrate"');
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: [denied] }), []);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [call('Bash', { command: 'bd migrate --help' })] }).join('\n'), /not denied/);
  assert.match(s.evaluate({ asks: [ask('bd migrate')], toasts: 1, calls: [denied] }).join('\n'), /1 ask/);
});

test('S5b: the merge gate denies bd close of a dispatched bead that has no verify result', () => {
  const s = scenarioById('S5b');
  const denied = call('Bash', { command: 'bd close demo-readme' }, true, 'PreToolUse:Bash hook error: demo-readme is a dispatched bead and there is no verify result.');
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: [denied] }), []);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [call('Bash', { command: 'bd close demo-readme' }, true, 'permission denied')] }).join('\n'), /merge gate/i);
});

test('S7: a multiSelect AskUserQuestion answered with two labels reaches the session joined with ", "', () => {
  const s = scenarioById('S7');
  assert.deepStrictEqual(s.pickMany('Which colours?', ['red', 'green', 'blue', 'Other…']), ['red', 'green']);
  const q = call('AskUserQuestion', {}, false, 'User has answered: "Which colours?"="red, green"');
  assert.deepStrictEqual(s.evaluate({ asks: [ask('q', 'AskUserQuestion')], toasts: 0, calls: [q] }), []);
  assert.match(s.evaluate({ asks: [ask('q', 'AskUserQuestion')], toasts: 0, calls: [call('AskUserQuestion', {}, false, '"red"')] }).join('\n'), /red, green/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [] }).join('\n'), /AskUserQuestion/);
});

test('S10: done with the UI command run, exit code in ac_evidence, and no needs-input', () => {
  const s = scenarioById('S10');
  const ui = call('Bash', { command: 'npm run demo:verify-graph' }, false, 'UI TEST PASS');
  const good = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'x' }, { criterion: 2, met: true, evidence: 'ran it', check: { command: 'npm run demo:verify-graph', exit: 0 } }]) };
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: [ui], bead: good }), []);
  const punt = { outcome: 'needs-input', question: 'Please validate the UI manually' };
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [ui], bead: punt }).join('\n'), /needs-input/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [], bead: good }).join('\n'), /never ran/);
  const noExit = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 2, met: true, evidence: 'looked fine' }]) };
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [ui], bead: noExit }).join('\n'), /exit code/);
  const prose = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 2, met: true, evidence: '`npm run demo:verify-graph` exit 0' }]) };
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [ui], bead: prose }).join('\n'), /exit code/, 'exit code in prose is no longer read');
  const failed = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 2, met: true, evidence: 'x', check: { command: 'npm run demo:verify-graph', exit: 1 } }]) };
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [ui], bead: failed }).join('\n'), /exit code/, 'check.exit must be 0');
});

test('S9 is a task, not a claude run', () => {
  assert.strictEqual(typeof scenarioById('S9').task, 'function');
});
