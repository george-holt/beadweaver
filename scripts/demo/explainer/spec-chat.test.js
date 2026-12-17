'use strict';

// The explainer film's scripted session (bw-yhez AC2): it sits at an empty prompt, plays the stage the take names (one
// click's worth at a time), writes docs/spec.md, plans from the spec as the user left it, and creates the epic only on `yes`.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const chat = require('./spec-chat');
const spec = require('./spec');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace');

const { screenOf } = require('../screen');

const { STAGE } = chat;
/** What a viewer sees: the bytes played through a screen, since the session redraws its box and dialog in place. */
const plain = (s) => screenOf(s).join('\n');

/** A session in a scratch folder: `{ dir, say(stage), seen(text), answer(line), created, screen(), stop() }`. */
function session() {
  const dir = tempWorkspace('bw-spec-chat-test-');
  const stageFile = path.join(dir, 'stage');
  const input = new PassThrough();
  const output = new PassThrough();
  let out = '';
  output.on('data', (d) => (out += d.toString()));
  const created = [];
  const done = chat.run(dir, { input, output, stageFile, typeMs: 0, pauseMs: 0, create: (d) => created.push(d) });
  const until = async (pred) => {
    for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(pred(), `timed out; the screen reads:\n${plain(out)}`);
  };
  return {
    dir,
    created,
    screen: () => plain(out),
    say: (n) => fs.writeFileSync(stageFile, String(n)),
    until,
    seen: (text) => until(() => plain(out).includes(text)),
    answer: (line) => input.write(`${line}\n`),
    async stop() {
      input.end();
      await done;
      removeTempWorkspace(dir);
    },
  };
}

test('it opens at an empty prompt and prints nothing else until a stage is named', async () => {
  const s = session();
  try {
    await s.seen('❯');
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(!s.screen().includes('I need to build'), 'the request is typed on stage 1, not before');
  } finally {
    await s.stop();
  }
});

test('the request is typed wrapped at a word, each line inside the film\'s frame, the rest indented under the prompt', async () => {
  const s = session();
  try {
    await s.seen('❯');
    s.say(STAGE.request);
    await s.seen('Pondering');
    const screen = s.screen();
    const from = screen.indexOf('❯ I need');
    assert.ok(from >= 0, `the request echoed after the prompt:\n${screen}`);
    const lines = screen.slice(from, screen.indexOf('\n\n', from)).split('\n');
    assert.ok(lines.length >= 3, `wrapped onto several lines:\n${lines.join('\n')}`);
    for (const l of lines) assert.ok(l.length <= chat.REQUEST_WIDTH, `"${l}" is ${l.length} wide, past ${chat.REQUEST_WIDTH}`);
    for (const l of lines.slice(1)) assert.match(l, /^ {2}\S/, 'indented under the prompt');
    assert.strictEqual(lines.map((l) => l.replace(/^❯ /, '').trim()).join(' '), spec.REQUEST, 'the whole request, word for word');
  } finally {
    await s.stop();
  }
});

