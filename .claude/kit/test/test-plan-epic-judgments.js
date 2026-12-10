#!/usr/bin/env node
'use strict';

/*
 * bw-hkvs: /plan-epic asks the three judgments (value, flywheel, size) after the children are planned, the agent
 * proposes size (the user accepts or changes it), never fills in value or flywheel, and the conventions page says so.
 * Tests the command's text. Run: node kit/test/test-plan-epic-judgments.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const cmd = read('kit', 'commands', 'plan-epic.md');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

/** The text of one "## " section, from its heading to the next "## " heading. */
function section(text, headingStart) {
  const start = text.indexOf(`\n## ${headingStart}`);
  assert.ok(start >= 0, `section "${headingStart}" not found`);
  const rest = text.slice(start + 1);
  const next = rest.indexOf('\n## ', 3);
  return next < 0 ? rest : rest.slice(0, next);
}

const flat = (t) => t.replace(/\s+/g, ' ');
const step1 = flat(section(cmd, 'Step 1'));
const step7 = flat(section(cmd, 'Step 7'));

test('Step 1 asks no judgment questions', () => {
  assert.ok(!/rank_value|rank_flywheel|rank_size/.test(step1), 'Step 1 still names a judgment key');
  assert.ok(!/\*\*Value\*\*|\*\*Flywheel\*\*|\*\*Size\*\*/.test(step1), 'Step 1 still asks value/flywheel/size');
});

test('Step 7 proposes a size from 1 to 5 with a one-line reason; the user accepts or changes it', () => {
  assert.match(step7, /you propose it/i);
  assert.match(step7, /summed|sum of/i);
  assert.match(step7, /one-line reason|one line/i);
  assert.match(step7, /accept/i);
  assert.match(step7, /change|override/i);
});

test('Step 7 asks value and flywheel of the user and never fills them in', () => {
  assert.match(step7, /never fill in (value|a value)/i);
  assert.match(step7, /rank_value/);
  assert.match(step7, /rank_flywheel/);
});

test('Step 7 shows the three judgments next to the children', () => {
  assert.match(step7, /next to the children/i);
  assert.match(step7, /run the epic now or wait/i);
});

test('Step 7 says what size is stored when accepted, changed, unknown and when nobody is asked', () => {
  assert.match(step7, /accepts\W+the proposal, write it as `rank_size`/i);
  assert.match(step7, /changes\W+it, write their number as `rank_size`/i);
  assert.match(step7, /does not know\W+leave `rank_size` unset/i);
  assert.match(step7, /human-after\W+and\W+automatic\W+nobody is asked, so write no judgment/i);
});

test('conventions page says the agent proposes size and the user can change it', () => {
  const conv = read('docs', 'design', 'conventions.md');
  const start = conv.indexOf('## Judgment keys');
  assert.ok(start >= 0);
  const sec = flat(conv.slice(start, conv.indexOf('\n## Handoff metadata', start)));
  assert.match(sec, /agent proposes (the )?size/i);
  assert.match(sec, /user (can|may) (change|override)/i);
});

test('installed command matches the kit copy', () => {
  assert.strictEqual(read('.claude', 'commands', 'plan-epic.md'), cmd);
});

process.exit(failed ? 1 : 0);
