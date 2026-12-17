#!/usr/bin/env node
'use strict';

/*
 * Cuts from the recorded voiceover (bw-xnsz). A line the user wants out of the film is cut from the committed clip
 * itself rather than re-recorded: docs/demos/explainer/voiceover-edits.json names the beat and the words to remove, this
 * finds those words in the clip's transcript (voiceover/words.json, scripts/demo/tts/words.py), joins the speech either
 * side of them with a short crossfade, and writes back the clip, the beat's entry in voiceover.json (its text key from
 * script.md, its cutEnd, an `edit` record that makes a second run a no-op) and the clip's word times.
 *
 * `npm run demo:align-voiceover` re-cuts every clip from the take and so drops the edits: run this after it.
 *
 *   npm run demo:voiceover-edits
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const rec = require('../recorder');
const { parseBeats } = require('../run-narrate');
const { normWord } = require('../guide-read');
const { textKey } = require('./align');
const { clipWords } = require('./cues');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
/** Seconds the speech either side of a cut overlaps, so the join does not click. */
const FADE_SECONDS = 0.03;

const round3 = (n) => Math.round(n * 1000) / 1000;
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Where `phrase` starts and ends in a clip's transcript `words` (`[{ w, s, e }]`): `{ from, to, first, last }` indexes and seconds. */
function findCut(words, phrase) {
  const want = phrase.split(/\s+/).map(normWord).filter(Boolean);
  const heard = words.map((x) => normWord(x.w));
  for (let i = 0; i + want.length <= heard.length; i++) {
    if (want.every((w, k) => heard[i + k] === w)) {
      const first = i;
      const last = i + want.length - 1;
      return { first, last, from: words[first].s, to: words[last].e };
    }
  }
  throw new Error(`the clip's transcript never says "${phrase}": ${heard.join(' ')}`);
}

/**
 * The transcript `words` after cutting `from`..`to` out and overlapping the join by `fade`: the words in the cut dropped,
 * the ones after it that much earlier.
 */
function wordsAfterCut(words, { first, last, from, to }, fade = FADE_SECONDS) {
  const shift = to - from + fade;
  return words.flatMap((x, i) => {
    if (i < first) return [x];
    if (i <= last) return [];
    return [{ ...x, s: round3(x.s - shift), e: round3(x.e - shift) }];
  });
}

/** Cuts `from`..`to` seconds out of `file` in place, the speech either side crossfaded over `fade`. */
function cutOut(ffmpeg, file, from, to, fade = FADE_SECONDS) {
  const tmp = `${file}.cut.wav`;
  const graph = `[0:a]atrim=0:${from},asetpts=PTS-STARTPTS[a];[0:a]atrim=${to},asetpts=PTS-STARTPTS[b];[a][b]acrossfade=d=${fade}:c1=tri:c2=tri[out]`;
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', file, '-filter_complex', graph, '-map', '[out]', '-c:a', 'pcm_s16le', tmp]);
  fs.renameSync(tmp, file);
}

/** Applies each edit in voiceover-edits.json that has not been applied; returns the beats it cut. */
function applyEdits(demoDir = DEMO_DIR, log = console.log) {
  const edits = JSON.parse(fs.readFileSync(path.join(demoDir, 'voiceover-edits.json'), 'utf8'));
  const alignmentFile = path.join(demoDir, 'voiceover.json');
  const alignment = JSON.parse(fs.readFileSync(alignmentFile, 'utf8'));
  const { beats } = parseBeats(fs.readFileSync(path.join(demoDir, 'script.md'), 'utf8'));
  const ffmpeg = rec.findTool('ffmpeg');
  const ffprobe = rec.findTool('ffprobe');
  if (!ffmpeg || !ffprobe) throw new Error('ffmpeg/ffprobe not found on PATH or at the WinGet Links location');
  const wordsFile = path.join(demoDir, 'voiceover', 'words.json');
  const done = [];
  for (const edit of edits) {
    const entry = alignment.beats.find((b) => b.index === edit.beat);
    if (!entry) throw new Error(`voiceover.json has no beat ${edit.beat}`);
    if (entry.edit) continue;
    const script = beats.find((b) => b.index === edit.beat);
    if (script.text.includes(edit.cut)) throw new Error(`script.md beat ${edit.beat} still says "${edit.cut}": take it out of the script too`);
    const file = path.join(demoDir, 'voiceover', entry.file);
    // The clip's heard words: voiceover/words.json while it was made from these bytes, else transcribed (cues.js clipWords).
    const heard = { sha256: sha256(file), words: clipWords(path.join(demoDir, 'voiceover'), entry.file) };
    const cut = findCut(heard.words, edit.cut);
    cutOut(ffmpeg, file, cut.from, cut.to);
    const length = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
    Object.assign(entry, {
      textKey: textKey(script.text),
      cutEnd: round3(entry.cutStart + length),
      edit: { cut: edit.cut, from: round3(cut.from), to: round3(cut.to), fade: FADE_SECONDS, uncutSha256: heard.sha256 },
    });
    const cache = JSON.parse(fs.readFileSync(wordsFile, 'utf8'));
    cache[entry.file] = { sha256: sha256(file), words: wordsAfterCut(heard.words, cut) };
    fs.writeFileSync(wordsFile, `${JSON.stringify(cache)}\n`);
    log(`beat ${edit.beat}: cut "${edit.cut}" (${round3(cut.from)}-${round3(cut.to)} s) from ${entry.file}, now ${round3(length)} s`);
    done.push(edit.beat);
  }
  if (done.length) fs.writeFileSync(alignmentFile, `${JSON.stringify(alignment, null, 2)}\n`);
  else log('no edits to apply');
  return done;
}

if (require.main === module) {
  try {
    applyEdits();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { findCut, wordsAfterCut, cutOut, applyEdits, FADE_SECONDS };
