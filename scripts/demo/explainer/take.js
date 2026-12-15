#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:explainer-take`: one command builds a new explainer take end to end (bw-kvgr).
 *
 *   npm run demo:explainer-take                    reuse each input that is still current, regenerate what is stale or missing
 *   npm run demo:explainer-take -- --force         regenerate every narration clip, word timing and slide first
 *   npm run demo:explainer-take -- --keep          as either, keeping each screen take's scratch workspace (--keep of --record)
 *
 * In order: narration (run-narrate.js, the explainer's and the cold open's), word timings (cues.js clipWords), slides
 * (slides.js), the three screen takes (terminals, sections 2,3 and sections 4,5,7), the cold open's two scenes of its own, the
 * cold open (cold-open/build.js, cut from those and from sections 4,5,7; bw-djga), assembly (assemble.js) and the review film
 * (run.js writeReview), into a new docs/demos/explainer/take-<n>/ holding film.mp4, film-review.mp4, film-pacing.json,
 * film-plan.json and the cold open as its own video, cold-open/film.mp4. One line per
 * input says reused or regenerated and why. The voice is the user's recording (voiceover/) unless BW_NARRATION=kokoro:
 * it is checked before anything is filmed, a missing or stale one stops the run, and no Kokoro clip is generated (bw-teyu). The screen takes are filmed fresh in both modes: nothing records which app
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
const STEP_ORDER = ['narration', 'word-timings', 'slides', 'terminals', 'sections23', 'sections457', 'cold-open-scenes', 'cold-open', 'assemble', 'review'];
/** Whose narration a take needs: the explainer's own, and the cold open's, whose clips and timings are listed as `cold-open/<file>`. */
const NARRATED = ['explainer', 'cold-open'];
const clipId = (demo, file) => (demo === 'explainer' ? file : `${demo}/${file}`);
const demoOf = (id) => (id.startsWith('cold-open/') ? 'cold-open' : 'explainer');

/**
 * The run's plan, as data. `clips` and `words` hold one entry per narration beat -- `{ file, current, reason? }`, a clip
 * current while it was voiced from script.md's text, a word timing current while words.json holds it for the clip's very
 * bytes -- and `slides` is `{ current, reason? }`. A clip that regenerates takes its word timings with it: they were made
 * from the old bytes. `force` makes all three regenerate whole. The screen takes are always recorded.
 * Each step: `{ id, action: 'reuse' | 'regenerate' | 'record' | 'run', reason, files? }`.
 */
