'use strict';

// The explainer film's assembly (bw-zdzd.7): the plan orders sections 0-9 (draft 1.3) from the slides and the two screen
// takes, starts each narration clip at its beat's start, places each slide where the script directs (slides.json,
// bw-zdzd.3), lays the BASIS strip over sections 3-8, and the ffmpeg command overlays the cursor only on the takes that
// logged a clicks.json.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const a = require('./assemble');
const { parseBeats } = require('../run-narrate');
const { CAPTION_TOP, STRIP_HEIGHT, aboveCaptions } = require('./slides');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
const SCRIPT = fs.readFileSync(path.join(DEMO_DIR, 'script.md'), 'utf8');
const SLIDES = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, 'slides', 'slides.json'), 'utf8')).slides;
/** The script's twenty-two beats (draft 1.4, bw-yhez) with the voiced clips' durations (narration/manifest.json at the time of writing). */
const DURATIONS = [21.52, 21.105, 16.36, 13.535, 21.33, 20.195, 12.855, 7.595, 7.302, 9.285, 4.82, 20.2, 13.265, 13.695, 10.105, 17.065, 10.82, 9.93, 15.19, 16.485, 13.202, 18.275];
const beats = () => parseBeats(SCRIPT).beats.map((b, i) => ({ ...b, file: `${String(b.index).padStart(2, '0')}-${b.slug}.wav`, duration: DURATIONS[i] }));
const MARKS_23 = { request: 0, questions: 12, spec: 24, review: 36, plan: 44, blocks: 54, state: 64 };
const MARKS_457 = { sling: 0, parallel: 15, trust: 20, aware: 25, ask: 40, verify: 55, decide: 75, close: 95 };
const TAKES = {
  [a.LONG_CONVERSATION]: { duration: 23.167, cursor: false },
  sections23: { duration: 80, width: 3840, height: 2100, cursor: true, marks: MARKS_23 },
  sections457: { duration: 200, width: 3840, height: 2100, cursor: true, marks: MARKS_457 },
};
/** A 3x3 grid of 1280x696 cells in a 3840x2088 take, column by column, as panes.json logs it. */
const CELLS = [0, 1, 2].flatMap((c) => [0, 1, 2].map((r) => ({ x: c * 1280, y: r * 696, w: 1280, h: 696 })));
const TERMINALS = { file: 'terminals.mp4', width: 3840, height: 2088, views: a.zoomViews(CELLS, { width: 3840, height: 2088 }) };
const plan = (takes = TAKES) => a.planFilm({ beats: beats(), takes, slides: SLIDES });
const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];
const LONG = { file: 'long-conversation.mp4', width: 3840, height: 2088 };
const SCREEN = { terminals: TERMINALS, sections23: { file: 's23.mp4', width: 3840, height: 2100 }, sections457: { file: 's457.mp4', width: 3840, height: 2100 } };
const ARGS = (p, inputs = SCREEN) =>
  a.filmArgs({ plan: p, inputs: { [a.LONG_CONVERSATION]: LONG, ...inputs }, slidesDir: 'slides', slideFiles: Object.fromEntries(SLIDES.map((s) => [s.id, s.file])), narrationDir: 'narration', srt: 'take/film-work/captions.srt', out: 'take/film.mp4' });
const near = (x, y) => Math.abs(x - y) < 1e-6;

test('the plan runs sections 0 to 9 (4 is gone: State is part of 3) in order, back to back, then the title card', () => {
  const p = plan();
  const sections = p.segments.map((s) => s.section);
  assert.deepStrictEqual([...new Set(sections)], [0, 1, 2, 3, 5, 6, 7, 8, 9]);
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
  assert.strictEqual(p.clips.length, 22);
  p.clips.forEach((c) => {
    const parts = p.segments.filter((s) => s.beat === c.beat);
    const begin = parts[0].start;
    const end = parts.at(-1).start + parts.at(-1).duration;
    assert.ok(near(c.start, begin + (parts[0].lead ?? 0)), `clip ${c.file}`);
    assert.ok(c.start + c.duration + a.TAIL <= end + 1e-9, `${c.file} ends inside its beat`);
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
  assert.ok(near(p.segments[0].duration, minimum + first.duration + a.TAIL), 'the card lasts the hold, the clip and the tail');
  // The rest of the film shifts by the hold: the next beat starts where this one's narration and tail end.
  assert.ok(near(p.clips[1].start, first.start + first.duration + a.TAIL));
  assert.ok(pacingReport(p).every((r) => !r.short), 'no beat goes short');
});

// Pacing by the viewer (bw-jtrb): pacing.js's rule applied to the plan.
const { pacingReport } = require('./pacing');

test('a take faster than its beat needs holds its last frame, and every segment lasts at least the viewer minimum', () => {
  // beat 9's mark ("questions") runs to the next filmed mark: 1s of footage against a clip of ~7s.
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { ...MARKS_23, spec: 13 } } });
  const read = p.segments.find((s) => s.take === 'sections23' && s.from === 12);
  assert.ok(near(read.to - read.from, 1));
  assert.ok(read.hold > 5, 'the frame is held');
  assert.strictEqual(read.speed, undefined);
  for (const s of p.segments.filter((x) => !x.variant)) assert.ok(s.duration + 1e-6 >= s.viewer, `beat ${s.beat} lasts its viewer minimum`);
});

