#!/usr/bin/env node
'use strict';

/*
 * The author's timing in the narrator's voice (bw-sukq level 1, built in bw-zdzd.8): a recorded guide read of a
 * demo's script becomes `(beat x)` marks in that script, so `npm run demo:narrate` voices Kokoro (bm_george) with the
 * reader's own pauses. The recording supplies timing only; it is never mixed and never converted (voice conversion
 * kept the reader's accent, 2026-10-24).
 *
 * How: faster-whisper (scripts/demo/tts/words.py, in the tts venv) times every word of the read; the script's own
 * words are aligned to that transcript (alignWords, so "nineteen" in the script and "19" in the transcript still
 * pair up, and the script's word is always the one kept); ffmpeg silencedetect (-38 dB, 0.12s) finds the pauses; each
 * pause of 0.2s or more becomes a `(beat <its length>)` at the script word boundary it falls on. A beat's existing
 * marks are replaced: the read is the authority on where and how long the pauses are. Proven by hand on Dale beat 01
 * on 2026-10-24: every pause within ~0.02s of the read.
 *
 *   npm run demo:guide-read -- <demo> --wav <recording> [--write]
 *
 * Without --write it prints each beat's proposed narration; with it, rewrites the beats' Narration blocks in
 * docs/demos/<demo>/script.md (each paragraph rewrapped). The transcript is cached in <demo>/guide-words.json, keyed
 * by the recording's sha256, so a rerun on the same take skips whisper.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { findTool } = require('./recorder');
const { venvPython } = require('./tts-setup');
const { parseBeats } = require('./run-narrate');

const DEMOS_DIR = path.join(__dirname, '..', '..', 'docs', 'demos');
const WORDS_SCRIPT = path.join(__dirname, 'tts', 'words.py');
const NOISE_DB = -38;
const DETECT_SECONDS = 0.12;
const MIN_PAUSE_SECONDS = 0.2;
// A pause farther than this from every word boundary's midpoint is reported, not placed.
const MAX_SNAP_SECONDS = 0.5;
const WRAP_COLUMNS = 100;
const BEAT_MARK_RE = /\*?\(beat(?:\s+[^)]*)?\)\*?/gi;

/* ---------- words ---------- */

/** A word as compared across script and transcript: lowercase letters and digits only ("Don't," -> "dont"). */
function normWord(token) {
  return token.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]/g, '');
}

/** Raw tokens -> where each emphasis run is open after it: true when the boundary after token i is inside `*...*`. */
function insideEmphasis(tokens) {
  let depth = 0;
  return tokens.map((t) => {
    const lead = /^[^*\w]*(\*+)/.exec(t);
    const trail = /(\*+)[^*\w]*$/.exec(t);
    if (lead && trail && lead.index + lead[1].length <= trail.index) depth += lead[1].length - trail[1].length;
    else if (lead && !trail) depth += lead[1].length;
    else if (trail && !lead) depth -= trail[1].length;
    else if (lead) depth += 0; // a token that is all stars
    return depth > 0;
  });
}

/**
 * Global alignment (Needleman-Wunsch: match +2, mismatch -1, gap -1) of normalised script words `a` to transcript
 * words `b` -> for each script word, the transcript index it pairs with (a match or a substitution), or -1.
 */
function alignWords(a, b) {
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  const score = new Int32Array((n + 1) * w);
  const move = new Uint8Array((n + 1) * w); // 1 diagonal, 2 up (script word unpaired), 3 left (transcript word unpaired)
  for (let i = 1; i <= n; i++) { score[i * w] = -i; move[i * w] = 2; }
  for (let j = 1; j <= m; j++) { score[j] = -j; move[j] = 3; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = score[(i - 1) * w + j - 1] + (a[i - 1] === b[j - 1] ? 2 : -1);
      const up = score[(i - 1) * w + j] - 1;
      const left = score[i * w + j - 1] - 1;
      let best = diag; let mv = 1;
      if (up > best) { best = up; mv = 2; }
      if (left > best) { best = left; mv = 3; }
      score[i * w + j] = best;
      move[i * w + j] = mv;
    }
  }
  const pair = new Array(n).fill(-1);
  for (let i = n, j = m; i > 0 || j > 0;) {
    const mv = move[i * w + j];
    if (mv === 1) { pair[i - 1] = j - 1; i--; j--; } else if (mv === 2) { i--; } else { j--; }
  }
  return pair;
}

