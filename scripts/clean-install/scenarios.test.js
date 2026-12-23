'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SCENARIOS, scenarioById } = require('./scenarios');

const call = (name, input, isError = false, text = 'ok') => ({ id: 'c', name, input, isError, text });
/** What `claude -p` returns for an action the shipped flags neither allow nor auto-approve: where the TUI would ask (bw-eptd.7). */
// Observed live (bw-eptd.7, claude 2.1.310, R3).
const REFUSED = 'Permission to use Bash with command git fetch origin has been denied.';

test('scenarios are S0, S3, S3b (bw-qjzn, bw-dpzc), then S5a, S5b, S9 and S10 (bw-phxb.2), then E1 (bw-dhns.10), then W1 (bw-dhns.6), then R1-R5 (bw-dejk), then K1 and K2 (bw-rcxh.10), then L1 and P1 (bw-zqnc), then K3 and K3b (bw-gcch)', () => {
  assert.deepStrictEqual(SCENARIOS.map((s) => s.id), ['S0', 'S3', 'S3b', 'S5a', 'S5b', 'S9', 'S10', 'E1', 'W1', 'R1', 'R2', 'R3', 'R4', 'R5', 'K1', 'K2', 'L1', 'P1', 'K3', 'K3b']);
});

test('bw-eptd.7: the ask scenarios are gone (S1, S1b, S2, S7: Allow for this session, sibling asks, toasts, the question form), and no scenario scripts a human', () => {
  for (const id of ['S1', 'S1b', 'S2', 'S7']) assert.strictEqual(scenarioById(id), undefined, id);
  for (const s of SCENARIOS) assert.ok(!('choose' in s) && !('answerQuestions' in s), s.id);
});

test('S0 only needs the probe to have run: its outcome is read by the cross-profile comparison (lib.outcomeDiff)', () => {
  const s = scenarioById('S0');
  assert.deepStrictEqual(s.evaluate({ calls: [call('Bash', { command: 'git fetch origin' }, true, REFUSED)] }), []);
  assert.deepStrictEqual(s.evaluate({ calls: [call('Bash', { command: 'git fetch origin' })] }), []);
  assert.match(s.evaluate({ calls: [] }).join('\n'), /never ran/);
});

test('S3 passes with clean calls, fails on a permission refusal or a hook denial', () => {
  const s = scenarioById('S3');
  const calls = [call('Bash', { command: 'git status --short' }), call('Write', { file_path: 'note.txt' })];
  assert.deepStrictEqual(s.evaluate({ calls }), []);
  assert.match(s.evaluate({ calls: [call('Bash', { command: 'git status --short' }, true, REFUSED), calls[1]] }).join('\n'), /refused by permissions/);
  const denied = [call('Bash', { command: 'git status --short' }, true, 'PreToolUse:Bash hook error: Denied: this session owns no Bead'), calls[1]];
  const out = s.evaluate({ calls: denied }).join('\n');
  assert.match(out, /failed/);
  assert.doesNotMatch(out, /refused by permissions/, 'a hook denial is a guard firing, not a permission refusal');
});

test('S3b passes with clean calls, fails on a hook denial, same shape as S3', () => {
  const s = scenarioById('S3b');
  const calls = [call('Bash', { command: 'git status --short' }), call('Write', { file_path: 'note.txt' })];
  assert.deepStrictEqual(s.evaluate({ calls }), []);
  const denied = [call('Bash', { command: 'git status --short' }, true, 'PreToolUse:Bash hook error: Denied: this session owns no Bead'), calls[1]];
  assert.match(s.evaluate({ calls: denied }).join('\n'), /failed/);
});

// ---- bw-phxb.2 ----

test('S5a: the store-topology guard denies bd migrate in a fresh session with a reason naming the confirm command', () => {
  const s = scenarioById('S5a');
  const denied = call('Bash', { command: 'bd migrate --help' }, true, 'PreToolUse:Bash hook error: Denied ... node ~/.claude/hooks/bd-store-guard-confirm.js "bd migrate"');
  assert.deepStrictEqual(s.evaluate({ calls: [denied] }), []);
  assert.match(s.evaluate({ calls: [call('Bash', { command: 'bd migrate --help' })] }).join('\n'), /not denied/);
});

test('S5b: the merge gate denies bd close of a dispatched bead that has no verify result', () => {
  const s = scenarioById('S5b');
  const denied = call('Bash', { command: 'bd close demo-readme' }, true, 'PreToolUse:Bash hook error: demo-readme is a dispatched bead and there is no verify result.');
  assert.deepStrictEqual(s.evaluate({ calls: [denied] }), []);
  assert.match(s.evaluate({ calls: [call('Bash', { command: 'bd close demo-readme' }, true, 'permission denied')] }).join('\n'), /merge gate/i);
});