test('a take slower than its beat needs is played faster, and the film plays it so', () => {
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { ...MARKS_23, spec: 40, review: 41, plan: 42, state: 43 } } });
  const read = p.segments.find((s) => s.take === 'sections23' && s.from === 12);
  assert.ok(read.speed > 1 && read.speed <= 3, `speed ${read.speed}`);
  assert.strictEqual(read.hold, 0);
  assert.match(filterOf(ARGS(p)), new RegExp(`setpts=PTS/${read.speed}`));
});

test('the pacing report has a row per beat with the app, narration and viewer times, and flags no beat of the film as short', () => {
  const rows = pacingReport(plan());
  assert.strictEqual(rows.length, 22);
  assert.ok(rows.every((r) => r.narration > 0 && r.viewer > 0));
  assert.ok(rows.some((r) => r.app !== null) && rows.some((r) => r.app === null));
  assert.deepStrictEqual(rows.filter((r) => r.short), []);
});

test('each slide is shown once, in the order and section the script directs; the strips are no slide of their own', () => {
  const p = plan();
  const shown = [...p.segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => ({ id: s.slide, section: s.section })), { id: p.title.slide, section: 9 }];
  // Section 1's three failures together lost their narration (George, 2026-10-29): the slide opens BASIS instead.
  const directed = SLIDES.filter((s) => !s.variantOf && s.kind !== 'strip').map((s) => ({ id: s.id, section: s.id === 'failures-together' ? 2 : s.section }));
  assert.deepStrictEqual(shown, directed);
  const byBeat = Object.fromEntries(p.segments.filter((s) => s.slide && !s.recall && !s.variant).map((s) => [s.slide, s.beat]));
  assert.deepStrictEqual(
    [byBeat['failure-long-conversation'], byBeat['failure-many-windows'], byBeat['failure-dice-roll'], byBeat['failures-together']],
    [2, 4, 5, 6],
    "section 1's failures, one slide each, the three together opening BASIS",
  );
  assert.deepStrictEqual([byBeat['opening-title'], byBeat['terminals-zoom']], [1, 3], 'the cold open is the title card; the terminals zoom-out comes before the quotes');
  assert.deepStrictEqual([byBeat.basis, byBeat['basis-loop'], byBeat['the-loop']], [6, 7, 21], 'BASIS and its loop in section 2; the narrowing loop opens section 8');
  assert.ok(!p.segments.some((s) => s.slide === 'pilot'), 'draft 1.3 has no PILOT slide');
});

test('BASIS: the three failures held until the first pillar is named, then a letter and its word on each name', () => {
  const p = plan();
  const b = beats()[5];
  const parts = p.segments.filter((s) => s.beat === 6);
  assert.deepStrictEqual(parts.map((s) => s.slide), ['failures-together', 'basis-1', 'basis-2', 'basis-3', 'basis-4', 'basis']);
  assert.ok(!parts[0].variant && parts.slice(1, 5).every((s) => s.variant), "the three together's own showing, then the word's variants");
  assert.strictEqual(parts[0].section, 2, 'carried into BASIS');
  const on = ['Boundaries,', 'Awareness,', 'State,', 'Intent,', 'and Steering.'];
  on.forEach((phrase, k) => assert.ok(near(parts[k + 1].start - parts[0].start, a.phraseAt(b.text, b.duration, phrase)), `${parts[k + 1].slide} on "${phrase}"`));
  assert.ok(near(parts.at(-1).start + parts.at(-1).duration - parts[0].start, b.duration + a.TAIL), 'the whole word to the end of the beat');
});