/* ---------- the script's narration, as words ---------- */

/**
 * A Narration block's quote lines -> its paragraphs (split on "> " blank lines), each { tokens, marks }: the raw
 * tokens with the existing `(beat)` marks taken out, and `marks` (token index -> the mark as written) for where they
 * stood, so a boundary the read cannot time keeps its hand-written mark.
 */
function beatParagraphs(quoteLines) {
  const paras = [[]];
  for (const line of quoteLines) {
    const body = line.replace(/^>\s?/, '');
    if (body.trim() === '') { if (paras[paras.length - 1].length) paras.push([]); continue; }
    paras[paras.length - 1].push(body);
  }
  return paras.filter((p) => p.length).map((p) => {
    const tokens = [];
    const marks = new Map();
    let last = 0;
    const text = p.join(' ');
    const push = (chunk) => tokens.push(...chunk.split(/\s+/).filter(Boolean));
    for (const m of text.matchAll(BEAT_MARK_RE)) {
      push(text.slice(last, m.index));
      if (tokens.length) marks.set(tokens.length - 1, m[0].replace(/\s+/g, ' '));
      last = m.index + m[0].length;
    }
    push(text.slice(last));
    return { tokens, marks };
  });
}

/** script.md lines -> each Narration block's quote line range [from, to), in order: the blocks parseBeats turns into beats. */
function narrationBlocks(lines) {
  const blocks = [];
  let screen = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\*\*Screen(?:\s*\([^)]*\))?:\*\*/.test(lines[i])) { screen = true; continue; }
    if (/^##\s/.test(lines[i])) { screen = false; continue; }
    if (/^\*\*Narration:\*\*/.test(lines[i]) && screen) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      const from = j;
      while (j < lines.length && lines[j].startsWith('>')) j++;
      if (j > from) blocks.push({ from, to: j });
      screen = false;
      i = j - 1;
    }
  }
  return blocks;
}

/* ---------- pauses -> marks ---------- */

/** ffmpeg silencedetect stderr -> [{ start, end }]. */
function parseSilences(stderr) {
  const out = [];
  let open = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) { open = Math.max(0, Number(s[1])); continue; }
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e && open != null) { out.push({ start: open, end: Number(e[1]) }); open = null; }
  }
  return out;
}

/** 0.834 -> "0.83", 1.1 -> "1.1": a mark's seconds as written. */
function formatSeconds(s) {
  return String(Math.round(s * 100) / 100);
}

/**
 * Script words with transcript timings, the pauses, and which boundaries may take a mark -> per-boundary pause
 * lengths. Word k's boundary is the gap after it, to word k+1 of the same beat; a pause lands on the boundary whose
 * midpoint (word k's end to word k+1's start) is nearest its own, within MAX_SNAP_SECONDS, and a boundary keeps its
 * longest pause. Returns { marks: Map(k -> seconds), unplaced: [pause] }.
 */
function placePauses(words, silences, { minPause = MIN_PAUSE_SECONDS, maxSnap = MAX_SNAP_SECONDS } = {}) {
  const bounds = [];
  for (let k = 0; k < words.length - 1; k++) {
    const a = words[k];
    const b = words[k + 1];
    if (a.beat !== b.beat || a.s == null || b.s == null || !a.markable) continue;
    bounds.push({ k, mid: (a.e + b.s) / 2 });
  }
  const marks = new Map();
  const unplaced = [];
  for (const p of silences) {
    const len = p.end - p.start;
    if (len < minPause) continue;
    const mid = (p.start + p.end) / 2;
    let best = null;
    for (const bd of bounds) if (!best || Math.abs(bd.mid - mid) < Math.abs(best.mid - mid)) best = bd;
    if (!best || Math.abs(best.mid - mid) > maxSnap) { unplaced.push(p); continue; }
    if (!marks.has(best.k) || marks.get(best.k) < len) marks.set(best.k, len);
  }
  return { marks, unplaced };
}

