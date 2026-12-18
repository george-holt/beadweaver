'use strict';
// The explainer film's slides (bw-zdzd.3, redrawn in the Cobalt Paper template by bw-xevr): slides.js plans one slide per **slide**
// direction in docs/demos/explainer/script.md, with its figures, quotes and labels taken from the script itself. Pure checks: no
// browser, no ffmpeg (the render is npm run demo:explainer-slides, which also measures every page's text; judged by a person too).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { MERGE_GATE, MARKER_DOTS, MARKER_LIT, MARKER_BOX, DIAGRAM, DIAGRAM_AT, SCRIPT, slideDirections, planSlides, slideText, frameArgs, shootJob, lintProblems, manifestOf, GATES_SVG, OUTPUT, CAPTION_TOP, TEXT_BOTTOM, MIN_TEXT_PX, STRIP_HEIGHT, PICTURE, LABELS, aboveCaptions } = require('./slides');
const pages = require('./slide-pages');
const { THEME } = require('./frame');

const script = () => fs.readFileSync(SCRIPT, 'utf8');
const bySection = (n) => planSlides(script()).filter((s) => s.section === n);
const byId = (id) => planSlides(script()).find((s) => s.id === id);
const FIVE = ['Intent', 'State', 'Boundaries', 'Awareness', 'Steering'];
const PAPER = '0xf3ebdd';
const PAPER_ALT = '0xece2d0';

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
  assert.strictEqual(new Set(planSlides(script()).map((s) => s.file)).size, planSlides(script()).length, 'each slide has its own file');
});

test('a script with a slide direction slides.js does not plan is refused, not silently skipped', () => {
  const extra = script().replace('## 9. Close', '**Screen:** an extra slide. **slide**\n\n## 9. Close');
  assert.throws(() => planSlides(extra), /slide directions/);
});