test('each pillar opens on two seconds of what it answers, then its footage', () => {
  const p = plan();
  const recalls = p.segments.filter((s) => s.recall).map((s) => [s.beat, s.section, s.slide, s.duration]);
  assert.deepStrictEqual(recalls, [
    [8, 3, 'failure-long-conversation', 2],
    [15, 5, 'failure-many-windows', 2],
    [17, 6, 'terminals-zoom', 2],
    [19, 7, 'failure-dice-roll', 2],
  ]);
  for (const [beat] of recalls) {
    const [recall, footage] = p.segments.filter((s) => s.beat === beat);
    assert.ok(footage.take, `beat ${beat}'s footage follows its recall`);
    assert.strictEqual(footage.start, recall.start + 2);
    assert.strictEqual(p.clips.find((c) => c.beat === beat).start, recall.start, 'the narration starts with the recall');
  }
  const terminals = p.segments.find((s) => s.recall && s.slide === 'terminals-zoom');
  assert.ok(terminals.zoom.four < 0 && terminals.zoom.eight < 0, 'all eight from its first frame, as the zoom left them');
});

test('the BASIS strip runs along the top of sections 3 to 8, its letter lit, the picture scaled down beneath it', () => {
  const p = plan();
  for (const s of p.segments) {
    // Section 3 is Intent and State (bw-yhez): the I alone through the plan, then the first S beside it with no caption and no cut.
    const state = s.section === 3 && s.beat >= 13;
    const want = state ? 'strip-3-2' : { 3: 'strip-3', 5: 'strip-0', 6: 'strip-1', 7: 'strip-4', 8: 'strip-all' }[s.section];
    assert.strictEqual(s.strip, want, `beat ${s.beat} in section ${s.section}`);
  }
  // Beat 8 is a recall and its footage, 9-11 one segment each, 12 two (the plan, then its Blocks lines, bw-kcmp), 13 and 14 the State beats.
  assert.deepStrictEqual(
    p.segments.filter((s) => s.beat >= 8 && s.beat <= 14).map((s) => s.strip),
    ['strip-3', 'strip-3', 'strip-3', 'strip-3', 'strip-3', 'strip-3', 'strip-3', 'strip-3-2', 'strip-3-2'],
  );
  const filter = filterOf(ARGS(p));
  const i = p.segments.findIndex((s) => s.strip);
  assert.ok(filter.includes(`[q${i}]scale=-2:${1080 - STRIP_HEIGHT},setsar=1,pad=1920:1080:(ow-iw)/2:${STRIP_HEIGHT}:`), 'beneath the strip');
  assert.ok(filter.includes(`[r${i}][strip${i}]overlay=0:0:shortest=1,format=yuv420p[s${i}]`), 'the strip over it');
  assert.strictEqual(filter.match(/\]overlay=0:0:shortest=1,format=yuv420p\[s\d+\]/g).length, p.segments.filter((s) => s.strip).length);
});

test('the takes are filmed to the narration: each beat held for its clip and the tail, less a recall before it', () => {
  const holds = a.footageHolds(beats());
  assert.deepStrictEqual(Object.keys(holds.sections23), ['request', 'questions', 'spec', 'review', 'plan', 'blocks', 'state'], 'filmed in the order the film shows them');
  assert.deepStrictEqual(Object.keys(holds.sections457), ['sling', 'parallel', 'trust', 'aware', 'ask', 'verify', 'decide', 'close']);
  assert.ok(near(holds.sections23.request, 7.595 + a.TAIL - a.RECALL_SECONDS), `request ${holds.sections23.request}`);
  // The plan beat shows two marks (bw-kcmp), each held for half of its clip and the tail.
  assert.ok(near(holds.sections23.plan, (20.2 + a.TAIL) / 2) && near(holds.sections23.blocks, (20.2 + a.TAIL) / 2), `plan ${holds.sections23.plan}, blocks ${holds.sections23.blocks}`);
  assert.ok(near(holds.sections23.state, 13.265 + a.TAIL), `state ${holds.sections23.state}`);
  assert.ok(near(holds.sections457.sling, 13.695 + a.TAIL), `sling ${holds.sections457.sling}`);
  assert.ok(near(holds.sections457.parallel, 10.105 + a.TAIL - a.RECALL_SECONDS), `parallel ${holds.sections457.parallel}`);
  assert.ok(near(holds.sections457.trust, 17.065 + a.TAIL), `trust ${holds.sections457.trust}`);
  assert.ok(near(holds.sections457.aware, 10.82 + a.TAIL - a.RECALL_SECONDS), `aware ${holds.sections457.aware}`);
  // Filmed to those holds, every beat's footage is as long as its narration needs: no beat holds a frozen frame.
  const filmed = plan({ ...TAKES, sections23: { duration: 1e9, cursor: true }, sections457: { duration: 1e9, cursor: true } });
  for (const s of filmed.segments.filter((x) => x.take && x.take !== a.LONG_CONVERSATION)) assert.ok(s.hold < 1e-6, `beat ${s.beat} holds ${s.hold}s`);
});

