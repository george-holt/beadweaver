'use strict';

/*
 * Cue points (bw-zdzd.9): when each word of a beat's narration is spoken, so a take's actions land on the words they
 * illustrate (George: "the narration should precisely coincide with the UI automation"), not at the start of the beat
 * with the screen then held still. A take's scenario gets its beats' word times (footageCues, as BW_EXPLAINER_CUES)
 * and waits for a phrase with cueAt before acting.
 *
 * Each script word takes the start faster-whisper heard it at in the voiced clip (scripts/demo/tts/words.py, aligned
 * to the script's own words with guide-read.js alignWords; the script stays the text). A word the transcript missed
 * falls between its neighbours; with no transcript at all, every word is timed by its share of the clip's characters,
 * the (beat) pauses kept, as phraseTimes times a phrase.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { speechParts, captionText } = require('../run-narrate');
const { normWord, alignWords } = require('../guide-read');
const { BEAT_SOURCES, beforeMark, markedParts, tailAfter } = require('./assemble');

const ms = (t) => Math.round(t * 1000) / 1000;

/** `text`'s words by character share of `duration`, its (beat) pauses held: `[{ w, t }]`, `w` normalised. */
function estimatedTimes(text, duration) {
  const parts = speechParts(text).map((p) => (typeof p === 'number' ? p : captionText(p)));
  const silence = parts.filter((p) => typeof p === 'number').reduce((a, b) => a + b, 0);
  const chars = parts.filter((p) => typeof p === 'string').reduce((a, p) => a + p.length, 0);
  const perChar = Math.max(0, duration - silence) / chars;
  const out = [];
  let t = 0;
  for (const p of parts) {
    if (typeof p === 'number') {
      t += p;
      continue;
    }
    for (const m of p.matchAll(/\S+/g)) {
      const w = normWord(m[0]);
      if (w) out.push({ w, t: ms(t + m.index * perChar) });
    }
    t += p.length * perChar;
  }
  return out;
}

/**
 * When each word of a clip's `text` is spoken, in seconds into the clip: `[{ w, t }]` in order, `w` normalised. With
 * `words` (words.py's `[{ w, s, e }]` for the clip) a word takes its spoken start, one the transcript missed falls
 * between its neighbours' starts; without, estimatedTimes.
 */
function wordTimes(text, duration, words) {
  const est = estimatedTimes(text, duration);
  if (!words?.length) return est;
  const heard = words.map((x) => normWord(x.w));
  const pair = alignWords(est.map((x) => x.w), heard);
  const t = pair.map((j) => (j >= 0 ? words[j].s : null));
  const known = t.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  if (!known.length) return est;
  return est.map((x, i) => {
    if (t[i] !== null) return { w: x.w, t: ms(t[i]) };
    const before = known.filter((k) => k < i).at(-1);
    const after = known.find((k) => k > i);
    if (before === undefined) return { w: x.w, t: ms(Math.max(0, t[after] - (est[after].t - x.t))) };
    if (after === undefined) return { w: x.w, t: ms(t[before] + (x.t - est[before].t)) };
    return { w: x.w, t: ms(t[before] + ((t[after] - t[before]) * (i - before)) / (after - before)) };
  });
}

/** When `phrase` starts in `times` (wordTimes), matched word for word ignoring case and punctuation; refuses one never said. */
function cueAt(times, phrase) {
  const want = phrase.split(/\s+/).map(normWord).filter(Boolean);
  for (let i = 0; i + want.length <= times.length; i++) {
    if (want.every((w, k) => times[i + k].w === w)) return times[i].t;
  }
  throw new Error(`the narration never says "${phrase}": ${times.map((x) => x.w).join(' ')}`);
}

/**
 * Each take's cues: `{ take: { mark: [{ w, t }] } }`, every beat filmed at a take's mark timed into that footage -- its
 * clip starts with the beat, so a recall shown before the footage comes off (never below 0). `wordsOf(beat)` gives a
 * beat's words.py timings, or nothing for estimatedTimes.
 */
function footageCues(beats, wordsOf = () => undefined) {
  if (beats.length !== BEAT_SOURCES.length) throw new Error(`expected ${BEAT_SOURCES.length} narration beats in the script, got ${beats.length}`);
  const cues = {};
  beats.forEach((b, i) => {
    const parts = BEAT_SOURCES[i];
    const marked = markedParts(parts);
    if (!marked.length) return;
    const before = beforeMark(parts, b);
    // A beat that shows two marks (the request, then its questions) holds each for an equal share (footageHolds), so a
    // later mark's footage starts that many seconds after the first's: its cues are timed from there.
    const share = (b.duration + tailAfter(beats, i) - before) / marked.length;
    const times = wordTimes(b.text, b.duration, wordsOf(b));
    marked.forEach((part, k) => {
      const offset = before + share * k;
      (cues[part.take] ??= {})[part.mark] = times.map((x) => ({ w: x.w, t: Math.max(0, ms(x.t - offset)) }));
    });
  });
  return cues;
}

/** words.py's word timings for `wav`, run in the tts venv as guide-read.js runs it. */
function transcribeClip(wav) {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const { findTool } = require('../recorder');
  const { venvPython } = require('../tts-setup');
  const python = venvPython();
  if (!fs.existsSync(python)) throw new Error('tts venv not found; run: npm run demo:tts-setup');
  const out = path.join(require('../../temp-workspace').tempWorkspace('bw-cue-words-'), 'words.json');
  const ffmpeg = findTool('ffmpeg');
  const r = spawnSync(python, ['-X', 'utf8', path.join(__dirname, '..', 'tts', 'words.py'), wav, out], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, ...(ffmpeg ? { FFMPEG: ffmpeg } : {}) },
  });
  if (r.status !== 0) throw new Error(`words.py exited ${r.status} on ${wav}`);
  const words = JSON.parse(fs.readFileSync(out, 'utf8'));
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  return words;
}

/**
 * The word timings of the clip `file` in `narrationDir`, from its words.json entry while that was made from these
 * very bytes, else transcribed (`transcribe`, words.py by default) and cached there.
 */
function clipWords(narrationDir, file, { transcribe = transcribeClip } = {}) {
  const cacheFile = path.join(narrationDir, 'words.json');
  const wav = path.join(narrationDir, file);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(wav)).digest('hex');
  const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  if (cache[file]?.sha256 === sha256) return cache[file].words;
  const words = transcribe(wav);
  cache[file] = { sha256, words };
  const sorted = Object.fromEntries(Object.keys(cache).sort().map((k) => [k, cache[k]]));
  fs.writeFileSync(cacheFile, `${JSON.stringify(sorted)}\n`);
  return words;
}

/** One take's cues (footageCues) from the voiced clips (align.js voicedBeats) and their word timings (clipWords). */
function takeCues(take, { estimate = false } = {}) {
  const { voicedBeats, scriptBeats } = require('./align');
  // estimate: the script's own words with stand-in durations (align.js scriptBeats), no clips -- for checking the wiring.
  const { narrationDir, beats } = estimate ? scriptBeats() : voicedBeats(undefined, { trimmed: true });
  const cues = footageCues(beats, estimate ? undefined : (b) => clipWords(narrationDir, b.file));
  if (!cues[take]) throw new Error(`no take ${take} in the film's beats: ${Object.keys(cues).join(', ')}`);
  return cues[take];
}

module.exports = { wordTimes, cueAt, footageCues, clipWords, takeCues };