function planTake({ clips, words, slides, force, source = 'kokoro' }) {
  const recorded = source === 'voiceover';
  // The user's recording is never regenerated, --force or not: there is no clip to voice, only timings to read from it.
  const staleClips = recorded ? [] : force ? clips.map((c) => ({ ...c, reason: '--force' })) : clips.filter((c) => !c.current);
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
    recorded
      ? { id: 'narration', action: 'reuse', files: [], total: words.length, reason: "the user's recorded voice: current against script.md, no clip is generated" }
      : input('narration', clips.length, staleClips, 'every clip current against script.md'),
    input('word-timings', words.length, staleWords, "every clip's timings current against its sha256"),
    { id: 'slides', action: slidesStale ? 'regenerate' : 'reuse', reason: force ? '--force' : slides.current ? 'every slide current against its source' : slides.reason },
    { id: 'terminals', action: 'record', reason: 'screen takes are always filmed fresh' },
    { id: 'sections23', action: 'record', reason: 'screen takes are always filmed fresh' },
    { id: 'sections457', action: 'record', reason: 'screen takes are always filmed fresh' },
    { id: 'cold-open-scenes', action: 'record', reason: 'the spec and the questions, filmed for the cold open alone' },
    { id: 'cold-open', action: 'run', reason: 'cold-open/film.mp4, from those scenes and sections457' },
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

/**
 * The user's recording as a take needs it: the explainer's 20 beats and the cold open's own line, in `voiceover/`. Throws,
 * before anything is filmed, when it is missing or no longer matches script.md, saying how to fix it or how to ask for the
 * generated voice. It never falls back to Kokoro by itself (bw-teyu).
 */
function recordedState(demoDir) {
  const { voicedBeats } = require('./align');
  const askKokoro = 'to film with the generated voice instead, set BW_NARRATION=kokoro';
  let beats;
  try {
    beats = voicedBeats(demoDir, { source: 'voiceover' }).beats;
  } catch (err) {
    throw new Error(`the user's recorded voice is the default, and it cannot be used: ${err.message}\n${askKokoro}`);
  }
  const dir = path.join(demoDir, 'voiceover');
  const coldOpen = require('../cold-open/plan').narrationFor('voiceover');
  if (!fs.existsSync(path.join(dir, coldOpen.file))) {
    throw new Error(`the user's recorded voice is the default, and the cold open's line ${coldOpen.file} is missing from ${dir}: run ${coldOpen.fix.split(';')[0]}\n${askKokoro}`);
  }
  return [...beats.map((b) => ({ demo: 'explainer', file: b.file })), { demo: 'cold-open', file: coldOpen.file }].map((c) => ({ ...c, dir }));
}

/** What is on disk now, in planTake's terms. */
function currentState({ demoDir = DEMO_DIR, source = require('../narration-source').narrationSource() } = {}) {
  const { narrationState } = require('../run-narrate');
  const { planSlides, manifestOf, SCRIPT } = require('./slides');
  const clips = [];
  const words = [];
  const narrationDirs = {};
  if (source === 'voiceover') {
    for (const c of recordedState(demoDir)) {
      narrationDirs[c.demo] = c.dir;
      const id = clipId(c.demo, c.file);
      const cacheFile = path.join(c.dir, 'words.json');
      const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
      const reason = !cache[c.file] ? 'not in words.json' : cache[c.file].sha256 !== sha256(path.join(c.dir, c.file)) ? "words.json holds another clip's sha256" : undefined;
      words.push(reason ? { file: id, current: false, reason } : { file: id, current: true });
    }
    return { clips, words, slides: slidesState({ planSlides, manifestOf, SCRIPT, slidesDir: path.join(demoDir, 'slides') }), narrationDirs, source };
  }
  for (const demo of NARRATED) {
    const n = narrationState(demo, { demosDir: path.dirname(demoDir) });
    narrationDirs[demo] = n.narrationDir;
    const stale = new Map(n.stale.map((b) => [b.file, b.reason]));
    const cacheFile = path.join(n.narrationDir, 'words.json');
    const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
    for (const b of n.beats) {
      const file = clipId(demo, b.file);
      clips.push(stale.has(b.file) ? { file, current: false, reason: stale.get(b.file) } : { file, current: true });
      const wav = path.join(n.narrationDir, b.file);
      const reason = !fs.existsSync(wav) ? 'clip missing' : !cache[b.file] ? 'not in words.json' : cache[b.file].sha256 !== sha256(wav) ? "words.json holds another clip's sha256" : undefined;
      words.push(reason ? { file, current: false, reason } : { file, current: true });
    }
  }
  return { clips, words, slides: slidesState({ planSlides, manifestOf, SCRIPT, slidesDir: path.join(demoDir, 'slides') }), narrationDirs, source };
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
const OUTPUTS = ['film.mp4', 'film-review.mp4', 'film-pacing.json', 'film-plan.json', 'cold-open/film.mp4'];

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
  console.log(`explainer take: voice ${state.source === 'voiceover' ? "is the user's recording" : 'is the generated one (BW_NARRATION=kokoro)'}`);
  const take = run.nextTake();
  const flags = ['--record', ...(args.keep ? ['--keep'] : [])];
  const film = (name) => ['--out', path.join(take, name), ...flags];
  const runners = {
    narration: (s) => {
      if (state.source === 'voiceover') return; // the recording is never regenerated (bw-teyu)
      for (const demo of new Set(s.files.map(demoOf))) require('../run-narrate').main([demo, ...(args.force ? ['--force'] : [])]);
    },
    'word-timings': (s) => {
      if (args.force) for (const dir of Object.values(state.narrationDirs)) fs.rmSync(path.join(dir, 'words.json'), { force: true });
      // clipWords reads the clip's bytes as they are now, so a clip voiced a moment ago is transcribed here, the rest read from the cache.
      for (const id of s.files) require('./cues').clipWords(state.narrationDirs[demoOf(id)], path.basename(id));
    },
    slides: (s) => { if (s.action === 'regenerate') require('./slides').main([]); },
    terminals: () => run.TAKES[0](film('terminals')),
    sections23: () => run.TAKES['2,3'](film('sections23')),
    sections457: () => run.TAKES['4,5,7'](film('sections457')),
    'cold-open-scenes': () => { const F = require('../cold-open/footage'); return F.filmScenes(F.takeFootage(take), { keep: args.keep }); },
    'cold-open': () => require('../cold-open/build').buildForTake(take),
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
