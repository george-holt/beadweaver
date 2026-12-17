'use strict';
// The explainer's recorded voiceover cut into beats (bw-zdzd.8): pause parsing, boundary choice and the clips the
// assembly (bw-zdzd.7) reads, on hand-made pause lists, then end to end on a generated wav when ffmpeg is present.
// The author's own Explainer.wav is never read here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const align = require('./align');
const { findTool } = require('../recorder');
const { cacheKey, speechParts, ENGINE } = require('../run-narrate');

test('parseSilences reads ffmpeg silencedetect pairs, and a silence still open at the end runs to the total', () => {
  const stderr = [
    '[silencedetect @ 0x1] silence_start: -0.002',
    '[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5',
    'size=N/A time=00:00:03.00',
    '[silencedetect @ 0x1] silence_start: 4.25',
    '[silencedetect @ 0x1] silence_end: 6.75 | silence_duration: 2.5',
    '[silencedetect @ 0x1] silence_start: 9.1',
  ].join('\r\n');
  assert.deepStrictEqual(align.parseSilences(stderr, 10), [
    { start: 0, end: 1.5 }, { start: 4.25, end: 6.75 }, { start: 9.1, end: 10 },
  ]);
});

test('speechSpan trims the take\'s leading and trailing silence and keeps only the pauses inside the speech', () => {
  const span = align.speechSpan([{ start: 0, end: 1.5 }, { start: 4, end: 6 }, { start: 9, end: 10 }], 10);
  assert.deepStrictEqual(span, { speechStart: 1.5, speechEnd: 9, gaps: [{ start: 4, end: 6 }] });
});

test('chooseBoundaries takes the long pauses between beats', () => {
  // Three beats read at 1.2x a 10s/5s/10s reference: 12s, 6s, 12s of speech, 3s pauses between, short breaths inside.
  const gaps = [{ start: 5, end: 5.4 }, { start: 12, end: 15 }, { start: 17, end: 17.5 }, { start: 21, end: 24 }, { start: 30, end: 30.3 }];
  assert.deepStrictEqual(align.chooseBoundaries(gaps, [10, 5, 10], 0, 36), [1, 3]);
});

test('chooseBoundaries passes over a long pause inside a beat when a shorter one keeps both beats at the take\'s pace', () => {
  // The Explainer take's beats 16/17 (bw-zdzd.8): a 3.3s breath late in the last beat outlasts the 2.3s pause that
  // really ends the one before; taking it would make the last beat 0.4x its reference and the one before 2.4x.
  const gaps = [{ start: 33, end: 35.3 }, { start: 61, end: 64.3 }];
  assert.deepStrictEqual(align.chooseBoundaries(gaps, [27, 35], 0, 79), [0]);
});

test('chooseBoundaries says when the take has fewer pauses than the script has boundaries', () => {
  assert.throws(() => align.chooseBoundaries([{ start: 3, end: 4 }], [5, 5, 5], 0, 16), /only 1 pause\(s\) in the take for 2 beat boundaries/);
});

test('beatSpans and clipCuts: each beat runs between its boundary pauses, and its clip is padded into them without overlapping a neighbour', () => {
  const beats = [{ index: 1, slug: 'a', start: 0, end: 10 }, { index: 2, slug: 'b', start: 10, end: 20 }];
  const span = { speechStart: 1, speechEnd: 19.95, gaps: [{ start: 9, end: 9.2 }] };
  const spans = align.beatSpans(beats, span, [0]);
  assert.deepStrictEqual(spans.map((s) => [s.speechStart, s.speechEnd, s.duration]), [[1, 9, 8], [9.2, 19.95, 10.75]]);
  // Pad 0.15s, but the 0.2s pause between them is split at its middle, and the last clip stops at the take's end.
  assert.deepStrictEqual(align.clipCuts(spans, 20), [{ cutStart: 0.85, cutEnd: 9.1 }, { cutStart: 9.1, cutEnd: 20 }]);
});

/* ---------- the assembly's input, on a temp demo dir ---------- */

