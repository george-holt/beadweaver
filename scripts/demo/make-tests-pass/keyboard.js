'use strict';

/*
 * The mechanical-keyboard track for the "make the tests pass" film (bw-vqgf): recorded Alpaca switch samples
 * (samples/alpaca, from kbsim by Thomas Lai, MIT; provenance in samples/alpaca/SOURCE.md), one press per logged
 * keystroke and its release a human moment later. Letters play the recording of their keyboard row; Space, Enter
 * and Backspace their own. Each press is nudged in level and pitch so a run of one key is not a machine gun, and a
 * `loud` key (the shouted capitals) is struck harder.
 *
 *   node keyboard.js <keystrokes.json> <out.wav> [--offset <sec>] [--duration <sec>]
 *
 * reads the session's log ([{ t, key, loud? }], t in seconds) and writes a 48kHz mono WAV.
 */

const fs = require('node:fs');
const path = require('node:path');

const SAMPLE_RATE = 48000;
const SAMPLES = path.join(__dirname, 'samples', 'alpaca');
/** The recordings peak around -20dBFS; this brings a letter to about -6dB before the limiter. */
const MIX_GAIN = 4.5;

/** mulberry32: a small seeded PRNG, so a take's track is reproducible. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROWS = ['`1234567890-=~!@#$%^&*()_+', 'qwertyuiop[]\{}|', "asdfghjkl;':\"", 'zxcvbnm,./<>?'];
const OWN = { ' ': 'SPACE', Enter: 'ENTER', Backspace: 'BACKSPACE' };

/** The press and release recordings a key plays, as paths under samples/alpaca without the extension. */
function sampleFor(key) {
  if (OWN[key]) return { press: `press/${OWN[key]}`, release: `release/${OWN[key]}` };
  const row = ROWS.findIndex((r) => r.includes(key.toLowerCase()));
  return { press: `press/GENERIC_R${row < 0 ? 4 : row}`, release: 'release/GENERIC' };
}

const cache = new Map();

/**
 * A sample as a Float32Array at SAMPLE_RATE, starting 1ms before its sound (ENTER's recording opens on 13ms of
 * silence, which would put its click late). The WAV is walked chunk by chunk: ffmpeg writes a LIST chunk before data.
 */
function loadSample(name) {
  if (cache.has(name)) return cache.get(name);
  const buf = fs.readFileSync(path.join(SAMPLES, `${name}.wav`));
  let p = 12;
  while (p < buf.length && buf.toString('ascii', p, p + 4) !== 'data') p += 8 + buf.readUInt32LE(p + 4);
  if (p >= buf.length) throw new Error(`${name}.wav has no data chunk`);
  if (buf.readUInt32LE(24) !== SAMPLE_RATE) throw new Error(`${name}.wav is not ${SAMPLE_RATE}Hz`);
  const n = buf.readUInt32LE(p + 4) / 2;
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) pcm[i] = buf.readInt16LE(p + 8 + i * 2) / 32768;
  const onset = pcm.findIndex((v) => Math.abs(v) > 0.009);
  const out = pcm.subarray(Math.max(0, onset - SAMPLE_RATE / 1000));
  cache.set(name, out);
  return out;
}

/** What one keystroke plays: its press at 0 and its release 55-120ms on, each with its own level and pitch. */
function keyEvents(key, seed, { loud = false } = {}) {
  const r = rng(seed);
  const { press, release } = sampleFor(key);
  const hard = loud ? 1.45 : 1;
  return [
    { sample: press, at: 0, gain: hard * (0.85 + r() * 0.3), rate: 0.96 + r() * 0.08 },
    { sample: release, at: +(0.055 + r() * 0.065).toFixed(4), gain: 0.85 + r() * 0.3, rate: 0.96 + r() * 0.08 },
  ];
}

/** Adds `src` into `out` from sample `start`, played at `rate` (linear interpolation) and scaled by `gain`. */
function addResampled(out, src, start, rate, gain) {
  for (let j = 0; ; j++) {
    const x = j * rate;
    const i = Math.floor(x);
    if (i + 1 >= src.length || start + j >= out.length) return;
    out[start + j] += gain * (src[i] + (x - i) * (src[i + 1] - src[i]));
  }
}

/**
 * The keyboard track for `events` ([{ t, key, loud? }], t in seconds from the track's start), `duration` seconds
 * long. Soft-limited so a burst of hard presses never clips.
 */
function mixTrack(events, { duration, seed = 1 } = {}) {
  const last = events.reduce((m, e) => Math.max(m, e.t), 0);
  const len = Math.round((duration ?? last + 0.6) * SAMPLE_RATE);
  const out = new Float32Array(len);
  events.forEach((e, i) => {
    if (e.t < 0) return;
    for (const s of keyEvents(e.key, seed * 100003 + i, { loud: e.loud })) {
      addResampled(out, loadSample(s.sample), Math.round((e.t + s.at) * SAMPLE_RATE), s.rate, s.gain * MIX_GAIN);
    }
  });
  for (let i = 0; i < len; i++) out[i] = 0.98 * Math.tanh(out[i]);
  return out;
}

/** A Float32Array in [-1, 1] as a 16-bit mono PCM WAV. */
function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}

function main(argv) {
  const [input, output] = argv;
  if (!input || !output) throw new Error('usage: keyboard.js <keystrokes.json> <out.wav> [--offset <sec>] [--duration <sec>]');
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? Number(argv[i + 1]) : undefined;
  };
  const offset = opt('--offset') ?? 0;
  const events = JSON.parse(fs.readFileSync(input, 'utf8')).map((e) => ({ ...e, t: e.t + offset }));
  fs.writeFileSync(output, encodeWav(mixTrack(events, { duration: opt('--duration') })));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { sampleFor, keyEvents, loadSample, mixTrack, encodeWav, SAMPLE_RATE };
