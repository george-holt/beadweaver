'use strict';

// The explainer film's assembly (bw-zdzd.7): the plan orders sections 0-9 from the slides and the two screen takes,
// starts each narration clip at its beat's start, places each slide where the script directs (slides.json, bw-zdzd.3),
// lays the strip of the five words over sections 3-9, and the ffmpeg command overlays the cursor only on the takes that
// logged a clicks.json.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const a = require('./assemble');
const { parseBeats } = require('../run-narrate');
const { CAPTION_TOP, STRIP_HEIGHT, aboveCaptions } = require('./slides');
const { THEME } = require('./frame');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
const SCRIPT = fs.readFileSync(path.join(DEMO_DIR, 'script.md'), 'utf8');
const SLIDES = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, 'slides', 'slides.json'), 'utf8')).slides;
/** The script's twenty beats with the voiced clips' durations (narration/manifest.json at the time of writing). */
const DURATIONS = [20.72, 24.71, 13.355, 15.805, 17.83, 24.335, 17.985, 9.295, 5.13, 15.86, 15.715, 11.985, 21.09, 10.105, 18.095, 10.655, 9.93, 15.49, 20.575, 22.975];
const beats = () => parseBeats(SCRIPT).beats.map((b, i) => ({ ...b, file: `${String(b.index).padStart(2, '0')}-${b.slug}.wav`, duration: DURATIONS[i] }));
/** Beat `n`'s text and duration (1-based, as the plan numbers beats). */
const beatOf = (n) => beats()[n - 1];
const MARKS_23 = { request: 0, questions: 10, spec: 24, review: 36, plan: 44, state: 54, graph: 64 };
const MARKS_457 = { sling: 0, parallel: 15, trust: 20, aware: 25, ask: 40, verify: 55, decide: 75 };
const TAKES = {
  [a.LONG_CONVERSATION]: { duration: 23.167, cursor: false },
  // The takes record a window shaped to the picture under the strip (frame.js windowSize, bw-vjme): 3840x2016 at 4K.
  sections23: { duration: 80, width: 3840, height: 2016, cursor: true, marks: MARKS_23 },
  sections457: { duration: 200, width: 3840, height: 2016, cursor: true, marks: MARKS_457 },
};
/** A 3x3 grid of 1280x696 cells in a 3840x2088 take, column by column, as panes.json logs it. */
const CELLS = [0, 1, 2].flatMap((c) => [0, 1, 2].map((r) => ({ x: c * 1280, y: r * 696, w: 1280, h: 696 })));
const TERMINALS = { file: 'terminals.mp4', width: 3840, height: 2088, views: a.zoomViews(CELLS, { width: 3840, height: 2088 }) };
const plan = (takes = TAKES) => a.planFilm({ beats: beats(), takes, slides: SLIDES });

test('trimTrailing cuts a clip back to its last word plus KEEP_TRAILING and leaves the others alone (bw-jxua)', () => {
  const out = require('./align').trimTrailing([{ file: 'a.wav', duration: 10 }, { file: 'b.wav', duration: 5 }, { file: 'c.wav', duration: 3 }], { 'a.wav': 0.55, 'b.wav': 0.05 });
  assert.deepStrictEqual(out.map((b) => b.duration), [10 - (0.55 - require('./align').KEEP_TRAILING), 5, 3]);
});
const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];
const LONG = { file: 'long-conversation.mp4', width: 3840, height: 2088 };
const SCREEN = { terminals: TERMINALS, sections23: { file: 's23.mp4', width: 3840, height: 2016 }, sections457: { file: 's457.mp4', width: 3840, height: 2016 } };
const ARGS = (p, inputs = SCREEN) =>
  a.filmArgs({ plan: p, inputs: { [a.LONG_CONVERSATION]: LONG, ...inputs }, slidesDir: 'slides', slideFiles: Object.fromEntries(SLIDES.map((s) => [s.id, s.file])), narrationDir: 'narration', srt: 'take/film-work/captions.srt', out: 'take/film.mp4' });
const near = (x, y) => Math.abs(x - y) < 1e-6;
/** The tail after beat `n` (1-based): the breath at a section boundary, the short tail inside a section (bw-acee). */
const tail = (n) => a.tailAfter(beats(), n - 1);

test('the plan runs sections 0 to 9 (no 4: State is part of 3; no 8: the loop is cut) in order, back to back, then the title card', () => {
  const p = plan();
  const sections = p.segments.map((s) => s.section);
  assert.deepStrictEqual([...new Set(sections)], [0, 1, 2, 3, 5, 6, 7, 9]);
  assert.deepStrictEqual(sections, [...sections].sort((x, y) => x - y), 'never back to an earlier section');
  let t = 0;
  for (const s of p.segments) {
    assert.ok(near(s.start, t), `segment for beat ${s.beat} starts where the last ended`);
    t += s.duration;
  }
  assert.ok(near(p.title.start, t));
  assert.strictEqual(p.title.slide, 'title-card');
  assert.ok(near(p.duration, t + p.title.duration));
});

test("each narration clip starts at its beat's start and ends inside its beat", () => {
  const p = plan();
  assert.strictEqual(p.clips.length, 20);
  p.clips.forEach((c) => {
    const parts = p.segments.filter((s) => s.beat === c.beat);
    const begin = parts[0].start;
    const end = parts.at(-1).start + parts.at(-1).duration;
    assert.ok(near(c.start, begin + (parts[0].lead ?? 0)), `clip ${c.file}`);
    assert.ok(c.start + c.duration + tail(c.beat) <= end + 1e-9, `${c.file} ends inside its beat`);
  });
});

test("the opening title card is silent for its viewer minimum before section 0's narration starts (bw-uxha)", () => {
  const { viewerMinimum, slideCounts } = require('./pacing');
  const p = plan();
  const title = SLIDES.find((s) => s.id === 'opening-title');
  const minimum = viewerMinimum(slideCounts(title));
  const first = p.clips[0];
  assert.strictEqual(p.segments[0].slide, 'opening-title');
  assert.ok(first.start + 1e-9 >= minimum, `narration starts at ${first.start}s, before the title's viewer minimum ${minimum}s`);
  assert.ok(near(p.segments[0].lead, minimum), 'the hold is the plan\'s lead-in rule');
  // The card no longer lasts the whole clip (bw-znuy), nor the first sentence (bw-bhnp): the hold and its entrance, then the quote slide (below).
  assert.ok(near(p.segments[0].duration, minimum + a.ENTRANCE.seconds), 'the card lasts the hold and the time its entrance took');
  // The rest of the film shifts by the hold: the next beat starts where this one's narration and tail end.
  assert.ok(near(p.clips[1].start, first.start + first.duration + tail(1)));
  const last = p.segments.filter((s) => s.beat === 1).at(-1);
  assert.ok(near(p.segments.find((s) => s.beat === 2).start, last.start + last.duration), 'the second beat follows the footage');
  assert.ok(pacingReport(p).every((r) => !r.short), 'no beat goes short');
});

// Pacing by the viewer (bw-jtrb): pacing.js's rule applied to the plan.
const { pacingReport } = require('./pacing');

test('a take faster than its beat needs holds its last frame, and every segment lasts at least the viewer minimum', () => {
  // beat 7's last mark ("questions") runs to the next filmed mark: 1s of footage against half a clip of ~18s.
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { ...MARKS_23, spec: 11 } } });
  const read = p.segments.find((s) => s.take === 'sections23' && s.from === 10);
  assert.ok(near(read.to - read.from, 1));
  assert.ok(read.hold > 5, 'the frame is held');
  assert.strictEqual(read.speed, undefined);
  for (const s of p.segments.filter((x) => !x.variant)) assert.ok(s.duration + 1e-6 >= s.viewer, `beat ${s.beat} lasts its viewer minimum`);
});

test('a take slower than its beat needs is played faster, and the film plays it so', () => {
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { ...MARKS_23, spec: 40, review: 41, plan: 42, state: 43, graph: 44 } } });
  const read = p.segments.find((s) => s.take === 'sections23' && s.from === 10);
  assert.ok(read.speed > 1 && read.speed <= 3, `speed ${read.speed}`);
  assert.strictEqual(read.hold, 0);
  assert.match(filterOf(ARGS(p)), new RegExp(`setpts=PTS/${read.speed}`));
});

test('the pacing report has a row per beat with the app, narration and viewer times, and flags no beat of the film as short', () => {
  const rows = pacingReport(plan());
  assert.strictEqual(rows.length, 20);
  assert.ok(rows.every((r) => r.narration > 0 && r.viewer > 0));
  assert.ok(rows.some((r) => r.app !== null) && rows.some((r) => r.app === null));
  assert.deepStrictEqual(rows.filter((r) => r.short), []);
});

test('each slide is shown once, in the order and section the script directs; the strips are no slide of their own', () => {
  const p = plan();
  const shown = [...p.segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => ({ id: s.slide, section: s.section })), { id: p.title.slide, section: 9 }];
  // A caption (the long conversation's figures) is laid over its footage, not shown as a slide of its own.
  const directed = SLIDES.filter((s) => !s.variantOf && s.kind !== 'strip' && s.kind !== 'caption').map((s) => ({ id: s.id, section: s.section }));
  assert.deepStrictEqual(shown, directed);
  const byBeat = Object.fromEntries(p.segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => [s.slide, s.beat]));
  assert.deepStrictEqual(
    [byBeat['opening-title'], byBeat['terminals-zoom'], byBeat['failure-many-windows'], byBeat['failure-dice-roll'], byBeat['five-things'], byBeat['gates-flow']],
    [1, 3, 4, 5, 6, 14],
  );
  assert.ok(!p.segments.some((s) => /basis|loop|pilot/.test(s.slide ?? '')), 'no BASIS, loop or PILOT slide');
});

test('the quotes: a blank slide, each quote fading in on its words and staying', () => {
  const p = plan();
  const { wordTimes, cueAt } = require('./cues');
  const b = beatOf(4);
  const parts = p.segments.filter((s) => s.beat === 4);
  assert.deepStrictEqual(parts.map((s) => [s.slide, Boolean(s.variant)]), [['failure-many-windows', false]], 'one blank slide for the beat');
  const times = wordTimes(b.text, b.duration);
  assert.deepStrictEqual(parts[0].captions.map((c) => c.slide), ['failure-many-windows-1', 'failure-many-windows-2']);
  // The first quote is up from the slide's start, not blank until its words (bw-znuy); the second fades in on its words.
  assert.ok(parts[0].captions[0].at === 0 && near(parts[0].captions[1].at, cueAt(times, "couldn't even remember")), JSON.stringify(parts[0].captions));
  assert.ok(cueAt(times, 'like a quarterback') > 1.5, 'it was blank for those seconds before');
  const filter = filterOf(ARGS(p));
  const i = p.segments.indexOf(parts[0]);
  for (const c of parts[0].captions) {
    assert.ok(filter.includes(`fade=t=in:st=${c.at.toFixed(3)}:d=${a.CAPTION_FADE}:alpha=1`), `${c.slide} fades in`);
  }
  assert.match(filter, new RegExp(`\\[cap${i}_0\\]\\[capimg${i}_1\\]overlay=x=0:y='[^']*pow\\(2,-10[^']*',format=yuv420p\\[s${i}\\]`), 'the second over the first, rising into place: both stay');
});

test('the close: a blank slide under the close, the title card fading in on its last line', () => {
  const p = plan();
  const b = beatOf(20);
  const parts = p.segments.filter((s) => s.beat === 20);
  assert.deepStrictEqual(parts.map((s) => [s.slide, s.take, s.strip]), [['title-blank', undefined, undefined], ['title-card', undefined, undefined]], 'no UI, no strip');
  assert.ok(near(parts[1].start - parts[0].start, a.phraseAt(b.text, b.duration, "We'd like you")), 'on "We\'d like you to try it for yourself"');
  assert.strictEqual(parts[1].entrance, 'fade', 'the title card, with its art band, fades in over the paper (bw-mcqv, bw-xevr)');
  assert.ok(!parts[1].fadeIn, 'one entrance only');
  const filter = filterOf(ARGS(p));
  const i = p.segments.indexOf(parts[1]);
  assert.match(filter, new RegExp(`fade=t=in:st=0:d=${a.ENTRANCE.fade}:alpha=1[^;]*\\[ent${i}\\]`), 'arrives over the blank');
  assert.strictEqual(p.title.slide, 'title-card', 'and held after the narration');
});

test('the close: the failures return on "fast to start", "slow to finish", "hard to improve", all five answers light together on the first phrase and stay (bw-jptz, bw-zdrm)', () => {
  const { wordTimes, cueAt } = require('./cues');
  const p = plan();
  const b = beatOf(20);
  const [blank, card] = p.segments.filter((s) => s.beat === 20);
  const times = wordTimes(b.text, b.duration);
  const want = [['close-failure-1', 'fast to start'], ['close-failure-2', 'slow to finish'], ['close-failure-3', 'hard to improve'], ['close-answers', 'keeping your agents focused']];
  assert.deepStrictEqual(blank.captions.map((c) => c.slide), want.map(([id]) => id));
  // The first failure's name is up from the close's start, not blank until its words (bw-znuy).
  want.forEach(([id, phrase], k) => assert.ok(near(blank.captions[k].at, k === 0 ? 0 : cueAt(times, phrase)), `${id} on "${phrase}"`));
  assert.ok(blank.captions.every((c, k) => k === 0 || c.at > blank.captions[k - 1].at), 'in the narration\'s order');
  // They stay to the end of the part, which ends where the title card fades in on "We'd like you".
  assert.ok(blank.captions.at(-1).at < blank.duration, 'the last lands before the blank part ends');
  assert.ok(near(card.start - blank.start, a.phraseAt(b.text, b.duration, "We'd like you")));
  const filter = filterOf(ARGS(p));
  const i = p.segments.indexOf(blank);
  want.forEach((_, k) => assert.ok(filter.includes(`[capimg${i}_${k}]`), `caption ${k} is overlaid`));
  assert.match(filter, new RegExp(`\\[cap${i}_2\\]\\[capimg${i}_3\\]overlay=x=0:y='[^']*',format=yuv420p\\[s${i}\\]`), 'each over the earlier: all five stay');
  assert.ok(blank.captions.length === 4 && !blank.captions.some((c) => c.slide === 'close-answers-control'), 'Steering does not wait for its own phrase');
});

test('section 2: the three failures until the first word is named, then the five words one at a time as each is named', () => {
  const p = plan();
  const b = beatOf(6);
  const parts = p.segments.filter((s) => s.beat === 6);
  assert.deepStrictEqual(parts.map((s) => s.slide), ['failures-together', 'five-0', 'five-1', 'five-2', 'five-3', 'five-4', 'five-things']);
  assert.ok(parts.slice(0, 6).every((s) => s.variant) && !parts[6].variant, 'variants, then the five words as the slide itself');
  assert.ok(parts.every((s) => s.section === 2));
  // The three failures crossfade over five seconds into the five things' empty stage from "The Microsoft researchers"
  // (George, 2026-11-21: the five things came in late), well before the answer.
  assert.ok(near(parts[1].start - parts[0].start, a.phraseAt(b.text, b.duration, 'The Microsoft researchers')), 'the crossfade on "The Microsoft researchers"');
  assert.deepStrictEqual(parts[1].crossFrom, { slide: 'failures-together', seconds: 5 });
  const filter = filterOf(ARGS(p));
  const i = p.segments.indexOf(parts[1]);
  assert.match(filter, new RegExp(`fade=t=in:st=0:d=5:alpha=1\\[xin${i}\\]`), 'the empty stage fading in over the failures');
  const { wordTimes, cueAt } = require('./cues');
  const times = wordTimes(b.text, b.duration);
  ['Intent', 'State', 'Boundaries', 'Awareness', 'Steering'].forEach((word, k) => assert.ok(near(parts[k + 2].start - parts[0].start, cueAt(times, word) - a.HIGHLIGHT_LEAD), `${parts[k + 2].slide} ${a.HIGHLIGHT_LEAD} s before "${word}"`));
  assert.ok(near(parts.at(-1).start + parts.at(-1).duration - parts[0].start, b.duration + tail(b.index)), 'all five to the end of the beat');
});

test('the five highlights land HIGHLIGHT_LEAD before each word as heard, whatever the gaps between them (bw-xnsz AC1)', () => {
  const heard = [['Intent,', 14.0], ['State,', 14.9], ['Boundaries,', 16.3], ['Awareness,', 17.2], ['Steering.', 19.05]];
  const bs = beats().map((b) => (b.index === 6 ? { ...b, duration: 24, words: heard.map(([w, s]) => ({ w, s, e: s + 0.4 })) } : b));
  const p = a.planFilm({ beats: bs, takes: TAKES, slides: SLIDES });
  const parts = p.segments.filter((s) => s.beat === 6);
  const lit = parts.slice(2, 7).map((s) => Math.round((s.start - parts[0].start) * 1000) / 1000);
  assert.deepStrictEqual(lit.slice(0, 5), heard.map(([, s]) => Math.round((s - a.HIGHLIGHT_LEAD) * 1000) / 1000));
});

test('each of the five goes straight into the IDE: no failure recalled before it', () => {
  const p = plan();
  assert.deepStrictEqual(p.segments.filter((s) => s.recall), []);
  for (const beat of [7, 14, 16, 18]) {
    const [first] = p.segments.filter((s) => s.beat === beat);
    assert.ok(first.take, `beat ${beat} opens on its footage`);
    assert.strictEqual(p.clips.find((c) => c.beat === beat).start, first.start, 'with its narration');
  }
});