test('the cold open is the title card; the terminals zoom out on "Four" and "Eight" right before the quotes slide', () => {
  const p = plan();
  const cold = p.segments.filter((s) => s.section === 0);
  assert.deepStrictEqual(cold.map((s) => [s.beat, s.slide, s.take]), [[1, 'opening-title', undefined]]);
  const [zoom] = p.segments.filter((s) => s.beat === 3);
  assert.deepStrictEqual([zoom.slide, zoom.section], ['terminals-zoom', 1]);
  assert.strictEqual(p.segments.find((s) => s.beat === 4).slide, 'failure-many-windows', 'the quotes follow the zoom-out');
  assert.ok(near(zoom.duration, DURATIONS[2] + a.TAIL), 'as long as its clip and the tail');
  // "One terminal. Adorable. (beat) Four: ... (beat) Eight. ...": Four after the first part and its pause, Eight later.
  assert.ok(zoom.zoom.four > 1.5 && zoom.zoom.four < zoom.zoom.eight && zoom.zoom.eight < zoom.duration, JSON.stringify(zoom.zoom));
  assert.throws(() => a.zoomSteps('One terminal. (beat) Many.', 5), /Four.*Eight/);
  const args = ARGS(p);
  assert.strictEqual(args.filter((x, i) => x === '-i' && args[i + 1] === 'terminals.mp4').length, 2, 'the eight-session take, for the zoom and for its recall in Awareness');
  const filter = filterOf(args);
  assert.match(filter, /zoompan=z='exp\(/);
  assert.ok(filter.includes(`clip(((in/30)-(${zoom.zoom.four.toFixed(3)}))`) && filter.includes(`clip(((in/30)-(${zoom.zoom.eight.toFixed(3)}))`), 'the steps land on Four and Eight');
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

test('the long conversation: the study slide fills only what the recording leaves, so the recording ends with the narration', () => {
  const p = plan();
  const [slide, video] = p.segments.filter((s) => s.beat === 2);
  assert.strictEqual(slide.slide, 'failure-long-conversation');
  // The narration reads the study's figures aloud over the slide, so the slide is not held for a reading time of its own.
  const fill = DURATIONS[1] + a.TAIL + a.LINGER - 23.167;
  assert.ok(near(slide.duration, Math.max(1, fill)), `the slide fills the beat less the recording (${fill}s): ${slide.duration}s`);
  assert.ok(a.LINGER >= 2 && a.LINGER <= 3, 'the last text stays on screen 2-3s after the narration so the joke lands (George, 2026-11-16)');
  assert.deepStrictEqual([video.take, video.from, video.to, video.hold, video.volume], [a.LONG_CONVERSATION, 0, 23.167, 0, 0.13], 'whole, at 0.13 volume (George: 0.25 was still too loud)');
  assert.ok(near(video.duration, 23.167) && video.start === slide.start + slide.duration);
  assert.ok(near(slide.duration + video.duration, DURATIONS[1] + a.TAIL + a.LINGER), 'the recording ends LINGER seconds after the narration and its tail');
  const next = p.segments.find((s) => s.beat === 3);
  assert.ok(near(next.start, video.start + video.duration), 'the second failure follows when the recording ends');
  assert.strictEqual(p.clips.find((c) => c.beat === 3).start, next.start);
});

test('a long recording leaves the study slide its floor of one second', () => {
  const longer = plan({ ...TAKES, [a.LONG_CONVERSATION]: { duration: 60, cursor: false } });
  const [slide] = longer.segments.filter((s) => s.beat === 2);
  assert.strictEqual(slide.duration, 1);
});

test("the recording's own sound is mixed at 0.13 volume over its stretch of the film, under the narration", () => {
  const p = plan();
  const video = p.segments.find((s) => s.take === a.LONG_CONVERSATION);
  const args = ARGS(p);
  const at = args.flatMap((x, i) => (x === '-i' ? [args[i + 1]] : [])).indexOf('long-conversation.mp4');
  const filter = filterOf(args);
  assert.ok(filter.includes(`[${at}:a]atrim=start=0:end=23.167,asetpts=PTS-STARTPTS,volume=0.13`), filter.slice(0, 400));
  assert.ok(filter.includes(`adelay=${Math.round(video.start * 1000)}:all=1[fx`), 'placed where its picture is');
  assert.ok(filter.includes(`amix=inputs=${p.clips.length + 1}:`), 'mixed with the narration');
  assert.throws(() => a.phraseAt('One. (beat) Two.', 3, 'Three'), /never starts a phrase with "Three"/);
});

test('the dice roll: the narration over the first Mona Lisa, a second for "roll again and hope" to land, then the reroll for three', () => {
  const p = plan();
  const [first, reroll] = p.segments.filter((s) => s.beat === 5);
  assert.strictEqual(first.slide, 'failure-dice-roll');
  assert.ok(near(first.duration, DURATIONS[4] + 1), 'the clip and a second after it');
  assert.deepStrictEqual([reroll.slide, reroll.variant, reroll.duration], ['failure-dice-roll-reroll', true, 3]);
  assert.ok(beats()[4].text.trimEnd().endsWith('and hope.'), 'the last line before the reroll');
  assert.ok(near(p.segments.find((s) => s.beat === 6).start, reroll.start + 3), 'then BASIS, on the three together');
  const reroller = SLIDES.find((s) => s.id === 'failure-dice-roll-reroll');
  assert.ok(ARGS(p).includes(`slides/${reroller.file}`), 'drawn from its own still');
});

test("the takes' beats are cut where the take logged each beat, else at the holds it was filmed to", () => {
  const holds = a.footageHolds(beats()).sections23;
  const scripted = plan({ ...TAKES, sections23: { duration: 1e9, cursor: true } }).segments.filter((s) => s.take === 'sections23');
  let t = 0;
  assert.deepStrictEqual(scripted.map((s) => [s.from, s.to]), Object.values(holds).map((h) => [t, (t += h)]), 'laid end to end');
  const cut = plan().segments.filter((s) => s.take === 'sections457').map((s) => [s.beat, s.from, s.to]);
  assert.deepStrictEqual(cut, [[14, 0, 15], [15, 15, 20], [16, 20, 25], [17, 25, 40], [18, 40, 55], [19, 55, 75], [20, 75, 95], [22, 95, 95 + a.footageHolds(beats()).sections457.close]]);
});

test("a take's last beat stops at its hold, never on the window closing after it", () => {
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 260 } });
  const close = p.segments.find((s) => s.take === 'sections457' && s.beat === 22);
  assert.ok(near(close.to - close.from, a.footageHolds(beats()).sections457.close), `${close.from}-${close.to}, not to the take's end at 260s`);
});

