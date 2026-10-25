'use strict';

// The Dale cut's planning chat (bw-vjtr): the stand-in shows the plan the way /plan-epic's Step 7 does -- the epic's
// Customer value, every child with its criteria, the blocks edge -- asks once, and creates nothing until `yes`.

const test = require('node:test');
const assert = require('node:assert');
const { PassThrough } = require('node:stream');
const chat = require('./plan-chat');
const { EPIC_ID } = require('./seed');

function run() {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = '';
  output.on('data', (d) => (printed += d));
  const created = [];
  const done = chat.main('C:/demo', { input, output, create: (dir) => created.push(dir) });
  return { input, created, done, printed: () => printed };
}

test('the plan shows the epic with its Customer value, each child with its criteria, and the one blocks edge', () => {
  const text = chat.planText();
  assert.match(text, /Customer value: people who run greet/);
  for (const n of [1, 2, 3]) assert.ok(text.includes(`${EPIC_ID}.${n}`), `child ${n} is listed`);
  assert.match(text, /\[review\] the README reads well/);
  assert.match(text, new RegExp(`${EPIC_ID}\\.2 blocked by ${EPIC_ID}\\.1`));
  assert.ok(text.trimEnd().endsWith(chat.QUESTION), 'one question, last, before anything is created');
});

test('nothing is created until the answer is yes; then the beads are created once and read back', async () => {
  const r = run();
  r.input.write('not yet\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(r.created, [], 'a non-yes answer creates nothing');
  assert.match(r.printed(), /Nothing created/);
  r.input.write('yes\n');
  r.input.end();
  await r.done;
  assert.deepStrictEqual(r.created, ['C:/demo']);
  assert.match(r.printed(), new RegExp(`Created ${EPIC_ID} \\(epic\\)`));
});