test('the strip of the five words runs along the top of sections 3 to 7, the current one lit, the picture scaled down beneath it', () => {
  const p = plan();
  for (const s of p.segments) {
    // Section 3 is Intent and State: Intent alone through the plan, then State beside it from "This is State". The
    // close (9) is a blank slide and the title card: no strip.
    const state = s.section === 3 && s.beat >= 11;
    const want = state ? 'strip-0-1' : { 3: 'strip-0', 5: 'strip-2', 6: 'strip-3', 7: 'strip-4' }[s.section];
    assert.strictEqual(s.strip, want, `beat ${s.beat} in section ${s.section}`);
  }
  // Beat 7 is two marks (the request, the questions), 8-10 one segment each, 11-13 the State beats and Sling epic.
  assert.deepStrictEqual(
    p.segments.filter((s) => s.beat >= 7 && s.beat <= 13).map((s) => s.strip),
    ['strip-0', 'strip-0', 'strip-0', 'strip-0', 'strip-0', 'strip-0-1', 'strip-0-1', 'strip-0-1'],
  );
  const filter = filterOf(ARGS(p));
  // A slide is scaled down beneath the strip; a take's picture is drawn under it directly (bw-vjme: nothing scaled after).
  const slide = p.segments.findIndex((s) => s.strip && !s.take);
  assert.ok(filter.includes(`[q${slide}]scale=-2:${1080 - STRIP_HEIGHT},setsar=1,pad=1920:1080:(ow-iw)/2:${STRIP_HEIGHT}:`), 'a slide beneath the strip');
  assert.ok(filter.includes(`[r${slide}][strip${slide}]overlay=0:0:shortest=1,format=yuv420p[s${slide}]`), 'the strip over it');
  const take = p.segments.findIndex((s) => s.strip && s.take);
  assert.ok(filter.includes(`[q${take}][strip${take}]overlay=0:0:shortest=1,format=yuv420p[s${take}]`), 'the strip over a take drawn under it');
  assert.ok(!filter.includes(`[q${take}]scale=`), 'the take is not scaled again beneath the strip');
  assert.strictEqual(filter.match(/\]overlay=0:0:shortest=1,format=yuv420p\[s\d+\]/g).length, p.segments.filter((s) => s.strip).length);
});

test('the lit word moves by a half-second crossfade of the strips at every section change and when State lights (bw-fymg)', () => {
  const p = plan();
  const changes = p.segments.map((s, i) => [s, i]).filter(([s, i]) => s.strip && i > 0 && p.segments[i - 1].strip && p.segments[i - 1].strip !== s.strip);
  assert.ok(changes.length >= 4, 'Intent to State, then sections 3 to 5 to 6 to 7 change the strip');
  assert.ok(changes.some(([s]) => s.strip === 'strip-0-1'), 'State lighting beside Intent is one of them');
  for (const [s, i] of changes) assert.strictEqual(s.stripFrom, p.segments[i - 1].strip, `segment ${i} names the strip it fades from`);
  assert.strictEqual(p.segments.filter((s) => s.stripFrom).length, changes.length, 'and no other segment does');
  const filter = filterOf(ARGS(p));
  for (const [, i] of changes) {
    assert.ok(filter.includes(`fade=t=in:st=0:d=${a.STRIP_FADE}:alpha=1[stripnew${i}]`), `segment ${i}: the new strip fades in`);
    assert.ok(filter.includes(`[stripold${i}][stripnew${i}]overlay=0:0:shortest=1,format=yuv420p[strip${i}]`), `segment ${i}: over the old one`);
  }
  assert.strictEqual(a.STRIP_FADE, 0.5);
});

