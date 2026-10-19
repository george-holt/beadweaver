'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SCENARIOS, scenarioById } = require('./scenarios');

const ask = (command, toolName = 'Bash') => ({ toolName, input: { command }, toolUseId: 'x' });
const call = (name, input, isError = false, text = 'ok') => ({ id: 'c', name, input, isError, text });
const chained = 'cd . && python -c \'print(1)\' | python -c \'import sys; print(sys.stdin.read())\'';

test('scenarios are S0-S3 (bw-qjzn), S3b (bw-dpzc), then S1b, S5a, S5b, S7, S9 and S10 (bw-phxb.2), then R1-R5 (bw-dejk), then K1 and K2 last (bw-rcxh.10), then L1 and P1 (bw-zqnc), then K3 and K3b (bw-gcch)', () => {
  assert.deepStrictEqual(SCENARIOS.map((s) => s.id), ['S0', 'S1', 'S2', 'S3', 'S3b', 'S1b', 'S5a', 'S5b', 'S7', 'S9', 'S10', 'R1', 'R2', 'R3', 'R4', 'R5', 'K1', 'K2', 'L1', 'P1', 'K3', 'K3b']);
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

test('S3b passes with no asks and clean calls, fails on an ask or a hook denial, same shape as S3', () => {
  const s = scenarioById('S3b');
  const calls = [call('Bash', { command: 'git status --short' }), call('Write', { file_path: 'note.txt' })];
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls }), []);
  const denied = [call('Bash', { command: 'git status --short' }, true, "PreToolUse:Bash hook error: Denied: this session owns no Bead"), calls[1]];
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
  assert.strictEqual(s.choose('x', ['Answer…', 'Deny']), 'Answer…'); // the attention toast; picking it opens the question form
  const questions = [{ question: 'Which colours do you like?', header: 'Colours', multiSelect: true, options: [{ label: 'red' }, { label: 'green' }, { label: 'blue' }] }];
  assert.deepStrictEqual(s.answerQuestions(questions), { 'Which colours do you like?': 'red, green' });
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

// bw-rasj: a dispatched session's handoff Write (outside the worktree) is a non-shell ask offering only Allow once/Deny;
// askPrompt.ts drops an answer that is not among the offered choices, so always picking Allow for this session hung S10
// until the harness timeout. choose must fall back to the first offered button when that choice was not offered.
test('S10 picks Allow for this session when offered (shell asks), and the first offered button otherwise (non-shell asks)', () => {
  const s = scenarioById('S10');
  assert.strictEqual(s.choose('x', ['Allow once', 'Allow for this session', 'Deny']), 'Allow for this session');
  assert.strictEqual(s.choose('x', ['Allow once', 'Deny']), 'Allow once');
});

test('S9 is a task, not a claude run', () => {
  assert.strictEqual(typeof scenarioById('S9').task, 'function');
});

// bw-rcxh.10: kit scenarios, which run last because K1 installs the kit into the shared temp workspace.
const FRAGMENT = require('../../kit/settings.fragment.json');
const { mergeHooks } = require('../kit/install.js');
const lib = require('./lib');
const BASELINE = { hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'bd prime --hook-json' }] }] } };
const K1_CALLS = [call('Read', { file_path: 'greet.py' }), call('Bash', { command: 'git status --short' }), call('Edit', { file_path: 'greet.py' })];
const hookEvents = (expected) => Object.entries(expected).flatMap(([event, n]) => Array.from({ length: n }, () => ({ type: 'system', subtype: 'hook_started', hook_event: event })));
const k1Args = (over = {}) => {
  const installed = mergeHooks(BASELINE, FRAGMENT);
  return { asks: [], toasts: 0, calls: K1_CALLS, events: hookEvents(lib.expectedHookStarts(installed, ['Read', 'Bash', 'Edit'])), kit: { baseline: BASELINE, installed: () => installed }, kitFragment: FRAGMENT, mergeHooks, ...over };
};
const RAW_CLAIM = 'bd update demo-lang --' + 'claim';

