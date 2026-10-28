'use strict';

// The explainer film's assembly (bw-zdzd.7): the plan orders sections 0-7 from the slides and the two screen takes,
// starts each narration clip at its beat's start, places each slide where the script directs (slides.json, bw-zdzd.3),
// and the ffmpeg command overlays the cursor only on the takes that logged a clicks.json.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const a = require('./assemble');
const { parseBeats } = require('../run-narrate');
const { CAPTION_TOP, aboveCaptions } = require('./slides');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
const SCRIPT = fs.readFileSync(path.join(DEMO_DIR, 'script.md'), 'utf8');
const SLIDES = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, 'slides', 'slides.json'), 'utf8')).slides;
/** The script's nineteen beats (draft 1.2, two-beat cold open) with the voiced clips' durations (narration/manifest.json at the time of writing). */
const DURATIONS = [20.195, 24.165, 20.065, 14.005, 20.875, 8.205, 40.895, 16.95, 11.7, 4.65, 20.975, 8.775, 11.657, 18.97, 25.55, 30.54, 11.827, 18.145, 35.227];
const beats = () => parseBeats(SCRIPT).beats.map((b, i) => ({ ...b, file: `${String(b.index).padStart(2, '0')}-${b.slug}.wav`, duration: DURATIONS[i] }));
const TAKES = {
  [a.LONG_CONVERSATION]: { duration: 23.167, cursor: false },
  sections23: { duration: 80, width: 3840, height: 2100, cursor: true },
  sections457: { duration: 200, width: 3840, height: 2100, cursor: true },
};
/** A 3x3 grid of 1280x696 cells in a 3840x2088 take, column by column, as panes.json logs it. */
const CELLS = [0, 1, 2].flatMap((c) => [0, 1, 2].map((r) => ({ x: c * 1280, y: r * 696, w: 1280, h: 696 })));
const TERMINALS = { file: 'terminals.mp4', width: 3840, height: 2088, views: a.zoomViews(CELLS, { width: 3840, height: 2088 }) };
const MARKS_457 ={ sling: 2, pilot: 22, ask: 32, verify: 50, decide: 70, guard: 100, use: 132, close: 152 };
const plan = (takes = TAKES) => a.planFilm({ beats: beats(), takes, slides: SLIDES });
const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];
const LONG = { file: 'long-conversation.mp4', width: 3840, height: 2088 };
const ARGS = (p, inputs) =>
  a.filmArgs({ plan: p, inputs: { [a.LONG_CONVERSATION]: LONG, ...inputs }, slidesDir: 'slides', slideFiles: Object.fromEntries(SLIDES.map((s) => [s.id, s.file])), narrationDir: 'narration', srt: 'take/film-work/captions.srt', out: 'take/film.mp4' });