test('the takes are filmed to the narration: each beat held for its clip and the tail', () => {
  const holds = a.footageHolds(beats());
  assert.deepStrictEqual(Object.keys(holds.sections23), ['request', 'questions', 'spec', 'review', 'plan', 'state', 'graph'], 'filmed in the order the film shows them');
  // The close is a blank slide and the title card: nothing of the take after Steering.
  assert.deepStrictEqual(Object.keys(holds.sections457), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide']);
  // The Intent beat shows two marks (the request, then the questions), each held for half of the beat.
  const intent = Math.round(((17.985 + tail(7)) / 2) * 1000) / 1000;
  assert.ok(near(holds.sections23.request, intent) && near(holds.sections23.questions, intent), `request ${holds.sections23.request}, questions ${holds.sections23.questions}`);
  // The plan beat is held past its narration while the question stays up for its viewer minimum (bw-zpxm).
  assert.ok(holds.sections23.plan >= 15.86 + tail(10), `plan ${holds.sections23.plan}`);
  assert.ok(near(holds.sections23.state, 15.715 + tail(11)), `state ${holds.sections23.state}`);
  assert.ok(near(holds.sections23.graph, 11.985 + tail(12)), `graph ${holds.sections23.graph}`);
  assert.ok(near(holds.sections457.sling, 21.09 + tail(13)), `sling ${holds.sections457.sling}`);
  assert.ok(near(holds.sections457.parallel, 10.105 + tail(14)), `parallel ${holds.sections457.parallel}`);
  // The trust beat's footage starts after the diagram, on "You can set up your rules": only that much is filmed.
  const rules = a.phraseAt(beatOf(15).text, 18.095, 'You can set up your rules');
  assert.ok(near(holds.sections457.trust, 18.095 + tail(15) - rules), `trust ${holds.sections457.trust}`);
  assert.ok(near(holds.sections457.aware, 10.655 + tail(16)), `aware ${holds.sections457.aware}`);
  // Filmed to those holds, every beat's footage is as long as its narration needs: no beat holds a frozen frame.
  const filmed = plan({ ...TAKES, sections23: { duration: 1e9, cursor: true }, sections457: { duration: 1e9, cursor: true } });
  // (The opening's Now board reuses the Awareness footage and holds its last frame for what its longer narration needs more.)
  for (const s of filmed.segments.filter((x) => x.take && x.take !== a.LONG_CONVERSATION && x.beat > 1)) assert.ok(s.hold < 1e-6, `beat ${s.beat} holds ${s.hold}s`);
});

test('the cold open is the title card; the terminals zoom out on "Four" and "Eight" right before the quotes slide', () => {
  const p = plan();
  const cold = p.segments.filter((s) => s.section === 0);
  assert.deepStrictEqual(cold.map((s) => [s.beat, s.slide, s.take]), [[1, 'opening-title', undefined], [1, 'opening-quote', undefined]], 'the title card, then the quote slide under the narration (bw-bhnp)');
  const [zoom] = p.segments.filter((s) => s.beat === 3);
  assert.deepStrictEqual([zoom.slide, zoom.section], ['terminals-zoom', 1]);
  assert.strictEqual(p.segments.find((s) => s.beat === 4).slide, 'failure-many-windows', 'the quotes follow the zoom-out');
  assert.ok(near(zoom.duration, DURATIONS[2] + tail(3)), 'as long as its clip and the tail');
  // "One terminal. Adorable. (beat) Four: ... (beat) Eight. ...": Four after the first part and its pause, Eight later.
  assert.ok(zoom.zoom.four > 1.5 && zoom.zoom.four < zoom.zoom.eight && zoom.zoom.eight < zoom.duration, JSON.stringify(zoom.zoom));
  assert.throws(() => a.zoomSteps('One terminal. (beat) Many.', 5), /Four.*Eight/);
  const args = ARGS(p);
  assert.strictEqual(args.filter((x, i) => x === '-i' && args[i + 1] === 'terminals.mp4').length, 1, 'the eight-session take, for the zoom only');
  const filter = filterOf(args);
  assert.match(filter, /zoompan=z='exp\(/);
  const now = require('./camera').shutter(60).at('in', 'on');
  assert.ok(filter.includes(`clip((${now}-(${zoom.zoom.four.toFixed(3)}))`) && filter.includes(`clip((${now}-(${zoom.zoom.eight.toFixed(3)}))`), 'the steps land on Four and Eight');
  assert.ok(filter.includes(aboveCaptions()), 'fitted above the captions, like the slides');
});

test("the zoom's framings: one terminal, the top-left four with the asking session, then the whole grid", () => {
  const v = TERMINALS.views;
  assert.deepStrictEqual([v.canvas.width, v.canvas.height, v.top], [3840, 2160, 36], 'the 3840x2088 take padded to 16:9');
  assert.ok(Math.abs(v.one.z - 3) < 1e-9 && Math.abs(v.four.z - 1.5) < 1e-9 && v.eight.z === 1, JSON.stringify(v));
  assert.deepStrictEqual([v.one.cx, v.one.cy], [640, 348 + 36], "the first cell's centre");
  assert.deepStrictEqual([v.four.cx, v.four.cy], [1280, 696 + 36], 'cells 1, 2, 4 and 5');
  assert.throws(() => a.zoomViews(CELLS.slice(0, 8), { width: 3840, height: 2088 }), /3x3/);
});

test('the zoom starts where most of the sessions are working, not on their start-up', () => {
  assert.strictEqual(a.zoomStart([0, 2, 5, 6, 7, 7]), 3, 'the first second six were working');
  assert.strictEqual(a.zoomStart([0, 3, 5, 4]), 2, 'never six: the busiest second');
  assert.strictEqual(a.zoomStart([]), a.ZOOM.skip);
});

test('the long conversation: the recording plays from the first word until the first figure is spoken, then its slide takes over the whole screen (bw-zdrm)', () => {
  const p = plan();
  const parts = p.segments.filter((s) => s.beat === 2);
  assert.strictEqual(parts.length, 2, 'the chat, then the slide: the chat goes away');
  const [video, slide] = parts;
  const { wordTimes, cueAt } = require('./cues');
  const times = wordTimes(beatOf(2).text, DURATIONS[1]);
  const cut = cueAt(times, 'nineteen percent');
  assert.deepStrictEqual([video.take, video.from, video.volume], [a.LONG_CONVERSATION, a.CHAT_SKIP, 0.13], 'from the first word (bw-znuy), at 0.13 volume (George: 0.25 was still too loud)');
  assert.ok(near(video.start, p.clips.find((c) => c.beat === 2).start), 'from the first word');
  // The chat stops where the figure is spoken: it is on screen no longer, whatever the recording's length.
  assert.ok(near(video.duration, cut) && near(video.to - video.from + video.hold, cut), `${video.duration}s, cut at ${cut}s`);
  assert.ok(video.to <= 23.167 + 1e-9, 'never past the recording');
  assert.ok(!video.captions, 'the figures are not over the console any more: they have the screen to themselves');
  // The slide holds to the narration's end and its tail, the figures fading in centred on it as spoken.
  assert.strictEqual(slide.slide, 'failure-long-conversation');
  assert.ok(near(slide.start, video.start + video.duration) && near(video.duration + slide.duration, DURATIONS[1] + tail(2)), 'the beat keeps its length');
  assert.deepStrictEqual(slide.captions.map((c) => c.slide), ['figure-slower', 'figure-faster']);
  assert.ok(near(slide.captions[0].at, 0) && near(slide.captions[1].at, cueAt(times, 'twenty percent') - video.duration), JSON.stringify(slide.captions));
  const filter = filterOf(ARGS(p));
  const i = p.segments.indexOf(slide);
  for (const c of slide.captions) assert.ok(filter.includes(`fade=t=in:st=${c.at.toFixed(3)}:d=${a.CAPTION_FADE}:alpha=1`), `${c.slide} fades in on its words`);
  assert.match(filter, new RegExp(`\\[cap${i}_0\\]\\[capimg${i}_1\\]overlay=x=0:y='[^']*',format=yuv420p\\[s${i}\\]`), 'the second figure under the first: both stay to the end');
  // The chat gives way to the slide through the themed in-between frame, not a crossfade.
  assert.ok(slide.through && slide.crossfade === a.THROUGH.seconds, `${slide.crossfade}`);
});

test('the long conversation opens zoomed to the chat\'s width, following it down, then zooms out to twice that width from 12.3 s to 17.3 s', () => {
  const p = plan();
  const video = p.segments.find((s) => s.take === a.LONG_CONVERSATION);
  const key = (t) => [...video.camera].reverse().find((k) => k.t <= t);
  const width = (k) => 1 / k.z; // the share of the screen's width in view
  // The chat's widest line ends about 35% across (footage/long-conversation.mp4): in, it fills the frame.
  assert.ok(Math.abs(width(key(0)) - a.CHAT_WIDTH) < 1e-9, `zoomed to the chat's width: ${key(0).z}`);
  // On the picture's own canvas (no strip: the whole 16:9 frame, the take centred on it), its left edge on the screen's.
  const canvas = a.canvasOf(3840, 2100, 1920 / 1080);
  const leftOf = (k) => k.cx - canvas.width / k.z / 2;
  // The framing's times are the recording's, moved back by the empty prompt the film skips (bw-znuy).
  const [zoomIn, zoomOut] = [12.3 - a.CHAT_SKIP, 17.3 - a.CHAT_SKIP];
  for (const t of [0, 8, zoomIn, zoomOut, video.duration]) assert.ok(Math.abs(leftOf(key(t)) - canvas.left) < 1, `its left edge on the screen's, no black strip from the padding, at ${t}s: ${leftOf(key(t))} vs ${canvas.left}`);
  assert.ok(key(8).cy > key(0).cy, 'following the conversation down as it grows');
  assert.strictEqual(key(zoomIn).z, key(zoomIn - 1.3).z, 'still in at 12.3 s into the recording (0:34)');
  assert.ok(Math.abs(width(key(zoomOut)) - 2 * a.CHAT_WIDTH) < 1e-9, `twice the chat's width by 17.3 s into the recording (0:39): ${key(zoomOut).z}`);
  assert.ok(Math.abs(key(zoomIn).t - zoomIn) < 1e-9 && Math.abs(key(zoomOut).t - zoomOut) < 1e-9, 'a slow zoom out across those five seconds (the camera eases between the two)');
  assert.strictEqual(key(video.duration).z, key(zoomOut).z, 'held at that framing wherever the chat is cut');
});

test('hand framing at a time: a region reached `at` seconds into the segment, gliding `glide` seconds into it', () => {
  const b = beatOf(2);
  const path = a.handFraming([{ z: 2, x: 0.25, y: 0.5 }, { at: 10, glide: 4, z: 1, x: 0.5, y: 0.5 }], { b, elapsed: 0, canvas: a.canvasOf(3840, 2088), height: 2088 });
  const before = path.find((k) => k.t === 6);
  const after = path.find((k) => k.t === 10);
  assert.ok(before && before.z === 2, `held until 6 s: ${JSON.stringify(path)}`);
  assert.ok(after && after.z === 1, 'arrived at 10 s');
});

test('the request is not cropped (bw-gtru): it holds the same whole-screen view as the questions, so nothing reframes between them', () => {
  const p = plan();
  // The request wraps at 100 columns (spec-chat.js). The whole screen shows the top of the Claude prompt and the bottom where the
  // questions are; both parts hold the one view, so the shot never snaps (it did when one had a crop and the next none).
  const [request, questions] = p.segments.filter((s) => s.beat === 7);
  // Same view, so glideIntoCuts (bw-pekz) has nothing to glide between them.
  assert.deepStrictEqual(request.camera, questions.camera);
  assert.ok(request.camera.every((k) => k.z === 1), `the whole screen: ${JSON.stringify(request.camera)}`);
});

test('a hard cut inside a beat into footage that carries straight on opens on the framing the shot before ended on, then glides (bw-pekz)', () => {
  const { glideIntoCuts, CUT_GLIDE } = require('./assemble');
  const { stateAt } = require('./camera');
  const view = (z, cx) => [{ t: -1, z, cx, cy: 500 }, { t: 1e6, z, cx, cy: 500 }];
  const segs = () => [
    { beat: 7, take: 'a', from: 0, to: 9, camera: view(1.76, 1092) },
    { beat: 7, take: 'a', from: 9, to: 20, camera: [{ t: -1, z: 1.6, cx: 1200, cy: 530 }, { t: 5, z: 1.6, cx: 1200, cy: 530 }, { t: 5.8, z: 1, cx: 1900, cy: 1000 }, { t: 1e6, z: 1, cx: 1900, cy: 1000 }] },
  ];
  const s = segs();
  glideIntoCuts(s);
  const k = (t) => stateAt(s[1].camera, t);
  assert.strictEqual(k(0).z, 1.76, 'the first frame is the previous shot\'s last: no snap');
  assert.ok(Math.abs(k(CUT_GLIDE).z - 1.6) < 1e-9 && k(CUT_GLIDE).cx === 1200, 'its own framing is reached in CUT_GLIDE seconds');
  assert.strictEqual(k(5.8).z, 1, 'a later framing of the shot is kept');
  // A shot that was already on the same view, a cut into other footage, one that dissolves, and one at a beat's start are left alone.
  const same = [{ beat: 7, take: 'a', from: 0, to: 9, camera: view(1.6, 1200) }, { beat: 7, take: 'a', from: 9, to: 20, camera: view(1.6, 1200) }];
  const jump = [{ beat: 7, take: 'a', from: 0, to: 9, camera: view(1.76, 1092) }, { beat: 7, take: 'a', from: 30, to: 40, camera: view(1.6, 1200) }];
  const fade = segs(); fade[1].crossfade = 0.7;
  const next = segs(); next[1].beat = 8;
  for (const [name, set] of [['same view', same], ['other footage', jump], ['dissolve', fade], ['next beat', next]]) {
    const before = JSON.stringify(set[1].camera);
    glideIntoCuts(set);
    assert.strictEqual(JSON.stringify(set[1].camera), before, `${name}: unchanged`);
  }
  // A wait played faster reaches its framing that much sooner in the film: the glide is CUT_GLIDE film seconds.
  const fast = segs(); fast[1].speed = 2;
  glideIntoCuts(fast);
  assert.ok(Math.abs(stateAt(fast[1].camera, CUT_GLIDE * 2).z - 1.6) < 1e-9, 'footage time: twice as far for a wait at 2x');
});

test('a wait cut that leaves nothing before the next part drops that piece: no take segment without a frame of footage', () => {
  // take-2 (2026-11-21): the parallel beat's wait was cut at 3.4-7.8s, and its `until` ("and its own copy") fell before
  // the piece after the cut began. That piece became `-ss 28.233 -t 0.000`, which ffmpeg reads as no limit: the rest of
  // the take played on and every later scene showed the wrong footage.
  const takes = { ...TAKES, sections457: { ...TAKES.sections457, cuts: { parallel: [[3.4, 7.8]] } } };
  const p = plan(takes);
  for (const s of p.segments.filter((x) => x.take)) assert.ok(s.to - s.from >= 1 / 30, `beat ${s.beat}: ${s.from}-${s.to}`);
  const args = ARGS(p);
  assert.ok(!args.some((x, i) => x === '-t' && Number(args[i + 1]) < 1 / 30), 'no input opened for less than a frame');
  const b14 = p.segments.filter((s) => s.beat === 14);
  assert.ok(near(b14.reduce((n, s) => n + s.duration, 0), DURATIONS[13] + tail(14)), 'the beat keeps its length');
});

test('no pointer over Intent\'s request and questions: the drawn pointer skips the typing, the pick and the ticks (George, 2026-11-21)', () => {
  const clicks = [
    { t: 1, label: 'Type I need to build a hello world app...' },
    { t: 9, label: 'Pick Command line' },
    { t: 12, label: 'Tick Greet by name' },
    { t: 20, label: 'Preview docs/spec.md' },
    { t: 30, label: 'Type /plan-epic from docs/spec.md' },
  ];
  assert.deepStrictEqual(a.pointerClicks('sections23', clicks).map((c) => c.label), ['Preview docs/spec.md', 'Type /plan-epic from docs/spec.md']);
  assert.deepStrictEqual(a.pointerClicks('sections457', clicks), clicks, 'the other take draws every one');
});

test('every cut is a 0.8 s fade through a themed in-between frame (a slide into a slide, 0.3 s crossfade), except into the reroll, into a fade and within continuous footage (George, 2026-11-21, bw-zdrm)', () => {
  // bw-acee: also not between beats of one section, where the cut is hard.
  const p = plan();
  const segs = p.segments;
  const continuous = (a, b) => a.take && a.take === b.take && Math.abs(b.from - a.to) < 1e-3;
  const sameSection = (a, b) => a.beat !== b.beat && a.section === b.section;
  const want = segs.map((s, i) => i > 0 && s.slide !== 'failure-dice-roll-reroll' && !s.crossFrom && !s.fadeIn && !continuous(segs[i - 1], s) && !sameSection(segs[i - 1], s));
  assert.deepStrictEqual(segs.map((s) => Boolean(s.crossfade)), want, JSON.stringify(segs.map((s) => [s.beat, s.slide ?? s.take, s.crossfade])));
  assert.ok(want.filter(Boolean).length >= 12, 'most cuts');
  const reroll = segs.find((s) => s.slide === 'failure-dice-roll-reroll');
  assert.ok(!reroll.crossfade, 'the Mona Lisa cut stays hard');
  const filter = filterOf(ARGS(p));
  const fades = filter.match(/fade=t=out:st=0:d=[\d.]+:alpha=1\[xf\d+\]/g) ?? [];
  assert.strictEqual(fades.length, want.filter(Boolean).length, 'one dissolve per crossfaded cut');
  // A slide into a slide dissolves in 0.3 s, so the two slides' text is not laid over each other for 0.7 s (bw-pekz).
  segs.forEach((s, i) => {
    if (s.crossfade) assert.strictEqual(s.crossfade, segs[i - 1].slide && s.slide ? 0.3 : a.THROUGH.seconds, `segment ${i} (${s.slide ?? s.take})`);
    // A scene change is a fade through the theme's frame, not a crossfade (bw-zdrm); only a slide into a slide dissolves.
    assert.strictEqual(Boolean(s.through), Boolean(s.crossfade && !(segs[i - 1].slide && s.slide)), `segment ${i} (${s.slide ?? s.take}) fades through`);
  });
  assert.ok(segs.some((s, i) => s.crossfade === 0.3 && segs[i - 1].slide && s.slide), 'some slide-to-slide cut is the short one');
  const through = segs.filter((s) => s.through).length;
  assert.ok(through >= 8, `most scene changes fade through the in-between frame: ${through}`);
  assert.strictEqual(filter.match(/\[plate\d+\]/g).length, 2 * through, 'a plate for each of them (made, then overlaid)');
  assert.strictEqual(filter.match(/\[th\d+\]/g).length, 2 * through, 'under the last frame fading out');
  // bw-xevr: a slide (cream paper) on either side of the cut fades through the slides' paper with the template's blue rule; footage into
  // footage still fades through Dark Modern's panel grey with its focus blue, so footage never fades through a flash of cream.
  const slideShot = (x) => Boolean(x.slide) && !x.take;
  const papers = segs.filter((s, i) => s.through && (slideShot(segs[i - 1]) || slideShot(s)));
  assert.ok(papers.length >= 4 && papers.length < through, `some cuts through paper, some through the dark: ${papers.length} of ${through}`);
  assert.ok(papers.every((s) => s.plate === 'paper') && segs.filter((s) => s.through && s.plate !== 'paper').length === through - papers.length, 'the plate follows what is on either side');
  assert.strictEqual(ARGS(p).filter((x) => x === a.throughPlate(true)).length, papers.length, 'a paper plate for each cut with a slide beside it');
  assert.strictEqual(ARGS(p).filter((x) => x === a.throughPlate()).length, through - papers.length, 'a dark plate for the rest');
  assert.ok(a.throughPlate().includes(`color=c=${THEME.panel}:`) && a.throughPlate().includes(`color=${THEME.accent}:t=fill`), a.throughPlate());
  assert.ok(a.throughPlate(true).includes('color=c=0xf3ebdd:') && a.throughPlate(true).includes('color=0x2971c6:t=fill'), a.throughPlate(true));
  assert.strictEqual(a.duration ?? p.duration, p.duration, 'the film keeps its length: the narration stays in step');
  // The held frame outlasts its fade, so its last frame -- which overlay repeats for the rest of the shot -- is fully
  // transparent. Trimmed to the fade's length, that frame was still ~5% opaque: a ghost of the previous shot (YAVG 26
  // over black, not 16; George, 2026-11-21).
  for (const chain of filter.split(';').filter((c) => /\[xf\d+\]$/.test(c))) {
    const held = Number(/trim=duration=([\d.]+)/.exec(chain)[1]);
    const fade = Number(/fade=t=out:st=0:d=([\d.]+)/.exec(chain)[1]);
    assert.ok(held >= fade + 2 / require('./frame').OUTPUT.fps - 1e-3 /* the duration is written to the millisecond */, `the held frame lasts past its fade: ${chain}`);
    assert.ok(chain.indexOf('trim=duration') < chain.indexOf('fade=t=out'), 'trimmed, then faded, so it ends transparent');
  }
});

test('the tail after a beat depends on the cut: short inside a section, a breath at a section boundary (bw-acee)', () => {
  const bs = beats();
  assert.ok(a.HARD_TAIL <= 0.3 + 1e-9 && a.BREATH_TAIL >= 1.2 && a.BREATH_TAIL <= 1.5 + 1e-9);
  const kinds = bs.map((b, i) => (i === bs.length - 1 || a.SECTION_OF[bs[i + 1].slug] !== a.SECTION_OF[b.slug] ? 'boundary' : 'inside'));
  assert.ok(kinds.includes('boundary') && kinds.includes('inside'), 'the script has both kinds of cut');
  kinds.forEach((k, i) => assert.strictEqual(a.tailAfter(bs, i), k === 'boundary' ? a.BREATH_TAIL : a.HARD_TAIL, `beat ${i + 1} (${k})`));
  // The gap before the next clip is the tail: each clip starts where the last beat ended.
  const p = plan();
  p.clips.slice(0, -1).forEach((c, i) => {
    const gap = p.clips[i + 1].start - (c.start + c.duration);
    // The plan beat (10) runs on past its tail while its question stays up for its viewer minimum (bw-zpxm).
    const planEnd = i === 9 ? a.holdAfterEnd(a.BEAT_SOURCES[9][0].holdAfter, bs[9]) - bs[9].duration : 0;
    assert.ok(near(gap, a.tailAfter(bs, i)) || (i === 4 && near(gap, a.REROLL_HOLD)) || (i === 9 && near(gap, planEnd)), `beat ${i + 1}: gap ${gap} for a ${kinds[i]} cut ${JSON.stringify(p.segments.filter((s) => s.beat === i + 1).map((s) => [s.slide ?? s.take, s.mark, s.start, s.duration, s.viewer, s.hold]))}`);
  });
});

test('a long recording is cut where the first figure is spoken, not played whole (bw-zdrm)', () => {
  const usual = plan();
  const longer = plan({ ...TAKES, [a.LONG_CONVERSATION]: { duration: 60, cursor: false } });
  const shorter = plan({ ...TAKES, [a.LONG_CONVERSATION]: { duration: 10, cursor: false } });
  const [video] = longer.segments.filter((s) => s.beat === 2);
  const [short] = shorter.segments.filter((s) => s.beat === 2);
  assert.ok(near(video.duration, usual.segments.find((s) => s.beat === 2).duration) && near(short.duration, video.duration), 'the chat goes away on the same word whatever the recording\'s length');
  assert.ok(near(video.to - video.from, video.duration) && video.hold === 0, 'a longer recording plays right up to it, nothing held');
  assert.ok(near(short.to, 10) && near(short.hold, short.duration - (10 - a.CHAT_SKIP)), `a shorter one holds its last frame to it: ${short.hold}s`);
});

test("the recording's own sound is mixed at 0.13 volume over its stretch of the film, under the narration", () => {
  const p = plan();
  const video = p.segments.find((s) => s.take === a.LONG_CONVERSATION);
  const args = ARGS(p);
  const at = args.flatMap((x, i) => (x === '-i' ? [args[i + 1]] : [])).indexOf('long-conversation.mp4');
  const filter = filterOf(args);
  assert.ok(filter.includes(`[${at}:a]atrim=start=${a.CHAT_SKIP - a.CHAT_SKIP}:end=${video.to - video.from},asetpts=PTS-STARTPTS,volume=0.13`), filter.slice(0, 400));
  assert.ok(filter.includes(`adelay=${Math.round(video.start * 1000)}:all=1[fx`), 'placed where its picture is');
  assert.ok(filter.includes(`amix=inputs=${p.clips.length + 1}:`), 'mixed with the narration');
  assert.throws(() => a.phraseAt('One. (beat) Two.', 3, 'Three'), /never starts a phrase with "Three"/);
});

test('the dice roll: the narration over the first Mona Lisa, a second for "roll again and hope" to land, then the reroll for three', () => {
  // bw-acee: held for five, bw-abkd: for three now (REROLL_HOLD), the name kept.
  const p = plan();
  const [first, reroll] = p.segments.filter((s) => s.beat === 5);
  assert.strictEqual(first.slide, 'failure-dice-roll');
  // A hard cut right on "hope" (George, 2026-11-21), the reroll held for the film's one deliberate silence: the clip and three seconds (bw-acee, bw-abkd).
  const { wordTimes, cueAt } = require('./cues');
  assert.ok(near(first.duration, cueAt(wordTimes(beatOf(5).text, DURATIONS[4]), 'hope')), `cut on "hope": ${first.duration}`);
  assert.deepStrictEqual([reroll.slide, reroll.variant], ['failure-dice-roll-reroll', true]);
  assert.ok(near(first.duration + reroll.duration, DURATIONS[4] + 3), 'the reroll to the clip and three seconds');
  assert.strictEqual(a.REROLL_HOLD, 3);
  assert.ok(!reroll.crossFrom && !reroll.fadeIn, 'a hard cut, no crossfade');
  assert.ok(beats()[4].text.trimEnd().endsWith('and hope.'), 'the last line before the reroll');
  assert.ok(near(p.segments.find((s) => s.beat === 6).start, reroll.start + reroll.duration), 'then the five things, on the three together');
  const reroller = SLIDES.find((s) => s.id === 'failure-dice-roll-reroll');
  assert.ok(ARGS(p).some((x) => x.replace(/\\/g, '/').endsWith(reroller.image.file)), 'drawn from its own picture');
});

test('the dice roll pushes in slowly on the picture from "What comes back", the quote fading out, her face filling the frame by the reroll', () => {
  const p = plan();
  const [first, reroll] = p.segments.filter((s) => s.beat === 5);
  const { wordTimes, cueAt } = require('./cues');
  const at = cueAt(wordTimes(beatOf(5).text, DURATIONS[4]), 'What comes back');
  const cam = first.picture.camera;
  const z = (t) => require('./camera').stateAt(cam, t);
  assert.strictEqual(z(0).z, 1, 'the whole slide first');
  assert.strictEqual(z(at).z, 1, 'until "What comes back"');
  const end = z(first.duration);
  // Head and shoulders (George, 2026-11-21: a little less than her head alone): a view about 360 rows tall; the canvas is twice the
  // slide. The picture is the template's figure slide's (bw-xevr: x 128, y 150, 740 tall, 2:3), so her face is about (375, 354) of 1920x1080.
  assert.ok(end.z >= 2.8 && end.z <= 3.2, `head and shoulders by the switch: ${end.z}`);
  assert.ok(Math.abs(end.cx - 749) < 40 && Math.abs(end.cy - 709) < 40, `centred on her head and shoulders: ${end.cx}, ${end.cy}`);
  assert.ok(z(at + (first.duration - at) / 2).z > 1.3, 'a slow push all the way to the switch');
  assert.strictEqual(first.picture.text, 'failure-dice-roll-text');
  assert.ok(near(first.picture.fadeAt, at), 'the quote starts fading as the push starts');
  // The reroll framed exactly as the push ends, so the head's outline (the same painting) lines up across the cut.
  const r = reroll.picture.camera;
  assert.ok(r.length === 1 && Math.abs(r[0].z - end.z) < 1e-9 && Math.abs(r[0].cx - end.cx) < 1e-6 && Math.abs(r[0].cy - end.cy) < 1e-6, JSON.stringify(r));
  const filter = filterOf(ARGS(p));
  assert.match(filter, new RegExp(`fade=t=out:st=${first.picture.fadeAt.toFixed(3)}:d=\\d+(\\.\\d+)?:alpha=1`), 'the quote fades out');
  assert.ok(ARGS(p).some((x) => /^color=c=0x[0-9a-f]{6}:s=3840x2160/.test(x)), 'drawn on a 4K canvas, so the push stays sharp');
});

test("the takes' beats are cut where the take logged each beat, else at the holds it was filmed to", () => {
  const holds = a.footageHolds(beats()).sections23;
  const scripted = plan({ ...TAKES, sections23: { duration: 1e9, cursor: true } }).segments.filter((s) => s.take === 'sections23');
  let t = 0;
  assert.deepStrictEqual(scripted.map((s) => [s.from, s.to]), Object.values(holds).map((h) => [t, (t += h)]), 'laid end to end');
  // (Beat 1 shows the Now board under the opening's narration: it reuses the Awareness footage and cuts nothing of its own.)
  const cut = plan().segments.filter((s) => s.take === 'sections457' && s.beat > 1).map((s) => [s.beat, s.from, s.to]);
  // The parallel beat's footage stops where the gates diagram comes up, on "and its own copy".
  const branch = a.phraseAt(beatOf(14).text, 10.105, 'and its own copy');
  const decide = a.footageHolds(beats()).sections457.decide;
  // The verify beat (bw-uzuy): the board up to "Beadweaver rebuilds", the timelapse of the wait (no cuts logged: the mark's first
  // 8 seconds), then the decision screen from where its words are spoken (no cue time logged) to the next mark.
  const rebuilds = Math.round((55 + a.phraseAt(beatOf(18).text, 15.49, 'Beadweaver rebuilds')) * 1000) / 1000;
  // The decision screen's footage runs to the next mark at most: the beat trims what its narration does not need.
  const screen = cut.find(([b, f]) => b === 18 && f > 55 && Math.abs(f - rebuilds) < 1e-3);
  assert.ok(screen && screen[2] > rebuilds && screen[2] <= 75, `the decision screen from ${rebuilds}: ${JSON.stringify(screen)}`);
  assert.deepStrictEqual(cut.filter((c) => c !== screen).map(([b, f, t]) => [b, Math.round(f * 1000) / 1000, Math.round(t * 1000) / 1000]), [[13, 0, 15], [14, 15, Math.round((15 + branch) * 1000) / 1000], [15, 20, 25], [16, 25, 40], [17, 40, 55], [18, 55, rebuilds], [18, 55, 63], [19, 75, Math.round((75 + decide) * 1000) / 1000]]);
});

test('Steering (bw-uzuy): the verify run timelapsed to 6 to 8 seconds under "Beadweaver rebuilds", then the decision screen', () => {
  const b18 = beatOf(18);
  const rebuilds = a.phraseAt(b18.text, b18.duration, 'Beadweaver rebuilds');
  // The take logged the wait the narration sat through (3 to 12 s after the mark), and opened the decision screen at 13 s.
  const take = (cuts, extra = {}) => ({ ...TAKES, sections457: { ...TAKES.sections457, cuts: { verify: cuts }, cueAt: { verify: { rebuild: 13 } }, ...extra } });
  const steer = (p) => p.segments.filter((s) => s.beat === 18);
  const p = plan(take([[3, 12]]));
  const parts = steer(p);
  assert.deepStrictEqual(parts.map((s) => (s.timelapse ? 'timelapse' : s.take ? 'take' : s.slide)), ['take', 'take', 'timelapse', 'take'], 'the board before and after the wait, the timelapse, the decision screen');
  const lapse = parts.find((s) => s.timelapse);
  // The wait itself: footage from 3 to 12 s after the mark, 9 s, shown as 8.
  assert.deepStrictEqual([lapse.from, lapse.to], [MARKS_457.verify + 3, MARKS_457.verify + 12]);
  assert.ok(lapse.duration >= 6 && lapse.duration <= 8, `${lapse.duration}s`);
  assert.ok(lapse.speed > 1 && Math.abs(lapse.speed * lapse.duration - 9) < 0.01, `sped up ${lapse.speed}x to fit`);
  assert.ok(near(lapse.start - parts[0].start, rebuilds), 'it starts on "Beadweaver rebuilds"');
  const decision = parts.at(-1);
  assert.strictEqual(decision.from, MARKS_457.verify + 13, "the decision screen from where the take opened it (its cue's time)");
  assert.ok(near(decision.start, lapse.start + lapse.duration), 'right after the timelapse');
  // A long wait is played faster to the same 8 s; a short one is held to 6.
  const long = steer(plan(take([[3, 103]], { duration: 300, marks: { ...MARKS_457, decide: 170 }, cueAt: { verify: { rebuild: 104 } } }))).find((s) => s.timelapse);
  // It gives up what the decision screen's glance needs, so the beat ends on its short tail (bw-acee).
  assert.ok(long.duration >= 6 && long.duration <= 8 && Math.abs(long.speed * long.duration - 100) < 0.01, `${long.duration}s at ${long.speed}x`);
  const rest = steer(plan(take([[3, 103]], { duration: 300, marks: { ...MARKS_457, decide: 170 }, cueAt: { verify: { rebuild: 104 } } })));
  assert.ok(near(rest.at(-1).start + rest.at(-1).duration - rest[0].start, b18.duration + tail(18)), 'the beat ends on its tail');
  const short = steer(plan(take([[3, 6]]))).find((s) => s.timelapse);
  assert.ok(near(short.duration, 6) && !short.speed && near(short.hold, 3), `${short.duration}s, held ${short.hold}s`);
  assert.deepStrictEqual(Object.keys(a.footageHolds(beats()).sections457), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide'], 'the three parts share the one mark');
  assert.ok(near(a.footageHolds(beats()).sections457.verify, b18.duration + tail(b18.index)), 'the take is still held for the whole beat');
});

test('Steering (bw-uzuy): the gates marker in the corner from the verify beat to the Merge click, the lit dot following the piece', () => {
  const p = plan();
  const lit = (n) => p.segments.filter((s) => s.beat === n).map((s) => s.marker);
  assert.deepStrictEqual(lit(18), ['gates-marker-verify', 'gates-marker-verify', 'gates-marker-merge'], 'Verify through the timelapse, the Merge gate on the decision screen');
  assert.deepStrictEqual(lit(19), ['gates-marker-merge'], 'the Merge gate through "You\'re steering"');
  const marked = p.segments.filter((s) => s.marker).map((s) => s.beat);
  assert.deepStrictEqual([...new Set(marked)], [18, 19], 'no other beat carries it');
  assert.deepStrictEqual(p.segments.filter((s) => s.markerFade).map((s) => s.beat), [18], 'it fades in once, on the first marked segment');
  const args = ARGS(p);
  const filter = filterOf(args);
  const file = (id) => SLIDES.find((s) => s.id === id).file;
  assert.ok(args.some((x) => x.endsWith(file('gates-marker-verify'))) && args.some((x) => x.endsWith(file('gates-marker-merge'))), 'both marker stills are inputs');
  const i = p.segments.findIndex((s) => s.marker);
  assert.match(filter, new RegExp(`\\[s${i}\\]\\[mk${i}\\]overlay=0:0:shortest=1,format=yuv420p\\[sm${i}\\]`), 'laid over its segment');
  assert.match(filter, new RegExp(`format=rgba,fade=t=in:st=0:d=${a.CAPTION_FADE}:alpha=1\\[mk${i}\\]`), 'faded in');
  assert.match(filter, new RegExp(`\\[sm${i}\\]`), 'the marked segment is what joins the film');
  assert.strictEqual((filter.match(/\[mk\d+\]/g) ?? []).length, 2 * p.segments.filter((s) => s.marker).length, 'one still laid over each marked segment');
  assert.strictEqual((filter.match(new RegExp(`format=rgba,fade=t=in:st=0:d=${a.CAPTION_FADE}:alpha=1\\[mk`, 'g')) ?? []).length, 1, 'only the first fades in');
});

test("a take's last beat stops at its hold, never on the window closing after it", () => {
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 260 } });
  const decide = p.segments.find((s) => s.take === 'sections457' && s.beat === 19);
  assert.ok(decide.to - decide.from <= a.footageHolds(beats()).sections457.decide + 1e-6, `${decide.from}-${decide.to}, not to the take's end at 260s`);
});