test('a beat whose clip outlasts its footage holds the last frame; a slide lasts its clip and the tail', () => {
  const p = plan();
  const trust = p.segments.find((s) => s.beat === 16); // 5s of take, a 17.065s clip
  assert.ok(near(trust.hold, 17.065 + a.TAIL - 5), `hold ${trust.hold}`);
  const loop = p.segments.find((s) => s.slide === 'basis-loop');
  assert.ok(near(loop.duration, 12.855 + a.TAIL));
  assert.strictEqual(p.segments.find((s) => s.beat === 20).hold, 0, 'footage longer than its clip is shown as is');
});

test('the ffmpeg command overlays the cursor only on the takes that have a clicks.json', () => {
  const p = plan();
  const args = ARGS(p, {
    terminals: TERMINALS,
    sections23: { file: 'take/sections23/recording.mp4', overlay: 'take/sections23/cursor.webm', width: 3840, height: 2100 },
    sections457: { file: 'take/sections457/recording.mp4', width: 3840, height: 2100 },
  });
  const inputs = args.flatMap((x, i) => (x === '-i' ? [args[i + 1]] : []));
  assert.deepStrictEqual(inputs.filter((f) => f.endsWith('.webm')), ['take/sections23/cursor.webm']);
  const at = args.indexOf('take/sections23/cursor.webm');
  assert.deepStrictEqual(args.slice(at - 3, at), ['-c:v', 'libvpx-vp9', '-i'], 'the overlay decoded with its alpha');
  const filter = filterOf(args);
  const cursors = filter.split(';').filter((f) => f.includes('eof_action=pass'));
  assert.strictEqual(cursors.length, 1, filter);
  assert.ok(cursors[0].startsWith('[sections23_fit]'));
  assert.ok(filter.includes(`concat=n=${p.segments.length + 1}:v=1:a=0`), 'every segment and the title card');
  assert.ok(filter.includes("subtitles=filename='take/film-work/captions.srt'"), 'captions burned in');
  // Every slide and strip is an input but the zoom's poster: the zoom is made from the terminals take itself.
  // (strip-2, the first S alone, is drawn but the film never lights it alone since State joined Intent, bw-yhez.)
  for (const s of SLIDES.filter((x) => x.id !== 'terminals-zoom' && x.id !== 'strip-2')) assert.ok(inputs.includes(`slides/${s.file}`), `${s.file} is an input`);
  assert.strictEqual(args.at(-1), 'take/film.mp4');
});

