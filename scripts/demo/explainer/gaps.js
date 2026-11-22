#!/usr/bin/env node
'use strict';
/**
 * The silences between the narration clips of a film, each with the kind of cut it falls on (bw-acee):
 * `node scripts/demo/explainer/gaps.js <take>/film.mp4` reads ffmpeg's silencedetect and the take's film-plan.json (the
 * clips' times and each beat's section), lists every gap, and exits 1 when one breaks its bound, 0 when all hold.
 *
 *   inside a section   under 0.8 s     a hard cut that lands as the sentence ends
 *   section boundary   1.2 s or more   the breath, where the top strip changes
 *   the reroll hold    about 5 s        the film's one deliberate silence (assemble.js REROLL_HOLD)
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const BOUNDS = { insideMax: 0.8, boundaryMin: 1.2, rerollMin: 4.5, rerollMax: 6.5 };
const NOISE = '-40dB';
const MIN_SILENCE = 0.2;

/** `[{ start, end }]` from silencedetect's log; a silence still open at the end of the file runs to `total`. */
function parseSilences(log, total = Infinity) {
  const out = [];
  let open = null;
  for (const line of log.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) open = Math.max(0, Number(s[1]));
    const e = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (e && open !== null) {
      out.push({ start: open, end: Number(e[1]) });
      open = null;
    }
  }
  if (open !== null) out.push({ start: open, end: total });
  return out;
}

/**
 * Each cut between consecutive narration clips of `plan` ({ clips, segments }) with the silence across it: the longest
 * silence lying between the two clips' voiced ends (a clip's own trailing silence is part of the gap), `kind` 'inside',
 * 'boundary' or 'reroll' (a beat held on a variant after its clip: the reroll). A cut no silence covers has duration 0.
 */
function gapsOf(silences, plan) {
  const sectionOf = (beat) => plan.segments.find((s) => s.beat === beat)?.section;
  const gaps = [];
  plan.clips.slice(0, -1).forEach((c, i) => {
    const next = plan.clips[i + 1];
    const from = c.start + c.duration - 0.5;
    const to = next.start + 0.5;
    const within = silences.filter((s) => s.end > from && s.start < to);
    const best = within.sort((x, y) => y.end - y.start - (x.end - x.start))[0];
    const parts = plan.segments.filter((s) => s.beat === c.beat);
    const rerolled = parts.some((s) => s.slide === 'failure-dice-roll-reroll');
    const kind = rerolled ? 'reroll' : sectionOf(c.beat) !== sectionOf(next.beat) ? 'boundary' : 'inside';
    const start = best ? best.start : c.start + c.duration;
    gaps.push({ beat: c.beat, next: next.beat, at: start, duration: best ? best.end - best.start : 0, kind });
  });
  return gaps;
}

/** `{ ok, problems }`: each gap against its kind's bound. */
function judge(gaps) {
  const problems = [];
  const fmt = (g) => `beat ${g.beat} to ${g.next} at ${g.at.toFixed(2)}s (${g.kind}): ${g.duration.toFixed(2)}s`;
  for (const g of gaps) {
    if (g.kind === 'inside' && !(g.duration < BOUNDS.insideMax)) problems.push(`${fmt(g)} is not under ${BOUNDS.insideMax}s`);
    if (g.kind === 'boundary' && !(g.duration >= BOUNDS.boundaryMin)) problems.push(`${fmt(g)} is under ${BOUNDS.boundaryMin}s`);
    if (g.kind === 'reroll' && !(g.duration >= BOUNDS.rerollMin && g.duration <= BOUNDS.rerollMax)) problems.push(`${fmt(g)} is not about 5s (${BOUNDS.rerollMin} to ${BOUNDS.rerollMax}s)`);
  }
  return { ok: problems.length === 0, problems };
}

/** The silences of `film`'s audio, by ffmpeg's silencedetect. */
function detect(film, ffmpeg) {
  const r = spawnSync(ffmpeg, ['-nostats', '-hide_banner', '-i', film, '-vn', '-af', `silencedetect=noise=${NOISE}:d=${MIN_SILENCE}`, '-f', 'null', '-'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
  if (r.error) throw r.error;
  const total = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(r.stderr);
  return parseSilences(r.stderr, total ? Number(total[1]) * 3600 + Number(total[2]) * 60 + Number(total[3]) : Infinity);
}

if (require.main === module) {
  const film = process.argv[2];
  if (!film) {
    console.error('usage: node scripts/demo/explainer/gaps.js <take>/film.mp4');
    process.exit(2);
  }
  const planFile = path.join(path.dirname(film), 'film-plan.json');
  if (!fs.existsSync(planFile)) {
    console.error(`no ${planFile}: the take's plan says where each clip falls and what kind of cut follows it`);
    process.exit(2);
  }
  const { findTool } = require('../recorder');
  const ffmpeg = findTool('ffmpeg');
  if (!ffmpeg) {
    console.error('ffmpeg not found');
    process.exit(2);
  }
  const gaps = gapsOf(detect(film, ffmpeg), JSON.parse(fs.readFileSync(planFile, 'utf8')));
  for (const g of gaps) console.log(`beat ${String(g.beat).padStart(2)} to ${String(g.next).padStart(2)}  ${g.at.toFixed(2).padStart(7)}s  ${g.kind.padEnd(8)} ${g.duration.toFixed(2)}s`);
  const { ok, problems } = judge(gaps);
  for (const p of problems) console.error(`gaps: ${p}`);
  console.log(ok ? `${film}: every gap is within its bound` : `${film}: ${problems.length} gap(s) break their bound`);
  process.exit(ok ? 0 : 1);
}

module.exports = { BOUNDS, parseSilences, gapsOf, judge };
