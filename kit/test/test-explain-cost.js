#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the `/explain-cost` contract (bw-uzkw.3): the pure validator/counter
 * (kit/hooks/lib/explain-cost.js) against the redacted fixture transcripts in kit/test/corpus/, and the
 * real writer (kit/scripts/explain-cost-write.js) against a throwaway git+bd sandbox, same pattern as
 * kit/test/test-submit.js. No model is called anywhere in this file.
 *
 *   node kit/test/test-explain-cost.js
 *
 * Contract: docs/design/conventions.md#cost-explanation-bw-uzkw3.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const LIB_DIR = path.resolve(__dirname, '..', 'hooks', 'lib');
const SCRIPTS_DIR = path.resolve(__dirname, '..', 'scripts');
const CORPUS_DIR = path.resolve(__dirname, 'corpus');
const FIXTURE = path.join(CORPUS_DIR, 'explain-cost-transcript.jsonl');
const RETRY_FIXTURE = path.join(CORPUS_DIR, 'explain-cost-transcript-retry.jsonl');

const { countTurns, validateDraft, validateCostExplanation } = require(path.join(LIB_DIR, 'explain-cost'));
const { runBd } = require(path.join(LIB_DIR, 'bd-common'));
const { initStore } = require('./prepared-store');

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

// --- pure lib: no bd, no model ------------------------------------------------

function pureTests() {
  const fixtureText = fs.readFileSync(FIXTURE, 'utf8');
  const retryText = fs.readFileSync(RETRY_FIXTURE, 'utf8');

  record('countTurns counts only assistant/user rows with a timestamp, skipping blank/unparsable/other-kind lines', () => {
    assert.strictEqual(countTurns(fixtureText), 8, 'fixture has 8 user/assistant rows plus a summary row and a garbage line, neither counted');
    assert.strictEqual(countTurns(retryText), 2);
    assert.strictEqual(countTurns(''), 0);
  });

  record('validateDraft rejects a draft that tries to set session_id/written_at/rows_covered itself', () => {
    const errs = validateDraft({ text: 'x', causes: [], session_id: 'fabricated' });
    assert.ok(errs.some((e) => /may not set "session_id"/.test(e)), JSON.stringify(errs));
  });

  record('validateDraft accepts {text, causes} and rejects an empty causes array', () => {
    assert.deepStrictEqual(validateDraft({ text: 'x', causes: [{ summary: 'y' }] }), []);
    const errs = validateDraft({ text: 'x', causes: [] });
    assert.ok(errs.some((e) => /causes must be a non-empty array/.test(e)), JSON.stringify(errs));
  });

  record('validateCostExplanation accepts a turn_range inside rows_covered and rejects one past it', () => {
    const base = {
      text: 'overall judgment',
      session_id: 's1',
      written_at: new Date().toISOString(),
      rows_covered: [{ session: 'explain-cost-transcript', rows: countTurns(fixtureText) }],
    };
    const inRange = { ...base, causes: [{ summary: 'a stretch', turn_range: [1, 8], tool_calls: 3, tokens: 1000, usd_estimate: 0.1 }] };
    assert.deepStrictEqual(validateCostExplanation(inRange), []);

    const pastEnd = { ...base, causes: [{ summary: 'a stretch', turn_range: [1, 9], tool_calls: 3, tokens: 1000, usd_estimate: 0.1 }] };
    const errs = validateCostExplanation(pastEnd);
    assert.ok(errs.some((e) => /goes past the 8 turn\(s\)/.test(e)), JSON.stringify(errs));
  });

  record('validateCostExplanation sums rows_covered across multiple transcripts for the turn_range bound', () => {
    const total = countTurns(fixtureText) + countTurns(retryText);
    const e = {
      text: 'overall judgment',
      session_id: 's1',
      written_at: new Date().toISOString(),
      rows_covered: [
        { session: 'explain-cost-transcript', rows: countTurns(fixtureText) },
        { session: 'explain-cost-transcript-retry', rows: countTurns(retryText) },
      ],
      causes: [{ summary: 'spans both files', turn_range: [7, total], tool_calls: 1, tokens: 1, usd_estimate: 0 }],
    };
    assert.deepStrictEqual(validateCostExplanation(e), []);
    const over = { ...e, causes: [{ ...e.causes[0], turn_range: [7, total + 1] }] };
    assert.ok(validateCostExplanation(over).length > 0);
  });

  record('validateCostExplanation rejects an unknown top-level key and a malformed cause', () => {
    const errs = validateCostExplanation({ text: 'x', session_id: 's', written_at: new Date().toISOString(), rows_covered: [{ session: 's', rows: 5 }], causes: [{ summary: 'x', turn_range: [1, 2], tool_calls: -1, tokens: 1, usd_estimate: 1 }], extra: 1 });
    assert.ok(errs.some((e) => /unknown key "extra"/.test(e)), JSON.stringify(errs));
    assert.ok(errs.some((e) => /tool_calls must be a non-negative integer/.test(e)), JSON.stringify(errs));
  });
}

// --- the real writer, against a throwaway git+bd sandbox ----------------------

let sandbox;
let tmp;
let counter = 0;

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function createBead(title) {
  const args = ['create', `--title=${title}`, '--type=task', '--priority=2', '--acceptance=1. It works.', '--json'];
  return JSON.parse(runBd(args, { cwd: sandbox }).out).id;
}

const showBead = (id) => JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0];

function writeDraft(draft) {
  const f = path.join(tmp, `draft${++counter}.json`);
  fs.writeFileSync(f, JSON.stringify(draft));
  return f;
}