test("the ffmpeg command delays each clip to its beat's start and trims the mix to the picture", () => {
  const p = plan();
  const filter = filterOf(ARGS(p));
  for (const c of p.clips) assert.ok(filter.includes(`adelay=${Math.round(c.start * 1000)}:all=1`), `${c.file} at its beat`);
  assert.ok(filter.includes('amix=inputs=23'), "22 narration clips and the long conversation's own sound");
  assert.ok(!filter.includes('eof_action=pass'), 'no clicks.json, no cursor');
  const args = ARGS(p);
  assert.strictEqual(args[args.lastIndexOf('-t') + 1], String(p.duration), "the output's length, after each still's own -t");
});

test('captions are burned in only: no subtitle stream in film.mp4, and the band they take is kept clear on every slide', () => {
  const args = ARGS(plan());
  assert.ok(args.includes('-sn'), 'no subtitle stream');
  assert.ok(!args.some((x) => x.startsWith('-c:s')), 'no subtitle codec');
  assert.deepStrictEqual(args.flatMap((x, i) => (x === '-map' ? [args[i + 1]] : [])), ['[v]', '[a]']);
  assert.ok(a.captionTop() >= CAPTION_TOP, `captions start at ${a.captionTop()}px; slides.js keeps its slides above ${CAPTION_TOP}px`);
});

test('the plan refuses marks that leave a beat with no footage, a missing beat and a slide out of its section', () => {
  assert.throws(() => plan({ ...TAKES, sections457: { ...TAKES.sections457, marks: { ...MARKS_457, close: 250 } } }), /sections457.*close/);
  assert.throws(() => a.planFilm({ beats: beats().slice(0, 21), takes: TAKES, slides: SLIDES }), /22 narration beats/);
  const moved = SLIDES.map((s) => (s.id === 'the-loop' ? { ...s, section: 5 } : s));
  assert.throws(() => a.planFilm({ beats: beats(), takes: TAKES, slides: moved }), /the-loop.*section 5.*section 8/);
});

