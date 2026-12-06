#!/usr/bin/env node
'use strict';

/*
 * The session instructions let the agent choose which tests to run (bw-jxjg.1, replacing bw-cpfr's fixed scope).
 * Checks the three places that say so -- .claude/commands/bw-dispatch.md, kit/commands/bead.md and the
 * "Test scope in a session" section of docs/testing.md -- and the decision log entry.
 * (The bead named kit/commands/bw-dispatch.md; the file lives at .claude/commands/bw-dispatch.md.)
 * Run: node kit/test/test-session-test-scope.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

/** The text of a command file's test-scope passage (a bullet or a section), whitespace collapsed. */
function passage(text, startRe, endRe) {
  const m = startRe.exec(text);
  assert.ok(m, `no passage starting ${startRe}`);
  const rest = text.slice(m.index + m[0].length);
  const e = endRe.exec(rest);
  return (m[0] + (e ? rest.slice(0, e.index) : rest)).replace(/\s+/g, ' ');
}

const SURFACES = {
  '.claude/commands/bw-dispatch.md': () => passage(read('.claude', 'commands', 'bw-dispatch.md'), /- \*\*Test scope/, /\n- \*\*/),
  'kit/commands/bead.md': () => passage(read('kit', 'commands', 'bead.md'), /## Test scope in a session/, /\n## /),
  'docs/testing.md': () => passage(read('docs', 'testing.md'), /### Test scope in a session/, /\n\*\*Naming the tests|\n###? /),
};

for (const [name, get] of Object.entries(SURFACES)) {
  test(`${name}: the agent chooses which tests to run`, () => {
    const t = get();
    assert.match(t, /choose which tests/i);
    assert.match(t, /before (you )?hand(ing)? ?off|before the handoff/i);
  });

  test(`${name}: no longer requires the full unit and script suites or bans the heavy tiers`, () => {
    const t = get();
    assert.doesNotMatch(t, /`npm run test:scripts`\)? in full/);
    assert.doesNotMatch(t, /\bin full\b.*\bnpm test\b|\bnpm test\b.*\bin full\b/);
    assert.doesNotMatch(t, /\bNever run\b|\bDo not run\b/);
    assert.doesNotMatch(t, /only \*{0,2}narrowed/i);
  });

  test(`${name}: says what each category costs`, () => {
    const t = get();
    assert.match(t, /one test slot/i);
    assert.match(t, /integration[^.]*about 8 minutes/i);
    assert.match(t, /kit[^.]*about 11 minutes/i);
    assert.match(t, /unit[^.]*seconds/i);
  });

  test(`${name}: the merge gate runs Build and tests whatever the session ran`, () => {
    const t = get();
    assert.match(t, /Merge gate/);
    assert.match(t, /Build and tests/);
    assert.match(t, /whatever the session ran/i);
  });
}

test('docs/decisions.md records that sessions choose their own tests, replacing bw-cpfr', () => {
  const log = read('docs', 'decisions.md');
  const m = /\n## [^\n]*sessions? choose their own tests[^\n]*\(2026-12-05, bw-jxjg\.1\)\n([\s\S]*?)(?=\n## |$)/i.exec(log);
  assert.ok(m, 'no entry titled "... sessions choose their own tests (2026-12-05, bw-jxjg.1)"');
  assert.match(m[1], /bw-cpfr/);
  assert.match(m[1], /\*\*Rule\.\*\*/);
  assert.match(m[1], /\*\*Kind\.\*\* outside constraint/);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
