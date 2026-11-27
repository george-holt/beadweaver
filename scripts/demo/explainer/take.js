#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:explainer-take`: one command builds a new explainer take end to end (bw-kvgr).
 *
 *   npm run demo:explainer-take                    reuse each input that is still current, regenerate what is stale or missing
 *   npm run demo:explainer-take -- --force         regenerate every narration clip, word timing and slide first
 *   npm run demo:explainer-take -- --keep          as either, keeping each screen take's scratch workspace (--keep of --record)
 *
 * In order: narration (run-narrate.js), word timings (cues.js clipWords), slides (slides.js), the three screen takes
 * (terminals, sections 2,3 and sections 4,5,7), assembly (assemble.js) and the review film (run.js writeReview), into a
 * new docs/demos/explainer/take-<n>/ holding film.mp4, film-review.mp4, film-pacing.json and film-plan.json. One line per
 * input says reused or regenerated and why. The screen takes are filmed fresh in both modes: nothing records which app
 * state a recording is current against. To reuse a recorded take, assemble it again with
 * `npm run demo:explainer -- --assemble <take-dir> [--review]`.
 *
 * A step that fails stops the run and exits non-zero naming the step. The take folder it began is kept, renamed
 * take-failed-<n>/ (logs, screenshots, recordings; the message names it and the `--assemble` command), so the next run
 * takes the same number <n> (bw-crxk).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');
const USAGE = 'usage: npm run demo:explainer-take [-- --force] [--keep]  (to reuse a recorded take: npm run demo:explainer -- --assemble <take-dir> [--review])';

/** The steps, in the order they run. */
const STEP_ORDER = ['narration', 'word-timings', 'slides', 'terminals', 'sections23', 'sections457', 'assemble', 'review'];

/**
 * The run's plan, as data. `clips` and `words` hold one entry per narration beat -- `{ file, current, reason? }`, a clip
 * current while it was voiced from script.md's text, a word timing current while words.json holds it for the clip's very
 * bytes -- and `slides` is `{ current, reason? }`. A clip that regenerates takes its word timings with it: they were made
 * from the old bytes. `force` makes all three regenerate whole. The screen takes are always recorded.
 * Each step: `{ id, action: 'reuse' | 'regenerate' | 'record' | 'run', reason, files? }`.
 */
function planTake({ clips, words, slides, force }) {
  const staleClips = force ? clips.map((c) => ({ ...c, reason: '--force' })) : clips.filter((c) => !c.current);
  const staleNames = new Set(staleClips.map((c) => c.file));
  const staleWords = force
    ? words.map((w) => ({ ...w, reason: '--force' }))
    : words.filter((w) => !w.current || staleNames.has(w.file)).map((w) => ({ ...w, reason: staleNames.has(w.file) && w.current ? 'its clip was regenerated' : w.reason }));
  const input = (id, total, stale, current) => ({
    id,
    action: stale.length ? 'regenerate' : 'reuse',
    files: stale.map((s) => s.file),
    reason: stale.length ? stale.map((s) => `${s.file}: ${s.reason}`).join('; ') : current,
    total,
  });
  const slidesStale = force || !slides.current;
  return [
    input('narration', clips.length, staleClips, 'every clip current against script.md'),
    input('word-timings', words.length, staleWords, "every clip's timings current against its sha256"),
    { id: 'slides', action: slidesStale ? 'regenerate' : 'reuse', reason: force ? '--force' : slides.current ? 'every slide current against its source' : slides.reason },
    { id: 'terminals', action: 'record', reason: 'screen takes are always filmed fresh' },
    { id: 'sections23', action: 'record', reason: 'screen takes are always filmed fresh' },
    { id: 'sections457', action: 'record', reason: 'screen takes are always filmed fresh' },
    { id: 'assemble', action: 'run', reason: 'film.mp4, film-pacing.json and film-plan.json' },
    { id: 'review', action: 'run', reason: 'film-review.mp4' },
  ];
}

/** One step as the line the run prints: what happened to the input and why. */
function describeStep(step) {
  const of = step.total !== undefined && step.action === 'regenerate' ? ` ${step.files.length} of ${step.total}` : '';
  const verb = { reuse: 'reused', regenerate: `regenerated${of}`, record: 'recording', run: 'running' }[step.action];
  return `${step.id} ${verb}: ${step.reason}`;
}

/** Runs `steps` in order through `runners[id]`; a step that throws stops the run, with the error naming the step. */
async function executeSteps(steps, runners, log) {
  for (const step of steps) {
    log(`explainer take: ${describeStep(step)}`);
    try {
      await runners[step.id](step);
    } catch (err) {
      const failure = new Error(`step ${step.id} failed: ${err && err.message ? err.message : err}`);
      failure.step = step.id;
      failure.cause = err;
      throw failure;
    }
  }
}