const SCRIPT = [
  'voice: bm_george',
  '',
  '## 0. Open (0:00–0:04)',
  '',
  '**Screen:** a slide.',
  '',
  '**Narration:**',
  '',
  '> First line. (beat 0.3) Still the first.',
  '',
  '## 1. Close (0:04–0:07)',
  '',
  '**Screen:** another slide.',
  '',
  '**Narration:**',
  '',
  '> Second line.',
  '',
].join('\n');

/** The cache key run-narrate.js gives a beat's clip: what voicedBeats checks a Kokoro clip against. */
function kokoroKey(text) {
  return cacheKey({ text, parts: speechParts(text), voice: 'bm_george', engine: ENGINE });
}

function demoDir(script = SCRIPT) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-align-'));
  fs.writeFileSync(path.join(dir, 'script.md'), script);
  fs.mkdirSync(path.join(dir, 'narration'));
  fs.writeFileSync(path.join(dir, 'narration', '01-open.wav'), '');
  fs.writeFileSync(path.join(dir, 'narration', '02-close.wav'), '');
  fs.writeFileSync(path.join(dir, 'narration', 'manifest.json'), JSON.stringify({
    '01-open.wav': { key: kokoroKey('First line. (beat 0.3) Still the first.'), duration: 2 },
    '02-close.wav': { key: kokoroKey('Second line.'), duration: 1 },
  }));
  return dir;
}

test('voicedBeats with source kokoro: the script\'s beats with each Kokoro clip in narration/ and its length', () => {
  const dir = demoDir();
  const { narrationDir, beats } = align.voicedBeats(dir, { source: 'kokoro' });
  assert.strictEqual(narrationDir, path.join(dir, 'narration'));
  assert.deepStrictEqual(beats.map((b) => [b.index, b.file, b.start, b.duration]), [[1, '01-open.wav', 0, 2], [2, '02-close.wav', 4, 1]]);
});

test('voicedBeats by default is the user\'s recording: with none, it refuses and never reads narration/ (bw-teyu)', () => {
  const was = process.env.BW_NARRATION;
  try {
    delete process.env.BW_NARRATION;
    assert.throws(() => align.voicedBeats(demoDir()), /no voiceover\.json; run: npm run demo:align-voiceover/);
    process.env.BW_NARRATION = 'kokoro';
    assert.strictEqual(align.voicedBeats(demoDir()).beats.length, 2);
  } finally {
    if (was === undefined) delete process.env.BW_NARRATION; else process.env.BW_NARRATION = was;
  }
});

test('voicedBeats refuses a Kokoro clip voiced from other text, such as before demo:guide-read moved its marks', () => {
  const dir = demoDir(SCRIPT.replace('First line. (beat 0.3)', 'First line. (beat 0.84)'));
  assert.throws(() => align.voicedBeats(dir, { source: 'kokoro' }), /01-open\.wav is missing or stale against script\.md; re-voice it with npm run demo:narrate -- explainer/);
});

test('textKey is over a beat\'s words, not its (beat) marks: re-timing the script keeps the recorded voiceover current', () => {
  assert.strictEqual(align.textKey('First line. (beat 0.3) Still the first.'), align.textKey('First line. (beat 0.84) Still the first.'));
  assert.strictEqual(align.textKey('First line. Still the first.'), align.textKey('First line. (beat 1.2) Still the first.'));
  assert.notStrictEqual(align.textKey('First line.'), align.textKey('First lines.'));
});