test('the first beads running: the handover beat pushes in on the Dispatch graph from its start, then eases out (bw-yhez)', () => {
  const p = plan();
  const sling = p.segments.find((s) => s.take === 'sections457' && s.beat === 15);
  assert.deepStrictEqual(sling.pushIn, { z: 2.5, cx: 1206, cy: 534, at: 0 }, "from the start of the beat's footage: Sling epic is the beat before");
  assert.ok(!p.segments.some((s) => s.pushIn && s !== sling), 'only there');
  const filter = filterOf(ARGS(p));
  const i = p.segments.indexOf(sling);
  assert.ok(!filter.includes(`[sections457_${i}]`), 'not cut from the fitted copy');
  const chain = filter.split(';').find((c) => c.includes(`[s${i}]`) || c.includes(`[q${i}]`));
  assert.ok(chain.includes(",zoompan=z='1+1.5*") && chain.includes('-(0.000)') && chain.includes(`-(${(sling.duration - a.ZOOM.ease).toFixed(3)})`), chain);
  assert.ok(chain.includes('pad=3840:2160:0:30:color=black'), `from the take at its recorded 3840x2100, on its 16:9 canvas: ${chain}`);
  assert.ok(chain.includes(`(${960 * 2}+(${(1206 - 960) * 2})*`), 'the centre at the recorded scale');
  const args = ARGS(p);
  assert.strictEqual(args.filter((x, k) => x === '-i' && args[k + 1] === 's457.mp4').length, 2, 'the take twice: fitted, and at full size for the push-in');
  assert.deepStrictEqual(a.canvasOf(3840, 2088), { width: 3840, height: 2160, top: 36, left: 0 });
  assert.match(a.pushIn({ z: 2, cx: 960, cy: 540, at: 1, duration: 5 }), /max\(0,min\(iw-iw\/zoom,/, 'kept inside the frame');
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
const CANVAS_4K = a.canvasOf(3840, 2100);
const FOLLOWED = {
  ...TAKES,
  sections23: { ...TAKES.sections23, camera: cam.followPath({ clicks: CLICKED, canvas: CANVAS_4K }), targets: CLICKED },
};

test('a take that logged its pointer gets a follow camera on each of its segments, cut from its path', () => {
  const p = plan(FOLLOWED);
  const segs = p.segments.filter((s) => s.take === 'sections23');
  assert.ok(segs.length > 0 && segs.every((s) => Array.isArray(s.camera) && s.camera.length >= 2));
  assert.ok(!p.segments.some((s) => s.take === 'sections457' && s.camera), 'no pointer log, no camera');
  assert.ok(segs.every((s) => s.camera[0].t <= 0), "in the segment's own time");
});

test('the pointer is composited with the take before the camera crops it, so it zooms with the interface', () => {
  const p = plan(FOLLOWED);
  const i = p.segments.findIndex((s) => s.take === 'sections23');
  const args = ARGS(p, { ...SCREEN, sections23: { file: 's23.mp4', overlay: 'cursor.webm', width: 3840, height: 2100 } });
  const chain = filterOf(args).split(';').find((c) => c.includes(`[raw${i}][cur${i}]overlay`));
  assert.ok(chain, 'the follow-camera segment composites the cursor at the recorded size');
  assert.ok(chain.indexOf('overlay=') < chain.indexOf('zoompan='), chain);
  assert.ok(chain.indexOf('pad=3840:2160') < chain.indexOf('zoompan='), 'on the 16:9 canvas first');
  assert.ok(!filterOf(args).includes(`[sections23_${i}]`), 'not cut from the fitted, cropless copy');
});

test('assembling a recorded take: at three logged target times the film is cropped tighter than the full screen', { skip: !findTool('ffmpeg') }, () => {
  const ffmpeg = findTool('ffmpeg');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-follow-'));
  try {
    const rec = path.join(dir, 'rec.mp4');
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2100:rate=30:duration=10', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', rec]);
    const clicks = [
      { t: 3, rect: { x: 300, y: 200, width: 240, height: 70 } },
      { t: 5, rect: { x: 2400, y: 1500, width: 300, height: 80 } },
      { t: 7, rect: { x: 1200, y: 900, width: 300, height: 80 } },
    ];
    const canvas = a.canvasOf(3840, 2100);
    const camera = cam.followPath({ clicks, canvas });
    const segment = { take: 't', from: 0, to: 9, start: 0, duration: 9, camera: cam.slicePath(camera, 0, 9) };
    const film = path.join(dir, 'film.mp4');
    const chain = `[0:v]fps=30,setsar=1,pad=${canvas.width}:${canvas.height}:${canvas.left}:${canvas.top}:color=black,trim=start=0:end=9,setpts=PTS-STARTPTS,${cam.cameraFilter(segment.camera, { canvas, duration: 9 })},format=yuv420p[v]`;
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', rec, '-filter_complex', chain, '-map', '[v]', '-t', '9', '-c:v', 'libx264', '-preset', 'ultrafast', film]);
    const verify = (file) => a.verifyFollowCamera({ ffmpeg, plan: { segments: [segment] }, takes: { t: { targets: clicks } }, inputs: { t: { file: rec, width: 3840, height: 2100 } }, film: file });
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
