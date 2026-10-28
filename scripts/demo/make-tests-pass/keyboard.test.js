'use strict';

// The mechanical-keyboard track (bw-vqgf): recorded Alpaca switch samples (samples/alpaca, kbsim, MIT) mixed at the
// offsets the typed session logged, each press followed by its release.

const test = require('node:test');
const assert = require('node:assert');
const { sampleFor, keyEvents, loadSample, mixTrack, encodeWav, SAMPLE_RATE } = require('./keyboard');

const rms = (a, from = 0, to = a.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
};
const at = (sec) => Math.round(sec * SAMPLE_RATE);

test('a key sounds at each logged offset and the track is silent between them', () => {
  const track = mixTrack([{ t: 0.5, key: 'a' }, { t: 1.2, key: 'b' }], { duration: 2, seed: 1 });
  assert.strictEqual(track.length, at(2));
  assert.ok(rms(track, at(0), at(0.45)) < 1e-4, 'silent before the first key');
  assert.ok(rms(track, at(0.5), at(0.53)) > 0.01, 'a key at 0.5s');
  assert.ok(rms(track, at(0.85), at(1.15)) < 1e-3, 'quiet again between keys');
  assert.ok(rms(track, at(1.2), at(1.23)) > 0.01, 'a key at 1.2s');
});

test('letters play their keyboard row, and Space, Enter and Backspace their own recordings', () => {
  const cases = { '2': 'GENERIC_R0', q: 'GENERIC_R1', P: 'GENERIC_R1', a: 'GENERIC_R2', l: 'GENERIC_R2', z: 'GENERIC_R3', '.': 'GENERIC_R3', ' ': 'SPACE', Enter: 'ENTER', Backspace: 'BACKSPACE' };
  for (const [key, press] of Object.entries(cases)) assert.strictEqual(sampleFor(key).press, `press/${press}`, JSON.stringify(key));
  assert.strictEqual(sampleFor('q').release, 'release/GENERIC');
  assert.strictEqual(sampleFor(' ').release, 'release/SPACE');
  assert.strictEqual(sampleFor('Enter').release, 'release/ENTER');
});

test('every sample loads, starting on its sound rather than on silence', () => {
  for (const key of ['q', 'a', 'z', '2', ' ', 'Enter', 'Backspace']) {
    for (const name of Object.values(sampleFor(key))) {
      const s = loadSample(name);
      assert.ok(s.length > at(0.04), `${name} is a whole key sound`);
      assert.ok(rms(s, 0, at(0.004)) > 1e-3, `${name} starts within 4ms`);
    }
  }
});

test('each press is followed by its release a human moment later', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const [press, release] = keyEvents('k', seed);
    assert.strictEqual(press.sample, 'press/GENERIC_R2');
    assert.strictEqual(press.at, 0);
    assert.strictEqual(release.sample, 'release/GENERIC');
    assert.ok(release.at >= 0.05 && release.at <= 0.13, `release at ${release.at}s`);
  }
});

test('a key struck hard is louder', () => {
  const soft = mixTrack([{ t: 0.1, key: 'X' }], { duration: 0.5, seed: 4 });
  const hard = mixTrack([{ t: 0.1, key: 'X', loud: true }], { duration: 0.5, seed: 4 });
  assert.ok(rms(hard) > rms(soft) * 1.2);
});

test('the same seed gives the same track and another seed a slightly different one', () => {
  const ev = [{ t: 0.1, key: 'k' }, { t: 0.3, key: 'k' }];
  assert.deepStrictEqual(mixTrack(ev, { duration: 0.6, seed: 7 }), mixTrack(ev, { duration: 0.6, seed: 7 }));
  assert.notDeepStrictEqual(mixTrack(ev, { duration: 0.6, seed: 7 }), mixTrack(ev, { duration: 0.6, seed: 8 }));
});

test('a burst of fast typing never clips', () => {
  const events = Array.from({ length: 120 }, (_, i) => ({ t: 0.1 + i * 0.03, key: i % 9 === 0 ? ' ' : 'X', loud: true }));
  const track = mixTrack(events, { duration: 4, seed: 3 });
  const peak = track.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak <= 0.98, `peak ${peak}`);
  assert.ok(peak > 0.2, `still audible: peak ${peak}`);
});

test('encodeWav writes a 16-bit mono PCM WAV of the track', () => {
  const buf = encodeWav(new Float32Array([0, 0.5, -0.5, 1]));
  assert.strictEqual(buf.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(buf.toString('ascii', 8, 12), 'WAVE');
  assert.strictEqual(buf.readUInt16LE(22), 1, 'mono');
  assert.strictEqual(buf.readUInt32LE(24), SAMPLE_RATE);
  assert.strictEqual(buf.readUInt16LE(34), 16);
  assert.strictEqual(buf.readUInt32LE(40), 8, 'four 2-byte samples');
  assert.strictEqual(buf.readInt16LE(46), 16384);
  assert.strictEqual(buf.readInt16LE(50), 32767);
});