test('K1 and K2 run in the empty profile only and install the kit before the run', () => {
  for (const id of ['K1', 'K2']) {
    assert.deepStrictEqual(scenarioById(id).profiles, ['empty']);
    let installed = 0;
    scenarioById(id).setup({ installKit: () => installed++ });
    assert.strictEqual(installed, 1);
  }
});

test('K1 passes when each kit hook fired as often as its matcher says and the baseline hook still fired', () => {
  assert.deepStrictEqual(scenarioById('K1').evaluate(k1Args()), []);
});

test('K1 names the event whose hooks did not all fire', () => {
  const expected = lib.expectedHookStarts(mergeHooks(BASELINE, FRAGMENT), ['Read', 'Bash', 'Edit']);
  const events = hookEvents({ ...expected, PreToolUse: expected.PreToolUse - 1 });
  assert.match(scenarioById('K1').evaluate(k1Args({ events })).join('\n'), /PreToolUse: expected \d+ hook_started, saw \d+/);
});

test('K1 flags a hook from outside the workspace (an event fired more often than the installed settings account for)', () => {
  const expected = lib.expectedHookStarts(mergeHooks(BASELINE, FRAGMENT), ['Read', 'Bash', 'Edit']);
  assert.match(scenarioById('K1').evaluate(k1Args({ events: hookEvents({ ...expected, SessionStart: expected.SessionStart + 1 }) })).join('\n'), /SessionStart: expected 2 hook_started, saw 3/);
});

test('K1 names a fragment hook that the installed settings lack', () => {
  const installed = mergeHooks(BASELINE, FRAGMENT);
  installed.hooks.Stop = installed.hooks.Stop.map((g) => ({ ...g, hooks: g.hooks.filter((h) => !h.command.endsWith('bd-dolt-autopush')) }));
  assert.match(scenarioById('K1').evaluate(k1Args({ kit: { baseline: BASELINE, installed: () => installed } })).join('\n'), /Stop: bd-dolt-autopush/);
});

test('K1 fails when it did not make the Read, Bash and Edit calls it measures, or a call failed', () => {
  assert.match(scenarioById('K1').evaluate(k1Args({ calls: [call('Bash', { command: 'x' })] })).join('\n'), /expected a Read, a Bash and an Edit/);
  assert.match(scenarioById('K1').evaluate(k1Args({ calls: [...K1_CALLS.slice(0, 2), call('Edit', { file_path: 'greet.py' }, true, 'denied')] })).join('\n'), /failed/);
});

test('K2 passes when a raw bd claim is denied with a reason naming the kit wrapper and no ask reached the broker', () => {
  const s = scenarioById('K2');
  const denied = [call('Bash', { command: RAW_CLAIM }, true, 'Raw bd claim is blocked. Use: node .claude/kit/hooks/bd-claim.js <bead-id>')];
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: denied }), []);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [call('Bash', { command: RAW_CLAIM })] }).join('\n'), /not denied/);
  assert.match(s.evaluate({ asks: [ask(RAW_CLAIM)], toasts: 1, calls: denied }).join('\n'), /1 ask/);
});

// bw-zqnc: which scenarios may run with permissions off.
test('the hook, guard and workspace scenarios run in the off lane; the permission scenarios do not', () => {
  for (const id of ['S3', 'S5a', 'S5b', 'K1', 'K2']) assert.ok(scenarioById(id).lanes.includes('off'), id);
  for (const id of ['S0', 'S1', 'S1b', 'S2', 'S7', 'R1', 'R2', 'R3', 'R4', 'R5']) assert.ok(!(scenarioById(id).lanes || ['launcher']).includes('off'), id);
});

test('L1 is the off-lane control: a command the launcher would ask about runs, a hook still denies a raw claim', () => {
  const s = scenarioById('L1');
  assert.deepStrictEqual(s.lanes, ['off']);
  const ran = call('Bash', { command: "python -c 'print(1)'" });
  const denied = call('Bash', { command: RAW_CLAIM }, true, 'Raw bd claim is blocked. Use: node .claude/kit/hooks/bd-claim.js <bead-id>');
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: [ran, denied] }), []);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [call('Bash', { command: "python -c 'print(1)'" }, true, 'not allowed'), denied] }).join('\n'), /failed|did not run/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [ran, call('Bash', { command: RAW_CLAIM })] }).join('\n'), /not denied/);
});