function runWriter(sessionId, args) {
  try {
    return {
      code: 0,
      out: execFileSync('node', [path.join(SCRIPTS_DIR, 'explain-cost-write.js'), ...args], {
        cwd: sandbox,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
      }),
    };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

const validDraft = (over = {}) => ({
  text: 'This bead cost most of its budget re-running a test suite without reading the failure.',
  causes: [{ summary: 'turns 1-8 reran the suite three times before reading the actual assertion failure', turn_range: [1, 8], tool_calls: 5, tokens: 12000, usd_estimate: 0.3 }],
  ...over,
});

function setup() {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'explain-cost-drafts-'));
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'explain-cost-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'main', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'xc'],{ cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function teardown() {
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750);
  } catch {
    /* best effort */
  }
  for (const dir of [sandbox, tmp]) {
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 8) console.warn(`(cleanup) could not remove ${dir}: ${e.message}`);
        else sleep(500);
      }
    }
  }
}

function writerTests() {
  record('a valid draft is written as cost_explanation, shape intact, read back', () => {
    const id = createBead('writer bead 1');
    const r = runWriter('sess-1', [id, writeDraft(validDraft()), FIXTURE]);
    assert.strictEqual(r.code, 0, r.out);
    const bead = showBead(id);
    const e = JSON.parse(bead.metadata.cost_explanation);
    assert.strictEqual(e.text, validDraft().text);
    assert.strictEqual(e.causes.length, 1);
    assert.deepStrictEqual(e.causes[0].turn_range, [1, 8]);
    assert.strictEqual(e.session_id, 'sess-1');
    assert.ok(!Number.isNaN(Date.parse(e.written_at)), e.written_at);
    assert.deepStrictEqual(e.rows_covered, [{ session: 'explain-cost-transcript', rows: 8 }]);
  });

  record('a turn_range past the transcript is rejected; nothing is written', () => {
    const id = createBead('writer bead 2');
    const bad = validDraft({ causes: [{ ...validDraft().causes[0], turn_range: [1, 9] }] });
    const r = runWriter('sess-2', [id, writeDraft(bad), FIXTURE]);
    assert.notStrictEqual(r.code, 0, r.out);
    assert.match(r.out, /goes past the 8 turn/);
    assert.strictEqual((showBead(id).metadata || {}).cost_explanation, undefined);
  });

  record('a draft that sets session_id itself is rejected; nothing is written', () => {
    const id = createBead('writer bead 3');
    const bad = { ...validDraft(), session_id: 'forged' };
    const r = runWriter('sess-3', [id, writeDraft(bad), FIXTURE]);
    assert.notStrictEqual(r.code, 0, r.out);
    assert.match(r.out, /may not set "session_id"/);
    assert.strictEqual((showBead(id).metadata || {}).cost_explanation, undefined);
  });

  record('with no CLAUDE_CODE_SESSION_ID in the environment, the write is rejected', () => {
    const id = createBead('writer bead 4');
    const r = runWriter('', [id, writeDraft(validDraft()), FIXTURE]);
    assert.notStrictEqual(r.code, 0, r.out);
    assert.match(r.out, /no CLAUDE_CODE_SESSION_ID/);
  });

  record('multiple transcripts (a retried bead) sum into rows_covered, in argument order', () => {
    const id = createBead('writer bead 5');
    const total = 8 + 2;
    const draft = validDraft({ causes: [{ ...validDraft().causes[0], turn_range: [9, total] }] });
    const r = runWriter('sess-5', [id, writeDraft(draft), FIXTURE, RETRY_FIXTURE]);
    assert.strictEqual(r.code, 0, r.out);
    const e = JSON.parse(showBead(id).metadata.cost_explanation);
    assert.deepStrictEqual(e.rows_covered, [
      { session: 'explain-cost-transcript', rows: 8 },
      { session: 'explain-cost-transcript-retry', rows: 2 },
    ]);
  });

  record('a second run keeps the earlier explanation in a note and replaces the metadata (AC2)', () => {
    const id = createBead('writer bead 6');
    const first = runWriter('sess-6a', [id, writeDraft(validDraft({ text: 'first judgment' })), FIXTURE]);
    assert.strictEqual(first.code, 0, first.out);
    const second = runWriter('sess-6b', [id, writeDraft(validDraft({ text: 'second judgment' })), FIXTURE]);
    assert.strictEqual(second.code, 0, second.out);
    const bead = showBead(id);
    const e = JSON.parse(bead.metadata.cost_explanation);
    assert.strictEqual(e.text, 'second judgment');
    assert.strictEqual(e.session_id, 'sess-6b');
    assert.match(bead.notes || '', /Previous cost_explanation/);
    assert.match(bead.notes || '', /first judgment/);
  });

  record('the write touches only cost_explanation metadata and notes -- nothing else on the bead', () => {
    const id = createBead('writer bead 7');
    runBd(['update', id, '--set-metadata', 'sentinel=keep-me'], { cwd: sandbox });
    const before = showBead(id);
    const r = runWriter('sess-7', [id, writeDraft(validDraft()), FIXTURE]);
    assert.strictEqual(r.code, 0, r.out);
    const after = showBead(id);
    assert.strictEqual(after.title, before.title);
    assert.strictEqual(after.status, before.status);
    assert.strictEqual(after.metadata.sentinel, 'keep-me');
  });
}

function main() {
  pureTests();
  setup();
  try {
    writerTests();
  } finally {
    teardown();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
