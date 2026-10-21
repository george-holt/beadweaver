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

// bw-zqnc: the lanes (launcher flags vs permissions off) and the child's isolated environment.
test('laneProblems names scenarios whose lanes lack the chosen lane; no lanes means launcher only', () => {
  const scenarios = [{ id: 'A' }, { id: 'B', lanes: ['launcher', 'off'] }, { id: 'C', lanes: ['off'] }];
  assert.deepStrictEqual(lib.laneProblems(scenarios, 'off'), ['A: needs the launcher permission flags, not the off lane']);
  assert.deepStrictEqual(lib.laneProblems(scenarios, 'launcher'), ['C: runs only in the off lane']);
  assert.deepStrictEqual(lib.laneProblems([scenarios[1]], 'off'), []);
  assert.deepStrictEqual(lib.laneProblems([scenarios[1]], 'launcher'), []);
});

// bw-jmbv: an autoMode scenario's hard_deny only reaches claude under --auto, so without it the scenario is refused, not failed.
test('autoProblems names scenarios carrying autoMode when --auto is off, and none when it is on', () => {
  const scenarios = [{ id: 'A' }, { id: 'R5', autoMode: { hard_deny: ['x'] } }];
  assert.deepStrictEqual(lib.autoProblems(scenarios, false), ['R5: needs --auto (its autoMode rules apply only under --permission-mode auto); run --scenarios R5 --auto']);
  assert.deepStrictEqual(lib.autoProblems(scenarios, true), []);
  assert.deepStrictEqual(lib.autoProblems([scenarios[0]], false), []);
});

test('the real R5 scenario is refused without --auto and accepted with it', () => {
  const { SCENARIOS } = require('./scenarios');
  const r5 = SCENARIOS.filter((s) => s.id === 'R5');
  assert.strictEqual(lib.autoProblems(r5, false).length, 1);
  assert.deepStrictEqual(lib.autoProblems(r5, true), []);
});

test('offLaneFlags skips permission checks and keeps the isolation settings, with no allow or deny lists and no ask config', () => {
  const flags = lib.offLaneFlags('C:/s/iso.json');
  assert.strictEqual(flags, '--permission-mode bypassPermissions --setting-sources "project,local" --settings "C:/s/iso.json"');
});

test('isolatedEnv drops the session markers and the billing variables, sets the config dir, and does not touch its input', () => {
  const base = { PATH: 'p', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', ELECTRON_RUN_AS_NODE: '1', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', USERPROFILE: 'C:/Users/me', HOME: '/home/me' };
  const env = lib.isolatedEnv(base, { configDir: 'C:/tmp/cfg' });
  assert.deepStrictEqual(env, { PATH: 'p', USERPROFILE: 'C:/Users/me', HOME: '/home/me', CLAUDE_CONFIG_DIR: 'C:/tmp/cfg' });
  assert.strictEqual(base.CLAUDECODE, '1');
});

test('isolatedEnv points USERPROFILE and HOME at a fake home only when given one', () => {
  const env = lib.isolatedEnv({ USERPROFILE: 'C:/Users/me', HOME: '/home/me' }, { configDir: 'C:/tmp/cfg', home: 'C:/tmp/home' });
  assert.strictEqual(env.USERPROFILE, 'C:/tmp/home');
  assert.strictEqual(env.HOME, 'C:/tmp/home');
  assert.strictEqual(lib.isolatedEnv({ USERPROFILE: 'C:/Users/me' }, { configDir: undefined }).CLAUDE_CONFIG_DIR, undefined);
});

// bw-zqnc: wiring one hook into a settings object that may not have the event yet (S5b's merge gate in a fresh workspace).
test('addHook creates the hooks object and the event list when the settings have neither, and adds the entry once', () => {
  const entry = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node gate.js' }] };
  const once = lib.addHook({}, 'PreToolUse', entry, 'gate.js');
  assert.deepStrictEqual(once, { hooks: { PreToolUse: [entry] } });
  assert.deepStrictEqual(lib.addHook(once, 'PreToolUse', entry, 'gate.js'), once);
});

