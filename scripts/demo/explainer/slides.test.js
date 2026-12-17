'use strict';
// The explainer film's slides (bw-zdzd.3): slides.js plans one slide per **slide** direction in
// docs/demos/explainer/script.md, with its figures, quotes and labels taken from the script itself. Pure checks: no
// ffmpeg, no fonts (the render is npm run demo:explainer-slides, judged by a person).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { MERGE_GATE, MARKER_DOTS, MARKER, SCRIPT, slideDirections, planSlides, slideText, textArgs, stripArgs, frameArgs, captionArgs, svgPage, htmlArgs, GATES_SVG, OUTPUT, CAPTION_TOP, STRIP_HEIGHT, textBottom } = require('./slides');
const { THEME } = require('./frame');

const script = () => fs.readFileSync(SCRIPT, 'utf8');
const bySection = (n) => planSlides(script()).filter((s) => s.section === n);
const byId = (id) => planSlides(script()).find((s) => s.id === id);

test('one slide per **slide** direction in the script, in the script\'s order', () => {
  // From section 0 on: the preamble names the mark while explaining it.
  const markers = script().slice(script().indexOf('## 0.')).match(/\*\*slide\*\*/g).length;
  const directions = slideDirections(script());
  assert.strictEqual(directions.length, markers);
  const plan = planSlides(script()).filter((s) => !s.variantOf && s.kind !== 'strip');
  assert.strictEqual(plan.length, markers);
  assert.deepStrictEqual(plan.map((s) => s.section), directions.map((d) => d.section));
  assert.deepStrictEqual(plan.map((s) => s.section), [0, 1, 1, 1, 1, 2, 5, 9]);
  assert.deepStrictEqual(plan.map((s) => s.id), ['opening-title', 'failure-long-conversation', 'terminals-zoom', 'failure-many-windows', 'failure-dice-roll', 'five-things', 'gates-flow', 'title-card']);
  assert.strictEqual(new Set(plan.map((s) => s.file)).size, plan.length, 'each slide has its own file');
});

test('a script with a slide direction slides.js does not plan is refused, not silently skipped', () => {
  const extra = script().replace('## 9. Close', '**Screen:** an extra slide. **slide**\n\n## 9. Close');
  assert.throws(() => planSlides(extra), /slide directions/);
});

test('section 0 is the title card alone; the terminals\' poster is a still of the shared terminal-chaos take, which it only reads', () => {
  const [title, ...rest] = bySection(0);
  assert.strictEqual(title.id, 'opening-title');
  assert.deepStrictEqual(rest, []);
  assert.ok(slideText(title).includes('Delegate more to AI without losing control of quality.'));
  const freeze = byId('terminals-zoom');
  assert.strictEqual(freeze.kind, 'frame');
  assert.match(freeze.from.replace(/\\/g, '/'), /\.beads\/bw-media\/bw-jfdv\/recording\.mp4$/);
});

const FONTS = { regular: 'r', bold: 'b', italic: 'i', semibold: 's' };
const transparent = (c) => {
  assert.strictEqual(c.kind, 'caption', `${c.id} is laid over the picture`);
  const vf = captionArgs({ slide: c, textFiles: c.texts.map((_, i) => `C:/tmp/${i}.txt`), fonts: FONTS, output: 'x.png' }).join(' ');
  assert.match(vf, /color=c=black@0(\.0)?:s=1920x1080/, 'drawn on a transparent frame');
  assert.match(vf, /format=rgba/, 'and kept transparent');
  assert.doesNotMatch(vf, /drawbox/, 'no band: the text sits on the picture\'s own dark space');
};

test('the long conversation\'s slide takes over the whole screen: a blank panel on the theme, the figures centred on it as they are spoken (bw-zdrm)', () => {
  const panel = byId('failure-long-conversation');
  assert.strictEqual(panel.kind, 'text', 'a slide of its own, not a caption over the console');
  assert.deepStrictEqual(panel.texts, [], 'blank until the first figure is spoken');
  assert.strictEqual(panel.boxes.length, 1);
  assert.strictEqual(panel.boxes[0].color, THEME.panel, 'the lighter surface of the other sparse slides, in the theme');
  const captions = planSlides(script()).filter((s) => s.variantOf === 'failure-long-conversation');
  assert.deepStrictEqual(captions.flatMap((s) => s.texts.map((x) => x.text)), ['19% slower', 'METR randomized trial, 2025', 'believed 20% faster']);
  for (const x of captions.flatMap((s) => s.texts)) assert.strictEqual(x.x, '(w-text_w)/2', `"${x.text}" centred across the whole screen`);
});

