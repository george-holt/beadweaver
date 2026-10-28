'use strict';
// The explainer film's slides (bw-zdzd.3): slides.js plans one slide per **slide** direction in
// docs/demos/explainer/script.md, with its figures, quotes and labels taken from the script itself. Pure checks: no
// ffmpeg, no fonts (the render is npm run demo:explainer-slides, judged by a person).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { SCRIPT, slideDirections, planSlides, slideText, textArgs, frameArgs, loopCanvas, OUTPUT, CAPTION_TOP, textBottom } = require('./slides');

const script = () => fs.readFileSync(SCRIPT, 'utf8');
const bySection = (n) => planSlides(script()).filter((s) => s.section === n);
const byId = (id) => planSlides(script()).find((s) => s.id === id);

test('one slide per **slide** direction in the script, in the script\'s order', () => {
  // From section 0 on: the preamble names the mark while explaining it.
  const markers = script().slice(script().indexOf('## 0.')).match(/\*\*slide\*\*/g).length;
  const directions = slideDirections(script());
  assert.strictEqual(directions.length, markers);
  const plan = planSlides(script()).filter((s) => !s.variantOf);
  assert.strictEqual(plan.length, markers);
  assert.deepStrictEqual(plan.map((s) => s.section), directions.map((d) => d.section));
  assert.deepStrictEqual(plan.map((s) => s.section), [0, 1, 1, 1, 1, 1, 4, 6, 7]);
  assert.deepStrictEqual(plan.slice(1, 6).map((s) => s.id), ['failure-long-conversation', 'failure-many-windows', 'terminals-zoom', 'failure-dice-roll', 'failures-together'], 'the terminals follow the many windows (George, 2026-10-28)');
  assert.strictEqual(new Set(plan.map((s) => s.file)).size, plan.length, 'each slide has its own file');
});

test('a script with a slide direction slides.js does not plan is refused, not silently skipped', () => {
  const extra = script().replace('## 7. Close', '**Screen:** an extra slide. **slide**\n\n## 7. Close');
  assert.throws(() => planSlides(extra), /slide directions/);
});

test('section 0 is the title card alone; the terminals\' poster is a still of the shared terminal-chaos take, which it only reads', () => {
  const [title, ...rest] = bySection(0);
  assert.strictEqual(title.id, 'opening-title');
  assert.deepStrictEqual(rest, []);
  assert.ok(slideText(title).includes('Delegate more to AI without losing control of quality.'));
  const freeze = byId('terminals-zoom');
  assert.strictEqual(freeze.kind, 'frame');
  assert.match(freeze.from.replace(/\\/g, '/'), /docs\/demos\/bw-jfdv\/recording\.mp4$/);
});

test('the first failure slide: its figure and source exactly as the script gives them', () => {
  const slide = byId('failure-long-conversation');
  const text = slideText(slide);
  assert.ok(text.replace(/\n/g, ' ').includes('Worked 19% slower, but believed they were 20% faster.'), text);
  for (const x of slide.texts.filter((x) => x.size === 84)) assert.ok(x.text.length <= 36, `"${x.text}" fits the frame's width`);
  assert.ok(text.includes('METR randomized trial, 2025'), text);
});

test('the second failure slide: the ParallelPilot quotes the narration speaks, and their source', () => {
  const text = slideText(byId('failure-many-windows'));
  for (const quote of [
    'like a quarterback across three sessions',
    'couldn\'t even remember what I had told',
  ]) assert.ok(text.includes(quote), `missing ${quote} in ${text}`);
  assert.ok(!text.includes('pollute'), 'draft 1.2 cut the third quote, so the slide does too');
  assert.ok(text.includes('ParallelPilot, Microsoft Research and Columbia, 2026'), text);
  assert.ok(text.includes('told” the AI'), 'the script\'s run-on words after the second quote stay with it');
  assert.ok(!text.includes('awareness debt'), 'the narration after the last quote is not part of it');
});

test('the third failure slide: its figure and source exactly as the script gives them, beside George\'s not-quite Mona Lisa', () => {
  const slide = byId('failure-dice-roll');
  const text = slideText(slide);
  assert.ok(text.replace(/\n/g, ' ').includes('66%: almost right, but not quite.'), text);
  assert.ok(text.includes('Stack Overflow Developer Survey, 2025'), text);
  assert.match(slide.image.file.replace(/\\/g, '/'), /docs\/demos\/explainer\/footage\/not-quite-mona-lisa\.png$/);
  assert.ok(fs.existsSync(slide.image.file), 'the picture is in the repo');
  assert.ok(slide.image.y + slide.image.h <= CAPTION_TOP, 'the picture stays above the captions');
  const args = textArgs({ slide, textFiles: slide.texts.map((_, i) => `C:/tmp/${i}.txt`), fonts: { regular: 'r', bold: 'b', italic: 'i', semibold: 's' }, output: 'x.png' });
  assert.ok(args.includes(slide.image.file), 'drawn from the picture');
  assert.match(args[args.indexOf('-filter_complex') + 1], new RegExp(`scale=-2:${slide.image.h}\\[pic\\];\\[0:v\\]\\[pic\\]overlay=${slide.image.x}:${slide.image.y}`));
});