/** Tokens -> lines of at most `width` columns, each prefixed "> ". */
function wrapQuote(tokens, width = WRAP_COLUMNS) {
  const lines = [];
  let line = '>';
  for (const t of tokens) {
    if (line.length > 1 && line.length + 1 + t.length > width) { lines.push(line); line = '>'; }
    line += ` ${t}`;
  }
  if (line.length > 1) lines.push(line);
  return lines;
}

/**
 * script.md text, transcript words [{ w, s, e }] and silences -> { text, beats }: the script with every beat's Narration
 * block rewritten to carry the read's pauses as marks, and per beat { index, marks, read: [first word start, last
 * word end] } for the report. `beats` is parseBeats' own list, cross-checked against the blocks found.
 */
function guideScript(markdown, transcript, silences, opts = {}) {
  const lines = markdown.split(/\r?\n/);
  const { beats } = parseBeats(markdown);
  const blocks = narrationBlocks(lines);
  if (blocks.length !== beats.length) throw new Error(`found ${blocks.length} Narration block(s) but parseBeats has ${beats.length} beat(s)`);

  // Every script word, with its beat, paragraph and raw token, and whether a mark may follow it.
  const words = [];
  const layout = blocks.map((blk, bi) => {
    const paras = beatParagraphs(lines.slice(blk.from, blk.to));
    paras.forEach(({ tokens }, pi) => {
      const inside = insideEmphasis(tokens);
      tokens.forEach((tok, ti) => {
        const n = normWord(tok);
        if (n) words.push({ beat: bi, para: pi, tok: ti, norm: n, markable: !inside[ti] });
      });
    });
    return paras;
  });
  const pair = alignWords(words.map((x) => x.norm), transcript.map((t) => normWord(t.w)));
  words.forEach((x, i) => {
    if (pair[i] >= 0) { x.s = transcript[pair[i]].s; x.e = transcript[pair[i]].e; }
  });
  // The last word of a paragraph followed by the next paragraph of the same beat is a boundary like any other.
  const { marks, unplaced } = placePauses(words, silences, opts);

  // What follows each raw token: a measured pause, or, where the read cannot time the boundary (a word on either side
  // unpaired: a line not read, or misheard), the mark the script already had there.
  const after = new Map(); // "beat/para/tok" -> "(beat x)"
  const at = (x) => `${x.beat}/${x.para}/${x.tok}`;
  words.forEach((x, k) => {
    const next = words[k + 1];
    if (next && next.beat === x.beat && (x.s == null || next.s == null)) {
      for (let t = x.tok; next.para === x.para ? t < next.tok : t < layout[x.beat][x.para].tokens.length; t++) {
        const kept = layout[x.beat][x.para].marks.get(t);
        if (kept) after.set(`${x.beat}/${x.para}/${t}`, kept);
      }
    }
  });
  for (const [k, sec] of marks) after.set(at(words[k]), `(beat ${formatSeconds(sec)})`);
  const out = [];
  let cursor = 0;
  const report = [];
  blocks.forEach((blk, bi) => {
    out.push(...lines.slice(cursor, blk.from));
    const rendered = [];
    layout[bi].forEach(({ tokens }, pi) => {
      const withMarks = [];
      tokens.forEach((tok, ti) => {
        withMarks.push(tok);
        const mark = after.get(`${bi}/${pi}/${ti}`);
        if (mark) withMarks.push(mark);
      });
      if (pi > 0) rendered.push('>');
      rendered.push(...wrapQuote(withMarks));
    });
    out.push(...rendered);
    cursor = blk.to;
    const timed = words.filter((x) => x.beat === bi && x.s != null);
    report.push({
      index: beats[bi].index,
      marks: [...marks.keys()].filter((k) => words[k].beat === bi).length,
      paired: timed.length,
      words: words.filter((x) => x.beat === bi).length,
      read: timed.length ? [timed[0].s, timed[timed.length - 1].e] : null,
    });
  });
  out.push(...lines.slice(cursor));
  const text = out.join(markdown.includes('\r\n') ? '\r\n' : '\n');

  const rewritten = parseBeats(text).beats;
  rewritten.forEach((b, i) => {
    const strip = (s) => s.replace(BEAT_MARK_RE, ' ').replace(/\s+/g, ' ').trim();
    if (strip(b.text) !== strip(beats[i].text)) throw new Error(`beat ${b.index}: rewriting changed its words, refusing`);
  });
  return { text, beats: report, unplaced };
}