test('the long conversation\'s figures fade in one at a time as spoken, the source with the first', () => {
  const captions = planSlides(script()).filter((s) => s.variantOf === 'failure-long-conversation');
  assert.deepStrictEqual(captions.map((s) => s.id), ['figure-slower', 'figure-faster']);
  assert.deepStrictEqual(captions.map((s) => s.texts.map((x) => x.text)), [['19% slower', 'METR randomized trial, 2025'], ['believed 20% faster']]);
  assert.deepStrictEqual(captions.map((s) => s.on), ['nineteen percent', 'twenty percent'], 'each lands on its spoken figure');
  captions.forEach(transparent);
  // One below the other, inside the panel and above the captions' band, the source last.
  const ys = captions.flatMap((s) => s.texts).map((x) => Number(x.y));
  assert.ok(ys[0] < ys[2] && ys[2] < ys[1], `the figures, then the source: ${ys}`);
  for (const x of captions.flatMap((s) => s.texts)) assert.ok(textBottom(x) <= CAPTION_TOP, `"${x.text}" reaches ${textBottom(x)}px`);
});

test('the second failure: a blank slide, each ParallelPilot quote fading in on its words, the source with the first', () => {
  const blank = byId('failure-many-windows');
  assert.strictEqual(blank.kind, 'text');
  assert.deepStrictEqual(blank.texts, [], 'blank until the first quote is spoken');
  const quotes = planSlides(script()).filter((s) => s.variantOf === 'failure-many-windows');
  assert.deepStrictEqual(quotes.map((s) => s.id), ['failure-many-windows-1', 'failure-many-windows-2']);
  quotes.forEach(transparent);
  const [first, second] = quotes.map(slideText);
  assert.ok(first.includes('like a quarterback across three sessions') && first.includes('ParallelPilot, Microsoft Research and Columbia, 2026'), first);
  assert.ok(!first.includes('couldn\'t even remember'));
  assert.ok(second.includes('couldn\'t even remember what I had told') && second.includes('told” the AI'), second);
  assert.ok(!second.includes('ParallelPilot') && !second.includes('pollute') && !second.includes('awareness debt'), second);
  assert.deepStrictEqual(quotes.map((s) => s.on), ['like a quarterback', "couldn't even remember"], 'each lands on its spoken quote');
});

test('slides.json records a picture slide\'s picture and its box, repo-relative, so the film can push in on it', () => {
  const { manifestOf } = require('./slides');
  const shown = manifestOf(planSlides(script()));
  for (const id of ['failure-dice-roll', 'failure-dice-roll-reroll']) {
    const s = shown.find((x) => x.id === id);
    assert.match(s.image.file, /^docs\/demos\/explainer\/footage\/not-quite-mona-lisa(-sideways)?\.png$/, JSON.stringify(s.image));
    assert.deepStrictEqual([s.image.x, s.image.y], [200, 40]);
    assert.ok(s.image.h > 0);
  }
  assert.ok(!('image' in shown.find((x) => x.id === 'five-things')), 'a slide without a picture has none');
  const text = shown.find((x) => x.id === 'failure-dice-roll-text');
  assert.ok(text && text.kind === 'caption' && !('image' in text), 'the dice roll\'s figure and source alone, transparent, to fade out over the push');
  assert.strictEqual(text.text, shown.find((x) => x.id === 'failure-dice-roll').text);
});

test('the close: a blank slide before the title card fades in', () => {
  const blank = byId('title-blank');
  assert.strictEqual(blank.variantOf, 'title-card');
  assert.deepStrictEqual(blank.texts, []);
});

