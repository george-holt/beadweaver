#!/usr/bin/env node
'use strict';

/*
 * A session with a user-facing bead is told to record it, one clip per [review] criterion, and what to leave when the
 * screen cannot be recorded (bw-czcn.8). Checks .claude/commands/bw-dispatch.md and kit/commands/bead.md.
 * Run: node kit/test/test-session-demo-record.js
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

/** The text of a command file's demo passage (a bullet or a section), whitespace collapsed. */
function passage(text, startRe, endRe) {
  const m = startRe.exec(text);
  assert.ok(m, `no passage starting ${startRe}`);
  const rest = text.slice(m.index + m[0].length);
  const e = endRe.exec(rest);
  return (m[0] + (e ? rest.slice(0, e.index) : rest)).replace(/\s+/g, ' ');
}

const SURFACES = {
  '.claude/commands/bw-dispatch.md': () => passage(read('.claude', 'commands', 'bw-dispatch.md'), /- \*\*Demo evidence for a `user-facing` bead/, /\n(- \*\*|## )/),
  'kit/commands/bead.md': () => passage(read('kit', 'commands', 'bead.md'), /## Demo evidence for a `user-facing` bead/, /\n## /),
};

for (const [name, get] of Object.entries(SURFACES)) {
  test(`${name}: record one clip per [review] criterion, in criterion order`, () => {
    const t = get();
    assert.match(t, /npm run demo:record -- \S+ <script>/);
    assert.match(t, /one clip per `\[review\]` criterion, in criterion order/);
  });

  test(`${name}: the review note says what to look for`, () => {
    assert.match(get(), /`review` [^.]*what the user should look for/);
  });

  test(`${name}: a screen that cannot be recorded gets screenshots and the reason in the handoff`, () => {
    assert.match(get(), /cannot be recorded[^]*screenshots[^]*reason in the handoff/);
  });
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