test('section 0 is the title card and the quote slide the narration plays over; the terminals\' poster is a still of the shared terminal-chaos take, which it only reads', () => {
  const [title, ...rest] = bySection(0);
  assert.strictEqual(title.id, 'opening-title');
  // The quote (bw-bhnp): its mark alone, then each line a caption on its words, read from the title's direction in the script.
  assert.deepStrictEqual(rest.map((s) => [s.id, s.kind, s.on, slideText(s)]), [
    ['opening-quote', 'text', undefined, ''],
    ['opening-quote-1', 'caption', 'It has been said', '“Expectation: the age of the IDE is over”\nAndrej Karpathy, March 2026'],
    ['opening-quote-2', 'caption', "We don't agree", '“Reality: we’re going to need a bigger IDE”'],
  ]);
  assert.throws(() => planSlides(script().replace('Source: Andrej Karpathy', 'By Andrej Karpathy')), /opening quote's "Source/);
  assert.throws(() => planSlides(script().replace('" on "It has been said"', '" as "It has been said"')), /opening quote's two lines/);
  assert.ok(slideText(title).includes('Delegate more to AI without losing control of quality.'));
  const freeze = byId('terminals-zoom');
  assert.strictEqual(freeze.kind, 'frame');
  assert.match(freeze.from.replace(/\\/g, '/'), /\.beads\/bw-media\/bw-jfdv\/recording\.mp4$/);
});

// --- The template: every slide is a page built from it (bw-xevr) ----------------------------------------------------------

test('every slide but the terminals\' poster is a page built from the Cobalt Paper template: its tokens and layouts, its fonts, no other typeface', () => {
  assert.ok(fs.existsSync(path.join(pages.TEMPLATE, 'tokens.css')) && fs.existsSync(path.join(pages.TEMPLATE, 'template.css')), 'the template is checked in');
  assert.ok(fs.existsSync(path.join(pages.TEMPLATE, 'fonts', 'ibm-plex-sans-latin-600-normal.woff2')), 'with its fonts');
  for (const s of planSlides(script()).filter((x) => x.kind !== 'frame')) {
    assert.ok(s.html.includes('beadweaver-slide-template/tokens.css') && s.html.includes('beadweaver-slide-template/template.css'), `${s.id} links the template`);
    assert.doesNotMatch(s.html, /Segoe|Arial|font-family:\s*['"]?(Helvetica|Courier)/, `${s.id}: no typeface of its own`);
  }
  const tokens = fs.readFileSync(path.join(pages.TEMPLATE, 'tokens.css'), 'utf8');
  assert.match(tokens, /--bw-paper:#F3EBDD/);
  assert.match(tokens, /--bw-blue:#2971C6/);
  assert.match(tokens, /IBM Plex Sans/);
});

test('the paper behind each slide is the template\'s: cream, the alternate cream for the quote, Dark Modern only for the footage still', () => {
  const plan = planSlides(script());
  for (const s of plan) {
    if (s.id === 'terminals-zoom') assert.strictEqual(s.background, THEME.background, 'the poster is the takes\' footage, still Dark Modern');
    else if (s.id.startsWith('failure-many-windows') || s.id.startsWith('opening-quote')) assert.strictEqual(s.background, PAPER_ALT, `${s.id}: the quote slide is on the alternate paper`);
    else assert.strictEqual(s.background, PAPER, `${s.id}: cream paper`);
  }
  assert.ok(manifestOf(plan).every((m) => m.background), 'slides.json tells the film each one\'s paper');
});

test('the slides with the art band fade in, the others rise: a band lifted 48px would leave a gap above it', () => {
  const plan = planSlides(script());
  const banded = plan.filter((s) => /class="bw-band"/.test(s.html ?? ''));
  assert.deepStrictEqual([...new Set(banded.map((s) => s.entrance))], ['fade']);
  for (const id of ['opening-title', 'title-card', 'failures-together', 'five-things', 'title-blank']) assert.ok(banded.some((s) => s.id === id), `${id} has the art band`);
  for (const id of ['failure-long-conversation', 'failure-many-windows', 'failure-dice-roll', 'gates-flow']) assert.strictEqual(byId(id).entrance, 'rise', id);
});

test('the title slides use the logo lockup and the art band; the name is never set as text', () => {
  for (const id of ['opening-title', 'title-card']) {
    const html = byId(id).html;
    assert.match(html, /class="bw-band" src="[^"]*assets\/beads-art\.jpg"/, `${id}: the key art`);
    assert.match(html, /class="bw-lockup" src="[^"]*beadweaver-lockup-horizontal-light\.svg" alt="Beadweaver"/, `${id}: the lockup`);
    assert.doesNotMatch(html, />\s*Beadweaver\s*</, `${id}: the wordmark is not retyped`);
    assert.ok(slideText(byId(id)).split('\n').includes('Beadweaver'), `${id}: the name is still a word the slide says, for the film's reading time`);
  }
  const renamed = script().replace('**Title card:** Beadweaver.', '**Title card:** Beadweaver Pro.');
  assert.throws(() => planSlides(renamed), /lockup says Beadweaver/);
});

test('every word a slide draws is read from script.md; the template\'s own small labels are the sole new words, and are not counted as text', () => {
  const squashed = (s) => s.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
  const source = ` ${squashed(script())} `;
  // The one line the script does not spell out is the question the five answer (bw-zdrm), which the stage has always carried.
  const QUESTION = "What should the IDE do, so that you don't have to?";
  for (const s of planSlides(script())) {
    for (const x of s.texts.filter((y) => y.text !== QUESTION)) assert.ok(source.includes(` ${squashed(x.text)} `), `${s.id}: "${x.text}" is not in script.md`);
  }
  const labelled = planSlides(script()).filter((s) => s.labels);
  assert.deepStrictEqual([...new Set(labelled.flatMap((s) => s.labels))].sort(), [LABELS.answers, LABELS.failures].sort());
  for (const s of planSlides(script())) {
    for (const l of s.labels ?? []) assert.ok(!slideText(s).includes(l), `${s.id}: "${l}" is a label, not text the film counts`);
  }
  assert.strictEqual(byId('failures-together').labels[0], 'Three failures');
  assert.match(byId('failures-together').html, /class="bw-eyebrow">Three failures</);
  assert.match(byId('close-answers').html, /class="bw-eyebrow">Five answers</);
});

// --- Type 5 and 7: the stat beside the terminal, the quotes -------------------------------------------------------------

const transparent = (c) => {
  assert.strictEqual(c.kind, 'caption', `${c.id} is laid over the picture`);
  assert.strictEqual(c.transparent, true, `${c.id}: shot on a transparent page`);
  assert.match(c.html, /html,body\{margin:0;background:transparent;\}/, `${c.id}: its page has no paper of its own`);
  assert.doesNotMatch(c.html, /class="bw-band"/, `${c.id}: no art band over the picture`);
};
/** The parts of a caption page that are drawn (not hidden): the text of every element without the `hide` class. */
const drawn = (c) => [...c.html.replace(/<div class="bw-term[^>]*>[\s\S]*?<\/pre><\/div>/, '').matchAll(/<(?:p|span) class="([^"]*)">([^<]*)</g)].filter((m) => !/\bhide\b/.test(m[1])).map((m) => m[2]);

/** The closing card's drawn rows and labels (a hidden one keeps its place but is not drawn). */
const drawnClosing = (c) => [...c.html.matchAll(/<(?:div class="bw-row|p class="bw-eyebrow)( hide)?">(?:<span class="bw-dot"><\/span><p>)?([^<]*)</g)].filter((m) => !m[1]).map((m) => m[2]);

test('the long conversation (type 5): the terminal in the left column, the stat rising in on the right as it is spoken, the source with the first', () => {
  const base = byId('failure-long-conversation');
  assert.strictEqual(base.kind, 'text', 'a slide of its own, not a caption over the chat');
  assert.deepStrictEqual(base.texts, [], 'the terminal is art: no words until the first figure is spoken');
  assert.match(base.html, /class="bw-term"/);
  assert.match(base.html, /class="bw-big hide"/, 'the stat\'s place is kept, empty');
  const captions = planSlides(script()).filter((s) => s.variantOf === 'failure-long-conversation');
  assert.deepStrictEqual(captions.map((s) => s.id), ['figure-slower', 'figure-faster']);
  assert.deepStrictEqual(captions.map((s) => s.texts.map((x) => x.text)), [['19% slower', 'METR randomized trial, 2025'], ['believed 20% faster']]);
  assert.deepStrictEqual(captions.map((s) => s.on), ['nineteen percent', 'twenty percent'], 'each lands on its spoken figure');
  captions.forEach(transparent);
  assert.deepStrictEqual(drawn(captions[0]), ['19% slower', 'METR randomized trial, 2025'], 'the stat and its source');
  assert.deepStrictEqual(drawn(captions[1]), ['believed 20% faster'], 'the contrast line');
  assert.match(captions[0].html, /class="bw-term hide"/, 'a caption is only the stat: the terminal is the slide\'s');
});

test('the second failure (type 7): the quote mark on the alternate paper, each ParallelPilot quote fading in on its words, the source with the first', () => {
  const blank = byId('failure-many-windows');
  assert.strictEqual(blank.kind, 'text');
  assert.deepStrictEqual(blank.texts, [], 'the mark alone until the first quote is spoken');
  assert.match(blank.html, /class="bw-slide alt bw-quote"/);
  assert.match(blank.html, /class="bw-qmark">/);
  const quotes = planSlides(script()).filter((s) => s.variantOf === 'failure-many-windows');
  assert.deepStrictEqual(quotes.map((s) => s.id), ['failure-many-windows-1', 'failure-many-windows-2']);
  quotes.forEach(transparent);
  const [first, second] = quotes.map(slideText);
  assert.ok(first.includes('like a quarterback across three sessions') && first.includes('ParallelPilot, Microsoft Research and Columbia, 2026'), first);
  assert.ok(!first.includes('couldn\'t even remember'));
  assert.ok(second.includes('couldn\'t even remember what I had told') && second.includes('told” the AI'), second);
  assert.ok(!second.includes('ParallelPilot') && !second.includes('pollute') && !second.includes('awareness debt'), second);
  assert.deepStrictEqual(quotes.map((s) => s.on), ['like a quarterback', "couldn't even remember"], 'each lands on its spoken quote');
  assert.strictEqual(drawn(quotes[0]).length, 2, 'the quote and the source');
  assert.strictEqual(drawn(quotes[1]).length, 1, 'the second quote alone');
});

test('the second failure needs exactly two quotes in the narration', () => {
  const three = script().replace('"like a quarterback across three sessions"', '"like a quarterback across three sessions" and "a third"');
  assert.throws(() => planSlides(three), /two quotes/);
});

// --- Type 6: the dice roll --------------------------------------------------------------------------------------------------

test('slides.json records a picture slide\'s picture and its box, repo-relative, so the film can push in on it', () => {
  const shown = manifestOf(planSlides(script()));
  for (const id of ['failure-dice-roll', 'failure-dice-roll-reroll']) {
    const s = shown.find((x) => x.id === id);
    assert.match(s.image.file, /^docs\/demos\/explainer\/footage\/not-quite-mona-lisa(-sideways)?\.png$/, JSON.stringify(s.image));
    assert.deepStrictEqual([s.image.x, s.image.y, s.image.h], [PICTURE.x, PICTURE.y, PICTURE.h]);
    assert.deepStrictEqual([s.image.x, s.image.y], [128, 150], 'the template\'s figure slide: the picture left, from 128, 150');
  }
  assert.ok(!('image' in shown.find((x) => x.id === 'five-things')), 'a slide without a picture has none');
  const text = shown.find((x) => x.id === 'failure-dice-roll-text');
  assert.ok(text && text.kind === 'caption' && !('image' in text), 'the dice roll\'s figure and source alone, transparent, to fade out over the push');
  assert.strictEqual(text.text, shown.find((x) => x.id === 'failure-dice-roll').text);
});

test('the third failure slide: its figure and source exactly as the script gives them, beside George\'s not-quite Mona Lisa', () => {
  const slide = byId('failure-dice-roll');
  assert.deepStrictEqual(slide.texts.map((x) => x.text), ['66%', 'almost right, but not quite.', 'Stack Overflow Developer Survey, 2025'], 'the number huge, its line, the source: the figure\'s colon is dropped as drawn');
  assert.match(slide.html, /class="bw-huge">66%</);
  assert.match(slide.image.file.replace(/\\/g, '/'), /docs\/demos\/explainer\/footage\/not-quite-mona-lisa\.png$/);
  assert.ok(fs.existsSync(slide.image.file), 'the picture is in the repo');
  assert.ok(slide.html.includes(`src="file:///${slide.image.file.replace(/\\/g, '/')}"`), 'drawn from the picture');
  assert.ok(slide.image.y + slide.image.h <= TEXT_BOTTOM, 'the picture stays above the bottom margin');
  assert.match(slide.html, /\.bw-figure \.bw-pic\{border-radius:0;height:740px;width:auto;\}/, 'its box is the picture\'s own, so the film\'s push-in lands on what is drawn');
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
  transparent(byId('failure-dice-roll-text'));
  assert.doesNotMatch(byId('failure-dice-roll-text').html, /class="bw-pic"/, 'the text alone, over the picture the film draws');
});

// --- Types 2 and 3: the chapter cards -----------------------------------------------------------------------------------------

test('the three failures together (type 2): each failure\'s name with its slide\'s line, every row on, shown as section 2 opens', () => {
  const together = byId('failures-together');
  assert.strictEqual(together.variantOf, 'five-things', 'no direction of its own: it opens the five things');
  const text = slideText(together);
  for (const line of ['The long conversation', 'Too many chat windows', 'The dice roll', 'Worked 19% slower, but believed they were 20% faster.', '66%: almost right, but not quite.']) {
    assert.ok(text.includes(line), `missing ${line} in ${text}`);
  }
  assert.strictEqual((together.html.match(/class="bw-row on"/g) ?? []).length, 3, 'all three rows on');
  assert.match(together.html, /class="bw-list fail together"/);
});

test('the second failure\'s name is read from script.md (the zoom-out\'s opening words), not hardcoded', () => {
  const renamed = script().replace('The second is too many chat windows.', 'The second is a wall of chat windows.');
  const text = slideText(planSlides(renamed).find((s) => s.id === 'failures-together'));
  assert.ok(text.includes('A wall of chat windows'), text);
  assert.ok(!text.includes('Too many chat windows'));
});

test('the five things (type 3) build a word at a time, in the order the narration names them: each spoken one on, the rest dim; no acronym', () => {
  assert.deepStrictEqual(byId('five-things').words, FIVE);
  // The question the five answer is on screen over the stage, ahead of the words (bw-zdrm).
  const QUESTION = "What should the IDE do, so that you don't have to?";
  assert.strictEqual(slideText(byId('five-things')), [QUESTION, ...FIVE].join('\n'));
  const on = (s) => (s.html.match(/class="bw-row on"/g) ?? []).length;
  assert.strictEqual(on(byId('five-things')), 5, 'all five on');
  for (const lit of [1, 2, 3, 4]) {
    const v = byId(`five-${lit}`);
    assert.strictEqual(v.variantOf, 'five-things');
    assert.strictEqual(slideText(v), [QUESTION, ...FIVE.slice(0, lit)].join('\n'), `five-${lit}`);
    assert.strictEqual(on(v), lit, `five-${lit}: ${lit} rows on, cumulatively`);
  }
  assert.strictEqual(slideText(byId('five-0')), QUESTION, 'on the empty stage too, from the moment the failures give way to it');
  assert.strictEqual(on(byId('five-0')), 0);
  assert.match(byId('five-0').html, /class="bw-lead">What should the IDE do/);
  const plan = planSlides(script());
  assert.ok(!plan.some((s) => /basis|loop/.test(s.id)), `no BASIS or loop slide: ${plan.map((s) => s.id).join(', ')}`);
  assert.ok(!plan.some((s) => s.texts.some((x) => x.text === 'BASIS' || x.text.length === 1)), 'no acronym and no lone letters');
  const missing = script().replace(' Boundaries, (beat 0.3) Awareness,', ' Awareness,');
  assert.throws(() => planSlides(missing), /five things/);
});

test('the five things\' stage shows the five words dim until each is spoken, so the screen is never blank (bw-znuy)', () => {
  const zero = byId('five-0');
  assert.strictEqual(zero.texts.length, 6, 'the question and all five words are drawn');
  assert.ok(zero.texts.slice(1).every((x) => x.dim), 'none is lit yet');
  assert.ok(!zero.texts[0].dim, 'the question is text to read');
  assert.strictEqual(slideText(zero), "What should the IDE do, so that you don't have to?", 'a dimmed word is no text the viewer has to read');
  const two = byId('five-2');
  assert.deepStrictEqual(two.texts.map((x) => !!x.dim), [false, false, false, true, true, true]);
  assert.strictEqual(slideText(two).split('\n').slice(1).join('\n'), FIVE.slice(0, 2).join('\n'));
  assert.ok(byId('five-things').texts.every((x) => !x.dim));
});

// --- The gates diagram ----------------------------------------------------------------------------------------------------------

/** The svg's visible text, as [text, x] pairs, and its dots as [cx, cy] pairs. */
const labelsOf = (svg) => [...svg.matchAll(/<text class="(?:name|bandtx|ref[^"]*)"([^>]*)>([^<]+)</g)].map((m) => ({ text: m[2], x: Number(/x="([\d.]+)"/.exec(m[1])[1]) }));
const dotsOf = (svg) => [...svg.matchAll(/<circle class="(user|auto|commit)" cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => ({ kind: m[1], cx: Number(m[2]), cy: Number(m[3]) }));
const nameAt = (svg, x) => [...svg.matchAll(/<text class="name" x="([\d.]+)"[^>]*>([^<]+)</g)].filter((m) => Number(m[1]) === x).map((m) => m[2]);

test('the gates flow diagram, laid out for video: the committed svg drawn at its own size on paper, above the bottom margin, and a variant with the Merge gate ringed', () => {
  const slide = byId('gates-flow');
  assert.strictEqual(slide.section, 5);
  assert.strictEqual(slide.kind, 'svg');
  assert.ok(fs.existsSync(GATES_SVG), 'the svg is in the repo');
  const merge = byId('gates-flow-merge');
  assert.strictEqual(merge.variantOf, 'gates-flow');
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  // Nothing here is released or operated: the bands after Review are Merge and Post-merge (the user, 2026-11-21).
  const bands = [...svg.matchAll(/class="bandtx"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepStrictEqual(bands, ['PLAN', 'BUILD', 'TEST', 'REVIEW', 'MERGE', 'POST-MERGE', 'DONE']);
  assert.match(svg, new RegExp(`viewBox="0 0 ${DIAGRAM.width} ${DIAGRAM.height}"`), 'the viewBox is the size it is drawn at: nothing is scaled');
  assert.ok(DIAGRAM_AT[1] + DIAGRAM.height <= TEXT_BOTTOM, 'above the bottom margin');
  assert.ok(DIAGRAM_AT[0] >= 0 && DIAGRAM_AT[0] + DIAGRAM.width <= OUTPUT.width, 'inside the frame');
  assert.match(slide.html, new RegExp(`left:${DIAGRAM_AT[0]}px;top:${DIAGRAM_AT[1]}px" width="${DIAGRAM.width}" height="${DIAGRAM.height}"`), 'at its place, 1:1');
  assert.match(slide.html, /html,body\{margin:0;background:var\(--bw-paper\);\}/, 'on the template\'s paper');
  assert.doesNotMatch(slide.html, /data-lit="merge"/, 'nothing ringed on the plain diagram');
  assert.match(merge.html, new RegExp(`<circle data-lit="merge" cx="${MERGE_GATE.cx}" cy="${MERGE_GATE.cy}"`), 'the variant rings the Merge gate');
});

test('the diagram\'s labels are 32px or more, in Plex Mono, ink on the paper, the stage labels muted, and the blue is the bead\'s path (bw-xevr)', () => {
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  for (const cls of ['name', 'ref', 'bandtx']) {
    const size = Number(new RegExp(`\\.${cls}\\s*\\{ font: \\d+ (\\d+)px var\\(--bw-mono`).exec(svg)?.[1]);
    assert.ok(size >= MIN_TEXT_PX, `.${cls} is ${size}px, ${MIN_TEXT_PX}px or more, in Plex Mono`);
  }
  assert.match(svg, /\.bandtx\s*\{[^}]*fill: var\(--bw-muted/, 'stage labels in muted');
  assert.match(svg, /\.branch\s*\{ stroke: var\(--bw-blue/, 'the bead\'s branch in the one blue');
  assert.match(svg, /\.main\s*\{ stroke: var\(--bw-ink/, 'the target branch in ink');
  assert.doesNotMatch(svg, /--vscode-/, 'no VS Code colours: the slide is on paper');
  // No two labels on a row touch: a name is 19.2px a character at 32px Plex Mono.
  const rows = [...svg.matchAll(/<text class="name" x="([\d.]+)" y="(\d+)"[^>]*>([^<]+)</g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: m[3].length * 19.2 }));
  for (const a of rows) for (const b of rows) {
    if (a !== b && a.y === b.y && a.x < b.x) assert.ok(b.x - a.x >= (a.w + b.w) / 2 + 12, `names at x=${a.x} and x=${b.x} on row ${a.y} do not collide`);
  }
  for (const r of rows) assert.ok(r.x - r.w / 2 >= 0 && r.x + r.w / 2 <= DIAGRAM.width, `the name at x=${r.x} is inside the diagram`);
});

test('the gates diagram says what the product does (bw-urga): gate names, no claims it does not make', () => {
  const svg = fs.readFileSync(GATES_SVG, 'utf8');
  const text = labelsOf(svg).map((l) => l.text);
  for (const want of ['Plan gate', 'Launch gate', 'Session', 'Handoff check', 'Verify', 'Merge gate', 'Merge queue', 'After merge', 'Close', 'target branch', 'bead branch', '1 squashed commit']) {
    assert.ok(text.includes(want), `"${want}" is on the diagram: ${text.join(' | ')}`);
  }
  // The Handoff check sits on the bead branch between Session and Verify.
  const x = (name) => labelsOf(svg).find((l) => l.text === name).x;
  assert.ok(x('Session') < x('Handoff check') && x('Handoff check') < x('Verify') && x('Verify') < x('Merge gate'), 'the branch\'s gates in order');
  assert.strictEqual(dotsOf(svg).find((d) => d.cx === x('Handoff check')).cy, 170, 'on the branch line');
  // The branch does not rejoin main: its path ends at the merge queue; the merge queue squashes one commit onto main.
  const branch = /<path class="branch" d="([^"]+)"/.exec(svg)[1];
  assert.doesNotMatch(branch, /V350$/, 'the branch path does not come back down to main');
  const mergeQueueX = x('Merge queue');
  assert.strictEqual(dotsOf(svg).filter((d) => d.kind === 'commit' && d.cy === 350).length, 1, 'main gains one squashed commit');
  assert.ok(dotsOf(svg).some((d) => d.kind === 'auto' && d.cx === mergeQueueX && d.cy === 350), 'the merge queue is a check on main');
  assert.match(/<path class="squash" d="([^"]+)"/.exec(svg)[1], new RegExp(`V338$`), 'the squash comes down to main');
  assert.ok(new RegExp(`<path class="squash" d="M\\d+ 170 Q\\d+ 170 ${mergeQueueX} `).test(svg), 'at the merge queue');
  // The Merge gate keeps its lock: the film's project locks it (sections457.js).
  assert.match(svg, /<path class="lockarc"/);
  assert.match(svg, /<g transform="translate\(1100 157\)">/, 'the lock sits on the Merge gate dot');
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
  assert.ok(dots.some((d) => d.cx === MERGE_GATE.cx && d.cy === MERGE_GATE.cy && d.kind === 'user') && nameAt(svg, MERGE_GATE.cx).includes('Merge gate'), 'MERGE_GATE sits on the Merge gate dot, the user\'s gate');
  assert.deepStrictEqual(MARKER_DOTS.map((d) => d.name), ['Launch gate', 'Handoff check', 'Verify', 'Merge gate'], 'the marker\'s gates are the bead branch\'s, in order');
  for (const d of MARKER_DOTS) assert.ok(labelsOf(svg).some((l) => l.text === d.name), `the marker's "${d.name}" is on the diagram`);
});

test('the gates marker (bw-uzuy): a small paper card in the top right with the line of gates and the lit one named at 32px, one slide per lit dot', () => {
  assert.deepStrictEqual(MARKER_LIT, ['verify', 'merge']);
  for (const lit of MARKER_LIT) {
    const slide = byId(`gates-marker-${lit}`);
    assert.strictEqual(slide.variantOf, 'gates-flow', `${lit}: a variant, so the film's shown-once order is unchanged`);
    assert.strictEqual(slide.kind, 'svg');
    assert.strictEqual(slide.corner, true);
    assert.strictEqual(slide.lit, lit);
    assert.strictEqual(slide.transparent, true, `${lit}: transparent, to lay over the footage`);
    assert.match(slide.html, new RegExp(`<circle data-lit="${lit}"`), `${lit}: its dot ringed`);
    assert.strictEqual((slide.html.match(/data-lit=/g) ?? []).length, 1, 'only that one');
    assert.doesNotMatch(slide.html, /class="bw-band"/);
  }
  assert.match(byId('gates-marker-verify').html, />Verify</);
  assert.match(byId('gates-marker-merge').html, />Merge gate</);
  const { left, top, width, height } = MARKER_BOX;
  assert.ok(left + width <= OUTPUT.width && left + width >= OUTPUT.width - 60, `against the right edge: ${left}+${width}`);
  assert.ok(top >= STRIP_HEIGHT, `under the strip: ${top}`);
  assert.ok(top + height <= TEXT_BOTTOM, 'above the bottom margin');
  assert.ok(width <= OUTPUT.width * 0.35 && width >= OUTPUT.width * 0.25, `small but readable: ${width}px wide`);
  assert.throws(() => pages.marker({ dots: MARKER_DOTS, lit: 'nowhere', box: MARKER_BOX }), /lights "nowhere"/);
});

// --- The strips and the close ------------------------------------------------------------------------------------------------------

test('the strips: the five words in film order, the current one lit with a blue dot, at the top of the frame and in no section', () => {
  const strips = planSlides(script()).filter((s) => s.kind === 'strip');
  assert.deepStrictEqual(strips.map((s) => s.id), ['strip-0', 'strip-1', 'strip-2', 'strip-3', 'strip-4', 'strip-0-1', 'strip-all']);
  assert.ok(strips.every((s) => s.section === null));
  for (const s of strips) assert.deepStrictEqual(s.texts.map((x) => x.text), FIVE, `${s.id} shows the five words, no letters`);
  const lit = (id) => [...strips.find((s) => s.id === id).html.matchAll(/<span class="w( on)?"/g)].map((m) => Boolean(m[1]));
  assert.deepStrictEqual(lit('strip-2'), [false, false, true, false, false], 'Boundaries lit');
  assert.deepStrictEqual(lit('strip-0-1'), [true, true, false, false, false], 'Intent and State lit');
  assert.deepStrictEqual(lit('strip-all'), [true, true, true, true, true]);
  assert.match(strips[0].html, /\.strip\{[^}]*height:72px/, 'the strip is STRIP_HEIGHT tall');
  assert.strictEqual(STRIP_HEIGHT, 72);
});

test('no slide for sections 3, 4, 6, 7 and 8: their footage carries them, under the strip', () => {
  for (const n of [3, 4, 6, 7, 8]) assert.deepStrictEqual(bySection(n), [], `section ${n}`);
});

test('the title card: Beadweaver and the script\'s one line', () => {
  const text = slideText(bySection(9)[0]);
  assert.ok(text.includes('Beadweaver'));
  assert.ok(text.includes('Delegate more to AI without losing control of quality.'));
});

test('the close (type 8): the closing card\'s band, then the failures in its left column and the arrow and answers in its right, each on its phrase (bw-jptz, bw-zdrm)', () => {
  const blank = byId('title-blank');
  assert.strictEqual(blank.variantOf, 'title-card');
  assert.deepStrictEqual(blank.texts, []);
  assert.match(blank.html, /class="bw-slide bw-closing"><img class="bw-band"/, 'the band alone on the closing card');
  assert.strictEqual((blank.html.match(/class="[^"]*\bhide\b/g) ?? []).length, 1 + 3 + 1 + 1 + 5, 'every column part (the two labels, three failures, the arrow, five answers) kept in place, hidden');
  const caps = planSlides(script()).filter((s) => s.variantOf === 'title-card' && s.id !== 'title-blank');
  // bw-zdrm: all five words appear at once, on the first phrase; Steering does not wait for "keeping you in control".
  assert.deepStrictEqual(caps.map((s) => s.id), ['close-failure-1', 'close-failure-2', 'close-failure-3', 'close-answers']);
  assert.deepStrictEqual(caps.map((s) => s.on), ['fast to start', 'slow to finish', 'hard to improve', 'keeping your agents focused']);
  caps.forEach(transparent);
  const [f1, f2, f3, answers] = caps;
  assert.deepStrictEqual([f1, f2, f3].map((c) => c.texts.map((y) => y.text)), [['The long conversation'], ['Too many chat windows'], ['The dice roll']]);
  assert.deepStrictEqual(answers.texts.map((x) => x.text), FIVE, 'all five in one caption');
  // Each caption draws only its own part, so the next lands beside it on the same card.
  assert.deepStrictEqual(drawnClosing(f1), ['Three failures', 'The long conversation']);
  assert.deepStrictEqual(drawnClosing(f2), ['Too many chat windows']);
  assert.deepStrictEqual(drawnClosing(f3), ['The dice roll']);
  assert.deepStrictEqual(drawnClosing(answers), ['Five answers', ...FIVE]);
  assert.match(answers.html, /<svg class="bw-arrow" viewBox/, 'the arrow comes with the answers');
  assert.match(f1.html, /<svg class="bw-arrow hide"/, 'hidden until then, in its place');
});

// --- Where text may go --------------------------------------------------------------------------------------------------------------

test('no text below TEXT_BOTTOM, which is clear of where the film\'s captions sit; footage is still fitted above CAPTION_TOP (bw-xevr)', () => {
  const { captionTop } = require('./assemble');
  assert.strictEqual(TEXT_BOTTOM, 930, 'the template\'s rule: the bottom 150px is YouTube\'s controls and captions');
  assert.ok(TEXT_BOTTOM <= captionTop(), `slide text ends at ${TEXT_BOTTOM}px; the caption track's first line starts at ${captionTop().toFixed(0)}px (two lines)`);
  assert.strictEqual(CAPTION_TOP, 840, 'the footage keeps its framing limit: the zoom-out and the poster are footage');
  const freeze = byId('terminals-zoom');
  const vf = frameArgs({ slide: freeze, output: 'x.png' }).find((a) => a.startsWith('scale='));
  assert.ok(vf.startsWith(`scale=${OUTPUT.width}:${CAPTION_TOP}:force_original_aspect_ratio=decrease`), `the freeze is fitted above the captions: ${vf}`);
  assert.match(vf, /pad=1920:1080:\(ow-iw\)\/2:0:color=0x1f1f1f/, 'top-aligned on Dark Modern, the takes\' own background: it is footage');
  assert.strictEqual(vf, aboveCaptions());
});

test('the render refuses a page with text under MIN_TEXT_PX, below TEXT_BOTTOM or past the frame, or that did not report', () => {
  assert.strictEqual(MIN_TEXT_PX, 32);
  const ok = { minFont: 32, bottom: 930, right: 1792, words: [] };
  assert.deepStrictEqual(lintProblems('x', ok), []);
  assert.deepStrictEqual(lintProblems('x', { ...ok, minFont: null, bottom: 0 }), [], 'a page with no text at all is fine');
  assert.match(lintProblems('x', { ...ok, minFont: 31.9 })[0], /x: text set at 31\.9px, under 32px/);
  assert.match(lintProblems('x', { ...ok, bottom: 931 })[0], /x: text reaches 931px, below 930px/);
  assert.match(lintProblems('x', { ...ok, right: 1921 })[0], /past the frame/);
  assert.match(lintProblems('x', null)[0], /did not report/);
});

test('the lint the render runs ignores what is not drawn and measures every drawn glyph', () => {
  assert.match(pages.LINT_EXPR, /visibility === 'hidden'/, 'a caption\'s hidden parts are not text on that slide');
  assert.match(pages.LINT_EXPR, /document\.fonts\.ready/, 'after the fonts load');
  assert.match(pages.LINT_EXPR, /minFont/);
});

test('the render shoots every page in one browser: captions and the marker transparent, strips cropped to their own height', () => {
  const plan = planSlides(script()).filter((s) => s.kind !== 'frame');
  const files = Object.fromEntries(plan.map((s) => [s.id, `C:/tmp/${s.id}.html`]));
  const job = shootJob({ slides: plan, pages: files, out: 'C:/out', browser: 'C:/edge.exe', profile: 'C:/tmp/profile' });
  assert.deepStrictEqual([job.width, job.height], [1920, 1080]);
  assert.strictEqual(job.items.length, plan.length);
  const item = (id) => job.items[plan.findIndex((s) => s.id === id)];
  assert.strictEqual(item('figure-slower').transparent, true);
  assert.strictEqual(item('gates-marker-merge').transparent, true);
  assert.strictEqual(item('close-answers').transparent, true);
  assert.ok(!item('opening-title').transparent && !item('failures-together').transparent, 'a slide keeps its own paper');
  assert.deepStrictEqual(item('strip-all').clip, { x: 0, y: 0, width: 1920, height: STRIP_HEIGHT });
  assert.ok(!item('five-0').clip);
  assert.strictEqual(item('failures-together').output, path.join('C:/out', byId('failures-together').file));
});
