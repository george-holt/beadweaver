'use strict';

/*
 * Where the cold open's three recordings are, and filming them (bw-djga). They live in one of two places:
 *
 *   an explainer take    docs/demos/explainer/take-<n>/: cold-open/spec, cold-open/questions and the take's own sections457,
 *                        which both films are cut from (npm run demo:explainer-take)
 *   its own folder       docs/demos/cold-open/footage/: spec, questions and a sections457 of its own (npm run demo:cold-open-take)
 */
const fs = require('node:fs');
const path = require('node:path');
const { SECTIONS457, footageTimes } = require('./plan');

const DEMOS = path.join(__dirname, '..', '..', '..', 'docs', 'demos');
const OWN = path.join(DEMOS, 'cold-open', 'footage');
const EXPLAINER = path.join(DEMOS, 'explainer');
/** The scenes filmed only for the cold open (record.js). */
const SCENES = ['spec', 'questions'];

/** The folder of the cold open in an explainer take: its two scenes' recordings and, once built, its film.mp4. */
const inTake = (take) => path.join(take, 'cold-open');
const takeFootage = (take) => ({ spec: path.join(inTake(take), 'spec'), questions: path.join(inTake(take), 'questions'), [SECTIONS457]: path.join(take, SECTIONS457) });
const ownFootage = (own = OWN) => ({ spec: path.join(own, 'spec'), questions: path.join(own, 'questions'), [SECTIONS457]: path.join(own, SECTIONS457) });

const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined);

/** Whether a take holds the cold open's two scenes: one filmed before bw-djga does not. */
const holdsColdOpen = (take) => SCENES.every((s) => fs.existsSync(path.join(inTake(take), s, 'recording.mp4')));

/** The cut points of `footage` (plan.js footageTimes), or an error naming what it lacks. */
function timesOf(footage) {
  const missing = Object.values(footage).map((d) => path.join(d, 'recording.mp4')).filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`the cold open has no recording at ${missing.join(', ')}`);
  const beats457 = readJson(path.join(footage[SECTIONS457], 'beats.json'));
  const clicks457 = readJson(path.join(footage[SECTIONS457], 'clicks.json'));
  if (!beats457 || !clicks457) throw new Error(`no beats.json and clicks.json in ${footage[SECTIONS457]}`);
  return footageTimes({ beats457, clicks457, beatsQuestions: readJson(path.join(footage.questions, 'beats.json')) });
}

/** When `footage`'s newest part was filmed (recording-meta.json), as a number to compare by. */
const filmedAt = (footage) => Math.max(...Object.values(footage).map((d) => Date.parse(readJson(path.join(d, 'recording-meta.json'))?.startedAt ?? 0)));

/**
 * The footage the cold open is built from on its own: the most recently filmed of its own folder and every finished explainer
 * take, counting only those it can be cut from. `{ footage, times }`.
 */
function latestFootage({ own = OWN, explainer = EXPLAINER } = {}) {
  const takes = fs.existsSync(explainer) ? fs.readdirSync(explainer).filter((n) => /^take-\d+$/.test(n)).map((n) => path.join(explainer, n)).filter(holdsColdOpen) : [];
  const reasons = [];
  const usable = [ownFootage(own), ...takes.map(takeFootage)].flatMap((footage) => {
    try {
      return [{ footage, times: timesOf(footage), at: filmedAt(footage) }];
    } catch (e) {
      reasons.push(e.message);
      return [];
    }
  }).sort((a, b) => b.at - a.at);
  if (!usable.length) throw new Error(`no footage to build the cold open from; film it with npm run demo:cold-open-take, or with the explainer by npm run demo:explainer-take\n  ${reasons.join('\n  ')}`);
  return { footage: usable[0].footage, times: usable[0].times };
}

/** Films the two scenes only the cold open uses, into `footage`'s folders. */
async function filmScenes(footage, { keep = false, film = (argv) => require('./record').main(argv) } = {}) {
  for (const scene of SCENES) await film(['--scene', scene, '--record', '--out', footage[scene], ...(keep ? ['--keep'] : [])]);
}

module.exports = { SCENES, inTake, takeFootage, ownFootage, holdsColdOpen, timesOf, latestFootage, filmScenes };
