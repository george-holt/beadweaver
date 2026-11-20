#!/usr/bin/env node
'use strict';

/*
 * bw-jjmt, amended by bw-xgfc: bd-create-guard.js and manual acceptance criteria. A [review] or [after-merge] criterion in a
 * `bd create` / `bd update --acceptance` is allowed with no confirmation (the person reviews it at the end); an untagged
 * criterion that reads as manual is denied with a pointer to automate it.
 * Run: node kit/test/test-manual-criteria.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { manualCriteria } = require(path.join(HOOKS_DIR, 'lib', 'manual-criteria'));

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
const ID = '--id bw-abcd';

test('manualCriteria reads the tag at the start of a criterion, after a list marker, case-insensitively', () => {
  const m = manualCriteria('1. fine `npm test` exits 0\n2. [Review] screenshot is clear\n- [after-merge] open the window\n');
  assert.deepStrictEqual(m.tagged.map((t) => t.tag), ['review', 'after-merge']);
  assert.deepStrictEqual(m.untagged, []);
  assert.deepStrictEqual(manualCriteria('x [review] y').tagged, [], 'only at the start');
});

// bw-xgfc AC1: a tagged criterion needs no confirmation; the person reviews it at the end.
for (const tag of ['[review]', '[after-merge]']) {
  test(`bw-xgfc AC1: create and update with a ${tag} criterion are allowed with no prior confirmation`, () => {
    const crit = tag === '[review]' ? `${tag} Is it clear? Yes if it reads well. No if it does not.` : `${tag} look at it`;
    assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "1. a\n2. ${crit}"`, { session: 'sess-free' })));
    assert.ok(!denied(runGuard(`bd update bw-free --acceptance "1. ${crit}"`, { session: 'sess-free' })));
  });
}

// bw-jjmt AC2 (unchanged): untagged manual wording is still denied.
const PHRASES = {
  'Manual:': 'Manual: after it merges, confirm the folder is gone',
  'a human': 'a human confirms the badge looks right',
  'in a real window': 'works in a real window',
  'visually confirm': 'visually confirm the layout',
  'observe': 'observe the row turn green',
  'click': 'click Merge and see the dialog',
};
for (const [name, text] of Object.entries(PHRASES)) {
  test(`an untagged criterion with "${name}" is denied as untagged-manual-criterion: automate, or tag it (AC2)`, () => {
    const o = runGuard(`bd create --title=x ${ID} --acceptance "1. \`npm test\` exits 0\n2. ${text}"`);
    assert.ok(denied(o));
    assert.match(reason(o), /create-guard\/untagged-manual-criterion/);
    assert.match(reason(o), /UI scenario/);
    assert.match(reason(o), /\[review\]/);
    assert.match(reason(o), /\[after-merge\]/);
    assert.doesNotMatch(reason(o), /confirm manual|human must|says? yes|said yes/i, 'no confirmation step is asked for any more (bw-xgfc)');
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

test('a tagged criterion is not re-judged by the wording heuristic', () => {
  assert.ok(!denied(runGuard('bd update bw-tagd --acceptance "1. [review] Does a human judge the screenshot as clear? Yes if it is. No if not."')));
});

// bw-cwtp.5 AC1: a [review] criterion needs a question and a "Yes if".
const BAD_REVIEW = {
  'no question': '[review] The banner reads as a warning. Yes if it says what to do. No if it names a code.',
  'no Yes if': '[review] Does the banner read as a warning? It should say what to do.',
  'neither': '[review] Looks right',
};
for (const [name, text] of Object.entries(BAD_REVIEW)) {
  test(`bw-cwtp.5 AC1: a [review] criterion with ${name} is refused, with the expected shape in the message`, () => {
    for (const cmd of [`bd create --title=x ${ID} --acceptance "1. ${text}"`, `bd update bw-abcd --acceptance "${text}"`]) {
      const o = runGuard(cmd);
      assert.ok(denied(o), cmd);
      assert.match(reason(o), /create-guard\/review-shape/);
      assert.match(reason(o), /\[review\] <yes\/no question>\? Yes if <what yes looks like>\. No if <what no looks like>\./);
    }
  });
}

test('bw-cwtp.5 AC1: a well-formed [review] criterion is allowed and a non-review criterion needs no question', () => {
  const ok = '[review] Does the banner read as a warning? Yes if it says what to do. No if it only names a code.';
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "1. ${ok}"`)));
  assert.ok(!denied(runGuard(`bd create --title=x ${ID} --acceptance "1. [after-merge] the badge shows after merge"`)));
});

// bw-cwtp.5 AC2: hard-to-read claims warn, and the create goes ahead.
const context = (o) => (o && o.hookSpecificOutput && o.hookSpecificOutput.additionalContext) || '';
const LONG = 'A parked merge shows a banner that names the reason the merge was parked and tells the person what to do next so that they can fix it quickly without asking anyone for help.';
test('bw-cwtp.5 AC2: a claim over about 25 words warns (create goes ahead); the Checked by part is not counted', () => {
  const o = runGuard(`bd create --title=x ${ID} --acceptance "1. ${LONG} Checked by: a test."`);
  assert.ok(!denied(o));
  assert.match(context(o), /create-guard\/hard-to-read-claim/);
  assert.match(context(o), /words/);
  const short = runGuard(`bd create --title=x ${ID} --acceptance "1. A parked merge shows a banner. Checked by: ${LONG}"`);
  assert.strictEqual(context(short), '');
});

test('bw-cwtp.5 AC2: a claim naming a file path or code identifier warns, on create and update; after Checked by it does not', () => {
  for (const claim of ['The list is built by src/views/list.ts.', 'The list is built by `buildList`.', 'The row calls render_row on load.', 'The list uses buildList too.']) {
    for (const cmd of [`bd create --title=x ${ID} --acceptance "1. ${claim} Checked by: a test."`, `bd update bw-abcd --acceptance "${claim}"`]) {
      const o = runGuard(cmd);
      assert.ok(!denied(o), cmd);
      assert.match(context(o), /create-guard\/hard-to-read-claim/, cmd);
    }
  }
  assert.strictEqual(context(runGuard(`bd create --title=x ${ID} --acceptance "1. The list shows every bead. Checked by: src/views/list.test.ts and \`buildList\`."`)), '');
});

test('bw-cwtp.5 AC2: a [review] criterion is not warned about wording, and a non-bw repo gets no warning', () => {
  const rv = '[review] Does the banner in src/views/x.ts read as a warning to a person who has never seen it before today? Yes if it says what to do next. No if it only names an error code.';
  assert.strictEqual(context(runGuard(`bd create --title=x ${ID} --acceptance "1. ${rv}"`)), '');
  assert.strictEqual(context(runGuard(`bd create --title=x ${ID} --acceptance "1. ${LONG}"`, { cwd: PLAIN })), '');
});

// bw-cwtp.5 AC3: a "Checked by" criterion is one criterion for verify and handoff.
test('bw-cwtp.5 AC3: a criterion with a Checked by part is one criterion in the kit and handoff criteriaOf', () => {
  const claim = 'A parked merge shows a banner. Checked by: `npm test` exit 0; decisionHtml.test.ts.';
  const { criteriaOf } = require(path.join(HOOKS_DIR, 'lib', 'manual-criteria'));
  assert.deepStrictEqual(criteriaOf(claim), [claim]);
  assert.deepStrictEqual(criteriaOf(`${claim}\n- Second. Checked by: x.`),[claim, 'Second. Checked by: x.']);
  const handoff = require(path.resolve(__dirname, '..', '..', 'scripts', 'dispatch', 'handoff.js'));
  assert.deepStrictEqual(handoff.criteriaOf(claim), [claim]);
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
});

test('the confirm-at-creation machinery is gone: "confirm manual criteria" records nothing and no script remains', () => {
  assert.ok(!fs.existsSync(path.join(HOOKS_DIR, 'bd-manual-criteria-confirm.js')));
  assert.ok(!fs.existsSync(path.join(HOOKS_DIR, 'lib', 'manual-criteria-confirm.js')));
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-confirm-prompt.js')], {
    input: JSON.stringify({ session_id: 'sess-gone', cwd: BW, prompt: 'confirm manual criteria bw-aaaa' }), encoding: 'utf8', env: env(),
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /manual criteria are allowed/);
});

test('criteriaOf (bw-xmqt): the same split as lib/handoff.js on the same inputs', () => {
  const { criteriaOf } = require(path.join(HOOKS_DIR, 'lib', 'manual-criteria'));
  assert.deepStrictEqual(criteriaOf('1. a 2. b 3. c'), ['a', 'b', 'c']);
  assert.deepStrictEqual(criteriaOf('keep version 1.2 working'), ['keep version 1.2 working']);
  assert.deepStrictEqual(criteriaOf('a single unnumbered paragraph'), ['a single unnumbered paragraph']);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