test('a beat whose clip outlasts its footage holds the last frame; a slide lasts its clip and the tail', () => {
  const p = plan();
  const trust = p.segments.find((s) => s.beat === 15 && s.take); // 5s of take after the diagram, for the rest of an 18.095s clip
  const rules = a.phraseAt(beatOf(15).text, 18.095, 'You can set up your rules');
  assert.ok(near(trust.hold, 18.095 + tail(15) - rules - 5), `hold ${trust.hold}`);
  const five = p.segments.find((s) => s.slide === 'five-things');
  assert.ok(near(five.start + five.duration - p.segments.find((s) => s.beat === 6).start, 24.335 + tail(6)));
  assert.strictEqual(p.segments.find((s) => s.beat === 18 && s.take).hold, 0, 'footage longer than its clip is shown as is, or faster');
});

test('Boundaries: the agents running, then the gates diagram on "and its own copy"; the Merge gate lit, then the Gates page in the take', () => {
  const p = plan();
  const parallel = p.segments.filter((s) => s.beat === 14);
  assert.deepStrictEqual(parallel.map((s) => s.take ? 'take' : s.slide), ['take', 'gates-flow']);
  const b14 = beatOf(14);
  assert.ok(near(parallel[1].start - parallel[0].start, a.phraseAt(b14.text, b14.duration, 'and its own copy')), 'the diagram on "and its own copy of the code"');
  assert.ok(parallel[0].duration + 1e-6 >= parallel[0].viewer, `the agents running for at least the viewer minimum: ${parallel[0].duration}s`);
  assert.ok(near(parallel[0].to - parallel[0].from, parallel[0].duration), 'the take cut where the diagram comes up, not run on to the next mark');
  const trust = p.segments.filter((s) => s.beat === 15);
  assert.deepStrictEqual(trust.map((s) => [s.take ? 'take' : s.slide, Boolean(s.variant)]), [['gates-flow', true], ['gates-flow-merge', true], ['take', false]]);
  const b15 = beatOf(15);
  assert.ok(near(trust[1].start - trust[0].start, a.phraseAt(b15.text, b15.duration, "but it can't merge")), 'the Merge gate lit on "but it can\'t merge"');
  assert.ok(near(trust[2].start - trust[0].start, a.phraseAt(b15.text, b15.duration, 'You can set up your rules')), 'the Gates page on "You can set up your rules"');
  assert.strictEqual(trust[2].from, MARKS_457.trust, "the take's trust footage from its mark");
});

test('the trust shot keeps the Gates page\'s left edge and the Merge gate\'s rows in view through the scroll (bw-rzpw)', () => {
  const part = a.BEAT_SOURCES.flat().find((x) => x.take === 'sections457' && x.mark === 'trust');
  assert.strictEqual(part.frames.filter((x) => x.afterPaint === undefined).length, 1, 'one fixed framing for the page: the camera does not follow the scroll away from the page');
  const [f] = part.frames;
  const half = 0.5 / f.z; // the visible half-width / half-height as a share of the screen
  assert.ok(f.x - half <= 0, `the view reaches the screen's left edge (the page's): x ${f.x}, z ${f.z}`);
  // The take scrolls the Merge gate's block to 20% down the view (explainerSections457.demo.ts): its rows run on from there.
  assert.ok(f.y - half <= 0.2 && f.y + half >= 0.7, `the view holds the gate's rows from 20% to 70% down: y ${f.y}, z ${f.z}`);
});

test('a beat with two marks: the request, then the questions, each half of the beat', () => {
  // Filmed to its holds (no marks logged), the take lays the request and the questions end to end.
  const p = plan({ ...TAKES, sections23: { duration: 1e9, cursor: true } });
  const holds = a.footageHolds(beats()).sections23;
  const intent = p.segments.filter((s) => s.beat === 7);
  assert.deepStrictEqual(intent.map((s) => s.from), [0, holds.request]);
  assert.ok(Math.abs(intent[0].duration - holds.request) < 1e-3, `the request for its share: ${intent[0].duration}`);
  assert.ok(Math.abs(intent.at(-1).start + intent.at(-1).duration - intent[0].start - (17.985 + tail(7))) < 0.005, 'the beat lasts its clip and the tail (to the shares\' millisecond rounding)');
});

test('the ffmpeg command overlays the cursor only on the takes that have a clicks.json', () => {
  const p = plan();
  const args = ARGS(p, {
    terminals: TERMINALS,
    sections23: { file: 'take/sections23/recording.mp4', overlay: 'take/sections23/cursor.webm', width: 3840, height: 2100 },
    sections457: { file: 'take/sections457/recording.mp4', width: 3840, height: 2100 },
  });
  const inputs = args.flatMap((x, i) => (x === '-i' ? [args[i + 1]] : []));
  // Every sections23 segment is framed by hand, so each composites the cursor at the recorded size before its crop.
  const s23 = p.segments.filter((s) => s.take === 'sections23');
  assert.deepStrictEqual(inputs.filter((f) => f.endsWith('.webm')), s23.map(() => 'take/sections23/cursor.webm'), 'only the take with a clicks.json');
  const at = args.indexOf('take/sections23/cursor.webm');
  assert.deepStrictEqual(args.slice(at - 3, at), ['-c:v', 'libvpx-vp9', '-i'], 'the overlay decoded with its alpha');
  const filter = filterOf(args);
  const cursors = filter.split(';').filter((f) => f.includes('eof_action=pass'));
  assert.strictEqual(cursors.length, s23.length, filter);
  assert.ok(cursors.every((c) => /^\[raw\d+\]\[cur\d+\]overlay/.test(c)), 'composited before the crop');
  assert.ok(filter.includes(`concat=n=${p.segments.length + 1}:v=1:a=0`), 'every segment and the title card');
  assert.ok(!filter.includes('subtitles='), 'the captions are not burned into the picture (soft subtitles, bw-fjvz)');
  assert.ok(filter.includes('concat=n=' + (p.segments.length + 1) + ':v=1:a=0[v]'), 'the joined picture is the film');
  // Every slide and strip is an input but the zoom's poster: the zoom is made from the terminals take itself.
  // (strip-1, State alone, is drawn but the film never lights it alone: State joins Intent in section 3. The long
  // conversation's whole figures panel is a still for review; the film lays its two figures one at a time. strip-all is
  // drawn for the close, which no longer shows one.)
  // The dice roll's two slides are drawn from their pictures (a push-in), not their stills.
  const unused = ['terminals-zoom', 'strip-1', 'failure-long-conversation', 'strip-all', 'failure-dice-roll', 'failure-dice-roll-reroll'];
  for (const s of SLIDES.filter((x) => !unused.includes(x.id))) assert.ok(inputs.includes(`slides/${s.file}`), `${s.file} is an input`);
  assert.strictEqual(args.at(-1), 'take/film.mp4');
});

test("the ffmpeg command delays each clip to its beat's start and trims the mix to the picture", () => {
  const p = plan();
  const filter = filterOf(ARGS(p));
  for (const c of p.clips) assert.ok(filter.includes(`adelay=${Math.round(c.start * 1000)}:all=1`), `${c.file} at its beat`);
  assert.ok(filter.includes('amix=inputs=21'), "20 narration clips and the long conversation's own sound");
  assert.ok(!filter.includes('eof_action=pass'), 'no clicks.json, no cursor');
  const args = ARGS(p);
  assert.strictEqual(args[args.lastIndexOf('-t') + 1], String(p.duration), "the output's length, after each still's own -t");
});

test('the film is levelled at YouTube loudness once, over the whole of it: -14 LUFS, true peak under -1 dBTP with room for the AAC encode (bw-gnaj, bw-fjvz)', () => {
  // The explainer's own mix is not levelled: a dynamic loudnorm over it alone took the first minute to settle (the first
  // narration sat at -24 LUFS, 10 below the rest). The join measures the cold open and the explainer together, then applies one gain.
  assert.ok(!/loudnorm/.test(filterOf(ARGS(plan()))), 'the explainer alone is not levelled');
  assert.ok(filterOf(ARGS(plan())).trimEnd().endsWith('[a]'));
  const measure = a.measureArgs({ coldOpen: COLD, body: 'take/film-body.mp4' });
  const mf = measure[measure.indexOf('-filter_complex') + 1];
  assert.match(mf, /concat=n=2:v=0:a=1,loudnorm=I=-14:TP=-1\.5:LRA=\d+:print_format=json\[a\]/, 'the first pass measures the cold open and the explainer joined');
  assert.ok(a.LOUDNESS.TP <= -1, 'target peak at or below -1 dBTP');
  const m = { input_i: '-27.10', input_tp: '-9.00', input_lra: '6.40', input_thresh: '-37.60', target_offset: '0.30' };
  const args = a.joinArgs({ coldOpen: COLD, body: 'take/film-body.mp4', out: 'take/film.mp4', measured: m });
  const f = filterOf(args);
  assert.match(f, /concat=n=2:v=0:a=1,loudnorm=I=-14:TP=-1\.5:LRA=11:measured_I=-27\.10:measured_TP=-9\.00:measured_LRA=6\.40:measured_thresh=-37\.60:offset=0\.30:linear=true/, 'the second pass is one straight gain from the measurement');
  assert.strictEqual((f.match(/loudnorm/g) ?? []).length, 1, 'levelled once, not per part');
  assert.ok(f.trimEnd().endsWith('[a]'), 'loudnorm is the last filter before the output');
});

test("loudnorm's measurement is read from the end of ffmpeg's log, and a log without one stops the film (bw-fjvz)", () => {
  const log = 'noise\n[Parsed_loudnorm_0 @ 0x1]\n{\n\t"input_i" : "-27.10",\n\t"input_tp" : "-9.00",\n\t"input_lra" : "6.40",\n\t"input_thresh" : "-37.60",\n\t"output_i" : "-14.10",\n\t"target_offset" : "0.30"\n}\n';
  assert.strictEqual(a.parseLoudnorm(log).input_i, '-27.10');
  assert.throws(() => a.parseLoudnorm('no json here'), /no measurement/);
  assert.throws(() => a.parseLoudnorm('{ "input_i": "-27" }'), /no input_tp/);
});

test('captions are soft subtitles, not burned in (bw-fjvz): the body has none, the join carries one track for the whole film, and the band they used is kept clear on every slide', () => {
  const args = ARGS(plan());
  assert.ok(args.includes('-sn'), 'the explainer alone has no subtitle stream');
  assert.ok(!args.some((x) => x.startsWith('-c:s')), 'no subtitle codec');
  assert.deepStrictEqual(args.flatMap((x, i) => (x === '-map' ? [args[i + 1]] : [])), ['[v]', '[a]']);
  const join = a.joinArgs({ coldOpen: COLD, body: 'b.mp4', out: 'o.mp4', srt: 'take/film-work/captions.srt' });
  assert.deepStrictEqual(join.flatMap((x, i) => (x === '-map' ? [join[i + 1]] : [])), ['[v]', '[a]', '2:0'], 'picture, sound and the one subtitle track');
  assert.ok(join.includes('take/film-work/captions.srt') && join.includes('mov_text'), "the film's captions, as a soft English track");
  assert.ok(!join.includes('cold-open/film.srt'), "not the cold open's alone");
  // One track: the cold open's cues where they are, the explainer's moved by the cold open's length.
  const srt = a.joinedCaptions('1\n00:00:01,000 --> 00:00:03,000\nA cold line.\n\n', [{ start: 4.5, end: 6, text: 'An explainer line.' }], 23);
  assert.deepStrictEqual(require('../recorder').parseSrt(srt).map((c) => [c.start, c.end, c.text]), [[1, 3, 'A cold line.'], [27.5, 29, 'An explainer line.']]);
  assert.ok(a.captionTop() >= CAPTION_TOP, `captions start at ${a.captionTop()}px; slides.js keeps its slides above ${CAPTION_TOP}px`);
});

test('the picture area: the whole frame, no caption band below the UI, so no take is letterboxed (bw-gtru, was bw-vjme)', () => {
  const frame = require('./frame');
  const { FRAME, PICTURE_HEIGHT, windowSize } = frame;
  assert.strictEqual(frame.CAPTION_BAND, undefined, 'no band is reserved');
  assert.strictEqual(PICTURE_HEIGHT, FRAME.height);
  // The picture under the strip ends at the frame's bottom.
  const under = a.viewOf(true);
  const whole = a.viewOf(false);
  assert.deepStrictEqual([under.top, under.height, under.top + under.height], [STRIP_HEIGHT, 1080 - STRIP_HEIGHT, FRAME.height]);
  assert.deepStrictEqual([whole.top, whole.top + whole.height], [0, FRAME.height]);
  // The window the takes record is the picture's shape, so nothing is scaled afterwards: 3840x2016 at 4K, half size in the film.
  assert.deepStrictEqual(windowSize(3840), { width: 3840, height: 2 * under.height });
  assert.deepStrictEqual(a.fitPicture(3840, 2016), { width: 1920, height: 1008 });
  const filter = filterOf(ARGS(plan()));
  // Every screen take under the strip is drawn at the picture's own size and placed under the strip.
  assert.ok(filter.includes(`s=1920x${under.height}`) && filter.includes(`pad=1920:1080:(ow-iw)/2:${STRIP_HEIGHT}:color=${THEME.background}`), 'a take drawn at 1920x1008 under the strip');
  assert.ok(filter.includes(`s=1920x${whole.height}`) && filter.includes(`pad=1920:1080:(ow-iw)/2:0:color=${THEME.background}`), "the long conversation drawn at the picture's height");
  assert.ok(!/s=1920x1080:fps/.test(filter.split(';').filter((c) => c.includes('zoompan=') && !c.includes('exp(')).join(';')), 'no take camera fills the whole frame');
});

test('on "This is State" the bead panel is framed on its Description and Acceptance criteria, Type to Size off frame (bw-vjme)', () => {
  const { stateAt } = require('./camera');
  const take = { width: 3840, height: 2016 };
  const canvas = a.canvasOf(take.width, take.height, 1920 / 1008);
  // As the take measures them: the form's Type and Priority row and the judgment row (Value, Flywheel, Size) above, then
  // Description and Acceptance criteria, then Design and Notes below, shares of the window.
  const regions = { state: { left: 0.04, top: 0.32, right: 0.46, bottom: 0.62 } };
  const aboveState = 0.3; // the Size dropdown's bottom edge, the last of the judgment row
  // The user opens the panel on screen (bw-baqd): the camera shows the whole window until the take logs the panel's paint, then frames the fields.
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, regions, paints: [{ label: a.STATE_PAINT, t: MARKS_23.state + 1 }] } });
  const seg = p.segments.find((s) => s.take === 'sections23' && s.beat === 11);
  assert.ok(seg.strip === 'strip-0-1', 'the State beat');
  assert.ok(stateAt(seg.camera, 0).z < 1.5, 'the whole window while the user opens the panel');
  for (const t of [seg.duration / 2, seg.duration]) {
    const k = stateAt(seg.camera, t * (seg.speed > 1 ? seg.speed : 1));
    const [w, h] = [canvas.width / k.z, canvas.height / k.z];
    const view = { left: (k.cx - w / 2) / take.width, right: (k.cx + w / 2) / take.width, top: (k.cy - h / 2) / take.height, bottom: (k.cy + h / 2) / take.height };
    assert.ok(view.left <= regions.state.left + 1e-6 && view.right >= regions.state.right - 1e-6, `Description and criteria across the picture: ${JSON.stringify(view)}`);
    assert.ok(view.top <= regions.state.top + 1e-6 && view.bottom >= regions.state.bottom - 1e-6, `and down it: ${JSON.stringify(view)}`);
    assert.ok(view.top >= regions.state.top - 1e-6, `no border of the fields above Description: view starts at ${view.top}, the region at ${regions.state.top}`);
    assert.ok(view.top >= aboveState - 0.05, `the dropdowns above are off frame: view starts at ${view.top}`);
    assert.ok(k.z > 1.5, `they fill the picture: ${k.z}x`);
  }
});

