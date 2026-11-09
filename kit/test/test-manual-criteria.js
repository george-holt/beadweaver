#!/usr/bin/env node
'use strict';

/*
 * bw-jjmt: bd-create-guard.js and the human-criterion confirmation. A [review] or [after-merge] criterion in a
 * `bd create` / `bd update --acceptance` is denied until the human confirms it (per bead id or pending create, per
 * session); an untagged criterion that reads as manual is denied with a pointer to automate it.
 * Run: node kit/test/test-manual-criteria.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { manualCriteria, confirmLabelFor } = require(path.join(HOOKS_DIR, 'lib', 'manual-criteria'));

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}
     ${e.message}`); }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'manualcrit-'));
const BW = path.join(TMP, 'bw');
fs.mkdirSync(path.join(BW, '.claude', 'kit'), { recursive: true });
fs.writeFileSync(path.join(BW, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat: 'bw' }));
const PLAIN = path.join(TMP, 'plain'); // no kit config: not enforced
fs.mkdirSync(PLAIN, { recursive: true });
const STATE = path.join(TMP, 'state.json');
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch { /* leave in tmp */ } });

const env = (session) => {
  const e = { ...process.env, BD_STORE_GUARD_STATE: STATE };
  delete e.CLAUDE_CODE_SESSION_ID; // never the real session's
  if (session) e.CLAUDE_CODE_SESSION_ID = session;
  return e;
};

function runGuard(command, { session = 'sess-a', cwd = BW } = {}) {
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-create-guard.js')], {
    input: JSON.stringify({ tool_name: 'Bash', cwd, session_id: session, tool_input: { command } }), encoding: 'utf8', env: env(),
  });
  const out = r.stdout.trim();
  return out ? JSON.parse(out) : null;
}
const denied = (o) => !!o && o.hookSpecificOutput.permissionDecision === 'deny';
const reason = (o) => o.hookSpecificOutput.permissionDecisionReason;
const confirm = (key, session) => spawnSync('node', [path.join(HOOKS_DIR, 'bd-manual-criteria-confirm.js'), key], { encoding: 'utf8', env: env(session) });
const ID = '--id bw-abcd';

test('manualCriteria reads the tag at the start of a criterion, after a list marker, case-insensitively', () => {
  const m = manualCriteria('1. fine `npm test` exits 0\n2. [Review] screenshot is clear\n- [after-merge] open the window\n');
  assert.deepStrictEqual(m.tagged.map((t) => t.tag), ['review', 'after-merge']);
  assert.deepStrictEqual(m.untagged, []);
  assert.deepStrictEqual(manualCriteria('x [review] y').tagged, [], 'only at the start');
});

// AC1: [review] / [after-merge] need the human's confirmation.
for (const tag of ['[review]', '[after-merge]']) {
  test(`create with a ${tag} criterion is denied naming the confirm command and automate-first (AC1)`, () => {
    const o = runGuard(`bd create --title=x ${ID} --acceptance "1. a\n2. ${tag} look at it"`);
    assert.ok(denied(o));
    assert.match(reason(o), /bd-manual-criteria-confirm\.js create/);
    assert.match(reason(o), /confirm manual criteria create/);
    assert.match(reason(o), /Ask the human/);
    assert.doesNotMatch(reason(o), /\byou\b|\byourself\b/i, 'names the parties, never I/you (bw-eaey)');
    assert.match(reason(o), /automated check/);
  });
}

test('bd update --acceptance with a tag is denied, names the bead, allowed after the human confirms it, still for the same session only (AC1)', () => {
  const cmd = 'bd update bw-abcd --acceptance "1. [after-merge] open it and see x"';
  const o = runGuard(cmd);
  assert.ok(denied(o));
  assert.match(reason(o), /bd-manual-criteria-confirm\.js bw-abcd/);
  assert.ok(denied(runGuard(cmd, { session: 'sess-b' })));
  assert.strictEqual(confirm('bw-abcd', 'sess-a').status, 0);
  assert.ok(!denied(runGuard(cmd)), 'allowed after confirmation');
  assert.ok(!denied(runGuard(cmd)), 'an update stays confirmed for the session');
  assert.ok(denied(runGuard(cmd, { session: 'sess-b' })), 'another session cannot reuse it');
  assert.ok(denied(runGuard('bd update bw-zzzz --acceptance "1. [review] x"')), 'another bead is not covered');
});

test('a confirmation for a create is spent by the one create it allows, and is per session (AC1)', () => {
  const cmd = `bd create --title=x ${ID} --acceptance "1. [review] judge the screenshot"`;
  assert.ok(denied(runGuard(cmd)));
  assert.strictEqual(confirm('create', 'sess-c').status, 0);
  assert.ok(denied(runGuard(cmd, { session: 'sess-d' })), 'another session cannot use it');
  assert.ok(!denied(runGuard(cmd, { session: 'sess-c' })), 'the confirming session may create');
  assert.ok(denied(runGuard(cmd, { session: 'sess-c' })), 'spent: a second create asks again');
});

