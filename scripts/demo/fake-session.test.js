'use strict';
// Run: node --test scripts/demo/fake-session.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spendTranscriptPath, costStateRow, askHandoff, doneEvidence, evidenceFiles } = require('./fake-session');

test('BW_FAKE_EVIDENCE gives a bead real-looking evidence: its text and media per criterion, and the files it commits (explainer film)', () => {
  const bead = { acceptance_criteria: '1. `python hello.py` prints "Hello, world!"\n2. the flags are accepted' };
  const env = {
    BW_FAKE_EVIDENCE: JSON.stringify({
      'demo-hello.1': {
        files: [{ rel: 'docs/demos/demo-hello.1/hello.png', from: 'C:/x/hello.png' }],
        criteria: { 1: { evidence: 'ran it: Hello, world!', media: ['docs/demos/demo-hello.1/hello.png'] } },
      },
    }),
  };
  const given = doneEvidence('demo-hello.1', bead, 'scripted/demo-hello.1.md', env);
  assert.deepStrictEqual(given[0], { criterion: 1, met: true, evidence: 'ran it: Hello, world!', check: { command: 'python hello.py', exit: 0 }, media: ['docs/demos/demo-hello.1/hello.png'] });
  assert.deepStrictEqual(given[1], { criterion: 2, met: true, evidence: 'scripted demo session (no real evidence)' }, 'a criterion it names nothing for is as before');
  assert.deepStrictEqual(evidenceFiles('demo-hello.1', env), [{ rel: 'docs/demos/demo-hello.1/hello.png', from: 'C:/x/hello.png' }]);
  assert.deepStrictEqual(evidenceFiles('demo-hello.2', env), [], 'another bead commits none');
  assert.deepStrictEqual(doneEvidence('demo-hello.2', bead, 'r.md', {})[0].evidence, 'scripted demo session (no real evidence)', 'without the knob, as before');
});

test('BW_FAKE_EVIDENCE can say what the user should look for on a [review] criterion (bw-czcn.9)', () => {
  const bead = { acceptance_criteria: '1. [review] nothing overlaps\n2. [review] the wide lane is unchanged' };
  const env = { BW_FAKE_EVIDENCE: JSON.stringify({ 'demo-a': { criteria: { 1: { review: 'The header stays on one row.' } } } }) };
  const given = doneEvidence('demo-a', bead, 'r.md', env);
  assert.strictEqual(given[0].review, 'The header stays on one row.');
  assert.match(given[1].review, /^r\.md: read it and judge/, 'a criterion it names nothing for is as before');
});

test('BW_FAKE_QUIET: the session prints nothing before the question, and BW_FAKE_HANDOFF is the handoff sentence (bw-decx)', () => {
  const { isQuiet, sayer, handoffText } = require('./fake-session');
  assert.ok(isQuiet({ BW_FAKE_QUIET: '1' }));
  assert.ok(!isQuiet({}) && !isQuiet({ BW_FAKE_QUIET: '0' }), 'off by default');
  const printed = [];
  const original = console.log;
  console.log = (...a) => printed.push(a.join(' '));
  try {
    sayer({ BW_FAKE_QUIET: '1' })('[scripted session] demo-hello.3: standing in for claude');
    assert.deepStrictEqual(printed, [], 'quiet: nothing');
    sayer({})('[scripted session] demo-hello.3: standing in for claude');
    assert.strictEqual(printed.length, 1, 'default: as before');
  } finally {
    console.log = original;
  }
  assert.strictEqual(handoffText({ BW_FAKE_HANDOFF: 'Parses the flags.' }), 'Parses the flags.');
  assert.match(handoffText({}), /^Scripted session: no real work/, 'default unchanged');
});

test('a quiet session run end to end prints no [scripted session] line (bw-decx)', () => {
  const { spawnSync } = require('node:child_process');
  // No bead id: main throws its usage error before printing anything, in both modes; with an id it would reach bd. So the
  // check is on the first lines main prints, which are before any bd call: run with a missing bead and read stdout.
  const r = spawnSync(process.execPath, [path.join(__dirname, 'fake-session.js'), 'bw-nonexistent-zzzz'], { encoding: 'utf8', env: { ...process.env, BW_FAKE_QUIET: '1' } });
  assert.ok(!/\[scripted session\] bw-nonexistent-zzzz: standing in/.test(r.stdout), r.stdout);
  const loud = spawnSync(process.execPath, [path.join(__dirname, 'fake-session.js'), 'bw-nonexistent-zzzz'], { encoding: 'utf8', env: { ...process.env, BW_FAKE_QUIET: '' } });
  assert.match(loud.stdout, /\[scripted session\] bw-nonexistent-zzzz: standing in/);
});

test('the spend transcript lives where the extension reads it: <CLAUDE_CONFIG_DIR>/projects/<worktree slug>/<session>.jsonl (bw-jbnb.12)', () => {
  const p = spendTranscriptPath({ CLAUDE_CONFIG_DIR: String.raw`C:\scratch\claude` }, 'C:/w/.beads/worktrees/demo-a', 'sid-1');
  assert.strictEqual(p, path.join(String.raw`C:\scratch\claude`, 'projects', 'C--w--beads-worktrees-demo-a', 'sid-1.jsonl'));
});

test('the spend transcript refuses without CLAUDE_CONFIG_DIR: a scripted session never writes into the real ~/.claude (bw-jbnb.12)', () => {
  assert.throws(() => spendTranscriptPath({}, 'C:/w', 'sid-1'), /CLAUDE_CONFIG_DIR/);
  assert.throws(() => spendTranscriptPath({ CLAUDE_CONFIG_DIR: 'C:/x' }, 'C:/w', undefined), /session/);
});

test('a cost-state row carries the cumulative cost the way a real transcript does (bw-jbnb.12)', () => {
  const row = JSON.parse(costStateRow(7.5));
  assert.strictEqual(row.type, 'cost-state');
  assert.strictEqual(row.totalCostUSD, 7.5);
  assert.strictEqual(Object.values(row.modelUsage)[0].costUSD, 7.5);
});

test('a needs-input handoff carries a decision; --decision-only leaves the free-text question out (bw-jbnb.12)', () => {
  const bead = { acceptance_criteria: '1. one\n2. two' };
  const both = askHandoff('demo-a', bead, false);
  assert.ok(both.question && both.decision.ask && both.decision.options.length === 2);
  const only = askHandoff('demo-a', bead, true);
  assert.strictEqual(only.question, undefined);
  assert.strictEqual(only.outcome, 'needs-input');
  assert.ok(only.decision.ask && only.decision.options.length === 2);
  assert.strictEqual(only.ac_evidence.length, 2);
});
