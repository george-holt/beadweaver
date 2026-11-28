'use strict';

/*
 * Viewer pacing for the explainer film (bw-jtrb): how long a beat must stay on screen for a viewer to take it in, as
 * opposed to how long the app or the narration takes. Pure; assemble.js uses it to set each beat's length and to report.
 *
 * The viewer's minimum for what a segment shows:
 *     minimum = max(MIN_SEGMENT, words / READING_WPS + elements * HOLD_PER_ELEMENT)
 * `words` are the words on screen (a slide's text, or the labels of the pointer targets a take shows: typed text counts
 * none, since the viewer reads it as it is typed and the footage already holds that time, bw-jkvc) and
 * `elements` the things that newly appear (a slide's lines of text, or a take's pointer targets; a picture with no text
 * counts as one). The numbers are stated here and in docs/demos/explainer/README.md, "Pacing by the viewer".
 */

/** Words a viewer reads per second (210 wpm: a little under the usual 240 for easy prose, as the text is figures and names). */
const READING_WPS = 3.5;
/** Seconds the viewer needs to find and register each new element on screen. */
const HOLD_PER_ELEMENT = 0.8;
/** The least any segment stays up, in seconds. */
const MIN_SEGMENT = 1.5;
/** The fastest a take's wait is played (a wait longer than this is trimmed from its end), and the slack before speeding. */
const MAX_SPEEDUP = 3;
// A footage overrun left as it is shows as silence after the narration, which gaps.js bounds at 0.8 s (about 0.7 s is the clips' own
// tail), so the slack is a tenth of a second, not a second: a take that ran 1.5 s long failed the gap bound (take-5, bw-txry).
const SLACK = 0.1;

const round = (t) => Math.round(t * 1000) / 1000;

/** Words in `text`: runs of non-space characters holding a letter or digit. */
function countWords(text) {
  return (String(text ?? '').match(/\S+/g) ?? []).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** The viewer's minimum, in seconds, for `words` words and `elements` new elements on screen. */
function viewerMinimum({ words = 0, elements = 0 }) {
  return round(Math.max(MIN_SEGMENT, words / READING_WPS + elements * HOLD_PER_ELEMENT));
}

/** A slide's counts: its text's words, its non-empty lines as elements (a slide without text is one picture). */
function slideCounts(slide) {
  const lines = String(slide?.text ?? '').split('\n').filter((l) => l.trim());
  return { words: countWords(slide?.text), elements: Math.max(1, lines.length) };
}

/**
 * A take stretch's counts: the labels of the pointer targets (`{ t, label?, typed? }`) logged in [from, to). Typed text
 * counts no words, neither `typed` nor its copy inside the label ("Type <typed>"): the viewer reads it while the cursor
 * types it, so counting it again froze take 12's typed request for 16 s (bw-jkvc).
 */
function takeCounts(targets, from, to) {
  const shown = (targets ?? []).filter((c) => c.t >= from && c.t < to);
  const labelWords = (c) => countWords(c.typed ? String(c.label ?? '').replace(c.typed, '') : c.label);
  return { words: shown.reduce((n, c) => n + labelWords(c), 0), elements: shown.length };
}

/**
 * How a take stretch of `footage` seconds fills the `need` seconds its beat's narration asks for, given the viewer's
 * `viewer` minimum. The segment is as long as the longer of the two (`target`).
 *   - footage shorter than the target: the last frame is held for the difference (`hold`);
 *   - footage longer by no more than SLACK: played as it is;
 *   - longer: the wait is played faster, up to MAX_SPEEDUP times, and past that the end of the footage is trimmed.
 * Returns `{ duration, speed, source, hold }`: the segment's length, the playback rate, the seconds of footage used
 * and the seconds held.
 */
function retime({ footage, need, viewer }) {
  const target = Math.max(need, viewer);
  if (footage <= target) return { duration: round(target), speed: 1, source: round(footage), hold: round(target - footage) };
  if (footage - target <= SLACK) return { duration: round(footage), speed: 1, source: round(footage), hold: 0 };
  const speed = Math.min(MAX_SPEEDUP, footage / target);
  const played = footage / speed;
  if (played <= target + 1e-9) return { duration: round(played), speed: round(speed), source: round(footage), hold: 0 };
  return { duration: round(target), speed, source: round(target * speed), hold: 0 };
}

/**
 * The per-beat report from a film plan (assemble.js planFilm): for each beat the app's own time (seconds of take footage
 * it uses, null for a beat of slides), the narration's, the viewer's minimum, the time shown and whether that is under the
 * minimum. `plan.segments` carry `beat`, `duration`, `viewer` and, for a take's, `from`/`to`.
 */
function pacingReport(plan) {
  const byBeat = new Map();
  for (const s of plan.segments) {
    const row = byBeat.get(s.beat) ?? { beat: s.beat, app: null, narration: 0, viewer: 0, shown: 0 };
    if (s.take && !s.recall) row.app = (row.app ?? 0) + (s.to - s.from);
    row.viewer += s.viewer ?? 0;
    row.shown += s.duration;
    byBeat.set(s.beat, row);
  }
  for (const c of plan.clips) if (byBeat.has(c.beat)) byBeat.get(c.beat).narration = c.duration;
  return [...byBeat.values()].map((r) => ({
    beat: r.beat,
    app: r.app === null ? null : round(r.app),
    narration: round(r.narration),
    viewer: round(r.viewer),
    shown: round(r.shown),
    short: r.shown + 1e-6 < r.viewer,
  }));
}

/** The report as lines of text, one per beat, a beat shown under its minimum flagged. */
function formatReport(rows) {
  const f = (v) => (v === null ? '   -  ' : v.toFixed(1).padStart(6));
  return [
    'beat    app  narr viewer shown',
    ...rows.map((r) => `${String(r.beat).padStart(4)} ${f(r.app)} ${f(r.narration)} ${f(r.viewer)} ${f(r.shown)}${r.short ? '  SHORT of the viewer minimum' : ''}`),
  ];
}

module.exports = { READING_WPS, HOLD_PER_ELEMENT, MIN_SEGMENT, MAX_SPEEDUP, SLACK, countWords, viewerMinimum, slideCounts, takeCounts, retime, pacingReport, formatReport };
