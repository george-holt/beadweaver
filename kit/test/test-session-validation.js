#!/usr/bin/env node
'use strict';

/*
 * A session is told it can ask Beadweaver for a validation (bw-tfwx.14, epic bw-tfwx).
 * Checks the three places that say so -- .claude/commands/bw-dispatch.md, kit/commands/bead.md (copied to
 * .claude/commands/bead.md) and the "Asking for a validation in a session" section of docs/testing.md.
 * (The bead named kit/commands/bw-dispatch.md; the file lives at .claude/commands/bw-dispatch.md.)
 * Run: node kit/test/test-session-validation.js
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

/** The text of a passage (a bullet or a section), whitespace collapsed. */
function passage(text, startRe, endRe) {
  const m = startRe.exec(text);
  assert.ok(m, `no passage starting ${startRe}`);
  const rest = text.slice(m.index + m[0].length);
  const e = endRe.exec(rest);
  return (m[0] + (e ? rest.slice(0, e.index) : rest)).replace(/\s+/g, ' ');
}

const SURFACES = {
  '.claude/commands/bw-dispatch.md': () => passage(read('.claude', 'commands', 'bw-dispatch.md'), /- \*\*Asking for a validation/, /\n- \*\*/),
  'kit/commands/bead.md': () => passage(read('kit', 'commands', 'bead.md'), /## Asking for a validation in a session/, /\n## /),
  '.claude/commands/bead.md': () => passage(read('.claude', 'commands', 'bead.md'), /## Asking for a validation in a session/, /\n## /),
  'docs/testing.md': () => passage(read('docs', 'testing.md'), /### Asking for a validation in a session/, /\n\*\*|\n###? /),
};

for (const [name, get] of Object.entries(SURFACES)) {
  test(`${name}: says how to list and how to ask`, () => {
    const t = get();
    assert.match(t, /bw validate --list <bead>/);
    assert.match(t, /bw validate <bead> <validation>/);
  });

  test(`${name}: says to give a reason`, () => {
    const t = get();
    assert.match(t, /--reason "/);
    assert.match(t, /give a reason|with a reason|say why/i);
  });

  test(`${name}: says to pick the cheapest validation that addresses the risk`, () => {
    const t = get();
    assert.match(t, /cheapest/i);
    assert.match(t, /risk/i);
  });

  test(`${name}: says to cancel a run no longer needed`, () => {
    const t = get();
    assert.match(t, /cancel/i);
    assert.match(t, /no longer needs?\b|nobody needs|not needed/i);
  });
}

test('the kit copy of bead.md and the installed copy are the same text', () => {
  assert.strictEqual(read('kit', 'commands', 'bead.md'), read('.claude', 'commands', 'bead.md'));
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