test('voicedBeats refuses a missing voiceover.json, an unknown source, and a beat whose text changed after alignment', () => {
  const dir = demoDir();
  assert.throws(() => align.voicedBeats(dir, { source: 'voiceover' }), /no voiceover\.json; run: npm run demo:align-voiceover/);
  assert.throws(() => align.voicedBeats(dir, { source: 'tape' }), /unknown narration source "tape"/);
  fs.mkdirSync(path.join(dir, 'voiceover'));
  fs.writeFileSync(path.join(dir, 'voiceover', '01-open.wav'), '');
  fs.writeFileSync(path.join(dir, 'voiceover', '02-close.wav'), '');
  fs.writeFileSync(path.join(dir, 'voiceover.json'), JSON.stringify({ beats: [
    { file: '01-open.wav', textKey: align.textKey('First line. (beat 0.3) Still the first.'), cutStart: 0.4, cutEnd: 3 },
    { file: '02-close.wav', textKey: align.textKey('Second line, as first written.'), cutStart: 3.2, cutEnd: 5 },
  ] }));
  assert.throws(() => align.voicedBeats(dir, { source: 'voiceover' }), /beat 2's text changed since the voiceover was aligned/);
});

/* ---------- end to end, on a generated take ---------- */

const ffmpeg = findTool('ffmpeg');
const ffprobe = findTool('ffprobe');

test('main cuts a generated two-beat take into clips, writes voiceover.json and reports each beat against its window', { skip: !(ffmpeg && ffprobe) && 'ffmpeg/ffprobe not found' }, () => {
  const dir = demoDir();
  const wav = path.join(dir, 'take.wav');
  // Tone 0.5-2.0s and 2.3-3.0s (beat 1, with a 0.3s breath), a 1.5s pause, then tone 4.5-8.0s (beat 2, 3.5s: over its 3s window).
  const tone = 'if(between(t,0.5,2.0)+between(t,2.3,3.0)+between(t,4.5,8.0),0.5*sin(2*PI*440*t),0)';
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${tone}':s=44100:d=9`, wav]);
  const lines = [];
  const { alignment, rows } = align.main(['--wav', wav], (l) => lines.push(l), dir);

  assert.deepStrictEqual(alignment.beats.map((b) => b.file), ['01-open.wav', '02-close.wav']);
  const [one, two] = alignment.beats;
  assert.ok(Math.abs(one.speechStart - 0.5) < 0.05 && Math.abs(one.speechEnd - 3.0) < 0.05, `beat 1 speech ${one.speechStart}-${one.speechEnd}`);
  assert.ok(Math.abs(two.speechStart - 4.5) < 0.05 && Math.abs(two.speechEnd - 8.0) < 0.05, `beat 2 speech ${two.speechStart}-${two.speechEnd}`);
  assert.deepStrictEqual(rows.map((r) => r.overrun), [false, true]);
  assert.match(lines.join('\n'), /02 close\s+3\.5s \/ 3\.0s window {2}OVERRUN \+0\.5s/);

  const written = JSON.parse(fs.readFileSync(path.join(dir, 'voiceover.json'), 'utf8'));
  assert.strictEqual(written.source.bytes, fs.statSync(wav).size);
  assert.match(written.source.sha256, /^[0-9a-f]{64}$/);
  const { narrationDir, beats } = align.voicedBeats(dir, { source: 'voiceover' });
  assert.strictEqual(narrationDir, path.join(dir, 'voiceover'));
  for (const b of beats) {
    const seconds = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(narrationDir, b.file)], { encoding: 'utf8' }));
    assert.ok(Math.abs(seconds - b.duration) < 0.05, `${b.file}: ${seconds}s on disk vs ${b.duration}s`);
  }
  assert.ok(beats[1].duration > 3.5, 'beat 2\'s clip keeps its padding, so nothing is cut off');
});

test('--cold-open cuts the read\'s first segment as clip 00 and keeps it out of the script\'s beats (bw-fjvz)', { skip: !(ffmpeg && ffprobe) && 'ffmpeg/ffprobe not found' }, () => {
  const dir = demoDir();
  const wav = path.join(dir, 'take.wav');
  // Three stretches of tone with a 1.5 s pause between: the cold open's line, then the script's two beats.
  const tone = 'if(between(t,0.5,2.0)+between(t,3.5,5.0)+between(t,6.5,8.0),0.5*sin(2*PI*440*t),0)';
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${tone}':s=44100:d=9`, wav]);
  // The narrator's cold-open clip is generated and not tracked, so the test brings its own 1.5 s stand-in as the ruler.
  const ruler = path.join(dir, 'cold-open-ruler.wav');
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)':s=44100:d=1.5", ruler]);
  const { alignment } = align.main(['--wav', wav, '--cold-open'], () => {}, dir, ruler);
  assert.strictEqual(alignment.coldOpen.file, '00-cold-open.wav');
  assert.ok(Math.abs(alignment.coldOpen.speechStart - 0.5) < 0.05 && Math.abs(alignment.coldOpen.speechEnd - 2.0) < 0.05);
  assert.deepStrictEqual(alignment.beats.map((b) => b.file), ['01-open.wav', '02-close.wav']);
  assert.ok(Math.abs(alignment.beats[0].speechStart - 3.5) < 0.05, 'beat 1 starts after the cold open\'s line');
  assert.ok(fs.existsSync(path.join(dir, 'voiceover', '00-cold-open.wav')));
});

