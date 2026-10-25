'use strict';

// The Dale cut's assembled film (bw-dbjw.8): the plan orders sections 0-4 from their takes, starts each narration clip
// at its beat's start (a beat whose clip outlasts its footage holds the last frame until the clip ends), and the ffmpeg
// command overlays the cursor only on the takes that logged a clicks.json.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const a = require('./assemble');
const { parseBeats } = require('../run-narrate');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'flagship-dale', 'script.md'), 'utf8');
/** The script's eleven beats with the voiced clips' durations (narration/manifest.json at the time of writing). */
const DURATIONS = [16.88, 47.525, 30.515, 25.85, 18.53, 20.14, 19.765, 28.365, 36.915, 29.71, 49.3345];
const beats = () => parseBeats(SCRIPT).beats.map((b, i) => ({ ...b, file: `${String(b.index).padStart(2, '0')}-${b.slug}.wav`, duration: DURATIONS[i] }));
const TAKES = {
  sections02: { duration: 80, width: 3840, height: 2100, cursor: true },
  section1: { duration: 55, width: 3840, height: 2088, cursor: false, recompose: true },
  section3: { duration: 130, width: 3840, height: 2100, cursor: true },
};
const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];

test('the plan runs the sections 0, 1, 2, 3, 4 in order, back to back, then the title card', () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  assert.deepStrictEqual(plan.segments.map((s) => s.section), [0, 1, 1, 2, 2, 2, 3, 3, 3, 3, 4]);
  assert.deepStrictEqual(plan.segments.map((s) => s.take), ['sections02', 'section1', 'section1', 'sections02', 'sections02', 'sections02', 'section3', 'section3', 'section3', 'section3', 'section3']);
  let t = 0;
  for (const s of plan.segments) {
    assert.strictEqual(s.start, t, `segment for beat ${s.beat} starts where the last ended`);
    assert.ok(Math.abs(s.duration - (s.to - s.from + s.hold)) < 1e-9);
    t += s.duration;
  }
  assert.strictEqual(plan.title.start, t);
  assert.strictEqual(plan.duration, t + plan.title.duration);
});

test("each narration clip starts at its beat's start, and no clip runs into the next", () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  assert.strictEqual(plan.clips.length, 11);
  plan.clips.forEach((c, i) => {
    assert.strictEqual(c.start, plan.segments[i].start, `clip ${c.file}`);
    assert.strictEqual(c.beat, plan.segments[i].beat);
    assert.ok(c.start + c.duration + a.TAIL <= plan.segments[i].start + plan.segments[i].duration + 1e-9, `${c.file} ends inside its beat`);
  });
});

test("the takes' beats are cut at the script's windows, unless the take logged where each beat began", () => {
  const scripted = a.planFilm({ beats: beats(), takes: TAKES });
  const s02 = scripted.segments.filter((s) => s.take === 'sections02');
  assert.deepStrictEqual(s02.map((s) => [s.from, s.to]), [[0, 20], [20, 43], [43, 57], [57, 80]], 'cold open 0:00-0:20, then 1:15-1:38-1:52, to the end of the take');
  const marked = a.planFilm({ beats: beats(), takes: { ...TAKES, section3: { ...TAKES.section3, marks: { sling: 0, ask: 24, verify: 51, merge: 80, ending: 112 } } } });
  assert.deepStrictEqual(marked.segments.filter((s) => s.take === 'section3').map((s) => [s.from, s.to]), [[0, 24], [24, 51], [51, 80], [80, 112], [112, 130]]);
});

test("a beat whose clip outlasts its footage holds the footage's last frame until the clip and its tail are done", () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  const shown = plan.segments[3]; // 1:15-1:38, 23s of take, a 25.85s clip
  assert.strictEqual(shown.to - shown.from, 23);
  assert.ok(Math.abs(shown.hold - (25.85 + a.TAIL - 23)) < 1e-9, `hold ${shown.hold}`);
  const ending = plan.segments[10];
  assert.ok(ending.duration >= 49.3345 + a.TAIL);
  const long = a.planFilm({ beats: beats(), takes: { ...TAKES, sections02: { ...TAKES.sections02, marks: { 'cold-open': 0, plan: 20, read: 60, confirm: 90 }, duration: 120 } } });
  assert.strictEqual(long.segments[3].hold, 0, 'footage longer than its clip is shown as is');
});

test('section 1 is recomposed at its stretched lengths rather than frozen, with the toast on the co-worker line', () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  const [terminals, slide] = plan.segments.filter((s) => s.section === 1);
  assert.strictEqual(terminals.hold, 0);
  assert.strictEqual(slide.hold, 0);
  assert.deepStrictEqual(plan.section1, { terminals: terminals.duration, slide: slide.duration });
  assert.deepStrictEqual([terminals.from, terminals.to, slide.from, slide.to], [0, terminals.duration, terminals.duration, terminals.duration + slide.duration]);
  const win = a.toastWindow(beats()[1].text, 48.85, terminals.duration);
  assert.ok(win.start > 48.85 / 2 && win.start < 48.85, `the co-worker paragraph is the last of four: ${win.start}`);
  assert.strictEqual(win.end, terminals.duration);
});