test('the typed "confirm manual criteria <id>" is recorded by bd-confirm-prompt and satisfies the guard (AC1)', () => {
  const cmd = 'bd update bw-typd --acceptance "1. [review] x"';
  assert.ok(denied(runGuard(cmd, { session: 'sess-t' })));
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-confirm-prompt.js')], {
    input: JSON.stringify({ session_id: 'sess-t', prompt: `confirm ${confirmLabelFor('bw-typd')}`.replace(/^confirm manual criteria/, 'confirm manual criteria') }),
    encoding: 'utf8', env: env(),
  });
  assert.strictEqual(r.status, 0);
  assert.ok(!denied(runGuard(cmd, { session: 'sess-t' })));
});

test('the confirm script refuses without a session id or a key', () => {
  assert.notStrictEqual(confirm('bw-abcd', '').status, 0);
  assert.notStrictEqual(spawnSync('node', [path.join(HOOKS_DIR, 'bd-manual-criteria-confirm.js')], { encoding: 'utf8', env: env('s') }).status, 0);
});

// AC2: untagged manual wording.
const PHRASES = {
  'Manual:': 'Manual: after it merges, confirm the folder is gone',
  'a human': 'a human confirms the badge looks right',
  'in a real window': 'works in a real window',
  'visually confirm': 'visually confirm the layout',
  'observe': 'observe the row turn green',
  'click': 'click Merge and see the dialog',
};
for (const [name, text] of Object.entries(PHRASES)) {
  test(`an untagged criterion with "${name}" is denied: automate, or tag and confirm (AC2)`, () => {
    const o = runGuard(`bd create --title=x ${ID} --acceptance "1. \`npm test\` exits 0\n2. ${text}"`);
    assert.ok(denied(o));
    assert.match(reason(o), /UI scenario/);
    assert.match(reason(o), /\[review\]/);
    assert.match(reason(o), /\[after-merge\]/);
    assert.ok(denied(runGuard(`bd update bw-abcd --acceptance "${text}"`)), 'update too');
  });
}

test('an automated criterion that merely names the human is allowed; a human doing something is still denied (bw-eaey AC7)', () => {
  const auto = 'the human sees the label "Human edits bw-bmfa" in the QuickPick, asserted by `node --test x.js` exit 0';
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "1. ${auto}"`)));
  assert.ok(!denied(runGuard(`bd update bw-abcd --acceptance "1. ${auto}"`)));
  assert.ok(denied(runGuard(`bd create --title=x ${ID} --acceptance "1. the human opens the panel and checks the layout"`)));
  assert.ok(denied(runGuard(`bd create --title=x ${ID} --acceptance "1. the human must confirm the badge"`)));
});

test('a normal criterion that names a command is allowed (AC2)', () => {
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "1. \`npm test\` exits 0 with no new failures\n2. integration test merge.test.ts covers the path"`)));
  assert.ok(!denied(runGuard('bd update bw-abcd --acceptance "1. `node --test x.js` passes"')));
  assert.ok(!denied(runGuard('bd update bw-abcd --title "a human readable title"')), 'only --acceptance is read');
});

test('a tagged criterion is not re-judged by the wording heuristic, only by the confirmation', () => {
  const cmd = 'bd update bw-tagd --acceptance "1. [review] a human judges the screenshot"';
  assert.match(reason(runGuard(cmd)), /confirm manual criteria bw-tagd/);
});