test('the graph beat: the three root cards framed to be read on "which work can start right away", the whole plan on "wait on a dependency" (bw-vjme)', () => {
  const { stateAt } = require('./camera');
  const { wordTimes, cueAt } = require('./cues');
  const take = { width: 3840, height: 2016 };
  const canvas = a.canvasOf(take.width, take.height, 1920 / 1008);
  const regions = {
    roots: { left: 0.05, top: 0.35, right: 0.3, bottom: 0.65 },
    plan: { left: 0.05, top: 0.15, right: 0.95, bottom: 0.85 },
  };
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, regions } });
  const seg = p.segments.find((s) => s.take === 'sections23' && s.beat === 12);
  const b = beatOf(12);
  const times = wordTimes(b.text, b.duration);
  const elapsed = seg.start - p.segments.find((s) => s.beat === 12).start;
  const viewAt = (phrase) => {
    const k = stateAt(seg.camera, (cueAt(times, phrase) - elapsed) * (seg.speed > 1 ? seg.speed : 1));
    const [w, h] = [canvas.width / k.z, canvas.height / k.z];
    return { k, left: (k.cx - w / 2) / take.width, right: (k.cx + w / 2) / take.width, top: (k.cy - h / 2) / take.height, bottom: (k.cy + h / 2) / take.height };
  };
  const holds = (v, r) => v.left <= r.left + 1e-6 && v.right >= r.right - 1e-6 && v.top <= r.top + 1e-6 && v.bottom >= r.bottom - 1e-6;
  const ready = viewAt('which work can start right away');
  assert.ok(holds(ready, regions.roots), `the three roots in view: ${JSON.stringify(ready)}`);
  // Readable: the card text is about 20 physical px in the take, 10 px in the film at the whole screen; in on the roots it is
  // at least 12 px.
  assert.ok(ready.k.z >= 1.5, `in on them: ${ready.k.z}x`);
  const back = viewAt('wait on a dependency');
  assert.ok(holds(back, regions.plan), `the whole plan in view: ${JSON.stringify(back)}`);
  assert.ok(back.k.z < ready.k.z, 'the camera has pulled back');
  assert.ok(viewAt('The plan also defines').k.z < ready.k.z, 'the plan whole before the roots');
});

test('the plan refuses marks that leave a beat with no footage, a missing beat and a slide out of its section', () => {
  assert.throws(() => plan({ ...TAKES, sections457: { ...TAKES.sections457, marks: { ...MARKS_457, decide: 250 } } }), /sections457.*decide/);
  assert.throws(() => a.planFilm({ beats: beats().slice(0, 19), takes: TAKES, slides: SLIDES }), /20 narration beats/);
  const moved = SLIDES.map((s) => (s.id === 'gates-flow' ? { ...s, section: 6 } : s));
  assert.throws(() => a.planFilm({ beats: beats(), takes: TAKES, slides: moved }), /gates-flow.*section 6.*section 5/);
});

test('the terminals\' zoom-out steps are linear (the user\'s choice) and the push-ins ease on easeOutExpo, neither smoothstep (bw-zdrm)', () => {
  const zoom = plan().segments.find((s) => s.beat === 3);
  const now = require('./camera').shutter(60).at('in', 'on');
  const chain = filterOf(ARGS(plan())).split(';').find((c) => c.includes(`clip((${now}-(${zoom.zoom.four.toFixed(3)}))`));
  assert.ok(chain.includes(`clip((${now}-(${zoom.zoom.four.toFixed(3)}))/${a.ZOOM.ease},0,1)`), chain);
  assert.ok(!chain.includes('pow(2,-10*'), `a steady ramp, no exponential, in the zoom-out: ${chain}`);
  assert.ok(!chain.includes('3-2*'), `no smoothstep left in the zoom-out: ${chain}`);
  const push = a.pushIn({ z: 2, cx: 960, cy: 540, at: 1, duration: 8 });
  assert.ok(push.includes('pow(2,-10*') && !push.includes('3-2*'), push);
  // One step is 0 before it and 1 `ease` seconds after it, the curve between.
  const step = a.expoStep('t', 2, 1);
  const at = (t) => eval(step.replace(/\bt\b/g, String(t)).replace(/clip\(/g, 'clip(').replace(/pow\(/g, 'Math.pow(')); // eslint-disable-line no-eval, no-unused-vars -- our own expression, numbers only
  const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  assert.ok(Math.abs(at(1.5)) < 1e-9 && Math.abs(at(2)) < 1e-9 && Math.abs(at(3) - 1) < 1e-9 && Math.abs(at(9) - 1) < 1e-9);
  assert.ok(Math.abs(at(2.25) - require('./camera').easeOutExpo(0.25)) < 1e-9, 'the same curve as the follow camera');
});

test('the spec\'s camera reaches "Standards the agent added" on "before anyone writes code" as a steady pan, and nothing else is linear but the zoom-out (bw-zdrm)', () => {
  const frames = a.BEAT_SOURCES[7][0].frames;
  const standards = frames.find((f) => f.on === 'before anyone writes code');
  assert.ok(standards && standards.linear === true, JSON.stringify(frames));
  assert.ok(standards.y > frames.find((f) => f.on === 'and what').y, 'below "What done looks like", where the standards are');
  const linear = a.BEAT_SOURCES.flat().filter((p) => p.frames).flatMap((p) => p.frames.filter((f) => f.linear).map((f) => f.on));
  assert.deepStrictEqual(linear, ['before anyone writes code'], 'the user named the terminals\' zoom-out, the cold open\'s pan and this one; the zoom-out has its own steps and the cold open\'s pan is already a constant speed');
  const seg = plan().segments.find((s) => s.beat === 8 && s.take === 'sections23');
  assert.ok(seg.camera.some((k) => k.ease === 'linear'), 'the pan is linear in the beat\'s camera path');
});

test('a hand framing eases out unless its frame says linear; the default glide is slow enough to read (bw-zdrm)', () => {
  const b = beatOf(8);
  const canvas = a.canvasOf(3840, 2016, 1920 / 1008);
  const frames = (linear) => [{ z: 2, x: 0.25, y: 0.3 }, { at: 10, z: 1, x: 0.5, y: 0.5, ...(linear ? { linear: true } : {}) }];
  const eased = a.handFraming(frames(false), { b, elapsed: 0, canvas, height: 2016 });
  const steady = a.handFraming(frames(true), { b, elapsed: 0, canvas, height: 2016 });
  assert.ok(eased.every((k) => !('ease' in k)), 'easeOutExpo is the default: nothing to say');
  assert.deepStrictEqual(steady.filter((k) => k.ease).map((k) => [k.t, k.ease]), [[10, 'linear']], 'only the pan that said so');
  assert.ok(a.GLIDE >= 1.2, `a glide of ${a.GLIDE} s`);
  // The default glide gives the viewer the time to read: the move starts GLIDE seconds before its frame is reached.
  assert.ok(eased.some((k) => Math.abs(k.t - (10 - a.GLIDE)) < 1e-9));
});

test('the dice roll\'s push-in is drawn from an enlarged picture canvas, so its slow stretch does not step a pixel at a time (bw-zdrm)', () => {
  const filter = filterOf(ARGS(plan()));
  assert.ok(a.PICTURE_SUPERSAMPLE >= 2);
  assert.ok(filter.includes(`scale=iw*${a.PICTURE_SUPERSAMPLE}:ih*${a.PICTURE_SUPERSAMPLE}:flags=bicubic,zoompan=`), 'the picture canvas enlarged before its camera');
  // ...and it runs through cameraFilter, so it is blurred while it moves like every other move.
  const chain = filter.split(';').find((c) => c.includes(`scale=iw*${a.PICTURE_SUPERSAMPLE}`));
  assert.ok(chain.includes('tmix='), 'with motion blur');
});

test('the film is VS Code Dark Modern from its first frame: the takes record in it, and the slides, the canvas and the in-between frame are drawn from its palette (bw-zdrm)', () => {
  const { FRAME_SETTINGS, THEME } = require('./frame');
  assert.strictEqual(FRAME_SETTINGS['workbench.colorTheme'], 'Default Dark Modern', 'set explicitly, never whatever the recording machine uses');
  assert.strictEqual(THEME.name, 'Default Dark Modern');
  assert.strictEqual(a.SLIDE_BACKGROUND ?? THEME.background, THEME.background);
  const filter = filterOf(ARGS(plan()));
  assert.ok(!filter.includes('0x15171b'), 'no leftover flat slate-black from before the theme');
  assert.ok(filter.includes(`color=${THEME.background}`), 'the canvas fill is the theme\'s editor background');
});

test('no hand-set push-in: the first beads running are framed by the follow camera, from the take\'s own pointer', () => {
  const p = plan();
  assert.ok(!p.segments.some((s) => s.pushIn), 'a push-in aimed for one layout framed empty space in the next (take-1, 2026-11-21)');
  assert.deepStrictEqual(a.canvasOf(3840, 2088), { width: 3840, height: 2160, top: 36, left: 0 });
  assert.match(a.pushIn({ z: 2, cx: 960, cy: 540, at: 1, duration: 5 }), /max\(0,min\(iw-iw\/zoom,/, 'kept inside the frame');
});

test('a hand framing replaces the follow camera: a region of the screen held, then moved to the next on its words', () => {
  const { stateAt } = require('./camera');
  const b = beatOf(8);
  const beat = { sections23: [{ ...a.BEAT_SOURCES[7][0], frames: [{ z: 2, x: 0.25, y: 0.3 }, { on: 'before anyone writes code', z: 1.6, x: 0.7, y: 0.5 }] }] };
  const p = a.planFilm({ beats: beats(), takes: TAKES, slides: SLIDES, sources: a.BEAT_SOURCES.map((parts, i) => (i === 7 ? beat.sections23 : parts)) });
  const seg = p.segments.find((s) => s.beat === 8);
  const canvas = a.canvasOf(3840, 2016, 1920 / 1008);
  // The camera runs on footage time: a wait played faster (seg.speed) reaches a film moment that much later in its footage.
  const at = (t) => stateAt(seg.camera, t * (seg.speed > 1 ? seg.speed : 1));
  // x, y are the region's centre as a share of the screen; z how far in.
  assert.ok(near(at(0).z, 2) && near(at(0).cx, 0.25 * canvas.width) && near(at(0).cy, canvas.top + 0.3 * 2016), JSON.stringify(at(0)));
  const { wordTimes, cueAt } = require('./cues');
  const on = cueAt(wordTimes(b.text, b.duration), 'before anyone writes code');
  assert.ok(on > 2, `a phrase well into the beat: ${on}`);
  assert.ok(near(at(on - a.GLIDE).z, 2) && near(at(on / 2).z, 2), 'held until it glides');
  // Content to the right pulls the camera back rather than off the left edge (1.3 x the centre across): z 1.6 -> 1/0.91.
  assert.ok(near(at(on).z, 1 / 0.91) && near(at(on).cx, 0.455 * canvas.width), `there by the words, still from the left edge: ${JSON.stringify(at(on))}`);
  assert.ok(near(at(seg.duration).cx, 0.455 * canvas.width), 'and held there');
});

test('no screen-take shot cuts off the left edge of the window: every hand view starts at the take\'s left edge (bw-gkpj)', () => {
  const { stateAt } = require('./camera');
  const regions = { state: { left: 0.04, top: 0.32, right: 0.46, bottom: 0.62 }, roots: { left: 0.05, top: 0.35, right: 0.3, bottom: 0.65 }, plan: { left: 0.05, top: 0.15, right: 0.95, bottom: 0.85 } };
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, regions }, sections457: { ...TAKES.sections457, regions } });
  let checked = 0;
  for (const seg of p.segments.filter((s) => s.take && s.camera)) {
    const sources = a.BEAT_SOURCES[seg.beat - 1].filter((s) => s.take === seg.take && s.frames);
    if (!sources.length) continue;
    const lit = seg.strip !== undefined;
    const take = { width: 3840, height: TAKES[seg.take]?.height ?? (lit ? 2016 : 2100) };
    const view = a.viewOf(lit);
    const canvas = a.canvasOf(take.width, take.height, view.width / view.height);
    for (const t of [0, seg.duration / 4, seg.duration / 2, seg.duration]) {
      const k = stateAt(seg.camera, t * (seg.speed > 1 ? seg.speed : 1));
      const left = k.cx - canvas.width / k.z / 2;
      // Held framings sit exactly on it; only the camera's easing between two of them strays, by a percent or so: the
      // exponential ease-out (bw-qqtg) is mostly done a quarter into a move, where the zoom and the centre are far from
      // linear in each other, so it strays further than smoothstep did (0.5%) while still well short of a cut-off window.
      assert.ok(Math.abs(left - canvas.left) < 0.02 * take.width, `beat ${seg.beat} ${seg.take} at ${t.toFixed(1)}s starts ${(left - canvas.left).toFixed(1)}px from the take's left edge`);
      checked++;
    }
  }
  assert.ok(checked > 40, `framed shots checked: ${checked}`);
});

test('the plan on "an epic, broken into eight pieces" shows every line from its first character (bw-gkpj)', () => {
  const { stateAt } = require('./camera');
  const { wordTimes, cueAt } = require('./cues');
  const p = plan();
  const seg = p.segments.find((s) => s.take === 'sections23' && s.beat === 10);
  const b = beatOf(10);
  const elapsed = seg.start - p.segments.find((s) => s.beat === 10).start;
  const canvas = a.canvasOf(3840, 2016, 1920 / 1008);
  const k = stateAt(seg.camera, (cueAt(wordTimes(b.text, b.duration), 'an epic, broken into eight pieces') - elapsed) * (seg.speed > 1 ? seg.speed : 1));
  assert.ok(k.cx - canvas.width / k.z / 2 <= canvas.left + 1e-6, `the view spans from the take's left edge: ${JSON.stringify(k)}`);
  assert.ok(k.z <= 1.0001, `the whole width: ${k.z}x`);
});

/** The plan beat's camera: the view (as shares of the take, left/right/top/bottom) at `t` seconds into the beat, and the beat's cue times. */
function planBeatView() {
  const { stateAt } = require('./camera');
  const { wordTimes, cueAt } = require('./cues');
  const p = plan();
  const seg = p.segments.find((s) => s.take === 'sections23' && s.beat === 10);
  const b = beatOf(10);
  const times = wordTimes(b.text, b.duration);
  const take = { width: 3840, height: 2016 };
  const canvas = a.canvasOf(take.width, take.height, 1920 / 1008);
  const viewAt = (t) => {
    const k = stateAt(seg.camera, t);
    const [w, h] = [canvas.width / k.z, canvas.height / k.z];
    return { z: k.z, left: (k.cx - w / 2) / take.width, right: (k.cx + w / 2) / take.width, top: (k.cy - h / 2) / take.height, bottom: (k.cy + h / 2) / take.height };
  };
  return { seg, viewAt, cue: (phrase) => cueAt(times, phrase), glide: a.GLIDE };
}
const inView = (v, r) => v.left <= r.left + 1e-6 && v.right >= r.right - 1e-6 && v.top <= r.top + 1e-6 && v.bottom >= r.bottom - 1e-6;

test('while /plan-epic is typed the prompt line is in frame, large, from the beat\'s start until the plan prints (bw-zpxm)', () => {
  const { viewAt, cue, glide } = planBeatView();
  const print = cue('an epic, broken into eight pieces');
  // As the take draws it: the prompt at about 0.65 down the window, the command from its left edge to about a fifth across.
  const prompt = { left: 0.0225, right: 0.22, top: 0.62, bottom: 0.68 };
  for (let t = 0; t <= print; t += 0.1) {
    const v = viewAt(t);
    assert.ok(inView(v, prompt),`the prompt line is in frame ${t.toFixed(1)}s in: ${JSON.stringify(v)}`);
    // 1.5x, not 1.6: the frame also holds the Claude tab the user clicks back to, at the window's top left (bw-cajp).
    if (t <= print - glide) assert.ok(v.z >= 1.5, `and large enough to read (${v.z}x) at ${t.toFixed(1)}s`);
  }
  // The take holds the command at the prompt until then: the plan prints on its own cue, after the command is typed.
  const { CUES } = require('./sections23');
  assert.strictEqual(CUES.plan.print, 'an epic, broken into eight pieces', 'the take prints the plan where the film goes wide');
  assert.ok(cue(CUES.plan.plan) < print - 1, `the command is typed (${cue(CUES.plan.plan).toFixed(1)}s) well before the plan prints (${print.toFixed(1)}s)`);
});

test("the plan's question and the typed yes fill the frame from \"Nothing starts until you say yes\" for the question's viewer minimum (bw-zpxm)", () => {
  const { viewerMinimum } = require('./pacing');
  const { seg, viewAt, cue } = planBeatView();
  const on = cue('Nothing starts until you say yes');
  const minimum = viewerMinimum({ words: require('./pacing').countWords('Create the epic and these 8 beads? (yes / no)'), elements: 1 });
  // The question is on screen from the plan's last lines (gaps.js allows no longer a silence after the narration, bw-txry).
  const readFrom = cue('including the line you just added');
  assert.ok(seg.duration - readFrom + 1e-6 >= minimum, `the question stays up ${(seg.duration - readFrom).toFixed(2)}s from the plan's last lines, the viewer minimum is ${minimum}s`);
  // The question, the yes under it and the epic's read-back, at the bottom of the window as the take draws them.
  const question = { left: 0.02, right: 0.22, top: 0.89, bottom: 0.97 };
  for (let t = on; t <= seg.duration; t += 0.1) {
    const v = viewAt(t);
    assert.ok(inView(v, question),`the question is in frame ${(t - on).toFixed(1)}s after its words: ${JSON.stringify(v)}`);
    assert.ok(v.z >= 1.6, `and large: ${v.z}x`);
  }
  assert.strictEqual(a.BEAT_SOURCES[9][0].holdAfter.on, 'including the line you just added', 'the hold counts from the plan\'s last lines, where the question is already on screen');
});

test('the plan beat\'s footage is filmed long enough for the question to be held: no frozen frame (bw-zpxm)', () => {
  const filmed = plan({ ...TAKES, sections23: { duration: 1e9, cursor: true } });
  const seg = filmed.segments.find((s) => s.take === 'sections23' && s.beat === 10);
  assert.ok(seg.hold < 1e-6, `the plan beat holds ${seg.hold}s of frozen frame`);
  assert.ok(near(a.footageHolds(beats()).sections23.plan, seg.duration), 'filmed for as long as the film shows it');
});

test('a mark left with no footage by its cut runs on into the footage after it, rather than freezing', () => {
  const marks = { ...MARKS_457, sling: 0, parallel: 21.5, trust: 45, aware: 50, ask: 65, verify: 80, decide: 100, close: 120 };
  // take-1: the wait ended 12 ms before the next mark, leaving 0.012 s of footage held for 18.5 s.
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 300, marks, cuts: { sling: [[3.3, 21.488]] } } });
  const last = p.segments.filter((s) => s.beat === 13).at(-1);
  assert.strictEqual(last.from, 21.488);
  assert.ok(last.to - last.from > 15, `plays on: ${last.from}-${last.to}`);
  assert.ok(last.hold < 1, `not a frozen frame: hold ${last.hold}`);
  // But never into the scene after the next one (take-1: Sling epic ran on into the Gates page): it stops at the end of
  // the footage that follows it, and holds there.
  const near_ = { ...marks, trust: 30 };
  const q = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 300, marks: near_, cuts: { sling: [[3.3, 21.488]] } } });
  const held = q.segments.filter((s) => s.beat === 13).at(-1);
  assert.ok(held.to <= 30 + 1e-9, `stops by the next scene's footage: ${held.to}`);
});