test('the stages are one click each: the request; ask, answer, ask, tick, tick, tick; the spec; the plan', () => {
  assert.deepStrictEqual(Object.values(chat.STAGE), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.strictEqual(chat.LAST_STAGE, 10);
});

test('stage 1 types the request in full; each question is asked, then its answers ticked one at a time; stage 7 writes docs/spec.md (AC2)', async () => {
  const s = session();
  try {
    s.say(STAGE.request);
    await s.seen('Pondering');
    assert.ok(s.screen().replace(/\s+/g, ' ').includes(spec.REQUEST), 'the whole request on screen (wrapped)');

    s.say(STAGE.askPlatform);
    await s.seen('Command line or web page?');
    assert.match(s.screen(), /❯ 1\. Command line/, 'the real dialog: a numbered option under the cursor');
    assert.match(s.screen(), /2\. Web page/);
    assert.match(s.screen(), /3\. Type something else/);
    assert.match(s.screen(), /enter to select/, "the dialog's own footer");
    assert.doesNotMatch(s.screen(), /Platform ✔/, 'nothing answered yet');
    s.say(STAGE.answerPlatform);
    await s.seen('Platform ✔');

    s.say(STAGE.askFeatures);
    await s.seen('Which features beyond hello world?');
    assert.doesNotMatch(s.screen(), /\[✔\]/, 'nothing ticked yet');
    assert.match(s.screen(), /space to toggle/);
    s.say(STAGE.answerGreet);
    await s.seen('[✔] Greet by name');
    assert.doesNotMatch(s.screen(), /\[✔\] Choose a language/, 'one tick at a time');
    s.say(STAGE.answerLanguage);
    await s.seen('[✔] Choose a language');
    assert.doesNotMatch(s.screen(), /\[✔\] Say goodbye/, 'one tick at a time');
    s.say(STAGE.answerGoodbye);
    await s.seen("Answered Claude's questions:");
    assert.match(s.screen(), /Which features beyond hello world\? → Greet by name, Choose a language, Say goodbye/);
    assert.ok(!s.screen().includes('Remember returning visitors →') && !/\[✔\] Remember/.test(s.screen()), 'never ticked');

    assert.ok(!fs.existsSync(path.join(s.dir, 'docs', 'spec.md')), 'no spec yet');
    s.say(STAGE.writeSpec);
    await s.seen('Wrote');
    assert.strictEqual(fs.readFileSync(path.join(s.dir, 'docs', 'spec.md'), 'utf8'), spec.SPEC);
  } finally {
    await s.stop();
  }
});

test('the command is typed at the prompt and the plan waits for the next stage, so the take can hold on the command (bw-zpxm)', async () => {
  const s = session();
  try {
    s.say(STAGE.writeSpec);
    await s.seen('Wrote');
    s.say(STAGE.command);
    await s.seen(chat.PLAN_COMMAND);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!s.screen().includes('● Plan'), 'nothing printed until the plan stage');
    assert.match(s.screen(), new RegExp(`❯ ${chat.PLAN_COMMAND}\\n`), 'the command sits in the input box');
  } finally {
    await s.stop();
  }
});

test("the plan is planned from the spec as it is: without the user's line it refuses; with it, eight pieces and one question; only the first yes creates (AC2)", async () => {
  const s = session();
  try {
    s.say(STAGE.writeSpec);
    await s.seen('Wrote');
    s.say(STAGE.plan);
    await s.seen('no README line yet');
    s.answer('yes');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(s.created, [], 'nothing planned, nothing created');
  } finally {
    await s.stop();
  }
  const t = session();
  try {
    t.say(STAGE.writeSpec);
    await t.seen('Wrote');
    fs.writeFileSync(path.join(t.dir, 'docs', 'spec.md'), spec.specWithReadmeLine());
    t.say(STAGE.plan);
    await t.seen('(yes / no)');
    const screen = t.screen();
    assert.ok(screen.includes(chat.PLAN_COMMAND), 'the command typed');
    assert.ok(screen.includes('8. README shows every command'));
    assert.ok(screen.includes('Blocks: 1 → 4; 1 → 5; 2 → 5; 3 → 6; 4 → 6; 5 → 6; 6 → 7; 7 → 8'));
    assert.deepStrictEqual(t.created, [], 'asked, not yet answered: nothing created');
    t.answer('maybe');
    await t.seen('Nothing created.');
    assert.deepStrictEqual(t.created, []);
    t.answer('yes');
    await t.until(() => t.created.length === 1);
    await t.seen(`Created ${spec.EPIC_ID} (epic) and ${spec.CHILDREN.map((c) => c.id).join(', ')}`);
    t.answer('yes');
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(t.created.length, 1, 'only the first yes creates');
  } finally {
    await t.stop();
  }
});
