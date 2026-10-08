'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SCENARIOS, scenarioById } = require('./scenarios');

const ask = (command, toolName = 'Bash') => ({ toolName, input: { command }, toolUseId: 'x' });
const call = (name, input, isError = false, text = 'ok') => ({ id: 'c', name, input, isError, text });
const chained = 'cd . && python -c \'print(1)\' | python -c \'import sys; print(sys.stdin.read())\'';

test('scenarios are S0 widening, S1 chained grant, S2 parallel grant and S3 bead worktree', () => {
  assert.deepStrictEqual(SCENARIOS.map((s) => s.id), ['S0', 'S1', 'S2', 'S3']);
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