test('waitCuts: each late cue cuts the wait between its words and the app catching up, counting the waits already cut', () => {
  assert.deepStrictEqual(a.waitCuts([], {}), {});
  // Sling epic took 18s: "the other five wait" spoken 3s in, reached 21s in.
  assert.deepStrictEqual(a.waitCuts([{ mark: 'sling', cue: 'waits', seconds: 18 }], { sling: { waits: 3 } }), { sling: [[3, 21]] });
  // The question came 62.4s late; the answer is late only by that same wait, so it is not cut again.
  assert.deepStrictEqual(
    a.waitCuts([{ mark: 'ask', cue: 'arrives', seconds: 62.4 }, { mark: 'ask', cue: 'answer', seconds: 61.5 }], { ask: { arrives: 1, answer: 4 } }),
    { ask: [[1, 63.4]] },
  );
  // Two waits in one mark: the second cut only by what it adds, after the first.
  assert.deepStrictEqual(a.waitCuts([{ mark: 'm', cue: 'a', seconds: 2 }, { mark: 'm', cue: 'b', seconds: 5 }], { m: { a: 1, b: 6 } }), { m: [[1, 3], [8, 11]] });
});

test('a take with wait cuts plays its mark in pieces, the waits left out, so each step lands on its words', () => {
  const marks = { ...MARKS_457, sling: 0, parallel: 40, trust: 45, aware: 50, ask: 65, verify: 80, decide: 100, close: 120 };
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 300, marks, cuts: { sling: [[3, 21]] } } });
  const sling = p.segments.filter((s) => s.beat === 13);
  assert.deepStrictEqual(sling.map((s) => [s.from, s.to]).slice(0, 1), [[0, 3]], 'up to the words');
  assert.strictEqual(sling[1].from, 21, 'then from where the app caught up');
  assert.ok(sling.every((s) => s.strip === 'strip-0-1'), 'every piece under its strip');
  const total = sling.reduce((n, s) => n + s.duration, 0);
  assert.ok(Math.abs(total - (21.09 + tail(13))) < 1e-6 || total > 21.09 + tail(13), `the beat still lasts its clip: ${total}`);
  assert.deepStrictEqual(plan().segments.filter((s) => s.beat === 13).length, 1, 'no cuts, one piece');
});

// --- Paint marks: no beat opens on an empty page (bw-hqzk) --------------------------------------------------------

/** The beat (1-based) whose parts show `mark` of `take`. */
const beatShowing = (take, mark) => a.BEAT_SOURCES.findIndex((parts) => parts.some((q) => q.take === take && q.mark === mark)) + 1;

test('paintCuts holds a beat until its page has painted: the footage from the mark to the paint is cut', () => {
  // Sling epic opens on the Dependencies graph, at the user's right-click, so a Start preview paint cuts nothing from its beat (bw-ddse).
  assert.strictEqual(a.PAINT_MARKS.sling, undefined, 'the sling beat opens on no paint');
  // State opens on the Dispatch panel, where the user right-clicks the card, so nothing before the bead panel's paint is cut (bw-baqd).
  assert.strictEqual(a.PAINT_MARKS.state, undefined, 'the state beat opens on no paint');
  const paints = [{ label: a.STATE_PAINT, t: 55.7 }, { label: 'Sling epic: Start preview', t: 1.5 }];
  assert.deepStrictEqual(a.paintCuts(paints, { state: 54, sling: 0 }), {}, 'nothing is cut: the opening of the bead panel is filmed');
  assert.deepStrictEqual(a.paintCuts(paints, { state: 54 }, { state: a.STATE_PAINT }), { state: [[0, 1.7]] }, 'the cut itself still works for a mark that wants it');
  assert.deepStrictEqual(a.paintCuts([], { state: 54, sling: 0 }), {}, 'no paint logged, nothing cut');
  assert.deepStrictEqual(a.paintCuts(paints, { state: 56, sling: 0 }).state, undefined, 'a paint before its mark cuts nothing');
  assert.deepStrictEqual(a.mergeCuts({ sling: [[3, 21]], ask: [[1, 2]] }, { sling: [[0, 1.5]] }), { sling: [[3, 21], [0, 1.5]], ask: [[1, 2]] });
  assert.deepStrictEqual(a.endCaps([{ label: a.END_PAINTS.decide, t: 120 }]), { decide: Math.round((120 + a.END_GRACE) * 1000) / 1000 });
});

test('State, Sling epic and the decision screen: the segments start at or after the paint mark, and end before the Dispatch flash', () => {
  const marks = { ...MARKS_23 };
  const m457 = { ...MARKS_457, close: 120 };
  const paints23 = [{ label: a.STATE_PAINT, t: marks.state + 1.7 }];
  const paints457 = [{ label: a.END_PAINTS.decide, t: m457.decide + 12 }];
  const cuts23 = a.paintCuts(paints23, marks);
  const cuts457 = a.paintCuts(paints457, m457);
  const p = plan({
    ...TAKES,
    sections23: { ...TAKES.sections23, marks, cuts: cuts23 },
    sections457: { ...TAKES.sections457, marks: m457, cuts: cuts457, ends: a.endCaps(paints457) },
  });
  const first = (n) => p.segments.find((s) => s.beat === n && s.take);
  assert.strictEqual(first(beatShowing('sections23', 'state')).from, marks.state, 'the State footage starts at its mark: the user opens the bead panel on screen (bw-baqd)');
  assert.strictEqual(first(beatShowing('sections457', 'sling')).from, m457.sling, 'the launch beat\'s footage starts at the right-click\'s mark, not at the preview\'s paint (bw-ddse)');
  const decide = p.segments.filter((s) => s.beat === beatShowing('sections457', 'decide') && s.take);
  assert.ok(decide.every((s) => s.to <= m457.decide + 12 + a.END_GRACE + 1e-6), 'the decision beat stops before the Dispatch panel flashes');
});

// --- The follow camera (bw-edyw) ---------------------------------------------------------------------------------

const cam = require('./camera');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const { findTool } = require('../recorder');

const CLICKED = [
  { t: 3, rect: { x: 300, y: 200, width: 240, height: 70 } },
  { t: 40, rect: { x: 2400, y: 1500, width: 300, height: 80 } },
  { t: 41, rect: { x: 2800, y: 1600, width: 300, height: 80 } },
  { t: 50, rect: { x: 1000, y: 800, width: 300, height: 80 } },
  { t: 68, rect: { x: 1800, y: 900, width: 300, height: 80 } },
];
const CANVAS_4K = a.canvasOf(3840, 2016, 1920 / 1008);
const FOLLOWED = {
  ...TAKES,
  sections23: { ...TAKES.sections23, camera: cam.followPath({ clicks: CLICKED, canvas: CANVAS_4K }), targets: CLICKED },
};

test('a take that logged its pointer gets a follow camera on each of its segments, cut from its path', () => {
  const p = plan(FOLLOWED);
  const segs = p.segments.filter((s) => s.take === 'sections23');
  assert.ok(segs.length > 0 && segs.every((s) => Array.isArray(s.camera) && s.camera.length >= 2));
  // No pointer log, no follow camera: only the hand framings the edit gives it.
  const framed = (s) => (a.BEAT_SOURCES[s.beat - 1].find((q) => q.take === s.take && q.mark && q.frames) !== undefined);
  assert.ok(p.segments.filter((s) => s.take === 'sections457').every((s) => Boolean(s.camera) === framed(s)), 'sections457: a camera only where framed by hand');
  assert.ok(segs.every((s) => s.camera[0].t <= 0), "in the segment's own time");
});

test('the pointer is composited with the take before the camera crops it, so it zooms with the interface', () => {
  const p = plan(FOLLOWED);
  const i = p.segments.findIndex((s) => s.take === 'sections23');
  const args = ARGS(p, { ...SCREEN, sections23: { file: 's23.mp4', overlay: 'cursor.webm', width: 3840, height: 2016 } });
  const chain = filterOf(args).split(';').find((c) => c.includes(`[raw${i}][cur${i}]overlay`));
  assert.ok(chain, 'the follow-camera segment composites the cursor at the recorded size');
  assert.ok(chain.indexOf('overlay=') < chain.indexOf('zoompan='), chain);
  assert.ok(chain.indexOf('pad=3840:2016') < chain.indexOf('zoompan='), "on the picture's own canvas first");
  assert.ok(!filterOf(args).includes(`[sections23_${i}]`), 'not cut from the fitted, cropless copy');
});

test('assembling a recorded take: at three logged target times the film is cropped tighter than the full screen', { skip: !findTool('ffmpeg') }, () => {
  const ffmpeg = findTool('ffmpeg');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-follow-'));
  try {
    const rec = path.join(dir, 'rec.mp4');
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2016:rate=30:duration=10', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', rec]);
    const clicks = [
      { t: 3, rect: { x: 300, y: 200, width: 240, height: 70 } },
      { t: 5, rect: { x: 2400, y: 1500, width: 300, height: 80 } },
      { t: 7, rect: { x: 1200, y: 900, width: 300, height: 80 } },
    ];
    const canvas = a.canvasOf(3840, 2016, 1920 / 1008);
    const camera = cam.followPath({ clicks, canvas });
    const segment = { take: 't', from: 0, to: 9, start: 0, duration: 9, strip: 'strip-0', camera: cam.slicePath(camera, 0, 9) };
    const film = path.join(dir, 'film.mp4');
    // As filmArgs draws it: the camera to the picture's view, then into the frame under the strip and above the caption band.
    const view = a.viewOf(true);
    const chain = `[0:v]fps=${require('./frame').OUTPUT.fps},setsar=1,pad=${canvas.width}:${canvas.height}:${canvas.left}:${canvas.top}:color=black,trim=start=0:end=9,setpts=PTS-STARTPTS,${cam.cameraFilter(segment.camera, { canvas, duration: 9, size: view })},format=yuv420p,${a.intoFrame(view)}[v]`;
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', rec, '-filter_complex', chain, '-map', '[v]', '-t', '9', '-c:v', 'libx264', '-preset', 'ultrafast', film]);
    const verify = (file) => a.verifyFollowCamera({ ffmpeg, plan: { segments: [segment] }, takes: { t: { targets: clicks } }, inputs: { t: { file: rec, width: 3840, height: 2016 } }, film: file });
    const checked = verify(film);
    assert.strictEqual(checked.length, 3);
    assert.ok(checked.every((c) => c.z > 1.3), JSON.stringify(checked));
    // And the check fails on a film that is not cropped: the same take, whole.
    const whole = path.join(dir, 'whole.mp4');
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', rec, '-vf', 'scale=1920:1080', '-t', '9', '-c:v', 'libx264', '-preset', 'ultrafast', whole]);
    assert.throws(() => verify(whole), /not cropped tighter/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a pointer target in a wait played faster lands at the compressed film time, with the camera at footage time (bw-dnkp)', () => {
  const seg = { take: 't', camera: {}, from: 10, to: 40, start: 100, speed: 3 };
  const hit = a.targetInFilm({ segments: [seg] }, 't', 25);
  assert.strictEqual(hit.film, 105, '15s of footage in is 5s of film');
  assert.strictEqual(hit.local, 15, 'the camera is drawn over the footage, so its time is the footage');
  assert.strictEqual(a.targetInFilm({ segments: [{ ...seg, speed: undefined }] }, 't', 25).film, 115, 'as filmed, the times are the same');
});

// --- The launch beat (bw-tuhx) -----------------------------------------------------------------------------------------

/** Sling epic's beat (13), its words timed as the film cues them, and when `phrase` starts in it. */
const slingBeat = () => {
  const { wordTimes, cueAt } = require('./cues');
  const b = beatOf(13);
  const times = wordTimes(b.text, b.duration);
  return { b, at: (phrase) => cueAt(times, phrase) };
};

test('Sling epic: the Start preview stays up until the narration has said "the other five wait on them" (bw-tuhx AC1)', () => {
  const { CUES } = require('./sections457');
  const { at } = slingBeat();
  assert.ok(at(CUES.sling.start) < at('Three pieces start'), 'the preview opens on "launch the whole epic"');
  assert.ok(at(CUES.sling.confirm) >= at('wait on them'), `Confirm waits until "the other five wait on them" is said: ${at(CUES.sling.confirm)}`);
  assert.ok(at(CUES.sling.updates) >= at(CUES.sling.confirm), 'the board comes forward after Confirm, never before it');
});

test('Sling epic: the beat opens framed on the epic and its menu, then the preview\'s list, then its buttons, then the board (bw-ddse AC2, AC3, bw-tuhx AC1)', () => {
  const { CUES } = require('./sections457');
  const { b, at } = slingBeat();
  const part = a.BEAT_SOURCES[12].find((p) => p.take === 'sections457' && p.mark === 'sling');
  assert.deepStrictEqual(part.frames.map((f) => f.region), ['menu', 'list', 'buttons', undefined], 'the epic with its menu, the list, the buttons, the board');
  assert.ok(part.frames[0].on === undefined, 'from the beat\'s start, where the footage opens on the right-click');
  assert.strictEqual(part.frames[2].on, CUES.sling.buttons, 'the buttons when the take\'s page comes to them');
  assert.strictEqual(part.frames[3].on, CUES.sling.updates, 'the board when the Dispatch panel comes forward');
  for (const f of part.frames.slice(1)) assert.ok(b.text.includes(f.on), `"${f.on}" is a phrase the narration says`);
  // The frames come in the order the narration says them.
  const times = part.frames.slice(1).map((f) => at(f.on));
  assert.deepStrictEqual([...times].sort((x, y) => x - y), times);
  // The buttons are reached (the camera has glided to them) before the Confirm cue, so the click happens in frame.
  assert.ok(at(part.frames[2].on) + a.GLIDE < at(CUES.sling.confirm), `the camera reaches the buttons at ${(at(part.frames[2].on) + a.GLIDE).toFixed(2)} s, Confirm is cued at ${at(CUES.sling.confirm).toFixed(2)} s`);
  // The list of pieces is on screen long enough to read: from its frame to the buttons' (bw-tuhx).
  assert.ok(at(part.frames[2].on) - at(part.frames[1].on) >= 5, `the list is framed ${(at(part.frames[2].on) - at(part.frames[1].on)).toFixed(1)} s`);
});

test('Sling epic: the camera has the measured buttons in view at the Confirm cue, the list before it, the menu at the start (bw-ddse AC3)', () => {
  const { stateAt } = require('./camera');
  const { CUES } = require('./sections457');
  const { b, at } = slingBeat();
  const take = { width: 3840, height: 2016 };
  const canvas = a.canvasOf(take.width, take.height, 1920 / 1008);
  // As the take measures them: the header with its menu up the page, the list in its upper half, the buttons below it.
  const regions = {
    menu: { left: 0.1, top: 0.12, right: 0.45, bottom: 0.4 },
    list: { left: 0.2, top: 0.25, right: 0.7, bottom: 0.6 },
    buttons: { left: 0.2, top: 0.7, right: 0.5, bottom: 0.78 },
  };
  const marks = { ...MARKS_457, sling: 0, parallel: 40, trust: 45, aware: 50, ask: 65, verify: 80, decide: 100, close: 120 };
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 300, marks, regions } });
  const segs = p.segments.filter((s) => s.beat === 13 && s.take);
  const seg = segs[0];
  // The camera is in footage time: a wait played faster is that many seconds of footage to each second of film.
  const viewAt = (t) => {
    const k = stateAt(seg.camera, t * (seg.speed > 1 ? seg.speed : 1));
    const [w, h] = [canvas.width / k.z, canvas.height / k.z];
    return { left: (k.cx - w / 2) / take.width, right: (k.cx + w / 2) / take.width, top: (k.cy - h / 2) / take.height, bottom: (k.cy + h / 2) / take.height };
  };
  const holds = (v, r) => v.left <= r.left + 1e-6 && v.right >= r.right - 1e-6 && v.top <= r.top + 1e-6 && v.bottom >= r.bottom - 1e-6;
  assert.ok(holds(viewAt(0), regions.menu), `the epic and its menu in view when the beat opens: ${JSON.stringify(viewAt(0))} ${JSON.stringify(seg.camera)}`);
  assert.ok(holds(viewAt(at('wait on them') + a.GLIDE), regions.list), `the list in view once its frame is reached: ${JSON.stringify(viewAt(at('wait on them') + a.GLIDE))}`);
  assert.ok(holds(viewAt(at(CUES.sling.confirm)), regions.buttons), 'the buttons in view at the Confirm cue, so the click is in frame');
  assert.ok(b.duration > at(CUES.sling.confirm));
});