test('addHook keeps the hooks already there and does not change its input', () => {
  const settings = { hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'bd prime' }] }], PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'node other.js' }] }] } };
  const before = JSON.stringify(settings);
  const out = lib.addHook(settings, 'PreToolUse', { matcher: 'Bash', hooks: [{ type: 'command', command: 'node gate.js' }] }, 'gate.js');
  assert.strictEqual(out.hooks.PreToolUse.length, 2);
  assert.deepStrictEqual(out.hooks.SessionStart, settings.hooks.SessionStart);
  assert.strictEqual(JSON.stringify(settings), before);
});

// bw-zqnc: the scripted human behind AskPrompter's UI port. bw-wubr moved permission asks from warn() toasts to permissionForm(), and
// the harness's own fake UI had no permissionForm, so every launcher-lane scenario that raised an ask crashed.
test('scriptedAskUi answers a permission form with the scenario\'s choice and the offered prefixes, counting it as a form and not a toast', async () => {
  const counts = { toasts: 0, forms: 0 };
  const seen = [];
  const ui = lib.scriptedAskUi({ choose: (message, buttons) => (seen.push([message, buttons]), 'Allow for this session') }, counts);
  const answer = await ui.permissionForm({ toolName: 'Bash', input: { command: 'git fetch origin' } }, { choices: ['Allow once', 'Allow for this session', 'Deny'], prefixes: ['git fetch'] });
  assert.deepStrictEqual(answer, { choice: 'Allow for this session', prefixes: ['git fetch'] });
  assert.deepStrictEqual(counts, { toasts: 0, forms: 1 }); // a session grant is a toast THEN a form: S2's one-toast check counts toasts only
  assert.deepStrictEqual(seen[0][1], ['Allow once', 'Allow for this session', 'Deny']);
});

test('scriptedAskUi leaves a form unanswered when the scenario chooses nothing, and still scripts warn()', async () => {
  const counts = { toasts: 0, forms: 0 };
  const ui = lib.scriptedAskUi({ choose: () => undefined }, counts);
  assert.strictEqual(await ui.permissionForm({ toolName: 'Bash', input: {} }, { choices: ['Deny'], prefixes: [] }), undefined);
  assert.strictEqual(await ui.warn('x', 'A', 'B'), undefined);
  assert.deepStrictEqual(counts, { toasts: 1, forms: 1 });
});

test('scriptedAskUi has every method of the UI port, including the question form (closed unanswered)', async () => {
  const ui = lib.scriptedAskUi({ choose: () => 'Deny' }, { toasts: 0 });
  for (const m of ['warn', 'info', 'pickOne', 'pickMany', 'input', 'permissionForm', 'questionForm']) assert.strictEqual(typeof ui[m], 'function', m);
  assert.strictEqual(await ui.questionForm({}, []), undefined);
});

// bw-rasj: bw-kahf moved AskUserQuestion into one question form (AskUi.questionForm); the harness's fake UI closed it
// unanswered because no scenario scripted one yet, so S7 (built on the old pickMany path) was expected to drift.
test('scriptedAskUi answers a question form with the scenario\'s answerQuestions, passing the questions through and returning its answers untouched', async () => {
  const questions = [{ question: 'Which colours do you like?', header: 'Colours', multiSelect: true, options: [{ label: 'red' }, { label: 'green' }, { label: 'blue' }] }];
  const seen = [];
  const ui = lib.scriptedAskUi({ choose: () => undefined, answerQuestions: (qs) => (seen.push(qs), { [qs[0].question]: 'red, green' }) }, { toasts: 0 });
  const answers = await ui.questionForm({ toolName: 'AskUserQuestion' }, questions);
  assert.deepStrictEqual(answers, { 'Which colours do you like?': 'red, green' });
  assert.deepStrictEqual(seen, [questions]);
});

test('scriptedAskUi leaves the question form unanswered when the scenario scripts no answerQuestions', async () => {
  const ui = lib.scriptedAskUi({ choose: () => undefined }, { toasts: 0 });
  assert.strictEqual(await ui.questionForm({ toolName: 'AskUserQuestion' }, [{ question: 'x', multiSelect: false, options: [] }]), undefined);
});
