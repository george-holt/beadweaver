'use strict';
// The explainer film's slides (bw-zdzd.3): slides.js plans one slide per **slide** direction in
// docs/demos/explainer/script.md, with its figures, quotes and labels taken from the script itself. Pure checks: no
// ffmpeg, no fonts (the render is npm run demo:explainer-slides, judged by a person).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { SCRIPT, slideDirections, planSlides, slideText, textArgs, loopCanvas, OUTPUT } = require('./slides');

const script = () => fs.readFileSync(SCRIPT, 'utf8');
const bySection = (n) => planSlides(script()).filter((s) => s.section === n);

test('one slide per **slide** direction in the script, in the script\'s order', () => {
  // From section 0 on: the preamble names the mark while explaining it.
  const markers = script().slice(script().indexOf('## 0.')).match(/\*\*slide\*\*/g).length;
  const directions = slideDirections(script());
  assert.strictEqual(directions.length, markers);
  const plan = planSlides(script());
  assert.strictEqual(plan.length, markers);
  assert.deepStrictEqual(plan.map((s) => s.section), directions.map((d) => d.section));
  assert.deepStrictEqual(plan.map((s) => s.section), [0, 1, 1, 1, 1, 4, 5, 6, 7]);
  assert.strictEqual(new Set(plan.map((s) => s.file)).size, plan.length, 'each slide has its own file');
});

test('a script with a slide direction slides.js does not plan is refused, not silently skipped', () => {
  const extra = script().replace('## 7. Close', '**Screen:** an extra slide. **slide**\n\n## 7. Close');
  assert.throws(() => planSlides(extra), /slide directions/);
});

test('section 0 freezes on the shared terminal-chaos take, which it only reads', () => {
  const [freeze] = bySection(0);
  assert.strictEqual(freeze.kind, 'frame');
  assert.match(freeze.from.replace(/\\/g, '/'), /docs\/demos\/bw-jfdv\/recording\.mp4$/);
});

test('the first failure slide: its figure and source exactly as the script gives them', () => {
  const text = slideText(bySection(1)[0]);
  assert.ok(text.includes('19% slower. Believed 20% faster.'), text);
  assert.ok(text.includes('METR randomized trial, 2025'), text);
});

test('the second failure slide: the three ParallelPilot quotes and their source', () => {
  const text = slideText(bySection(1)[1]);
  for (const quote of [
    'like a quarterback across three sessions',
    'couldn\'t even remember what I had told',
    'pollute each other\'s context and make conflicting changes.',
  ]) assert.ok(text.includes(quote), `missing ${quote} in ${text}`);
  assert.ok(text.includes('ParallelPilot, Microsoft Research and Columbia, 2026'), text);
  assert.ok(text.includes('told” the AI'), 'the script\'s run-on words after the second quote stay with it');
  assert.ok(!text.includes('awareness debt'), 'the narration after the last quote is not part of it');
});

test('the third failure slide: its figure and source exactly as the script gives them', () => {
  const text = slideText(bySection(1)[2]);
  assert.ok(text.includes('66%: almost right, but not quite.'), text);
  assert.ok(text.includes('Stack Overflow Developer Survey, 2025'), text);
});

test('the three failures together: each failure\'s name with its slide\'s line', () => {
  const text = slideText(bySection(1)[3]);
  for (const line of ['The long conversation', 'The many windows', 'The dice roll', '19% slower. Believed 20% faster.', '66%: almost right, but not quite.']) {
    assert.ok(text.includes(line), `missing ${line} in ${text}`);
  }
});

test('the PILOT slide names the five practices', () => {
  const text = slideText(bySection(4)[0]);
  for (const word of ['Planning', 'Isolating', 'Logging', 'Observing', 'Triaging']) assert.ok(text.includes(word), word);
});

test('guardrails by phase: five columns of two or three entries, and Use & learn in outline as growing', () => {
  const [slide] = bySection(5);
  assert.deepStrictEqual(slide.columns.map((c) => c.phase), ['Intent', 'Build', 'Verify', 'Decide', 'Deploy', 'Use & learn']);
  for (const c of slide.columns.slice(0, 5)) {
    assert.ok(c.entries.length >= 2 && c.entries.length <= 3, `${c.phase}: ${c.entries.length} entries`);
    assert.ok(!c.outline, `${c.phase} is drawn solid`);
  }
  const last = slide.columns[5];
  assert.ok(last.outline);
  assert.deepStrictEqual(last.entries, ['growing']);
  assert.match(slideText(slide), /growing/);
});

test('the loop: plan, build, use it, add criteria, and the tag under use it', () => {
  const [slide] = bySection(6);
  const text = slideText(slide);
  for (const label of ['plan with criteria', 'build', 'use it', 'add criteria', 'the part after merge: next']) {
    assert.ok(text.includes(label), `missing ${label}`);
  }
  const canvas = loopCanvas();
  assert.strictEqual(canvas.length, OUTPUT.width * OUTPUT.height * 3);
});

test('the title card: Beadweaver and the script\'s one line', () => {
  const text = slideText(bySection(7)[0]);
  assert.ok(text.includes('Beadweaver'));
  assert.ok(text.includes('Delegate more to AI without losing control of quality.'));
});

test('text is drawn as Dale\'s slides draw it: drawtext from a text file per line, with % left unexpanded', () => {
  const slide = bySection(1)[0];
  const files = slide.texts.map((_, i) => path.join('C:/tmp', `${i}.txt`));
  const args = textArgs({ slide, textFiles: files, fonts: { regular: 'C:/f/r.ttf', bold: 'C:/f/b.ttf', italic: 'C:/f/i.ttf', semibold: 'C:/f/s.ttf' }, output: 'C:/out/x.png' });
  const vf = args[args.indexOf('-vf') + 1];
  assert.strictEqual((vf.match(/drawtext=/g) || []).length, slide.texts.length);
  assert.strictEqual((vf.match(/expansion=none/g) || []).length, slide.texts.length);
  assert.ok(vf.includes("textfile='C\\:/tmp/0.txt'"), vf);
  assert.ok(args.includes(`color=c=0x15171b:s=${OUTPUT.width}x${OUTPUT.height}`));
});