test('Sling epic: the footage opens at the right-click, no part of it cut for the preview to paint (bw-ddse AC2)', () => {
  const { b } = slingBeat();
  const marks = { ...MARKS_457, sling: 0, parallel: 40, trust: 45, aware: 50, ask: 65, verify: 80, decide: 100, close: 120 };
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 300, marks } });
  const first = p.segments.find((s) => s.beat === 13 && s.take);
  assert.strictEqual(first.from, marks.sling, 'the first frame is the mark: the right-click is in the beat');
  assert.deepStrictEqual(a.paintCuts([{ label: 'Sling epic: Start preview', t: 3 }], marks), {}, 'a preview paint cuts nothing');
  assert.ok(b.text.includes('launch the whole epic'));
});

test('Sling epic: the launched board is on screen for under 5 seconds after Confirm, before the next beat (bw-tuhx AC2)', () => {
  const { CUES } = require('./sections457');
  const { b, at } = slingBeat();
  const marks = { ...MARKS_457, sling: 0, parallel: 40, trust: 45, aware: 50, ask: 65, verify: 80, decide: 100, close: 120 };
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 300, marks } });
  const total = p.segments.filter((s) => s.beat === 13).reduce((n, s) => n + s.duration, 0);
  assert.ok(near(total, b.duration + tail(13)), 'the beat keeps its clip and tail');
  const board = total - at(CUES.sling.confirm);
  assert.ok(board > 0 && board < 5, `after Confirm the beat has ${board.toFixed(2)} s left`);
});

test('pointerClicks: no two click rings show at once, the earlier of two within a ring\'s life is dropped (bw-tuhx AC3)', () => {
  const { DEFAULTS } = require('../shared/cursor/overlay');
  const clicks = [
    { t: 10, label: 'Confirm' },
    { t: 20.0, label: 'Open Dispatch (after the launch)' },
    { t: 20.2, label: 'Dependencies tab' },
    { t: 30, label: 'Show Gates' },
  ];
  const drawn = a.pointerClicks('sections457', clicks);
  assert.deepStrictEqual(drawn.map((c) => c.label), ['Confirm', 'Dependencies tab', 'Show Gates']);
  for (let i = 1; i < drawn.length; i++) assert.ok(drawn[i].t - drawn[i - 1].t >= DEFAULTS.ring, `rings ${i - 1} and ${i} overlap`);
  // A run of clicks each inside the previous one's ring leaves only the last.
  assert.deepStrictEqual(a.pointerClicks('sections457', [{ t: 1, label: 'a' }, { t: 1.3, label: 'b' }, { t: 1.6, label: 'c' }]).map((c) => c.label), ['c']);
});

test('rebaseCuts: a mark timed from its page\'s paint has its waits cut that much later in the footage (bw-tuhx AC1)', () => {
  // Sling epic's take counts its cues from the preview's paint (3.5 s after the mark), so its waits are 3.5 s later in the recording.
  assert.deepStrictEqual(a.rebaseCuts({ sling: [[19, 21]], ask: [[1, 2]] }, { sling: [[0, 3.5]] }, ['sling']), { sling: [[22.5, 24.5]], ask: [[1, 2]] });
  assert.deepStrictEqual(a.rebaseCuts({ sling: [[19, 21]] }, {}, ['sling']), { sling: [[19, 21]] }, 'no paint logged, nothing to rebase');
  assert.deepStrictEqual(a.rebaseCuts({ state: [[1, 2]] }, { state: [[0, 1.7]] }, ['sling']), { state: [[1, 2]] }, 'only the marks that count from their paint');
});

test("the Now board is shown at the window's whole width from the Dispatch panel's return until the question opens, the camera still (bw-ekvv)", () => {
  const { stateAt } = require('./camera');
  const { DISPATCH_BACK_PAINT } = require('./sections457');
  assert.strictEqual(a.BEAT_SOURCES.flat().find((x) => x.take === 'sections457' && x.mark === 'trust').frames.at(-1).afterPaint, DISPATCH_BACK_PAINT, 'the film and the take name the same paint');
  const back = 23; // the take logged the Dispatch panel back 3 s into the trust footage (marks: trust 20, aware 25)
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, paints: [{ label: DISPATCH_BACK_PAINT, t: back }] } });
  const view = a.viewOf(true);
  const canvas = a.canvasOf(3840, 2016, view.width / view.height);
  const whole = canvas.width / (canvas.width - 2 * (canvas.left ?? 0));
  const seg = (beat) => p.segments.filter((s) => s.beat === beat && s.take === 'sections457' && s.camera).at(-1);
  const trust = seg(15);
  assert.ok(stateAt(trust.camera, (back - trust.from) / 2).z > whole + 0.05, 'the Gates page is still framed in');
  for (const t of [back - trust.from + 1, trust.to - trust.from]) assert.ok(near(stateAt(trust.camera, t).z, whole), `whole width after the return, ${t}s in: ${stateAt(trust.camera, t).z}`);
  for (const beat of [16, 17]) {
    const s = seg(beat);
    // The ask beat's camera goes to the terminal on "You can answer" (glide included): the stretch before it is the one to hold still.
    const { cueAt, wordTimes } = require('./cues');
    const stillUntil = beat === 17 ? cueAt(wordTimes(beatOf(17).text, beatOf(17).duration), 'You can answer') - 1 : s.duration;
    const states = [0, 0.25, 0.5, 0.75, 1].map((u) => stateAt(s.camera, u * stillUntil));
    for (const k of states) assert.ok(near(k.z, whole) && near(k.cx, states[0].cx) && near(k.cy, states[0].cy), `beat ${beat}: the whole width, the camera still: ${JSON.stringify(k)}`);
  }
});

test("the ask beat's frames: the whole width for the card, the menu and the pick, then the terminal where the answer is typed (bw-ekvv)", () => {
  const part = a.BEAT_SOURCES.flat().find((x) => x.take === 'sections457' && x.mark === 'ask');
  assert.ok(part.frames[0].z === 1 && part.frames[0].y === 0.5, 'the whole window: the card, its menu and the pick in frame');
  assert.strictEqual(part.frames[1].on, 'You can answer', 'then the terminal');
  assert.ok(part.frames[1].y > 0.6, 'the terminal is in the lower part of the window');
  const { CUES } = require('./sections457');
  const { cueAt, wordTimes } = require('./cues');
  const b = beatOf(17);
  const t = wordTimes(b.text, b.duration);
  assert.ok(cueAt(t, CUES.ask.arrives) < cueAt(t, part.frames[1].on), 'the pick ("they come to you") comes before the camera goes to the terminal');
});

test('a piece that starts after a frame\'s words opens on that frame, and a frame with a lead is reached ahead of its words (bw-gjwg)', () => {
  const b = { text: 'one two three four five six seven eight', duration: 8 };
  const canvas = a.canvasOf(3840, 2016, 1920 / 1008);
  const frames = [{ z: 1.6, x: 0.3, y: 0.3 }, { on: 'three', z: 1.6, x: 0.3, y: 0.7 }, { on: 'six', glide: 0, lead: 1, z: 1.2, x: 0.5, y: 0.4 }];
  const at = (f) => a.handFraming([frames[0], f], { b, elapsed: 0, canvas, height: 2016, speed: 1 }).at(-2).t;
  const whole = a.handFraming(frames, { b, elapsed: 0, canvas, height: 2016, speed: 1 });
  const late = a.handFraming(frames, { b, elapsed: 3.5, canvas, height: 2016, speed: 1 });
  // From the start, each later frame is a glide away; a piece starting after "three" opens on it, with nothing to glide through.
  assert.ok(whole.length > 4, 'from the start the camera moves through the frames');
  assert.strictEqual(late[0].cy, 0.7 * 2016, 'the piece opens on the frame whose words are behind it');
  assert.ok(late.every((p) => p.t < 0 || p.t > 0 || p.cy === 0.7 * 2016 || p.cy === 0.4 * 2016), 'and moves no further than the frame still to come');
  // The lead: "six" is the sixth word, so the frame lands before its start, not at it.
  assert.ok(at(frames[2]) < at({ ...frames[2], lead: 0 }), 'a frame with a lead is reached before its words');
});

test("every logged user action is in the camera's view at its film time; one out of view is reported by name (bw-baqd)", () => {
  const view = a.viewOf(true);
  const canvas = a.canvasOf(3840, 2016, view.width / view.height);
  const sizes = { t: { width: 3840, height: 2016 } };
  const centred = { z: 2, cx: canvas.width / 2, cy: canvas.height / 2 };
  const seg = { take: 't', from: 0, to: 10, strip: true, camera: [{ t: 0, ...centred }, { t: 10, ...centred }] };
  const rectAt = (x, y) => ({ x, y, width: 100, height: 40 });
  // The view at 2x shows the middle half of the canvas: the recording's centre is in it, its top-left corner is not.
  const inView = { t: 3, label: 'Merge… bw-x', rect: rectAt(3840 / 2 - 50, 2016 / 2 - 20) };
  const outOfView = { t: 5, label: 'Show Session bw-x', rect: rectAt(10, 10) };
  const cut = { t: 50, label: 'Open Dispatch (setup)', rect: rectAt(1900, 900) };
  const r = a.actionsOutOfView({ plan: { segments: [seg] }, takes: { t: { targets: [inView, outOfView, cut] } }, sizes });
  assert.deepStrictEqual(r.out.map((x) => x.label), ['Show Session bw-x']);
  assert.deepStrictEqual(r.unfilmed.map((x) => x.label), ['Open Dispatch (setup)']);
  assert.throws(() => a.assertActionsInView({ plan: { segments: [seg] }, takes: { t: { targets: [outOfView] } }, sizes }), /Show Session bw-x/);
  assert.deepStrictEqual(a.assertActionsInView({ plan: { segments: [seg] }, takes: { t: { targets: [inView] } }, sizes }), { unfilmed: [] });
  // Typed text lands at its field's left (bw-gjwg): a terminal wider than the view, its text start in frame, is in view; a typed
  // line whose start is outside the frame still stops the film, named.
  const wide = { t: 2, label: 'Type /plan-epic', typed: '/plan-epic', rect: { x: 54, y: 900, width: 3741, height: 100 } };
  const left = { ...centred, cx: canvas.width / 4 };
  const leftSeg = { ...seg, camera: [{ t: 0, ...left }, { t: 10, ...left }] };
  const wideClick = { ...wide, typed: undefined, label: 'wide click' };
  delete wideClick.typed;
  assert.deepStrictEqual(a.actionsOutOfView({ plan: { segments: [leftSeg] }, takes: { t: { targets: [wide] } }, sizes }).out, [], 'typed text in a field wider than the view: its start is in frame');
  assert.deepStrictEqual(a.actionsOutOfView({ plan: { segments: [leftSeg] }, takes: { t: { targets: [wideClick] } }, sizes }).out.map((x) => x.label), ['wide click'], 'a click is still judged at the field centre');
  const typedOut = { t: 4, label: 'Type yes', typed: 'yes', rect: { x: 10, y: 10, width: 800, height: 40 } };
  assert.throws(() => a.assertActionsInView({ plan: { segments: [seg] }, takes: { t: { targets: [typedOut] } }, sizes }), /Type yes/);
  const whole = { ...seg, camera: undefined };
  assert.deepStrictEqual(a.actionsOutOfView({ plan: { segments: [whole] }, takes: { t: { targets: [outOfView] } }, sizes }).out, [], 'a segment with no follow camera shows the whole recording');
});

// The cold open joined in front of the explainer (bw-fjvz): docs/demos/cold-open/film.mp4 (23 s, 60 fps, its own voice and
// soft subtitles) is prepended to every take's film, so a later take needs no extra step.
const COLD = { file: 'cold-open/film.mp4', srt: 'cold-open/film.srt', duration: 23, fps: 60 };

test('the cold open is joined in front of the explainer: the film is the cold open, then the title card, then the usual order (bw-fjvz)', () => {
  const body = plan();
  const joined = a.withColdOpen(body, COLD);
  assert.strictEqual(joined.coldOpen.duration, 23);
  assert.ok(near(joined.duration, body.duration + 23), 'the film is the take plus the cold open');
  assert.deepStrictEqual(joined.segments.map((s) => s.beat), body.segments.map((s) => s.beat), 'the sections follow in their usual order');
  assert.strictEqual(joined.segments[0].slide, 'opening-title', 'the title card comes straight after the cold open');
  assert.ok(near(joined.segments[0].start, 23), 'it starts where the cold open ends');
  joined.clips.forEach((c, i) => assert.ok(near(c.start, body.clips[i].start + 23), `clip ${c.file} moves with the film`));
  assert.ok(near(joined.title.start, body.title.start + 23));
  assert.ok(!('coldOpen' in body), 'the plan of the take alone is untouched');
});

test('a take opens with the cold open built from its own footage, and one without it with the standalone film (bw-djga)', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-cold-open-of-'));
  const write = (d) => { fs.mkdirSync(d, { recursive: true }); for (const f of ['film.mp4', 'film.srt']) fs.writeFileSync(path.join(d, f), 'x'); return { file: path.join(d, 'film.mp4'), srt: path.join(d, 'film.srt') }; };
  const take = path.join(dir, 'take-1');
  const at = path.join(dir, 'alone');
  const alone = { file: path.join(at, 'film.mp4'), srt: path.join(at, 'film.srt') };
  try {
    assert.throws(() => a.coldOpenOf(take, alone), /demo:cold-open-take/);
    write(at);
    assert.deepStrictEqual(a.coldOpenOf(take, alone), alone);
    const own = write(path.join(take, 'cold-open'));
    assert.deepStrictEqual(a.coldOpenOf(take, alone), own);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the marks a take logs for the cold open start no beat of the explainer, and end the beats they follow (bw-djga)', () => {
  const { marks, ends } = a.ownMarks({ ...MARKS_457, 'running-hold': 8.5, 'walk-setup': 70, 'walk-top': 71, 'walk-end': 74 });
  assert.deepStrictEqual(marks, MARKS_457);
  assert.deepStrictEqual(ends, { sling: 8.5, verify: 70 }, 'the still of the graph and the walk are not in the explainer');
  assert.deepStrictEqual(a.ownMarks(MARKS_457), { marks: MARKS_457, ends: {} }, 'a take filmed before them is as it was');
  assert.deepStrictEqual(a.ownMarks(undefined), { marks: undefined, ends: {} });
});

test('the title card still sits silent for its viewer minimum after the cold open (bw-uxha, bw-fjvz)', () => {
  const { viewerMinimum, slideCounts } = require('./pacing');
  const joined = a.withColdOpen(plan(), COLD);
  const minimum = viewerMinimum(slideCounts(SLIDES.find((s) => s.id === 'opening-title')));
  assert.ok(near(joined.segments[0].lead, minimum), 'the hold is unchanged');
  assert.ok(near(joined.clips[0].start - joined.segments[0].start, minimum), 'the first narration word comes the hold after the title card appears');
});

test('the join has one frame rate and no gap or overlap in the sound (bw-fjvz)', () => {
  const args = a.joinArgs({ coldOpen: COLD, body: 'take/film-body.mp4', out: 'take/film.mp4' });
  const f = filterOf(args);
  const fps = [...f.matchAll(/fps=(\d+)/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(fps)], ['60'], "both halves are brought to the cold open's 60 fps");
  assert.strictEqual(args[args.indexOf('-r') + 1], '60');
  assert.match(f, /concat=n=2:v=1:a=0/);
  assert.match(f, /concat=n=2:v=0:a=1/, 'the sound is joined by concat, not mixed over the seam');
  // The cold open's sound is exactly its picture's length, so the title card's silence starts where its picture does.
  assert.match(f, /apad=whole_dur=23(\.0+)?,atrim=end=23/);
  assert.match(f, /afade=t=out:st=22\.9\d*:d=0\.1/, 'a short fade out ends the cold open: no pop');
  assert.match(f, /afade=t=in:st=0:d=0\.\d+/, 'and a short fade in starts the explainer');
});

test('the explainer is itself drawn at the cold open\'s 60 fps, so the whole film has one frame rate (bw-fjvz)', () => {
  assert.strictEqual(require('./frame').OUTPUT.fps, 60);
  assert.strictEqual(require('../dale/assemble').OUTPUT.fps, 30, 'the Dale film keeps its 30');
  const args = ARGS(plan());
  assert.strictEqual(args[args.indexOf('-r') + 1], '60');
  assert.ok(filterOf(args).includes('fps=60'));
  assert.ok(!/fps=30/.test(filterOf(args)));
});

test("the join keeps the cold open's soft subtitles and the film's loudness (bw-fjvz)", () => {
  const args = a.joinArgs({ coldOpen: COLD, body: 'take/film-body.mp4', out: 'take/film.mp4' });
  assert.ok(args.includes('mov_text'), 'the film has a switchable English track');
  assert.ok(args.includes('cold-open/film.srt'), "the cold open's own captions when no joined track is given");
  assert.match(filterOf(a.joinArgs({ coldOpen: COLD, body: 'b.mp4', out: 'o.mp4', measured: { input_i: '-25', input_tp: '-5', input_lra: '5', input_thresh: '-35', target_offset: '0' } })), /loudnorm=I=-14:TP=-1\.5/, 'the film is levelled to -14 LUFS');
  assert.strictEqual(args.at(-1), 'take/film.mp4');
});

// --- Entrances (bw-mcqv) ---------------------------------------------------------------------------------------------

/** A slide's family: itself, or the slide it is a variant of. */
const familyOf = (id) => SLIDES.find((s) => s.id === id)?.variantOf ?? id;