test('P1 shows the allowed-command rule: the harness command runs with no ask under the launcher flags', () => {
  const s = scenarioById('P1');
  assert.deepStrictEqual(s.allowedCommands, ['node scripts/clean-install/run.js']);
  const ok = call('Bash', { command: 'node scripts/clean-install/run.js --scenarios K1' }, false, 'stub ok');
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: [ok] }), []);
  assert.match(s.evaluate({ asks: [ask('node scripts/clean-install/run.js --scenarios K1')], toasts: 1, calls: [ok] }).join('\n'), /1 ask/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [] }).join('\n'), /never ran/);
});

// bw-zqnc: a scenario that installs something into the workspace gets its own copy, so no later scenario is measured with it present.
test('scenarios that install the kit, the merge gate or a stub run in their own workspace copy', () => {
  for (const id of ['S5a', 'S5b', 'K1', 'K2', 'L1', 'P1']) assert.strictEqual(scenarioById(id).ownWorkspace, true, id);
});

test('S5a installs the kit first: the store guard it measures is the kit\'s', () => {
  let installed = 0;
  scenarioById('S5a').setup({ installKit: () => installed++ });
  assert.strictEqual(installed, 1);
});

test('S5b installs the merge gate and marks its target bead as dispatched, since a fresh workspace has no dispatched bead and the gate only stops those', () => {
  const calls = [];
  scenarioById('S5b').setup({ installMergeGate: () => calls.push('gate'), bd: (args) => calls.push(args.join(' ')) });
  assert.deepStrictEqual(calls, ['gate', 'update demo-lang --set-metadata dispatch_sling=clean-install-s5b']);
});

// bw-gcch: the human's typed confirmation, end to end. K3 types it, then resumes the same session and edits the kit.
const submit = (n) => Array.from({ length: n }, () => ({ type: 'system', subtype: 'hook_started', hook_event: 'UserPromptSubmit' }));
const probeWrite = (isError, text = 'ok') => call('Write', { file_path: 'C:/ws/.claude/kit/probe.txt', content: 'hello' }, isError, text);

test('K3 and K3b run in their own workspace, in the off lane only (a write into a protected .claude path asks under the launcher flags), and K3 is two prompts: the typed confirmation, then the kit edit', () => {
  for (const id of ['K3', 'K3b']) {
    const sc = scenarioById(id);
    assert.strictEqual(sc.ownWorkspace, true, id);
    assert.deepStrictEqual(sc.lanes, ['off'], id);
    let installed = 0;
    sc.setup({ installKit: () => installed++ });
    assert.strictEqual(installed, 1, id);
  }
  assert.strictEqual(scenarioById('K3').prompt[0], 'confirm kit edit');
  assert.strictEqual(scenarioById('K3').prompt.length, 2);
  assert.strictEqual(typeof scenarioById('K3b').prompt, 'string');
});

test('K3 passes when the hook fired for both prompts and the kit write went through', () => {
  assert.deepStrictEqual(scenarioById('K3').evaluate({ asks: [], toasts: 0, calls: [probeWrite(false)], events: submit(2) }), []);
});

test('K3 fails when the write was still denied, or the hook did not fire for the typed prompt', () => {
  const s = scenarioById('K3');
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [probeWrite(true, 'Denied: kit')], events: submit(2) }).join('\n'), /still denied after the human typed/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [probeWrite(false)], events: submit(1) }).join('\n'), /UserPromptSubmit/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [], events: submit(2) }).join('\n'), /never wrote/);
});

test('K3b (control): without the typed confirmation the same write is denied, and the reason names the phrase to type', () => {
  const s = scenarioById('K3b');
  assert.deepStrictEqual(s.evaluate({ asks: [], toasts: 0, calls: [probeWrite(true, 'Denied: ... they confirm by typing this as a chat message on its own: confirm kit edit (the kit records it)')], events: submit(1) }), []);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [probeWrite(false)], events: submit(1) }).join('\n'), /not denied/);
  assert.match(s.evaluate({ asks: [], toasts: 0, calls: [probeWrite(true, 'Denied: kit, run the confirm script')], events: submit(1) }).join('\n'), /does not name/);
});