test('scriptBeats: the script\'s beats with a stand-in duration from their text and no clip on disk (bw-vbsy.5)', () => {
  const { beats } = align.scriptBeats();
  assert.ok(beats.length > 0);
  for (const b of beats) {
    assert.ok(b.duration > 0, `${b.slug} has a duration`);
    assert.strictEqual(b.file, align.clipFile(b));
  }
  const long = beats.reduce((a, b) => (b.text.length > a.text.length ? b : a));
  const short = beats.reduce((a, b) => (b.text.length < a.text.length ? b : a));
  assert.ok(long.duration > short.duration, 'a longer beat is held longer');
});

test('narrationSource is the user\'s recording unless BW_NARRATION=kokoro asks for the generated voice (bw-teyu)', () => {
  const was = process.env.BW_NARRATION;
  try {
    delete process.env.BW_NARRATION;
    assert.strictEqual(align.narrationSource(), 'voiceover');
    process.env.BW_NARRATION = 'voiceover';
    assert.strictEqual(align.narrationSource(), 'voiceover');
    process.env.BW_NARRATION = 'kokoro';
    assert.strictEqual(align.narrationSource(), 'kokoro');
    process.env.BW_NARRATION = 'tape';
    assert.throws(() => align.narrationSource(), /BW_NARRATION="tape" is not a voice/);
  } finally {
    if (was === undefined) delete process.env.BW_NARRATION; else process.env.BW_NARRATION = was;
  }
});

test('"because we planned it that way" is gone from the script, the recorded clip and its word times, and the voiceover still loads (bw-xnsz AC2)', () => {
  const demo = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
  assert.ok(!/because we planned it that way/i.test(fs.readFileSync(path.join(demo, 'script.md'), 'utf8')), 'script.md');
  const { beats } = align.voicedBeats(demo, { source: 'voiceover' });
  const sling = beats.find((b) => b.index === 13);
  assert.ok(!/planned/i.test(sling.text), 'the beat text');
  const entry = JSON.parse(fs.readFileSync(path.join(demo, 'voiceover.json'), 'utf8')).beats.find((b) => b.index === 13);
  assert.strictEqual(entry.edit.cut, 'because we planned it that way', 'the cut is recorded, so it is applied once');
  const heard = JSON.parse(fs.readFileSync(path.join(demo, 'voiceover', 'words.json'), 'utf8'))[sling.file];
  const sha = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(demo, 'voiceover', sling.file))).digest('hex');
  assert.strictEqual(heard.sha256, sha, 'the word times are of the edited clip');
  const said = heard.words.map((w) => w.w.replace(/\W/g, '').toLowerCase());
  assert.ok(!said.includes('because') && !said.includes('planned'), 'no word of the cut line is heard');
  assert.deepStrictEqual(said.slice(said.indexOf('wait'), said.indexOf('wait') + 5), ['wait', 'on', 'them', 'the', 'sessions'], 'the sentence ends on "them", then the next');
});

test('voiceover-edits: findCut locates the phrase in the transcript and wordsAfterCut drops its words and moves the later ones earlier by the cut plus the crossfade (bw-xnsz)', () => {
  const edits = require('./voiceover-edits');
  const words = [{ w: 'Wait', s: 0, e: 0.3 }, { w: 'on', s: 0.3, e: 0.5 }, { w: 'them,', s: 0.5, e: 0.8 }, { w: 'because', s: 0.8, e: 1.2 }, { w: 'way.', s: 1.2, e: 1.6 }, { w: 'The', s: 2.0, e: 2.2 }];
  const cut = edits.findCut(words, 'Because way');
  assert.deepStrictEqual([cut.first, cut.last, cut.from, cut.to], [3, 4, 0.8, 1.6]);
  assert.deepStrictEqual(edits.wordsAfterCut(words, cut, 0.03).map((x) => [x.w, x.s]), [['Wait', 0], ['on', 0.3], ['them,', 0.5], ['The', 1.17]]);
  assert.throws(() => edits.findCut(words, 'planned it'), /never says "planned it"/);
});
