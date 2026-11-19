'use strict';

/*
 * Cue points (bw-zdzd.9): when a phrase of a beat's narration is spoken, so a take's actions can land on its words
 * rather than at the start of the beat.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const c = require('./cues');
const { footageHolds, RECALL_SECONDS } = require('./assemble');
const { parseBeats } = require('../run-narrate');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md'), 'utf8');
const beats = () => parseBeats(SCRIPT).beats.map((b) => ({ ...b, file: `${String(b.index).padStart(2, '0')}-${b.slug}.wav`, duration: 20 }));

test('wordTimes without word timings: every word in order from 0, a (beat) pause held between its words', () => {
  const times = c.wordTimes('One two. (beat 1) Three four.', 4);
  assert.deepStrictEqual(times.map((x) => x.w), ['one', 'two', 'three', 'four']);
  assert.strictEqual(times[0].t, 0);
  for (let i = 1; i < times.length; i++) assert.ok(times[i].t > times[i - 1].t, `${times[i].w} after ${times[i - 1].w}`);
  // 3s of speech over 18 characters, so "two." ends near 1.5s and the 1s pause comes before "three".
  assert.ok(times[2].t - times[1].t > 1, `the pause sits between two and three: ${JSON.stringify(times)}`);
});

test('wordTimes with word timings: each script word takes its spoken start; one the transcript missed falls between its neighbours', () => {
  const words = [
    { w: 'Each', s: 1.0, e: 1.2 },
    { w: 'with', s: 1.25, e: 1.4 },
    // "a" is not in the transcript
    { w: 'purpose,', s: 1.9, e: 2.3 },
  ];
  const times = c.wordTimes('Each with a purpose,', 3, words);
  assert.deepStrictEqual(times.map((x) => [x.w, x.t]), [['each', 1.0], ['with', 1.25], ['a', 1.575], ['purpose', 1.9]]);
});

test('cueAt finds a phrase anywhere in the beat, ignoring case and punctuation, and refuses one never spoken', () => {
  const times = c.wordTimes('Work items. A plan cut into pieces, each with a purpose.', 5);
  const each = times.find((x) => x.w === 'each').t;
  assert.strictEqual(c.cueAt(times, 'each with a purpose'), each);
  assert.strictEqual(c.cueAt(times, 'Each, with'), each);
  assert.throws(() => c.cueAt(times, 'each with a reason'), /never says "each with a reason"/);
});

test('footageCues: per take and mark, the times into the footage, less a recall shown before it', () => {
  const bs = beats();
  const cues = c.footageCues(bs);
  const holds = footageHolds(bs);
  assert.deepStrictEqual(Object.keys(cues).sort(), Object.keys(holds).sort());
  for (const take of Object.keys(holds)) assert.deepStrictEqual(Object.keys(cues[take]), Object.keys(holds[take]), take);
  // Boundaries' trust beat starts on its footage; Intent's first beat (the request) opens on a two-second recall of the first failure.
  const trust = bs.filter((b) => b.slug === 'boundaries-parallel-without-trampling')[1];
  assert.deepStrictEqual(cues.sections457.trust, c.wordTimes(trust.text, trust.duration));
  const request = bs.find((b) => b.slug === 'intent-and-state-spec-driven');
  const unshifted = c.wordTimes(request.text, request.duration);
  assert.deepStrictEqual(cues.sections23.request.map((x) => x.t), unshifted.map((x) => Math.max(0, Math.round((x.t - RECALL_SECONDS) * 1000) / 1000)));
});

test('footageCues uses the word timings it is given for a beat', () => {
  const bs = beats();
  const trust = bs.filter((b) => b.slug === 'boundaries-parallel-without-trampling')[1];
  const cues = c.footageCues(bs, (b) => (b === trust ? [{ w: 'other', s: 0.5, e: 0.8 }] : undefined));
  assert.strictEqual(cues.sections457.trust.find((x) => x.w === 'other').t, 0.5);
});

test('clipWords reads a clip whose words.json entry matches its bytes without transcribing, and transcribes a changed one into the cache', () => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-cues-'));
  try {
    fs.writeFileSync(path.join(dir, '01-a.wav'), 'first take');
    const calls = [];
    const transcribe = (wav) => { calls.push(path.basename(wav)); return [{ w: 'Hello', s: 0.1, e: 0.4 }]; };
    assert.deepStrictEqual(c.clipWords(dir, '01-a.wav', { transcribe }), [{ w: 'Hello', s: 0.1, e: 0.4 }]);
    assert.deepStrictEqual(c.clipWords(dir, '01-a.wav', { transcribe }), [{ w: 'Hello', s: 0.1, e: 0.4 }]);
    assert.deepStrictEqual(calls, ['01-a.wav'], 'the second read is the cache');
    fs.writeFileSync(path.join(dir, '01-a.wav'), 'a re-voiced take');
    c.clipWords(dir, '01-a.wav', { transcribe });
    assert.deepStrictEqual(calls, ['01-a.wav', '01-a.wav'], 're-voiced, so transcribed again');
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'words.json'), 'utf8'))['01-a.wav'].sha256);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('takeCues: one take\'s cues from the voiced clips and their cached word timings', () => {
  const { voicedBeats } = require('./align');
  const { narrationDir, beats: voiced } = voicedBeats();
  assert.deepStrictEqual(c.takeCues('sections23'), c.footageCues(voiced, (b) => c.clipWords(narrationDir, b.file)).sections23);
  assert.throws(() => c.takeCues('nope'), /no take nope/);
});