test('a text slide and the title cards arrive with a designed motion on their first showing, not a plain fade (bw-mcqv)', () => {
  const p = plan();
  const entering = p.segments.filter((s) => s.entrance);
  // The slides with the art band across the top fade in (a band lifted 48px would leave a gap above it); the others rise (bw-xevr).
  assert.deepStrictEqual(entering.map((s) => [s.slide, s.entrance]), [['opening-title', 'fade'], ['failures-together', 'fade'], ['gates-flow', 'rise'], ['title-card', 'fade']]);
  assert.strictEqual(a.entranceFilter('fade').overlay, 'x=0:y=0', 'a fade stays where it is');
  assert.ok(entering.every((s) => s.background), 'each enters over its own paper');
  const filter = filterOf(ARGS(p));
  for (const s of entering) assert.match(filter, new RegExp(`\\[ent${p.segments.indexOf(s)}\\]`), `${s.slide} has its entrance chain`);
  assert.match(a.entranceFilter('pop').pre, /1\.70158/, 'the title pop-in is outBack, a ten percent overshoot');
  assert.match(a.entranceFilter('rise').overlay, /pow\(2,-10/, 'the text rise-in is outExpo');
});

test('an element has at most one entrance and one exit (bw-mcqv)', () => {
  const p = plan();
  const filter = filterOf(ARGS(p));
  for (const [i, s] of p.segments.entries()) {
    const entrances = ['entrance', 'fadeIn', 'crossFrom'].filter((k) => s[k]);
    assert.ok(entrances.length <= 1, `segment ${i} (${s.slide ?? s.take}) has ${entrances.join(' and ')}`);
    if (s.entrance) assert.strictEqual((filter.match(new RegExp(`\\[ent${i}\\]`, 'g')) ?? []).length, 2, 'drawn once, used once');
  }
  const outs = (filter.match(/fade=t=out:st=0:d=[\d.]+:alpha=1/g) ?? []).length;
  assert.strictEqual(outs, p.segments.filter((s) => s.crossfade).length, 'one exit (the held frame dissolving out) per cut');
});

test('a slide carried on, shown again or recalled does not animate a second time (bw-mcqv)', () => {
  const p = plan();
  const seen = new Set();
  // A blank slide has nothing to enter; it does not use up its family's entrance (the close's blank sits under the card).
  const drawn = (id) => SLIDES.find((x) => x.id === id).text.trim() || SLIDES.find((x) => x.id === id).kind === 'svg';
  for (const s of p.segments.filter((x) => x.slide && !x.take && drawn(x.slide))) {
    const family = familyOf(s.slide);
    if (seen.has(family)) assert.ok(!s.entrance, `${s.slide} (family ${family}) was already shown and enters again`);
    seen.add(family);
  }
  const gates = p.segments.filter((s) => familyOf(s.slide ?? '') === 'gates-flow');
  assert.deepStrictEqual(gates.map((s) => Boolean(s.entrance)), [true, false, false], 'gates-flow enters once; its Merge-gate variant lights in place');
  assert.ok(!p.segments.find((s) => s.slide === 'five-things').entrance, 'the five words were shown by their variants');
  assert.ok(!('entrance' in p.title), 'the closing hold of the title card is the same showing');
  assert.ok(p.segments.filter((s) => s.slide?.startsWith('failure-dice-roll')).every((s) => !s.entrance), 'the Mona Lisa slide has its own push-in');
});

test("entrances move no narration clip and no cut: every clip and segment keeps its start and length, so the silences and the loudness are what they were (bw-mcqv)", () => {
  const withEntrances = plan();
  const keep = a.ENTRANCE.seconds;
  a.ENTRANCE.seconds = 0; // the viewer minimums as they were before the entrances
  let before;
  try {
    before = plan();
  } finally {
    a.ENTRANCE.seconds = keep;
  }
  const timing = (p) => ({ clips: p.clips.map((c) => [c.beat, c.start, c.duration]), segments: p.segments.map((s) => [s.beat, s.start, s.duration]), end: p.duration });
  assert.deepStrictEqual(timing(withEntrances), timing(before));
});

test("the text rests for the viewer's minimum after its entrance, and no beat is short (bw-mcqv)", () => {
  const p = plan();
  const { viewerMinimum, slideCounts, pacingReport } = require('./pacing');
  for (const s of p.segments.filter((x) => x.entrance)) {
    const slide = SLIDES.find((x) => x.id === s.slide);
    const rest = s.variant || s.again ? viewerMinimum({ words: 0, elements: 1 }) : viewerMinimum(slideCounts(slide));
    assert.ok(s.viewer + 1e-9 >= rest + a.ENTRANCE.seconds, `${s.slide}: viewer ${s.viewer} leaves ${a.ENTRANCE.seconds}s for the entrance after ${rest}s`);
    assert.ok(s.duration + 1e-9 >= s.viewer, `${s.slide} is shown ${s.duration}s`);
  }
  assert.deepStrictEqual(pacingReport(p).filter((r) => r.short), [], 'no beat shorter than its viewer minimum');
});

// No blank or empty shot, and the opening title card no longer a 21 s freeze (bw-znuy, from bw-gczn's picture review).
test('the opening title card holds its lead-in, then the narration plays over Karpathy\'s quote: his first line as it starts, his second on "We don\'t agree" (bw-bhnp)', () => {
  const p = plan();
  const open = p.segments.filter((s) => s.beat === 1);
  assert.strictEqual(open.length, 2);
  assert.strictEqual(open[0].slide, 'opening-title');
  assert.ok(open[0].duration < 6, `the title card lasts ${open[0].duration}s`);
  assert.ok(!p.segments.some((s) => s.beat === 1 && s.take), 'no footage under the opening: the Now board is gone from it');
  assert.strictEqual(open[1].slide, 'opening-quote');
  assert.deepStrictEqual(open[1].captions.map((c) => c.slide), ['opening-quote-1', 'opening-quote-2']);
  assert.strictEqual(open[1].captions[0].at, 0, 'the first line is there as the quote slide comes up');
  const { wordTimes, cueAt } = require('./cues');
  const agree = cueAt(wordTimes(beatOf(1).text, beatOf(1).duration), "We don't agree");
  assert.ok(near(open[1].captions[1].at, agree - a.ENTRANCE.seconds), `the second line lands on "We don't agree" (${agree}s into the clip): ${open[1].captions[1].at}s into the slide`);
  // Each line and the source are the script's own words.
  const said = (id) => SLIDES.find((s) => s.id === id).text;
  assert.strictEqual(said('opening-quote-1'), '“Expectation: the age of the IDE is over”\nAndrej Karpathy, March 2026');
  assert.strictEqual(said('opening-quote-2'), '“Reality: we’re going to need a bigger IDE”');
  for (const line of ['Expectation: the age of the IDE is over', 'Reality: we’re going to need a bigger IDE', 'Source: Andrej Karpathy, March 2026.']) assert.ok(SCRIPT.replace(/\s+/g, ' ').includes(line), `script.md says "${line}"`);
  assert.ok(near(open[1].start, open[0].start + open[0].duration));
  // The narration is not cut: the clip is whole and the beat still ends after it and its tail.
  const clip = p.clips[0];
  assert.ok(near(clip.duration, beatOf(1).duration));
  assert.ok(clip.start + clip.duration + tail(1) <= open[1].start + open[1].duration + 1e-9);
});

test('the long conversation opens on its first typed word, not the empty prompt (bw-znuy)', () => {
  const s = plan().segments.find((x) => x.take === a.LONG_CONVERSATION);
  assert.ok(s.from >= 0.8 && s.from <= 1.2, `opens ${s.from}s into the recording`);
  assert.ok(s.to <= 23.167 + 1e-9, 'and never plays past the recording');
});

test('a slide that opens blank shows its first caption at once, not on its words (bw-znuy)', () => {
  const p = plan();
  for (const slide of ['opening-quote', 'failure-many-windows', 'title-blank']) {
    const s = p.segments.find((x) => x.slide === slide);
    assert.ok(s.captions.length >= 2, slide);
    assert.strictEqual(s.captions[0].at, 0, `${slide}'s first caption`);
    s.captions.slice(1).forEach((c, i) => assert.ok(c.at > s.captions[i].at, `${slide}: the rest stay on their words, in order`));
  }
});

test('no segment is a blank slide for more than a second without a caption on it (bw-znuy)', () => {
  // A slide with only dimmed words (the five things' stage) is not blank; a slide with nothing drawn is.
  const blank = new Set(require('./slides').planSlides(SCRIPT).filter((s) => s.kind === 'text' && !s.texts.length && !s.image).map((s) => s.id));
  assert.deepStrictEqual([...blank].sort(), ['failure-long-conversation', 'failure-many-windows', 'opening-quote', 'title-blank'], 'the slides that open on nothing');
  for (const s of plan().segments.filter((x) => blank.has(x.slide))) {
    assert.ok(s.captions?.length && s.captions[0].at <= 1, `beat ${s.beat} shows ${s.slide} blank for its first ${s.captions?.[0]?.at ?? s.duration}s`);
  }
});

// bw-puvc: take 25 stopped at assemble with three actions out of the camera's view. A hand frame can now wait for an action.
test('a hand frame timed `afterAction` does not start to move until the action has landed, however late the take does it (bw-puvc)', () => {
  const b = beatOf(13);
  const canvas = a.canvasOf(3840, 2016, 1920 / 1008);
  const frames = [{ z: 1, x: 0.5, y: 0.5 }, { at: 4.75, afterAction: 'Start Epic', glide: 0.4, z: 1.6, x: 0.42, y: 0.4 }];
  const seg = { from: 0, to: 20 };
  const leaves = (targets, s = seg) => a.handFraming(a.onActions(frames, targets, s), { b, elapsed: 0, canvas, height: 2016 }).at(-3).t;
  // Take 25: the pick landed 4.5 s in, 0.15 s after the glide to its words had started.
  const late = leaves([{ t: 1.6, label: 'Point at the epic menu' }, { t: 4.5, label: 'Start Epic…' }]);
  assert.ok(Math.abs(late - (4.5 + a.ACTION_SETTLE)) < 1e-9, `the camera holds until the pick has landed and been seen: leaves at ${late}`);
  // An earlier pick leaves the frame on its words, as before.
  assert.ok(Math.abs(leaves([{ t: 3, label: 'Start Epic…' }]) - 4.35) < 1e-9, 'a pick well before the words: the frame is reached on the words');
  // A take that logged no such action (an older one) is framed as it was.
  assert.deepStrictEqual(a.onActions(frames, [], seg), frames);
  assert.deepStrictEqual(a.onActions(frames, undefined, seg), frames);
  // A later piece of the same mark: the action landed before it starts, so nothing holds the frame back.
  assert.ok(a.onActions(frames, [{ t: 4.5, label: 'Start Epic…' }], { from: 26, to: 30 })[1].notBefore < 0, 'already landed');
  // An action after the segment ends does not hold a frame in it.
  assert.deepStrictEqual(a.onActions(frames, [{ t: 25, label: 'Start Epic…' }], seg), frames);
});

test('a hand frame timed `beforeAction` is reached before the pointer sets off for it, and is left out of a take without the action (bw-puvc)', () => {
  const frames = [{ z: 2, x: 0.3, y: 0.35 }, { beforeAction: 'Close the bead form', glide: 0.8, z: 1, x: 0.5, y: 0.5 }];
  const [, back] = a.onActions(frames, [{ t: 67.4, label: 'Close the bead form' }], { from: 52.6, to: 68.2 });
  assert.ok(Math.abs(back.at - (67.4 - 52.6 - a.ACTION_LEAD)) < 1e-9, `the whole window ${a.ACTION_LEAD}s before the close: ${back.at}`);
  const [, fast] = a.onActions(frames, [{ t: 67.4, label: 'Close the bead form' }], { from: 52.6, to: 68.2, speed: 2 });
  assert.ok(Math.abs(fast.at - back.at / 2) < 1e-9, 'a wait played faster reaches it that much sooner in the film');
  assert.deepStrictEqual(a.onActions(frames, [{ t: 60, label: 'Open Bead demo-hello.8' }], { from: 52.6, to: 68.2 }), [frames[0]]);
});

test("Start Epic…, Open Bead and Close the bead form are in the camera's view when they land, timed as take 25 logged them (bw-puvc)", () => {
  // Recorded pixels and seconds after each mark, from docs/demos/explainer/take-failed-25's clicks.json and regions.
  const regions23 = { state: { left: 0.0118, top: 0.3218, right: 0.518, bottom: 0.7502 }, roots: { left: 0.0319, top: 0.3249, right: 0.3809, bottom: 0.6575 }, plan: { left: 0.0319, top: 0.3249, right: 0.9439, bottom: 0.6575 } };
  const regions457 = { menu: { left: 0.0227, top: 0.2614, right: 0.9755, bottom: 0.6762 }, list: { left: 0.0118, top: 0.1698, right: 0.518, bottom: 0.3852 }, buttons: { left: 0.0118, top: 0.5304, right: 0.518, bottom: 0.5553 } };
  const targets23 = [
    { t: MARKS_23.state + 3.72, label: 'Right-click demo-hello.8', rect: { x: 2784, y: 1108, width: 899, height: 285 } },
    { t: MARKS_23.state + 5.2, label: 'Open Bead demo-hello.8', rect: { x: 3244, y: 1495, width: 570, height: 52 } },
    { t: MARKS_23.graph - 0.8, label: 'Close the bead form', rect: { x: 608, y: 11, width: 291, height: 67 } },
  ];
  const targets457 = [
    { t: MARKS_457.sling + 2.65, label: 'Open the epic menu', rect: { x: 3600, y: 540, width: 60, height: 60 } },
    { t: MARKS_457.sling + 4.5, label: 'Start Epic…', rect: { x: 3117, y: 564, width: 622, height: 52 } },
  ];
  const withTargets = (t23, t457) => ({
    ...TAKES,
    sections23: { ...TAKES.sections23, regions: regions23, targets: t23, paints: [{ label: a.STATE_PAINT, t: MARKS_23.state + 5.7 }] }, // a panel that paints sooner after the pick than take 25's (0.8 s)
    sections457: { ...TAKES.sections457, regions: regions457, targets: t457 },
  });
  const sizes = { sections23: { width: 3840, height: 2016 }, sections457: { width: 3840, height: 2016 } };
  const takes = withTargets(targets23, targets457);
  const { out, unfilmed } = a.actionsOutOfView({ plan: plan(takes), takes, sizes });
  assert.deepStrictEqual(out, [], 'every action lands in frame');
  assert.deepStrictEqual(unfilmed, [], 'and each of them is in the film, so each was checked');
  // The same actions under names the frames do not wait for are what stopped take 25: the check tells the two apart.
  const rename = (list) => list.map((c) => ({ ...c, label: `x ${c.label}` }));
  const unwaiting = withTargets(rename(targets23), rename(targets457));
  const stopped = a.actionsOutOfView({ plan: plan(unwaiting), takes: unwaiting, sizes }).out.map((o) => o.label);
  assert.deepStrictEqual(stopped, ['x Open Bead demo-hello.8', 'x Close the bead form', 'x Start Epic…']);
});

// --- One motion blur for every camera move (bw-tfpx) --------------------------------------------------------------

const blurred = (chain) => chain.includes(`:d=${cam.BLUR.samples}:`) && chain.includes(`fps=${60 * cam.BLUR.samples},tmix=frames=${cam.BLUR.samples}`);

test('the terminals\' zoom-out is drawn through the same shutter as the follow camera, and stays a steady move (bw-tfpx)', () => {
  const zoom = plan().segments.find((s) => s.beat === 3);
  const chain = filterOf(ARGS(plan())).split(';').find((c) => c.includes(`-(${zoom.zoom.four.toFixed(3)}))/${a.ZOOM.ease},0,1)`));
  assert.ok(blurred(chain), chain);
  assert.ok(chain.includes(cam.shutter(60).average), 'averaged and kept exactly as cameraFilter does');
  assert.ok(!chain.includes('pow(2,-10*'), 'still linear');
});

test('the push-in is drawn through the same shutter (bw-tfpx)', () => {
  assert.ok(blurred(a.pushIn({ z: 2, cx: 960, cy: 540, at: 1, duration: 8 })));
});

test('a camera move in a wait played faster is drawn over the retimed frames, so each film frame gets a whole shutter of it (bw-tfpx)', () => {
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { ...MARKS_23, spec: 40, review: 41, plan: 42, state: 43, graph: 44 } } });
  const fast = p.segments.map((s, i) => [s, i]).filter(([s]) => s.speed > 1 && s.camera);
  assert.ok(fast.length > 0, 'the plan has a followed segment played faster');
  const chains = filterOf(ARGS(p)).split(';');
  for (const [s] of fast) {
    const chain = chains.find((c) => c.includes(`setpts=PTS/${s.speed},fps=60,pad=`));
    assert.ok(chain, `speed ${s.speed}: retimed to the film's frames before the camera`);
    assert.ok(chain.indexOf(`setpts=PTS/${s.speed}`) < chain.indexOf('zoompan='), chain);
    assert.strictEqual(chain.split(`setpts=PTS/${s.speed}`).length, 2, 'retimed once, not again after the camera');
    // The camera's path is footage time in the plan; drawn, every keyframe is at its film time.
    const moving = s.camera.filter((k, j) => j > 0 && k.t > s.camera[j - 1].t && ['z', 'cx', 'cy'].some((key) => Math.abs(k[key] - s.camera[j - 1][key]) > 1e-9));
    const drawn = chains.filter((c) => c.includes(`setpts=PTS/${s.speed},fps=60,pad=`)).join(';');
    for (const k of moving) assert.ok(drawn.includes(`/${Math.round(((k.t - s.camera[s.camera.indexOf(k) - 1].t) / s.speed) * 1000) / 1000},0,1)`), `a move of ${k.t - s.camera[s.camera.indexOf(k) - 1].t}s of footage lasts that over ${s.speed} in the film`);
  }
});

test('no camera move in the film is drawn without the blur: every zoompan whose framing depends on time has it (bw-tfpx)', () => {
  const fast = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { ...MARKS_23, spec: 40, review: 41, plan: 42, state: 43, graph: 44 } } });
  for (const p of [plan(), fast]) {
    const cameras = filterOf(ARGS(p)).split(';').filter((c) => c.includes('zoompan='));
    assert.ok(cameras.length > 3);
    const moving = cameras.filter((c) => /zoompan=[^[]*\bin\//.test(c));
    assert.ok(moving.length > 0);
    for (const c of moving) assert.ok(blurred(c), c);
    for (const c of cameras.filter((x) => !moving.includes(x))) assert.ok(!c.includes('tmix='), `a held camera is drawn once: ${c}`);
  }
});
