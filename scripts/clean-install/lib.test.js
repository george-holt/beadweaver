'use strict';
const test = require('node:test');
const assert = require('node:assert');
const lib = require('./lib');

const hook = (hook_event) => ({ type: 'system', subtype: 'hook_started', hook_event, hook_name: hook_event });
const init = (extra = {}) => ({ type: 'system', subtype: 'init', slash_commands: ['compact'], agents: ['Explore'], permissionMode: 'default', ...extra });
const call = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, content, is_error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });

test('parseEvents reads JSON lines and skips blank and non-JSON lines', () => {
  const events = lib.parseEvents('{"type":"a"}\n\nnot json\n{"type":"b"}\n');
  assert.deepStrictEqual(events.map((e) => e.type), ['a', 'b']);
});

test('hookCounts counts hook_started events by hook_event', () => {
  const counts = lib.hookCounts([init(), hook('SessionStart'), hook('Stop'), hook('Stop'), { type: 'system', subtype: 'hook_response', hook_event: 'Stop' }]);
  assert.deepStrictEqual(counts, { SessionStart: 1, Stop: 2 });
});

test('toolCalls pairs each tool_use with its result', () => {
  const calls = lib.toolCalls([call('t1', 'Bash', { command: 'ls' }), result('t1', 'out'), call('t2', 'Write', {}), result('t2', 'denied', true)]);
  assert.deepStrictEqual(calls, [
    { id: 't1', name: 'Bash', input: { command: 'ls' }, isError: false, text: 'out' },
    { id: 't2', name: 'Write', input: {}, isError: true, text: 'denied' },
  ]);
});

test('toolCalls flattens array tool_result content to text', () => {
  const calls = lib.toolCalls([call('t1', 'Bash', {}), result('t1', [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])]);
  assert.strictEqual(calls[0].text, 'ab');
});

test('diffRuns is empty for identical runs', () => {
  const run = [init(), hook('SessionStart'), call('t1', 'Bash', {}), hook('PreToolUse'), result('t1', 'ok'), hook('Stop')];
  assert.deepStrictEqual(lib.diffRuns(run, run), []);
});

test('diffRuns names a session-level hook only one run fired', () => {
  const clean = [init(), hook('SessionStart')];
  const polluted = [init(), hook('SessionStart'), hook('Stop'), hook('Stop')];
  const diff = lib.diffRuns(clean, polluted);
  assert.strictEqual(diff.length, 1);
  assert.match(diff[0], /Stop/);
});

test('diffRuns compares tool hooks per tool call, not in absolute count', () => {
  const one = [init(), call('t1', 'Bash', {}), hook('PreToolUse'), result('t1', 'ok')];
  const two = [init(), call('t1', 'Bash', {}), hook('PreToolUse'), result('t1', 'ok'), call('t2', 'Bash', {}), hook('PreToolUse'), result('t2', 'ok')];
  assert.deepStrictEqual(lib.diffRuns(one, two), []);
  const widened = [init(), call('t1', 'Bash', {}), hook('PreToolUse'), hook('PreToolUse'), result('t1', 'ok')];
  assert.match(lib.diffRuns(one, widened).join('\n'), /PreToolUse/);
});

test('diffRuns names a command or agent only one run loaded', () => {
  const diff = lib.diffRuns([init()], [init({ slash_commands: ['compact', 'bead'], agents: ['Explore', 'independent-check'] })]);
  assert.match(diff.join('\n'), /bead/);
  assert.match(diff.join('\n'), /independent-check/);
});

test('diffRuns names a differing permission mode', () => {
  assert.match(lib.diffRuns([init()], [init({ permissionMode: 'bypassPermissions' })]).join('\n'), /permissionMode/);
});

test('wereParallel is true when two tool_use blocks share one assistant message id, even streamed as separate events', () => {
  const use = (mid, id) => ({ type: 'assistant', message: { id: mid, content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] } });
  assert.strictEqual(lib.wereParallel([use('m1', 'a'), use('m1', 'b')]), true);
  assert.strictEqual(lib.wereParallel([use('m1', 'a'), use('m2', 'b')]), false);
});

// bw-rcxh.10: the kit's hooks, expected from the settings a workspace holds and checked against a run's hook events.
const KIT_CMD = (name) => `node "$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --path-format=absolute --git-common-dir)/../.claude/kit/hooks/run.js" ${name}`;
const group = (matcher, ...names) => ({ matcher, hooks: names.map((n) => ({ type: 'command', command: KIT_CMD(n) })) });
const SETTINGS = {
  hooks: {
    SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'bd prime --hook-json' }, { type: 'command', command: KIT_CMD('bd-session-recover') }] }],
    PreToolUse: [group('Bash|PowerShell|Edit', 'bd-claim-guard', 'bd-store-guard'), group('Edit|Write', 'bd-repo-guard')],
    PostToolUse: [group('Bash|PowerShell', 'bd-close-cleanup')],
    Stop: [group('', 'bd-stop-guard', 'bd-dolt-autopush')],
  },
};

test('expectedHookStarts counts, per event, the hooks whose matcher fits each tool call and every session-level hook', () => {
  const expected = lib.expectedHookStarts(SETTINGS, ['Read', 'Bash', 'Edit']);
  assert.deepStrictEqual(expected, { SessionStart: 2, PreToolUse: 5, PostToolUse: 1, Stop: 2 });
});

test('expectedHookStarts anchors a matcher: Edit does not match MultiEdit', () => {
  const expected = lib.expectedHookStarts({ hooks: { PreToolUse: [group('Edit', 'bd-claim-guard')] } }, ['MultiEdit', 'Edit']);
  assert.deepStrictEqual(expected, { PreToolUse: 1 });
});

test('kitHookMismatches is empty when every event fired as often as expected', () => {
  const run = [hook('SessionStart'), hook('SessionStart'), hook('PreToolUse'), hook('Stop')];
  assert.deepStrictEqual(lib.kitHookMismatches({ SessionStart: 2, PreToolUse: 1, Stop: 1 }, run), []);
});

test('kitHookMismatches names an event that fired too few times and one that fired too often', () => {
  const run = [hook('SessionStart'), hook('Stop'), hook('Stop'), hook('Notification')];
  assert.deepStrictEqual(lib.kitHookMismatches({ SessionStart: 2, Stop: 1 }, run), [
    'SessionStart: expected 2 hook_started, saw 1',
    'Stop: expected 1 hook_started, saw 2',
    'Notification: expected 0 hook_started, saw 1',
  ]);
});

test('missingKitHooks names each fragment hook the installed settings lack, by event and script', () => {
  const fragment = { hooks: { PreToolUse: [group('Bash', 'bd-claim-guard', 'bd-store-guard')], Stop: [group('', 'bd-stop-guard')] } };
  const installed = { hooks: { PreToolUse: [group('Bash', 'bd-claim-guard')] } };
  assert.deepStrictEqual(lib.missingKitHooks(fragment, installed), ['PreToolUse: bd-store-guard', 'Stop: bd-stop-guard']);
  assert.deepStrictEqual(lib.missingKitHooks(fragment, fragment), []);
});