test('the close answers the failures: their names on their phrases, the answering words beside them (bw-jptz)', () => {
  const caps = planSlides(script()).filter((s) => s.variantOf === 'title-card' && s.id !== 'title-blank');
  // bw-zdrm: all five words appear at once, on the first phrase; Steering does not wait for "keeping you in control".
  assert.deepStrictEqual(caps.map((s) => s.id), ['close-failure-1', 'close-failure-2', 'close-failure-3', 'close-answers']);
  assert.deepStrictEqual(caps.map((s) => s.on), ['fast to start', 'slow to finish', 'hard to improve', 'keeping your agents focused']);
  caps.forEach(transparent);
  const [f1, f2, f3, habits] = caps.map((s) => s.texts);
  assert.deepStrictEqual([f1, f2, f3].map((x) => x.map((y) => y.text)), [['The long conversation'], ['Too many chat windows'], ['The dice roll']]);
  assert.deepStrictEqual(habits.map((x) => x.text), ['Intent', 'State', 'Boundaries', 'Awareness', 'Steering'], 'all five in one caption');
  // Beside: the five habits at one pitch, each failure beside the habit (or middle habit) it answers.
  const mid = (x) => Number(x.y) + 38;
  assert.deepStrictEqual(habits.map((x) => x.text), FIVE, 'all five habits, in order');
  const habitGaps = habits.slice(1).map((x, i) => mid(x) - mid(habits[i]));
  assert.ok(habitGaps.every((g) => g === habitGaps[0] && g > 0), `equal gaps between the habit rows: ${habitGaps}`);
  const failureGaps = [mid(f2[0]) - mid(f1[0]), mid(f3[0]) - mid(f2[0])];
  assert.ok(failureGaps[0] === failureGaps[1] && failureGaps[0] > 0, `equal gaps between the failure rows: ${failureGaps}`);
  assert.strictEqual(mid(habits[0]), mid(f1[0]), 'Intent beside the long conversation');
  assert.strictEqual(mid(habits[2]), mid(f2[0]), 'State, Boundaries and Awareness around the chat windows');
  assert.strictEqual(mid(habits[4]), mid(f3[0]), 'Steering beside the dice roll');
  assert.ok(mid(f1[0]) < mid(f2[0]) && mid(f2[0]) < mid(f3[0]), 'the failures in the film\'s order, top down');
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

const FIVE = ['Intent', 'State', 'Boundaries', 'Awareness', 'Steering'];

test('the three failures together: each failure\'s name with its slide\'s line, shown as section 2 opens', () => {
  const together = byId('failures-together');
  assert.strictEqual(together.variantOf, 'five-things', 'no direction of its own: it opens the five things');
  const text = slideText(together);
  for (const line of ['The long conversation', 'Too many chat windows', 'The dice roll', 'Worked 19% slower, but believed they were 20% faster.', '66%: almost right, but not quite.']) {
    assert.ok(text.includes(line), `missing ${line} in ${text}`);
  }
});

test('the second failure\'s name is read from script.md (the zoom-out\'s opening words), not hardcoded', () => {
  const renamed = script().replace('The second is too many chat windows.', 'The second is a wall of chat windows.');
  const text = slideText(planSlides(renamed).find((s) => s.id === 'failures-together'));
  assert.ok(text.includes('A wall of chat windows'), text);
  assert.ok(!text.includes('Too many chat windows'));
});

test('the five things build a word at a time, in the order the narration names them; no acronym', () => {
  assert.deepStrictEqual(byId('five-things').words, FIVE);
  // The question the five answer is on screen over the stage, ahead of the words (bw-zdrm).
  const QUESTION = "What should the IDE do, so that you don't have to?";
  assert.strictEqual(slideText(byId('five-things')), [QUESTION, ...FIVE].join('\n'));
  for (const lit of [1, 2, 3, 4]) {
    const v = byId(`five-${lit}`);
    assert.strictEqual(v.variantOf, 'five-things');
    assert.strictEqual(slideText(v), [QUESTION, ...FIVE.slice(0, lit)].join('\n'), `five-${lit}`);
  }
  assert.strictEqual(slideText(byId('five-0')), QUESTION, 'on the empty stage too, from the moment the failures give way to it');
  const plan = planSlides(script());
  assert.ok(!plan.some((s) => /basis|loop/.test(s.id)), `no BASIS or loop slide: ${plan.map((s) => s.id).join(', ')}`);
  assert.ok(!plan.some((s) => s.texts.some((x) => x.text === 'BASIS' || x.text.length === 1)), 'no acronym and no lone letters');
  const missing = script().replace(' Boundaries, (beat 0.3) Awareness,', ' Awareness,');
  assert.throws(() => planSlides(missing), /five things/);
});

test('the gates flow diagram: the committed svg fitted above the captions, and a variant with the Merge gate lit', () => {
  const slide = byId('gates-flow');
  assert.strictEqual(slide.section, 5);
  assert.strictEqual(slide.kind, 'svg');
  assert.strictEqual(slide.from, GATES_SVG);
  assert.ok(fs.existsSync(GATES_SVG), 'the svg is in the repo');
  const merge = byId('gates-flow-merge');
  assert.strictEqual(merge.variantOf, 'gates-flow');
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  // Nothing here is released or operated: the bands after Review are Merge and Post-merge (the user, 2026-11-21).
  const bands = [...svg.matchAll(/class="bandtx"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepStrictEqual(bands, ['PLAN', 'BUILD', 'TEST', 'REVIEW', 'MERGE', 'POST-MERGE', 'DONE']);
  assert.match(svg, /viewBox="0 0 900 340"/);
  const page = svgPage(svg);
  assert.match(page, /width="1920" height="1080"/, 'drawn at the film\'s size');
  assert.match(page, new RegExp(`fill="#${THEME.background.slice(2)}"`), 'on the slides\' background (Dark Modern\'s editor background)');
  const fitted = /<svg x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" viewBox="0 0 900 340"/.exec(page);
  assert.ok(fitted, page.slice(0, 400));
  assert.ok(Number(fitted[2]) + Number(fitted[4]) <= CAPTION_TOP, 'the diagram stays above the captions');
  assert.doesNotMatch(page, /data-lit="merge"/, 'nothing lit on the plain diagram');
  assert.match(svgPage(svg, { lit: 'merge' }), /<circle data-lit="merge" cx="590" cy="110"/, 'the variant rings the Merge gate');
  const args = htmlArgs({ slide: { from: 'C:/tmp/gates.svg' }, output: 'C:/out/x.png', profile: 'C:/tmp/profile' });
  assert.ok(args.includes('--window-size=1920,1080') && args.at(-1) === 'file:///C:/tmp/gates.svg', args.join(' '));
  assert.ok(args.includes('--user-data-dir=C:/tmp/profile'), 'its own profile, so an open browser does not take the request over');
});

/** The svg's visible text, as [text, x] pairs, and its dots as [cx, cy] pairs. */
const labelsOf = (svg) => [...svg.matchAll(/<text class="(?:name|desc|bandtx|ref[^"]*)"([^>]*)>([^<]+)</g)].map((m) => ({ text: m[2], x: Number(/x="([\d.]+)"/.exec(m[1])[1]) }));
const dotsOf = (svg) => [...svg.matchAll(/<circle class="(user|auto|commit)" cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => ({ kind: m[1], cx: Number(m[2]), cy: Number(m[3]) }));
const nameAt = (svg, x) => [...svg.matchAll(/<text class="name" x="([\d.]+)"[^>]*>([^<]+)</g)].filter((m) => Number(m[1]) === x).map((m) => m[2]);

test('the gates diagram says what the product does (bw-urga): gate names and descriptions, no claims it does not make', () => {
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  const text = labelsOf(svg).map((l) => l.text);
  for (const want of ['bead ready, room to run', 'Handoff check', 'build and tests rerun', 'Merge queue', 'squashes onto target', 'checks run on target', 'target branch', 'Merge gate', 'user chooses', 'user approves', 'agent commits', 'bead closes']) {
    assert.ok(text.includes(want), `"${want}" is on the diagram: ${text.join(' | ')}`);
  }
  // The Handoff check sits on the bead branch between Session and Verify.
  const x = (name) => labelsOf(svg).find((l) => l.text === name).x;
  assert.ok(x('Session') < x('Handoff check') && x('Handoff check') < x('Verify'), 'Handoff check between Session and Verify');
  assert.strictEqual(dotsOf(svg).find((d) => d.cx === x('Handoff check')).cy, 110, 'on the branch line');
  // The branch does not rejoin main: its path ends at the merge queue; the merge queue squashes one commit onto main.
  const branch = /<path class="branch" d="([^"]+)"/.exec(svg)[1];
  assert.doesNotMatch(branch, /V220$/, 'the branch path does not come back down to main');
  const mergeQueueX = x('Merge queue');
  assert.strictEqual(dotsOf(svg).filter((d) => d.kind === 'commit' && d.cy === 220).length, 1, 'main gains one squashed commit');
  assert.ok(dotsOf(svg).some((d) => d.kind === 'auto' && d.cx === mergeQueueX && d.cy === 220), 'the merge queue is a check on main');
  // The Merge gate keeps its lock: the film's project locks it (sections457.js).
  assert.match(svg, /<path class="lockarc"/);
  assert.match(svg, /<g transform="translate\(584 103\)">/, 'the lock sits on the Merge gate dot (590,110)');
  // Title and desc say the same as the drawing.
  const prose = `${/<title[^>]*>([^<]+)/.exec(svg)[1]} ${/<desc[^>]*>([^<]+)/.exec(svg)[1]}`;
  assert.match(prose, /squash/);
  assert.match(prose, /Handoff check/);
  assert.match(prose, /ready and there is room to run/);
  for (const banned of [/rejoin/i, /branch is made/i, /main watched/i, /RELEASE/, /OPERATE/, /VALIDATE/]) {
    assert.doesNotMatch(svg.replace(/<style>[\s\S]*?<\/style>/, ''), banned, `nothing says ${banned}`);
  }
});

test('everything that reads the diagram\'s coordinates still points at the right dots (bw-urga)', () => {
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  const dots = dotsOf(svg);
  const onDot = (c) => dots.some((d) => d.cx === c.cx && d.cy === c.cy);
  assert.ok(onDot(MERGE_GATE) && nameAt(svg, MERGE_GATE.cx).includes('Merge gate'), 'MERGE_GATE sits on the Merge gate dot');
  assert.ok(onDot(MARKER_DOTS.merge) && nameAt(svg, MARKER_DOTS.merge.cx).includes('Merge gate'), 'the marker\'s merge dot is the Merge gate');
  assert.ok(onDot(MARKER_DOTS.verify) && nameAt(svg, MARKER_DOTS.verify.cx).includes('Verify'), 'the marker\'s verify dot is Verify');
  assert.strictEqual(MARKER.viewBox[2], 900, 'the marker crops the whole width of the diagram');
  for (const hx of MARKER.hidden) assert.ok(nameAt(svg, hx).length > 0, `hidden name at x=${hx} exists`);
  assert.ok(!MARKER.hidden.includes(MERGE_GATE.cx) && !MARKER.hidden.includes(MARKER_DOTS.verify.cx), 'the lit names stay shown');
  // The names that stay shown in the marker are 20px wide-ish: none closer than a name's width on the same row.
  const shown = [...svg.matchAll(/<text class="name" x="([\d.]+)" y="(\d+)"[^>]*>([^<]+)</g)].filter((m) => !MARKER.hidden.includes(Number(m[1])));
  for (const a of shown) for (const b of shown) {
    if (a !== b && a[2] === b[2]) assert.ok(Math.abs(a[1] - b[1]) >= (a[3].length + b[3].length) * 5.3 + 6, `marker names "${a[3]}" and "${b[3]}" do not collide`);
  }
});

test('the gates marker (bw-uzuy): a small copy of the gates diagram in the top right corner, one slide per lit dot', () => {
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  const verify = byId('gates-marker-verify');
  const merge = byId('gates-marker-merge');
  for (const [slide, lit] of [[verify, 'verify'], [merge, 'merge']]) {
    assert.strictEqual(slide.variantOf, 'gates-flow', `${lit}: a variant, so the film's shown-once order is unchanged`);
    assert.strictEqual(slide.kind, 'svg');
    assert.strictEqual(slide.from, GATES_SVG, `${lit}: the same diagram as the Boundaries slide`);
    assert.strictEqual(slide.corner, true);
    assert.strictEqual(slide.lit, lit);
  }
  const page = svgPage(svg, { lit: 'verify', corner: true });
  assert.match(page, /width="1920" height="1080"/, 'drawn at the film\'s size, so it overlays the frame 1:1');
  assert.doesNotMatch(page, /<rect width="100%" height="100%"/, 'no background over the picture: only the marker\'s own panel');
  const box = /<svg x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" viewBox="[^"]*"/.exec(page);
  assert.ok(box, page.slice(0, 600));
  const [x, y, w, h] = box.slice(1).map(Number);
  assert.ok(x + w <= OUTPUT.width && x + w >= OUTPUT.width - 60, `against the right edge: ${x}+${w}`);
  assert.ok(y >= STRIP_HEIGHT, `under the strip: ${y}`);
  assert.ok(y + h <= CAPTION_TOP, 'above the captions');
  assert.ok(w <= OUTPUT.width * 0.35 && w >= OUTPUT.width * 0.25, `small but readable: ${w}px wide`);
  assert.match(page, /<circle data-lit="verify" cx="490" cy="110"/, 'the Verify dot lit');
  assert.doesNotMatch(page, /data-lit="merge"/, 'and only that one');
  assert.match(svgPage(svg, { lit: 'merge', corner: true }), /<circle data-lit="merge" cx="590" cy="110"/, 'the Merge gate lit on the other');
  const args = htmlArgs({ slide: { from: 'C:/tmp/m.svg', corner: true }, output: 'C:/out/m.png', profile: 'C:/tmp/p' });
  assert.ok(args.includes('--default-background-color=00000000'), 'a transparent screenshot, to lay over the footage');
  assert.ok(!htmlArgs({ slide: { from: 'C:/tmp/g.svg' }, output: 'C:/out/g.png' }).some((a) => /default-background/.test(a)), 'the full-frame slides keep their own background');
});

test('the strips: the five words in film order, the current one lit, at the top of the frame and in no section', () => {
  const strips = planSlides(script()).filter((s) => s.kind === 'strip');
  assert.deepStrictEqual(strips.map((s) => s.id), ['strip-0', 'strip-1', 'strip-2', 'strip-3', 'strip-4', 'strip-0-1', 'strip-all']);
  assert.ok(strips.every((s) => s.section === null));
  for (const s of strips) assert.deepStrictEqual(s.texts.map((x) => x.text), FIVE, `${s.id} shows the five words, no letters`);
  const colours = (id) => strips.find((s) => s.id === id).texts.map((x) => x.color);
  const [on, off] = [colours('strip-all')[0], colours('strip-0')[1]];
  assert.notStrictEqual(on, off);
  assert.deepStrictEqual(colours('strip-2'), [off, off, on, off, off], 'Boundaries lit');
  assert.deepStrictEqual(colours('strip-0-1'), [on, on, off, off, off], 'Intent and State lit');
  assert.deepStrictEqual(colours('strip-all'), [on, on, on, on, on]);
});

test('no slide for sections 3, 4, 6, 7 and 8: their footage carries them, under the strip', () => {
  for (const n of [3, 4, 6, 7, 8]) assert.deepStrictEqual(bySection(n), [], `section ${n}`);
});

test('the title card: Beadweaver and the script\'s one line', () => {
  const text = slideText(bySection(9)[0]);
  assert.ok(text.includes('Beadweaver'));
  assert.ok(text.includes('Delegate more to AI without losing control of quality.'));
});

test('nothing on a slide reaches into the band where the film burns in its captions (bw-zdzd.7)', () => {
  for (const slide of planSlides(script())) {
    for (const x of slide.texts) assert.ok(textBottom(x) <= CAPTION_TOP, `${slide.id}: "${x.text}" reaches ${textBottom(x)}px, the captions start at ${CAPTION_TOP}px`);
    for (const b of slide.boxes) assert.ok(b.y + b.h <= CAPTION_TOP, `${slide.id}: a box reaches ${b.y + b.h}px`);
  }
  const freeze = byId('terminals-zoom');
  const vf = frameArgs({ slide: freeze, output: 'x.png' }).find((a) => a.startsWith('scale='));
  assert.ok(vf.startsWith(`scale=${OUTPUT.width}:${CAPTION_TOP}:force_original_aspect_ratio=decrease`), `the freeze is fitted above the captions: ${vf}`);
  assert.match(vf, /pad=1920:1080:\(ow-iw\)\/2:0:/, 'top-aligned, the band left empty');
});

test('the sparse text slides are re-laid out larger on a lighter surface that fills the picture area (bw-krqn)', () => {
  // Take-1's sizes (bw-gczn picture review): the five words 54, the summary lines 56 and names 38, the quotes 50, the figures 72 and source 30.
  const sizes = (id) => byId(id).texts.map((x) => x.size);
  assert.ok(byId('five-things').texts.filter((x) => FIVE.includes(x.text)).every((x) => x.size >= 54 * 1.4), 'the five words at least 1.4 times take-1\'s size');
  const together = byId('failures-together').texts;
  assert.ok(together.filter((x) => x.font === 'bold').every((x) => x.size > 56) && together.filter((x) => x.font === 'semibold').every((x) => x.size > 38), 'the summary lines and names larger');
  assert.ok(byId('failure-many-windows-1').texts.every((x) => (x.font === 'italic' ? x.size > 50 : x.size > 30)), 'the quotes and their source larger');
  assert.ok(byId('figure-slower').texts.concat(byId('figure-faster').texts).every((x) => x.size > 72 || x.text.startsWith('METR')), 'the 19% figures larger');
  const picture = OUTPUT.width * CAPTION_TOP;
  for (const id of ['five-things', 'five-0', 'failures-together', 'failure-many-windows']) {
    const [panel, ...more] = byId(id).boxes;
    assert.strictEqual(more.length, 0, `${id}: one surface`);
    assert.ok(panel.w * panel.h >= 0.75 * picture, `${id}: the surface covers at least three quarters of the picture area`);
    assert.ok(panel.color !== THEME.background, `${id}: a surface set apart from the film's background`);
  }
  const five = byId('five-things').texts;
  const [first, last] = [five[0], five.at(-1)];
  assert.ok(Number(first.y) > 30 && textBottom(last) < 30 + 800, 'the words sit inside the surface');
  assert.ok(five.every((x) => x.x === '(w-text_w)/2'), 'centred');
});

test('text is drawn as Dale\'s slides draw it: drawtext from a text file per line, with % left unexpanded', () => {
  const slide = byId('failures-together'); // text with a "%" in it, and no picture
  const files = slide.texts.map((_, i) => path.join('C:/tmp', `${i}.txt`));
  const args = textArgs({ slide, textFiles: files, fonts: { regular: 'C:/f/r.ttf', bold: 'C:/f/b.ttf', italic: 'C:/f/i.ttf', semibold: 'C:/f/s.ttf' }, output: 'C:/out/x.png' });
  const vf = args[args.indexOf('-vf') + 1];
  assert.strictEqual((vf.match(/drawtext=/g) || []).length, slide.texts.length);
  assert.strictEqual((vf.match(/expansion=none/g) || []).length, slide.texts.length);
  assert.ok(vf.includes("textfile='C\\:/tmp/0.txt'"), vf);
  assert.ok(args.includes(`color=c=${THEME.background}:s=${OUTPUT.width}x${OUTPUT.height}`), 'on VS Code Dark Modern\'s editor background, not flat black');
});

test('every full slide has a designed frame drawn from Dark Modern: a focus-blue rule along the top and a border hairline above the captions, not flat black (bw-zdrm)', () => {
  assert.strictEqual(THEME.name, 'Default Dark Modern');
  assert.ok(!/^0x0+$/.test(THEME.background), 'the background is not black');
  for (const slide of planSlides(script()).filter((s) => s.kind === 'text')) {
    const vf = textArgs({ slide, textFiles: slide.texts.map((_, i) => `C:/tmp/${i}.txt`), fonts: FONTS, output: 'x.png' }).join(' ');
    assert.ok(vf.includes(`drawbox=x=0:y=0:w=${OUTPUT.width}:h=6:color=${THEME.accent}:t=fill`), `${slide.id}: the accent rule`);
    assert.ok(vf.includes(`color=${THEME.border}:t=fill`), `${slide.id}: the hairline`);
    assert.ok(vf.indexOf('drawbox') < (vf.indexOf('drawtext') < 0 ? Infinity : vf.indexOf('drawtext')), `${slide.id}: the frame is drawn under the text`);
  }
  const strip = planSlides(script()).find((s) => s.kind === 'strip');
  assert.ok(stripArgs({ slide: strip, textFiles: strip.texts.map((_, i) => `C:/tmp/${i}.txt`), fonts: FONTS, output: 'x.png' }).join(' ').includes(`color=c=${THEME.raised}:`), 'the strip is the theme\'s raised surface');
});

test('the five things\' empty stage shows the five words dimmed until each is spoken, so the screen is never blank (bw-znuy)', () => {
  const zero = byId('five-0');
  // The question heads the stage (bw-zdrm), then the five words.
  assert.strictEqual(zero.texts.length, 6, 'the question and all five words are drawn');
  assert.ok(zero.texts.slice(1).every((x) => x.dim), 'none is lit yet');
  assert.ok(!zero.texts[0].dim, 'the question is text to read');
  assert.strictEqual(slideText(zero), "What should the IDE do, so that you don't have to?", 'a dimmed word is no text the viewer has to read');
  const two = byId('five-2');
  assert.deepStrictEqual(two.texts.map((x) => !!x.dim), [false, false, false, true, true, true]);
  assert.strictEqual(slideText(two).split('\n').slice(1).join('\n'), FIVE.slice(0, 2).join('\n'));
  assert.ok(byId('five-things').texts.every((x) => !x.dim));
});
