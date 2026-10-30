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

test('planStages cuts the plan into the epic, one stage per child, then the blocks edge and the question (bw-zdzd.9)', () => {
  const stages = chat.planStages();
  assert.strictEqual(stages.length, 5);
  assert.strictEqual(stages.join(''), chat.planText(), 'the stages together are the whole plan, unchanged');
  assert.match(stages[0], /Customer value: /);
  for (const n of [1, 2, 3]) assert.ok(stages[n].trimStart().startsWith(`${EPIC_ID}.${n} `), `stage ${n} is child ${n}`);
  assert.ok(stages[4].trimEnd().endsWith(chat.QUESTION));
});

test('with a stage file, the chat prints a stage only once the file names it, and the question still waits for yes (bw-zdzd.9)', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-plan-stages-'));
  const stageFile = path.join(dir, 'stage');
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = '';
  output.on('data', (d) => (printed += d));
  const tick = () => new Promise((resolve) => setTimeout(resolve, 120));
  try {
    const done = chat.main('C:/demo', { input, output, create: () => {}, stageFile });
    await tick();
    assert.strictEqual(printed, '', 'nothing until the first stage is named');
    fs.writeFileSync(stageFile, '1');
    await tick();
    assert.match(printed, /Customer value: /);
    assert.ok(!printed.includes(`${EPIC_ID}.1 `), 'the children wait for their stages');
    fs.writeFileSync(stageFile, '5');
    await tick();
    assert.ok(printed.includes(chat.QUESTION), 'naming the last stage prints everything up to it');
    input.end();
    await done;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