test('the ffmpeg command overlays the cursor only on the takes that have a clicks.json', () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  const args = a.filmArgs({
    plan,
    inputs: {
      sections02: { file: 'take/sections02/recording.mp4', overlay: 'take/sections02/cursor.webm', width: 3840, height: 2100 },
      section1: { file: 'take/film/section1.mp4', width: 3840, height: 2088 },
      section3: { file: 'take/section3/recording.mp4', overlay: 'take/section3/cursor.webm', width: 3840, height: 2100 },
    },
    narrationDir: 'narration',
    srt: 'take/film.srt',
    title: { files: { title: 't/title.txt', line: 't/line.txt', essay: 't/essay.txt' }, fonts: { regular: 'r.ttf', bold: 'b.ttf' } },
    out: 'take/film.mp4',
  });
  const inputs = args.flatMap((x, i) => (x === '-i' ? [args[i + 1]] : []));
  assert.ok(!inputs.some((f) => /section1.*\.webm/.test(f)), 'no overlay for section 1');
  for (const take of ['sections02', 'section3']) {
    const at = args.indexOf(`take/${take}/cursor.webm`);
    assert.deepStrictEqual(args.slice(at - 3, at), ['-c:v', 'libvpx-vp9', '-i'], `${take}'s overlay decoded with its alpha`);
  }
  const filter = filterOf(args);
  const overlays = filter.split(';').filter((f) => f.includes('overlay='));
  assert.strictEqual(overlays.length, 2, filter);
  const section1Input = inputs.indexOf('take/film/section1.mp4');
  assert.ok(!overlays.some((f) => f.startsWith(`[${section1Input}:v]`)));
  assert.ok(filter.includes('concat=n=12:v=1:a=0'), 'eleven beats and the title card');
  assert.ok(filter.includes("subtitles=filename='take/film.srt'"), 'captions burned in');
  assert.strictEqual(args.at(-1), 'take/film.mp4');
});

test("the ffmpeg command delays each clip to its beat's start and trims the mix to the picture", () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  const args = a.filmArgs({
    plan,
    inputs: { sections02: { file: 's02.mp4', width: 3840, height: 2100 }, section1: { file: 's1.mp4', width: 3840, height: 2088 }, section3: { file: 's3.mp4', width: 3840, height: 2100 } },
    narrationDir: 'n',
    srt: 'f.srt',
    title: { files: { title: 'a', line: 'b', essay: 'c' }, fonts: { regular: 'r', bold: 'b' } },
    out: 'f.mp4',
  });
  const filter = filterOf(args);
  for (const c of plan.clips) {
    const ms = Math.round(c.start * 1000);
    assert.ok(filter.includes(`adelay=${ms}:all=1`), `${c.file} at ${ms}ms`);
  }
  assert.ok(filter.includes('amix=inputs=11'));
  assert.ok(!filter.includes('overlay='), 'no clicks.json, no cursor');
  assert.strictEqual(args[args.indexOf('-t') + 1], String(plan.duration));
});

test("captions follow each clip's sentences, in order, inside the clip's own time", () => {
  const plan = a.planFilm({ beats: beats(), takes: TAKES });
  const cues = a.captionCues(plan.clips);
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start >= cues[i - 1].end - 1e-9, `cue ${i} after cue ${i - 1}`);
  const first = cues.filter((c) => c.start < plan.clips[0].start + plan.clips[0].duration);
  assert.strictEqual(first[0].text, 'This is the story of a man named George.');
  assert.ok(first.at(-1).end <= plan.clips[0].start + plan.clips[0].duration + 1e-9);
  for (const c of cues) {
    assert.ok(c.text.split('\n').length <= 2 && c.text.split('\n').every((l) => l.length <= a.CAPTION_LINE + 12), JSON.stringify(c.text));
    assert.doesNotMatch(c.text, /\*|\(beat\)|[[\]{}]/, 'no markdown, pause, stress or rate/gain markers on screen');
  }
});

test('the plan refuses a take whose marks leave a beat with no footage', () => {
  assert.throws(
    () => a.planFilm({ beats: beats(), takes: { ...TAKES, section3: { ...TAKES.section3, marks: { sling: 0, ask: 30, verify: 20, merge: 80, ending: 112 } } } }),
    /section3.*ask/,
  );
  assert.throws(() => a.planFilm({ beats: beats().slice(0, 10), takes: TAKES }), /11 narration beats/);
});