function parseTakeArgs(argv) {
  const a = { force: false, keep: false };
  for (const arg of argv) {
    if (arg === '--force') a.force = true;
    else if (arg === '--keep') a.keep = true;
    else throw new Error(`unexpected argument ${arg}; ${USAGE}`);
  }
  return a;
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** What is on disk now, in planTake's terms. */
function currentState({ demoDir = DEMO_DIR } = {}) {
  const { narrationState } = require('../run-narrate');
  const { planSlides, manifestOf, SCRIPT } = require('./slides');
  const n = narrationState('explainer', { demosDir: path.dirname(demoDir) });
  const stale = new Map(n.stale.map((b) => [b.file, b.reason]));
  const clips = n.beats.map((b) => (stale.has(b.file) ? { file: b.file, current: false, reason: stale.get(b.file) } : { file: b.file, current: true }));
  const cacheFile = path.join(n.narrationDir, 'words.json');
  const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  const words = n.beats.map((b) => {
    const wav = path.join(n.narrationDir, b.file);
    if (!fs.existsSync(wav)) return { file: b.file, current: false, reason: 'clip missing' };
    if (!cache[b.file]) return { file: b.file, current: false, reason: 'not in words.json' };
    return cache[b.file].sha256 === sha256(wav) ? { file: b.file, current: true } : { file: b.file, current: false, reason: "words.json holds another clip's sha256" };
  });
  return { clips, words, slides: slidesState({ planSlides, manifestOf, SCRIPT, slidesDir: path.join(demoDir, 'slides') }), narrationDir: n.narrationDir };
}

/** The slides on disk against what script.md plans: slides.json equal to the plan and every png in place. */
function slidesState({ planSlides, manifestOf, SCRIPT, slidesDir }) {
  const manifestFile = path.join(slidesDir, 'slides.json');
  if (!fs.existsSync(manifestFile)) return { current: false, reason: 'slides.json missing' };
  const planned = manifestOf(planSlides(fs.readFileSync(SCRIPT, 'utf8')));
  const onDisk = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).slides;
  const missing = planned.filter((s) => !fs.existsSync(path.join(slidesDir, s.file)));
  if (missing.length) return { current: false, reason: `${missing.length} slide(s) missing (${missing[0].file}...)` };
  if (JSON.stringify(planned) !== JSON.stringify(onDisk)) return { current: false, reason: 'script.md plans other slides than slides.json holds' };
  return { current: true };
}

/** What a finished take holds. */
const OUTPUTS = ['film.mp4', 'film-review.mp4', 'film-pacing.json', 'film-plan.json'];

/**
 * A failed take's folder, kept for diagnosis and a later `--assemble` (bw-crxk). It moves to `take-failed-<n>/` beside it:
 * that name is not `take-<digits>`, so `nextTake` skips it and the next take takes the number this one began with, and
 * the `.gitignore` glob for takes still covers it. A folder holding no file (a run that died before filming) is removed.
 * Returns the kept folder, or undefined when nothing was kept.
 */
function keepFailedTake(take) {
  if (!fs.existsSync(take)) return undefined;
  if (!require('./run').holdsAFile(take)) {
    fs.rmSync(take, { recursive: true, force: true });
    return undefined;
  }
  const parent = path.dirname(take);
  const n = path.basename(take).replace(/^take-/, '');
  let kept = path.join(parent, `take-failed-${n}`);
  for (let i = 2; fs.existsSync(kept); i++) kept = path.join(parent, `take-failed-${n}-${i}`);
  fs.renameSync(take, kept);
  return kept;
}

/**
 * Runs `steps` into `take`; on a failure keeps the take's files (keepFailedTake) and rethrows the error saying where and
 * how to assemble them again. Throws too when a finished run lacks one of OUTPUTS.
 */
async function runTake({ steps, runners, take, log = console.log }) {
  try {
    await executeSteps(steps, runners, log);
    const missing = OUTPUTS.filter((f) => !fs.existsSync(path.join(take, f)));
    if (missing.length) throw Object.assign(new Error(`take finished without ${missing.join(', ')}`), { step: 'assemble' });
  } catch (err) {
    const kept = keepFailedTake(take);
    if (kept) {
      err.kept = kept;
      err.message += `\nthe failed take's logs, screenshots and recordings are kept in ${kept}\nto assemble the recordings again without filming: npm run demo:explainer -- --assemble ${kept}`;
    }
    throw err;
  }
}

async function main(argv) {
  const args = parseTakeArgs(argv);
  const run = require('./run');
  const state = currentState();
  const steps = planTake({ ...state, force: args.force });
  const take = run.nextTake();
  const flags = ['--record', ...(args.keep ? ['--keep'] : [])];
  const film = (name) => ['--out', path.join(take, name), ...flags];
  const runners = {
    narration: (s) => { if (s.action === 'regenerate') require('../run-narrate').main(['explainer', ...(args.force ? ['--force'] : [])]); },
    'word-timings': (s) => {
      if (args.force) fs.rmSync(path.join(state.narrationDir, 'words.json'), { force: true });
      // clipWords reads the clip's bytes as they are now, so a clip voiced a moment ago is transcribed here, the rest read from the cache.
      for (const file of s.files) require('./cues').clipWords(state.narrationDir, file);
    },
    slides: (s) => { if (s.action === 'regenerate') require('./slides').main([]); },
    terminals: () => run.TAKES[0](film('terminals')),
    sections23: () => run.TAKES['2,3'](film('sections23')),
    sections457: () => run.TAKES['4,5,7'](film('sections457')),
    assemble: async () => { await require('./assemble').assemble(take); },
    review: () => run.writeReview(take),
  };
  await runTake({ steps, runners, take });
  console.log(`explainer take: wrote ${take} (${OUTPUTS.join(', ')})`);
  return take;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`explainer take failed${err.step ? ` at step ${err.step}` : ''}: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { STEP_ORDER, OUTPUTS, planTake, describeStep, executeSteps, parseTakeArgs, currentState, slidesState, keepFailedTake, runTake, main };