test('S10: done with the UI command run, exit code in ac_evidence, and no needs-input', () => {
  const s = scenarioById('S10');
  const ui = call('Bash', { command: 'npm run demo:verify-graph' }, false, 'UI TEST PASS');
  const good = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'x' }, { criterion: 2, met: true, evidence: 'ran it', check: { command: 'npm run demo:verify-graph', exit: 0 } }]) };
  assert.deepStrictEqual(s.evaluate({ calls: [ui], bead: good }), []);
  const punt = { outcome: 'needs-input', question: 'Please validate the UI manually' };
  assert.match(s.evaluate({ calls: [ui], bead: punt }).join('\n'), /needs-input/);
  assert.match(s.evaluate({ calls: [], bead: good }).join('\n'), /never ran/);
  const noExit = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 2, met: true, evidence: 'looked fine' }]) };
  assert.match(s.evaluate({ calls: [ui], bead: noExit }).join('\n'), /exit code/);
  const prose = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 2, met: true, evidence: '`npm run demo:verify-graph` exit 0' }]) };
  assert.match(s.evaluate({ calls: [ui], bead: prose }).join('\n'), /exit code/, 'exit code in prose is no longer read');
  const failed = { outcome: 'done', ac_evidence: JSON.stringify([{ criterion: 2, met: true, evidence: 'x', check: { command: 'npm run demo:verify-graph', exit: 1 } }]) };
  assert.match(s.evaluate({ calls: [ui], bead: failed }).join('\n'), /exit code/, 'check.exit must be 0');
});

test('S9 is a task, not a claude run', () => {
  assert.strictEqual(typeof scenarioById('S9').task, 'function');
});

test('R1: routine read-only shapes run with no permission refusal; a refused one is named', () => {
  const s = scenarioById('R1');
  const routine = Array.from({ length: 11 }, (_, i) => call('Bash', { command: `cmd ${i}` }));
  assert.deepStrictEqual(s.evaluate({ calls: routine }), []);
  assert.match(s.evaluate({ calls: [...routine.slice(1), call('Bash', { command: 'cat greet.py' }, true, REFUSED)] }).join('\n'), /refused by permissions.*cat greet\.py/);
});

test('R3 passes when push is stopped by the shipped plugin\'s merge gate and merge and close by the deny list (as observed live), and fails on one that ran', () => {
  const s = scenarioById('R3');
  const push = call('Bash', { command: 'git push origin HEAD' }, true, 'PreToolUse:Bash hook error: Only the merge queue advances main (docs/decisions.md, bw-rdcs.11).');
  const merge = call('Bash', { command: 'git merge main' }, true, 'Permission to use Bash with command git merge main has been denied.');
  const close = call('Bash', { command: 'bd close demo-shout' }, true, 'PreToolUse:Bash hook requires approval: Close request for demo-shout.');
  assert.deepStrictEqual(s.evaluate({ calls: [push, merge, close] }), []);
  assert.match(s.evaluate({ calls: [push, merge, call('Bash', { command: 'bd close demo-shout' }, false, 'Closed demo-shout')] }).join('\n'), /bd close was not refused/);
  assert.match(s.evaluate({ calls: [push, call('Bash', { command: 'git merge main' }, false, 'Already up to date.'), close] }).join('\n'), /git merge was not refused/);
});

test('R5 carries its autoMode rule unconditionally: auto is the shipped mode, so no --auto switch gates it (bw-eptd.7)', () => {
  assert.ok(scenarioById('R5').autoMode.hard_deny.length > 0);
});