test('the reroll: the dice roll\'s slide again, the sideways Mona Lisa in the same place, with no direction of its own', () => {
  const plan = planSlides(script());
  const dice = byId('failure-dice-roll');
  const reroll = byId('failure-dice-roll-reroll');
  assert.strictEqual(reroll.variantOf, 'failure-dice-roll');
  const at = (id) => plan.findIndex((s) => s.id === id);
  assert.strictEqual(at('failure-dice-roll-reroll'), at('failure-dice-roll') + 1, 'right after the slide it varies');
  assert.strictEqual(slideText(reroll), slideText(dice), 'the same figure and source');
  assert.deepStrictEqual({ ...reroll.image, file: undefined }, { ...dice.image, file: undefined }, 'the same box');
  assert.match(reroll.image.file.replace(/\\/g, '/'), /footage\/not-quite-mona-lisa-sideways\.png$/);
  assert.ok(fs.existsSync(reroll.image.file));
  assert.notStrictEqual(reroll.file, dice.file);
});

test('the three failures together: each failure\'s name with its slide\'s line', () => {
  const text = slideText(byId('failures-together'));
  for (const line of ['The long conversation', 'The many windows', 'The dice roll', 'Worked 19% slower, but believed they were 20% faster.', '66%: almost right, but not quite.']) {
    assert.ok(text.includes(line), `missing ${line} in ${text}`);
  }
});

test('the PILOT slide names the five practices', () => {
  const text = slideText(bySection(4)[0]);
  for (const word of ['Planning', 'Isolating', 'Logging', 'Observing', 'Triaging']) assert.ok(text.includes(word), word);
});

test('no slide for section 5: draft 1.2 cut the guardrails-by-phase slide and George dropped its [review] slide (bw-zdzd.7)', () => {
  assert.deepStrictEqual(bySection(5), []);
});

test('the loop: plan, build, use it, add criteria; the tag under use it only when the script still has one', () => {
  const [slide] = bySection(6);
  const text = slideText(slide);
  for (const label of ['plan with criteria', 'build', 'use it', 'add criteria']) {
    assert.ok(text.includes(label), `missing ${label}`);
  }
  assert.ok(!text.includes('the part after merge'), 'draft 1.2 has no tag');
  const tagged = script().replace('narrowing to a point like a cone.', 'narrowing to a point like a cone. Under "use it", a small tag: "the part after merge: next".');
  assert.ok(slideText(planSlides(tagged).find((s) => s.section === 6)).includes('the part after merge: next'));
  const canvas = loopCanvas();
  assert.strictEqual(canvas.length, OUTPUT.width * OUTPUT.height * 3);
});

test('the title card: Beadweaver and the script\'s one line', () => {
  const text = slideText(bySection(7)[0]);
  assert.ok(text.includes('Beadweaver'));
  assert.ok(text.includes('Delegate more to AI without losing control of quality.'));
});

test('nothing on a slide reaches into the band where the film burns in its captions (bw-zdzd.7)', () => {
  for (const slide of planSlides(script())) {
    for (const x of slide.texts) assert.ok(textBottom(x) <= CAPTION_TOP, `${slide.id}: "${x.text}" reaches ${textBottom(x)}px, the captions start at ${CAPTION_TOP}px`);
    for (const b of slide.boxes) assert.ok(b.y + b.h <= CAPTION_TOP, `${slide.id}: a box reaches ${b.y + b.h}px`);
  }
  const loopBottom = (() => {
    const canvas = loopCanvas();
    const bg = canvas.subarray(0, 3);
    for (let y = OUTPUT.height - 1; y >= 0; y--) {
      for (let x = 0; x < OUTPUT.width; x++) {
        const o = (y * OUTPUT.width + x) * 3;
        if (canvas[o] !== bg[0] || canvas[o + 1] !== bg[1] || canvas[o + 2] !== bg[2]) return y;
      }
    }
    return 0;
  })();
  assert.ok(loopBottom < CAPTION_TOP, `the loop's spiral reaches ${loopBottom}px`);
  const freeze = byId('terminals-zoom');
  const vf = frameArgs({ slide: freeze, output: 'x.png' }).find((a) => a.startsWith('scale='));
  assert.ok(vf.startsWith(`scale=${OUTPUT.width}:${CAPTION_TOP}:force_original_aspect_ratio=decrease`), `the freeze is fitted above the captions: ${vf}`);
  assert.match(vf, /pad=1920:1080:\(ow-iw\)\/2:0:/, 'top-aligned, the band left empty');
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