/* ---------- CLI ---------- */

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** The recording's word timings, from <demoDir>/guide-words.json when it was made from this very file, else from whisper. */
function transcriptFor(wav, demoDir, log, { run = spawnSync } = {}) {
  const cache = path.join(demoDir, 'guide-words.json');
  const sha256 = sha256File(wav);
  if (fs.existsSync(cache)) {
    const cached = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (cached.sha256 === sha256) return cached.words;
  }
  const python = venvPython();
  if (!fs.existsSync(python)) throw new Error('tts venv not found; run: npm run demo:tts-setup');
  log(`transcribing ${path.basename(wav)} with faster-whisper small.en (first run downloads the model)...`);
  const tmp = `${cache}.tmp`;
  const ffmpeg = findTool('ffmpeg');
  const r = run(python, ['-X', 'utf8', WORDS_SCRIPT, wav, tmp], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...(ffmpeg ? { FFMPEG: ffmpeg } : {}) } });
  if (r.status !== 0) throw new Error(`words.py exited ${r.status}`);
  const words = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  fs.rmSync(tmp);
  fs.writeFileSync(cache, JSON.stringify({ source: path.basename(wav), sha256, words }) + '\n');
  return words;
}

function detectSilences(wav) {
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) throw new Error('ffmpeg not found on PATH or at the WinGet Links location');
  const r = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', wav, '-af', `silencedetect=noise=${NOISE_DB}dB:d=${DETECT_SECONDS}`, '-f', 'null', '-'],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });
  if (r.status !== 0) throw new Error(`ffmpeg silencedetect exited ${r.status}`);
  return parseSilences(r.stderr);
}

function parseArgs(argv) {
  const args = { demo: null, wav: null, write: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--wav') args.wav = argv[++i];
    else if (argv[i] === '--write') args.write = true;
    else if (!args.demo) args.demo = argv[i];
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!args.demo || !args.wav) throw new Error('usage: demo:guide-read -- <demo> --wav <recording> [--write]');
  return args;
}

function main(argv, log = console.log, demosDir = DEMOS_DIR, deps = {}) {
  const args = parseArgs(argv);
  const demoDir = path.join(demosDir, args.demo);
  const scriptPath = path.join(demoDir, 'script.md');
  if (!fs.existsSync(scriptPath)) throw new Error(`no script.md for demo "${args.demo}": ${scriptPath}`);
  if (!fs.existsSync(args.wav)) throw new Error(`no recording at ${args.wav}`);
  const transcript = (deps.transcript ?? transcriptFor)(args.wav, demoDir, log);
  const silences = (deps.silences ?? detectSilences)(args.wav);
  const result = guideScript(fs.readFileSync(scriptPath, 'utf8'), transcript, silences);
  for (const b of result.beats) {
    const read = b.read ? `${b.read[0].toFixed(1)}-${b.read[1].toFixed(1)}s in the read` : 'not found in the read';
    log(`  ${String(b.index).padStart(2, '0')}  ${b.marks} pause(s) marked; ${b.paired}/${b.words} words paired; ${read}`);
  }
  if (result.unplaced.length) log(`${result.unplaced.length} pause(s) of ${MIN_PAUSE_SECONDS}s+ fell on no word boundary (between beats, or around unpaired words)`);
  if (args.write) {
    fs.writeFileSync(scriptPath, result.text);
    log(`wrote ${scriptPath}; voice it with: npm run demo:narrate -- ${args.demo}`);
  } else {
    log('dry run: pass --write to update script.md');
  }
  return result;
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = {
  normWord, insideEmphasis, alignWords, beatParagraphs, narrationBlocks, parseSilences, formatSeconds, placePauses,
  wrapQuote, guideScript, parseArgs, main, MIN_PAUSE_SECONDS,
};