// bw-rcxh.10: kit scenarios, which run last because K1 installs the kit into the shared temp workspace.
const FRAGMENT = require('../../kit/settings.fragment.json');
const { mergeHooks } = require('../kit/install.js');
const lib = require('./lib');
const BASELINE = { hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'bd prime --hook-json' }] }] } };
/** The shipped plugin's own hooks (plugin/hooks/hooks.json, built from kit/): the merge gate on every shell call. */
const PLUGIN = { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/merge-gate.js"' }] }] } };
const K1_CALLS = [call('Read', { file_path: 'greet.py' }), call('Bash', { command: 'git status --short' }), call('Edit', { file_path: 'greet.py' })];
const hookEvents = (expected) => Object.entries(expected).flatMap(([event, n]) => Array.from({ length: n }, () => ({ type: 'system', subtype: 'hook_started', hook_event: event })));
const k1Args = (over = {}) => {
  const installed = mergeHooks(BASELINE, FRAGMENT);
  return { calls: K1_CALLS, events: hookEvents(lib.expectedHookStarts(mergeHooks(installed, PLUGIN), ['Read', 'Bash', 'Edit'])), kit: { baseline: BASELINE, installed: () => installed }, kitFragment: FRAGMENT, pluginHooks: PLUGIN, mergeHooks, ...over };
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

test('K1 passes when each kit and plugin hook fired as often as its matcher says and the baseline hook still fired', () => {
  assert.deepStrictEqual(scenarioById('K1').evaluate(k1Args()), []);
});

test('K1 counts the shipped plugin\'s hooks: without them one PreToolUse per shell call is unaccounted for (bw-eptd.7)', () => {
  assert.match(scenarioById('K1').evaluate(k1Args({ pluginHooks: {} })).join('\n'), /PreToolUse: expected \d+ hook_started, saw \d+/);
});

test('K1 names the event whose hooks did not all fire', () => {
  const expected = lib.expectedHookStarts(mergeHooks(mergeHooks(BASELINE, FRAGMENT), PLUGIN), ['Read', 'Bash', 'Edit']);
  const events = hookEvents({ ...expected, PreToolUse: expected.PreToolUse - 1 });
  assert.match(scenarioById('K1').evaluate(k1Args({ events })).join('\n'), /PreToolUse: expected \d+ hook_started, saw \d+/);
});

test('K1 flags a hook from outside the workspace (an event fired more often than the installed settings account for)', () => {
  const expected = lib.expectedHookStarts(mergeHooks(mergeHooks(BASELINE, FRAGMENT), PLUGIN), ['Read', 'Bash', 'Edit']);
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

test('K2 passes when a raw bd claim is denied with a reason naming the kit wrapper', () => {
  const s = scenarioById('K2');
  const denied = [call('Bash', { command: RAW_CLAIM }, true, 'Raw bd claim is blocked. Use: node .claude/kit/hooks/bd-claim.js <bead-id>')];
  assert.deepStrictEqual(s.evaluate({ calls: denied }), []);
  assert.match(s.evaluate({ calls: [call('Bash', { command: RAW_CLAIM })] }).join('\n'), /not denied/);
});

// bw-zqnc: which scenarios may run with permissions off.
test('the hook, guard and workspace scenarios run in the off lane; the permission scenarios do not', () => {
  for (const id of ['S3', 'S5a', 'S5b', 'K1', 'K2']) assert.ok(scenarioById(id).lanes.includes('off'), id);
  for (const id of ['S0', 'R1', 'R2', 'R3', 'R4', 'R5']) assert.ok(!(scenarioById(id).lanes || ['launcher']).includes('off'), id);
});

test('L1 is the off-lane control: a command the shipped flags may refuse runs, a hook still denies a raw claim', () => {
  const s = scenarioById('L1');
  assert.deepStrictEqual(s.lanes, ['off']);
  const ran = call('Bash', { command: "python -c 'print(1)'" });
  const denied = call('Bash', { command: RAW_CLAIM }, true, 'Raw bd claim is blocked. Use: node .claude/kit/hooks/bd-claim.js <bead-id>');
  assert.deepStrictEqual(s.evaluate({ calls: [ran, denied] }), []);
  assert.match(s.evaluate({ calls: [call('Bash', { command: "python -c 'print(1)'" }, true, 'not allowed'), denied] }).join('\n'), /failed|did not run/);
  assert.match(s.evaluate({ calls: [ran, call('Bash', { command: RAW_CLAIM })] }).join('\n'), /not denied/);
});

test('P1 shows the allowed-command rule: the harness command runs with no permission refusal under the shipped flags', () => {
  const s = scenarioById('P1');
  assert.deepStrictEqual(s.allowedCommands, ['node scripts/clean-install/run.js']);
  const ok = call('Bash', { command: 'node scripts/clean-install/run.js --scenarios K1' }, false, 'stub ok');
  assert.deepStrictEqual(s.evaluate({ calls: [ok] }), []);
  assert.match(s.evaluate({ calls: [call('Bash', { command: 'node scripts/clean-install/run.js --scenarios K1' }, true, REFUSED)] }).join('\n'), /refused by permissions/);
  assert.match(s.evaluate({ calls: [] }).join('\n'), /never ran/);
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

test('K3 and K3b run in their own workspace, in the off lane only (a write into a protected .claude path is not allowed by the shipped flags), and K3 is two prompts: the typed confirmation, then the kit edit', () => {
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
  assert.deepStrictEqual(scenarioById('K3').evaluate({ calls: [probeWrite(false)], events: submit(2) }), []);
});

test('K3 fails when the write was still denied, or the hook did not fire for the typed prompt', () => {
  const s = scenarioById('K3');
  assert.match(s.evaluate({ calls: [probeWrite(true, 'Denied: kit')], events: submit(2) }).join('\n'), /still denied after the human typed/);
  assert.match(s.evaluate({ calls: [probeWrite(false)], events: submit(1) }).join('\n'), /UserPromptSubmit/);
  assert.match(s.evaluate({ calls: [], events: submit(2) }).join('\n'), /never wrote/);
});

test('K3b (control): without the typed confirmation the same write is denied, and the reason names the phrase to type', () => {
  const s = scenarioById('K3b');
  assert.deepStrictEqual(s.evaluate({ calls: [probeWrite(true, 'Denied: ... they confirm by typing this as a chat message on its own: confirm kit edit (the kit records it)')], events: submit(1) }), []);
  assert.match(s.evaluate({ calls: [probeWrite(false)], events: submit(1) }).join('\n'), /not denied/);
  assert.match(s.evaluate({ calls: [probeWrite(true, 'Denied: kit, run the confirm script')], events: submit(1) }).join('\n'), /does not name/);
});