test('the plan runs sections 0 to 7 in order, back to back, then the title card', () => {
  const p = plan();
  const sections = p.segments.map((s) => s.section);
  assert.deepStrictEqual([...new Set(sections)], [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepStrictEqual(sections, [...sections].sort((x, y) => x - y), 'never back to an earlier section');
  let t = 0;
  for (const s of p.segments) {
    assert.ok(Math.abs(s.start - t) < 1e-9, `segment for beat ${s.beat} starts where the last ended`);
    t += s.duration;
  }
  assert.ok(Math.abs(p.title.start - t) < 1e-9);
  assert.strictEqual(p.title.slide, 'title-card');
  assert.ok(Math.abs(p.duration - (t + p.title.duration)) < 1e-9);
});

test("each narration clip starts at its beat's start and ends inside its beat", () => {
  const p = plan();
  assert.strictEqual(p.clips.length, 19);
  p.clips.forEach((c) => {
    const parts = p.segments.filter((s) => s.beat === c.beat);
    const begin = parts[0].start;
    const end = parts.at(-1).start + parts.at(-1).duration;
    assert.strictEqual(c.start, begin, `clip ${c.file}`);
    assert.ok(c.start + c.duration + a.TAIL <= end + 1e-9, `${c.file} ends inside its beat`);
  });
});

test('each slide is shown once, in the order and section the script directs', () => {
  const p = plan();
  const shown = [...p.segments.filter((s) => s.slide && !s.recall).map((s) => ({ id: s.slide, section: s.section })), { id: p.title.slide, section: 7 }];
  assert.deepStrictEqual(shown, SLIDES.map((s) => ({ id: s.id, section: s.section })));
  const byBeat = Object.fromEntries(p.segments.filter((s) => s.slide && !s.recall).map((s) => [s.slide, s.beat]));
  assert.deepStrictEqual(
    [byBeat['failure-long-conversation'], byBeat['failure-many-windows'], byBeat['failure-dice-roll'], byBeat['failures-together']],
    [2, 3, 5, 6],
    "section 1's failures, one slide each",
  );
  assert.deepStrictEqual([byBeat['opening-title'], byBeat['terminals-zoom']], [1, 4], 'the cold open is the title card; the terminals follow the many windows');
  assert.strictEqual(byBeat['the-loop'], 17, "section 6's first beat");
  assert.ok(!p.segments.some((s) => s.slide === 'guardrails-by-phase'), 'draft 1.2 has no guardrails slide');
});

test('each fix opens on two seconds of the failure it answers, then its footage', () => {
  const p = plan();
  const recalls = p.segments.filter((s) => s.recall).map((s) => [s.beat, s.section, s.slide, s.duration]);
  assert.deepStrictEqual(recalls, [
    [8, 3, 'failure-long-conversation', 2],
    [11, 4, 'failure-many-windows', 2],
    [14, 5, 'failure-dice-roll', 2],
  ]);
  for (const [beat] of recalls) {
    const [recall, footage] = p.segments.filter((s) => s.beat === beat);
    assert.ok(footage.take, `beat ${beat}'s footage follows its recall`);
    assert.strictEqual(footage.start, recall.start + 2);
    assert.strictEqual(p.clips.find((c) => c.beat === beat).start, recall.start, 'the narration starts with the recall');
  }
});

test('the takes are filmed to the narration: each beat held for its clip and the tail, less a recall before it', () => {
  const holds = a.footageHolds(beats());
  const near = (x, y) => Math.abs(x - y) < 0.01;
  assert.deepStrictEqual(Object.keys(holds.sections23), ['idea', 'plan', 'read', 'confirm']);
  assert.deepStrictEqual(Object.keys(holds.sections457), ['sling', 'pilot', 'ask', 'verify', 'decide', 'guard', 'use', 'close']);
  assert.ok(near(holds.sections23.idea, 40.895 + a.TAIL), `idea ${holds.sections23.idea}`);
  assert.ok(near(holds.sections23.plan, 16.95 + a.TAIL - a.RECALL_SECONDS), `plan ${holds.sections23.plan}`);
  assert.ok(near(holds.sections457.verify, 18.97 + a.TAIL - a.RECALL_SECONDS), `verify ${holds.sections457.verify}`);
  assert.ok(near(holds.sections457.use, 18.145 + a.TAIL), `use ${holds.sections457.use}`);
  // Filmed to those holds, every beat's footage is as long as its narration needs: no beat holds a frozen frame.
  const filmed = plan({ ...TAKES, sections23: { ...TAKES.sections23, duration: 1e9 }, sections457: { ...TAKES.sections457, duration: 1e9 } });
  for (const s of filmed.segments.filter((x) => x.take)) assert.ok(s.hold < 1e-6, `beat ${s.beat} holds ${s.hold}s`);
});

test('the cold open is the title card; the terminals zoom out on "Four" and "Eight" right after the many windows', () => {
  const p = plan();
  const cold = p.segments.filter((s) => s.section === 0);
  assert.deepStrictEqual(cold.map((s) => [s.beat, s.slide, s.take]), [[1, 'opening-title', undefined]]);
  const [zoom] = p.segments.filter((s) => s.beat === 4);
  assert.deepStrictEqual([zoom.slide, zoom.section], ['terminals-zoom', 1]);
  assert.strictEqual(p.segments.find((s) => s.beat === 3).slide, 'failure-many-windows', 'after the many windows');
  assert.ok(Math.abs(zoom.duration - (14.005 + a.TAIL)) < 1e-9, 'as long as its clip and the tail');
  // "One terminal. Adorable. (beat) Four: ... (beat) Eight. ...": Four after the first part and its pause, Eight later.
  assert.ok(zoom.zoom.four > 1.5 && zoom.zoom.four < zoom.zoom.eight && zoom.zoom.eight < zoom.duration, JSON.stringify(zoom.zoom));
  assert.throws(() => a.zoomSteps('One terminal. (beat) Many.', 5), /Four.*Eight/);
  const args = ARGS(p, { terminals: TERMINALS, sections23: { file: 's23.mp4', width: 3840, height: 2100 }, sections457: { file: 's457.mp4', width: 3840, height: 2100 } });
  assert.strictEqual(args.filter((x, i) => x === '-i' && args[i + 1] === 'terminals.mp4').length, 1, 'the eight-session take, once');
  const filter = filterOf(args);
  assert.match(filter, /zoompan=z='exp\(/);
  assert.ok(filter.includes(`clip(((in/30)-${zoom.zoom.four.toFixed(3)})`) && filter.includes(`clip(((in/30)-${zoom.zoom.eight.toFixed(3)})`), 'the steps land on Four and Eight');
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

test('the long conversation: the study slide for at least ten seconds, then George\'s recording whole, the beat running on past the narration', () => {
  const p = plan();
  const [slide, video] = p.segments.filter((s) => s.beat === 2);
  assert.strictEqual(slide.slide, 'failure-long-conversation');
  const recognise = a.phraseAt(beats()[1].text, DURATIONS[1], "You'll recognise how");
  assert.ok(slide.duration >= 10, `the study's figures on screen for ${slide.duration}s`);
  assert.strictEqual(slide.duration, recognise, 'until "You\'ll recognise how"');
  assert.ok(beats()[1].text.indexOf('twenty percent faster') < beats()[1].text.indexOf("You'll recognise how"), 'the figures are read before the cut');
  assert.deepStrictEqual([video.take, video.from, video.to, video.hold, video.volume], [a.LONG_CONVERSATION, 0, 23.167, 0, 0.25], 'whole, at a quarter volume (George: half was still too loud)');
  assert.ok(Math.abs(video.duration - 23.167) < 1e-9 && video.start === slide.start + slide.duration);
  assert.ok(slide.duration + video.duration > DURATIONS[1] + a.TAIL, 'longer than the narration: the recording plays out');
  const next = p.segments.find((s) => s.beat === 3);
  assert.ok(Math.abs(next.start - (video.start + video.duration)) < 1e-9, 'the second failure follows when the recording ends');
  assert.strictEqual(p.clips.find((c) => c.beat === 3).start, next.start);
});

test("the recording's own sound is mixed at a quarter volume over its stretch of the film, under the narration", () => {
  const p = plan();
  const video = p.segments.find((s) => s.take === a.LONG_CONVERSATION);
  const args = ARGS(p, { terminals: TERMINALS, sections23: { file: 's23.mp4', width: 3840, height: 2100 }, sections457: { file: 's457.mp4', width: 3840, height: 2100 } });
  const at = args.flatMap((x, i) => (x === '-i' ? [args[i + 1]] : [])).indexOf('long-conversation.mp4');
  const filter = filterOf(args);
  assert.ok(filter.includes(`[${at}:a]atrim=start=0:end=23.167,asetpts=PTS-STARTPTS,volume=0.25`), filter.slice(0, 400));
  assert.ok(filter.includes(`adelay=${Math.round(video.start * 1000)}:all=1[fx`), 'placed where its picture is');
  assert.ok(filter.includes(`amix=inputs=${p.clips.length + 1}:`), 'mixed with the narration');
  assert.throws(() => a.phraseAt('One. (beat) Two.', 3, 'Three'), /never starts a phrase with "Three"/);
});

test('the dice roll: the narration over the first Mona Lisa, a second for "roll again and hope" to land, then the reroll for three', () => {
  const p = plan();
  const [first, reroll] = p.segments.filter((s) => s.beat === 5);
  assert.strictEqual(first.slide, 'failure-dice-roll');
  assert.ok(Math.abs(first.duration - (DURATIONS[4] + 1)) < 1e-9, 'the clip and a second after it');
  assert.deepStrictEqual([reroll.slide, reroll.variant, reroll.duration], ['failure-dice-roll-reroll', true, 3]);
  assert.ok(beats()[4].text.trimEnd().endsWith('and hope.'), 'the last line before the reroll');
  assert.ok(Math.abs(p.segments.find((s) => s.beat === 6).start - (reroll.start + 3)) < 1e-9, 'then the three together');
  const args = ARGS(p, { terminals: TERMINALS, sections23: { file: 's23.mp4', width: 3840, height: 2100 }, sections457: { file: 's457.mp4', width: 3840, height: 2100 } });
  const reroller = SLIDES.find((s) => s.id === 'failure-dice-roll-reroll');
  assert.ok(args.includes(`slides/${reroller.file}`), 'drawn from its own still');
});

test('PILOT lights up over the Dispatch panel', () => {
  const p = plan();
  const pilot = p.segments.find((s) => s.slide === 'pilot');
  assert.strictEqual(pilot.take, 'sections457', 'the slide is over the take, not instead of it');
  assert.strictEqual(pilot.over, true);
});

test("the takes' beats are cut where the take logged each beat, else at the holds it was filmed to", () => {
  const holds = a.footageHolds(beats()).sections23;
  const scripted = plan({ ...TAKES, sections23: { ...TAKES.sections23, duration: 1e9 } }).segments.filter((s) => s.take === 'sections23');
  let t = 0;
  assert.deepStrictEqual(
    scripted.map((s) => [s.from, s.to]),
    Object.values(holds).map((h) => [t, (t += h)]),
    'laid end to end',
  );
  const marked = plan({ ...TAKES, sections457: { ...TAKES.sections457, marks: MARKS_457 } });
  assert.deepStrictEqual(
    marked.segments.filter((s) => s.take === 'sections457').map((s) => [s.from, s.to]),
    [[2, 22], [22, 32], [32, 50], [50, 70], [70, 100], [100, 132], [132, 152], [152, 152 + a.footageHolds(beats()).sections457.close]],
  );
});

test("a take's last beat stops at its hold, never on the window closing after it", () => {
  const p = plan({ ...TAKES, sections457: { ...TAKES.sections457, duration: 260, marks: MARKS_457 } });
  const close = p.segments.find((s) => s.take === 'sections457' && s.beat === 19);
  assert.ok(Math.abs(close.to - close.from - a.footageHolds(beats()).sections457.close) < 1e-9, `${close.from}-${close.to}, not to the take's end at 260s`);
});

test("a beat whose clip outlasts its footage holds the last frame; a slide lasts its clip and the tail", () => {
  const p = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { idea: 0, plan: 30, read: 40, confirm: 50 } } });
  const idea = p.segments.find((s) => s.beat === 7); // 30s of take, a 40.895s clip
  assert.ok(Math.abs(idea.hold - (40.895 + a.TAIL - 30)) < 1e-9, `hold ${idea.hold}`);
  const together = p.segments.find((s) => s.slide === 'failures-together');
  assert.ok(Math.abs(together.duration - (8.205 + a.TAIL)) < 1e-9);
  const long = plan({ ...TAKES, sections23: { ...TAKES.sections23, marks: { idea: 0, plan: 60, read: 100, confirm: 140 }, duration: 160 } });
  assert.strictEqual(long.segments.find((s) => s.beat === 7).hold, 0, 'footage longer than its clip is shown as is');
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
  // Every slide is an input but the zoom's poster: the zoom is made from the terminals take itself.
  for (const s of SLIDES.filter((x) => x.id !== 'terminals-zoom')) assert.ok(inputs.includes(`slides/${s.file}`), `${s.file} is an input`);
  assert.strictEqual(args.at(-1), 'take/film.mp4');
});

test("the ffmpeg command delays each clip to its beat's start and trims the mix to the picture", () => {
  const p = plan();
  const args = ARGS(p, {
    terminals: TERMINALS,
    sections23: { file: 's23.mp4', width: 3840, height: 2100 },
    sections457: { file: 's457.mp4', width: 3840, height: 2100 },
  });
  const filter = filterOf(args);
  for (const c of p.clips) assert.ok(filter.includes(`adelay=${Math.round(c.start * 1000)}:all=1`), `${c.file} at its beat`);
  assert.ok(filter.includes('amix=inputs=20'), "19 narration clips and the long conversation's own sound");
  assert.ok(!filter.includes('eof_action=pass'), 'no clicks.json, no cursor');
  assert.strictEqual(args[args.lastIndexOf('-t') + 1], String(p.duration), "the output's length, after each still's own -t");
});

test('captions are burned in only: no subtitle stream in film.mp4, and the band they take is kept clear on every slide', () => {
  const args = ARGS(plan(), {
    terminals: TERMINALS,
    sections23: { file: 's23.mp4', width: 3840, height: 2100 },
    sections457: { file: 's457.mp4', width: 3840, height: 2100 },
  });
  assert.ok(args.includes('-sn'), 'no subtitle stream');
  assert.ok(!args.some((x) => x.startsWith('-c:s')), 'no subtitle codec');
  assert.deepStrictEqual(args.flatMap((x, i) => (x === '-map' ? [args[i + 1]] : [])), ['[v]', '[a]']);
  assert.ok(a.captionTop() >= CAPTION_TOP, `captions start at ${a.captionTop()}px; slides.js keeps its slides above ${CAPTION_TOP}px`);
});

test('the plan refuses marks that leave a beat with no footage, a missing beat and a slide out of its section', () => {
  assert.throws(() => plan({ ...TAKES, sections457: { ...TAKES.sections457, marks: { ...MARKS_457, ask: 20, pilot: 30 } } }), /sections457.*pilot/);
  assert.throws(() => a.planFilm({ beats: beats().slice(0, 18), takes: TAKES, slides: SLIDES }), /19 narration beats/);
  const moved = SLIDES.map((s) => (s.id === 'the-loop' ? { ...s, section: 5 } : s));
  assert.throws(() => a.planFilm({ beats: beats(), takes: TAKES, slides: moved }), /the-loop.*section 5.*section 6/);
});