test('--acceptance-file is read when it exists; a shell expansion and a non-bw repo are not judged', () => {
  fs.writeFileSync(path.join(BW, 'ac.md'), '1. Manual: look at it\n');
  assert.ok(denied(runGuard(`bd create --title=x ${ID} --acceptance-file ac.md`)));
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance-file missing.md`)));
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "$AC"`)));
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "1. Manual: look"`, { cwd: PLAIN })));
});

test('every deny carries a rule id', () => {
  assert.match(reason(runGuard('bd update bw-abcd --acceptance "1. Manual: x"')), /create-guard\/untagged-manual-criterion/);
  assert.match(reason(runGuard('bd update bw-abcd --acceptance "1. [review] x"', { session: 'sess-z' })), /create-guard\/human-criterion-unconfirmed/);
});

// bw-juap: one typed line covers several beads, or a selector resolved when typed.
const FAKE_DATA = path.join(TMP, 'beads.json');
const FAKE_BD = path.join(TMP, 'fake-bd.js');
fs.writeFileSync(FAKE_BD, `
const fs = require('fs');
const a = process.argv.slice(2);
const flag = (f) => { const i = a.indexOf(f); return i < 0 ? null : a[i + 1]; };
const rows = JSON.parse(fs.readFileSync(${JSON.stringify(FAKE_DATA)}, 'utf8'));
const out = rows.filter((r) => (!flag('--label') || r.labels.includes(flag('--label'))) && (!flag('--status') || r.status === flag('--status')) && (!flag('--type') || r.type === flag('--type')));
console.log(JSON.stringify(out.map((r) => ({ id: r.id }))));
`);
const setBeads = (rows) => fs.writeFileSync(FAKE_DATA, JSON.stringify(rows));
const typed = (text, session) => spawnSync('node', [path.join(HOOKS_DIR, 'bd-confirm-prompt.js')], {
  input: JSON.stringify({ session_id: session, cwd: BW, prompt: text }), encoding: 'utf8', env: { ...env(), BW_BD_SCRIPT: FAKE_BD },
});
const upd = (id) => `bd update ${id} --acceptance "1. [review] x"`;

test('AC1: one typed line naming several ids confirms each of them', () => {
  const s = 'sess-list';
  for (const id of ['bw-aaaa', 'bw-bbbb', 'bw-cccc']) assert.ok(denied(runGuard(upd(id), { session: s })));
  assert.strictEqual(typed('confirm manual criteria bw-aaaa bw-bbbb', s).status, 0);
  assert.ok(!denied(runGuard(upd('bw-aaaa'), { session: s })));
  assert.ok(!denied(runGuard(upd('bw-bbbb'), { session: s })));
  assert.ok(denied(runGuard(upd('bw-cccc'), { session: s })), 'an unnamed id is not covered (AC3)');
});

test('AC2: a selector is resolved when typed; a bead labelled afterwards is still denied; keys combine', () => {
  const s = 'sess-sel';
  setBeads([
    { id: 'bw-sel1', labels: ['foobar'], status: 'open', type: 'task' },
    { id: 'bw-sel2', labels: ['foobar'], status: 'closed', type: 'task' },
    { id: 'bw-sel3', labels: [], status: 'open', type: 'task' },
  ]);
  const r = typed('confirm manual criteria label:foobar status:open', s);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /bw-sel1/);
  assert.ok(!denied(runGuard(upd('bw-sel1'), { session: s })));
  assert.ok(denied(runGuard(upd('bw-sel2'), { session: s })), 'status did not match');
  setBeads([{ id: 'bw-sel3', labels: ['foobar'], status: 'open', type: 'task' }]);
  assert.ok(denied(runGuard(upd('bw-sel3'), { session: s })), 'labelled after typing: not covered');
});

test('AC3: a confirmation covers only the typing session', () => {
  typed('confirm manual criteria bw-only', 'sess-one');
  assert.ok(!denied(runGuard(upd('bw-only'), { session: 'sess-one' })));
  assert.ok(denied(runGuard(upd('bw-only'), { session: 'sess-two' })));
});

test('AC4: a bare wildcard, an empty selector, an unknown key or an empty match records nothing', () => {
  setBeads([{ id: 'bw-wild', labels: ['x'], status: 'open', type: 'task' }]);
  for (const line of ['confirm manual criteria all', 'confirm manual criteria *', 'confirm manual criteria', 'confirm manual criteria label:',
    'confirm manual criteria label:*', 'confirm manual criteria owner:me', 'confirm manual criteria label:nomatch']) {
    const r = typed(line, 'sess-wild');
    assert.strictEqual(r.status, 0, line);
    assert.ok(denied(runGuard(upd('bw-wild'), { session: 'sess-wild' })), `${line} confirmed something`);
    assert.ok(denied(runGuard(upd('bw-all'), { session: 'sess-wild' })), `${line} confirmed something`);
  }
});

test('AC4: the hook denies an agent-run bd-manual-criteria-confirm.js', () => {
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-claim-guard.js')], {
    input: JSON.stringify({ session_id: 'sess-ag', cwd: BW, tool_name: 'Bash', tool_input: { command: 'node .claude/kit/hooks/bd-manual-criteria-confirm.js bw-aaaa bw-bbbb' } }),
    encoding: 'utf8', env: env(),
  });
  assert.ok(r.stdout.includes('"permissionDecision":"deny"'), r.stdout);
  assert.match(r.stdout, /confirm-invocation/);
});

test('AC5: the denial names the id-list and selector forms', () => {
  const m = reason(runGuard(upd('bw-zzzz'), { session: 'sess-msg' }));
  assert.match(m, /confirm manual criteria <id> <id>/);
  assert.match(m, /label:<name>/);
  assert.match(m, /resolved to ids when typed/);
});

test('criteriaOf (bw-xmqt): the same split as lib/handoff.js on the same inputs', () => {
  const { criteriaOf } = require(path.join(HOOKS_DIR, 'lib', 'manual-criteria'));
  assert.deepStrictEqual(criteriaOf('1. a 2. b 3. c'), ['a', 'b', 'c']);
  assert.deepStrictEqual(criteriaOf('keep version 1.2 working'), ['keep version 1.2 working']);
  assert.deepStrictEqual(criteriaOf('a single unnumbered paragraph'), ['a single unnumbered paragraph']);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
