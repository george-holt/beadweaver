'use strict';

/*
 * Whose voice the explainer and cold open films use (bw-teyu). One function, read by align.js (the explainer's beats),
 * cold-open/plan.js (the film's length) and cold-open/build.js (the clip it is voiced from), so the two films cannot
 * disagree.
 *
 * The user's recorded voice is the default (the user's call 2026-12-15, reversing the Kokoro default of 2026-10-26):
 * the voice also sets the timing of the screen recordings, so a forgotten variable cost a whole refilm. The generated
 * voice is asked for with BW_NARRATION=kokoro.
 */

const SOURCES = ['voiceover', 'kokoro'];
const DEFAULT_SOURCE = 'voiceover';

/** `voiceover` (the user's recording) unless BW_NARRATION=kokoro asks for the generated voice; anything else is refused. */
function narrationSource(env = process.env) {
  const v = env.BW_NARRATION;
  if (v === undefined || v === '') return DEFAULT_SOURCE;
  if (!SOURCES.includes(v)) throw new Error(`BW_NARRATION="${v}" is not a voice (${SOURCES.join(' or ')}; unset means ${DEFAULT_SOURCE})`);
  return v;
}

module.exports = { narrationSource, SOURCES, DEFAULT_SOURCE };
