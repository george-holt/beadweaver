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
const { footageHolds, phraseAt } = require('./assemble');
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

test('footageCues: per take and mark, the times into the footage, less what is shown before it', () => {
  const bs = beats();
  const cues = c.footageCues(bs);
  const holds = footageHolds(bs);
  assert.deepStrictEqual(Object.keys(cues).sort(), Object.keys(holds).sort());
  for (const take of Object.keys(holds)) assert.deepStrictEqual(Object.keys(cues[take]), Object.keys(holds[take]), take);
  // Awareness's ask beat and Intent's first beat (the request) both start on their footage: no recall before them.
  const ask = bs.filter((b) => b.slug === 'awareness-they-come-to')[1];
  assert.deepStrictEqual(cues.sections457.ask, c.wordTimes(ask.text, ask.duration));
  const request = bs.find((b) => b.slug === 'intent-and-state-spec-driven');
  assert.deepStrictEqual(cues.sections23.request, c.wordTimes(request.text, request.duration));
  const shift = (times, by) => times.map((x) => Math.max(0, Math.round((x.t - by) * 1000) / 1000));
  // Boundaries' trust beat opens on the gates diagram: its footage, and so its cues, start on "You can set up your rules".
  const trust = bs.filter((b) => b.slug === 'boundaries-parallel-without-trampling')[1];
  const rules = phraseAt(trust.text, trust.duration, 'You can set up your rules');
  assert.deepStrictEqual(cues.sections457.trust.map((x) => x.t), shift(c.wordTimes(trust.text, trust.duration), rules));
  assert.strictEqual(c.cueAt(cues.sections457.trust, 'You can set up your rules'), Math.max(0, Math.round((c.cueAt(c.wordTimes(trust.text, trust.duration), 'You can set up your rules') - rules) * 1000) / 1000));
});

test('footageCues uses the word timings it is given for a beat', () => {
  const bs = beats();
  const ask = bs.filter((b) => b.slug === 'awareness-they-come-to')[1];
  const cues = c.footageCues(bs, (b) => (b === ask ? [{ w: 'agents', s: 0.5, e: 0.8 }] : undefined));
  assert.strictEqual(cues.sections457.ask.find((x) => x.w === 'agents').t, 0.5);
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

test('the five areas each light HIGHLIGHT_LEAD before their word is heard, one rule for all five (bw-xnsz AC1)', () => {
  const { BEAT_SOURCES, HIGHLIGHT_LEAD } = require('./assemble');
  assert.strictEqual(HIGHLIGHT_LEAD, 0.1);
  const five = BEAT_SOURCES[5].filter((p) => /^five-[0-4]$/.test(p.slide));
  assert.deepStrictEqual(five.map((p) => p.cutOn), ['Intent', 'State', 'Boundaries', 'Awareness', 'Steering']);
  assert.ok(five.every((p) => p.lead === HIGHLIGHT_LEAD && p.until === undefined), 'the same lead on every one, timed on heard words');
});

test('takeCues: one take\'s cues from the script\'s own beats and their estimated word times, no clips needed (bw-vbsy.5)', () => {
  const { scriptBeats } = require('./align');
  assert.deepStrictEqual(c.takeCues('sections23', { estimate: true }), c.footageCues(scriptBeats().beats).sections23);
  assert.throws(() => c.takeCues('nope', { estimate: true }), /no take nope/);
});
