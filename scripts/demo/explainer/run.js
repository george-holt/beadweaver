#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:explainer`: the explainer film (docs/demos/explainer, bw-zdzd).
 *
 *   --record [--keep]        records every screen take into a new docs/demos/explainer/take-<n>/ -- terminals/,
 *                            sections23/ and sections457/ -- then assembles take-<n>/film.mp4 with the slides and the
 *                            narration (assemble.js, bw-zdzd.7). Takes are gitignored.
 *   --assemble <take-dir>    assembles film.mp4 again from a take already recorded, e.g. after re-voicing the narration
 *   --section 0              the cold open's eight real Claude Code sessions at work (terminals.js; it always records,
 *                            and minimizes every other window for the take). [--out <dir>] [--keep]
 *   --section 2,3            a real bead and the plan (sections23.js, bw-zdzd.4, bw-zdzd.9): one take, a finished
 *                            bead's panel lit part by part, then the planning chat printing as it is described, `yes`,
 *                            and the new epic's bar. [--out <dir>] [--record] [--keep], as every promo shot takes them.
 *   --section 4,5,7          Sling twice, the question in its terminal, the verify log and record, the decision screen
 *                            with its Bill, Merge, and section 7's hold on the Dispatch panel (sections457.js,
 *                            bw-zdzd.5). Same options. Both takes act on their narration's words (cues.js, bw-zdzd.9).
 *   (nothing)                a dry run: the film's plan from the script's windows and the voiced clips, written to a
 *                            scratch folder as film-plan.json, nothing recorded
 *
 * Sections 1 and 6 and the title cards are slides (slides.js). Recordings run one at a time on the primary screen, as
 * Dale's (scripts/demo/dale/run.js).
 */

const fs = require('node:fs');
const path = require('node:path');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer');

const TAKES = {
  0: (rest) => require('./terminals').runTerminals(rest),
  '2,3': (rest) => require('./sections23').runSections23(rest),
  '4,5,7': (rest) => require('./sections457').runSections457(rest),
};

/** `--section 2,3` -> `['2', '3']`; the section list and the arguments left for that take's runner. */
function parseSections(argv) {
  const i = argv.indexOf('--section');
  if (i < 0 || !argv[i + 1]) throw new Error(`usage: --section ${Object.keys(TAKES).join(' | --section ')} [--out <dir>] [--record] [--keep]`);
  const sections = argv[i + 1].split(',').map((s) => s.trim());
  if (!TAKES[sections.join(',')]) throw new Error(`--section takes ${Object.keys(TAKES).join(' or ')} (sections 2 and 3 are one take, as are 4, 5 and 7); got ${argv[i + 1]}`);
  return { sections, rest: [...argv.slice(0, i), ...argv.slice(i + 2)] };
}

/** The film's mode: one take (`--section`), record then assemble, assemble a recorded take, or a dry run. */
function parseArgs(argv) {
  if (argv.includes('--section')) return { mode: 'section', argv };
  const a = { mode: 'dry', keep: false, take: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--record') a.mode = 'record';
    else if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--assemble') {
      a.mode = 'assemble';
      a.take = argv[++i];
      if (!a.take) throw new Error('--assemble wants the take folder, e.g. docs/demos/explainer/take-1');
      a.take = path.resolve(a.take);
    } else throw new Error(`unexpected argument ${argv[i]}; usage: --record [--keep] | --assemble <take-dir> | --section <n>,<n> ...`);
  }
  return a;
}

/** The next unused take-<n> folder under `demoDir`, starting at take-1. */
function nextTake(demoDir = DEMO_DIR) {
  const nums = fs.existsSync(demoDir)
    ? fs.readdirSync(demoDir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^take-\d+$/.test(e.name)).map((e) => Number(e.name.slice(5)))
    : [];
  return path.join(demoDir, `take-${nums.length ? Math.max(...nums) + 1 : 1}`);
}

/** Every screen take, one at a time, into `take`. */
async function record(take, { keep }) {
  const flags = ['--record', ...(keep ? ['--keep'] : [])];
  await TAKES[0](['--out', path.join(take, 'terminals'), ...flags]);
  await TAKES['2,3'](['--out', path.join(take, 'sections23'), ...flags]);
  await TAKES['4,5,7'](['--out', path.join(take, 'sections457'), ...flags]);
}

/** The film's plan without any take: each take as long as the script's windows for its beats, no marks, no cursor. */
function dryPlan() {
  const assemble = require('./assemble');
  const { beats } = require('./align').voicedBeats();
  const { length } = assemble.scriptedMarks(beats);
  const { findTool, probeMedia } = require('../recorder');
  const long = probeMedia(findTool('ffprobe'), path.join(DEMO_DIR, 'footage', `${assemble.LONG_CONVERSATION}.mp4`));
  return assemble.planFilm({
    beats,
    takes: {
      [assemble.LONG_CONVERSATION]: { duration: long.duration || long.video.duration, cursor: false },
      sections23: { duration: length.sections23, cursor: true },
      sections457: { duration: length.sections457, cursor: true },
    },
    slides: assemble.readSlides(),
  });
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

async function main(argv) {
  const args = parseArgs(argv);
  if (args.mode === 'section') {
    const { sections, rest } = parseSections(args.argv);
    return TAKES[sections.join(',')](rest);
  }
  if (args.mode === 'dry') {
    const out = require('../promo/harness').scratchOutDir('explainer-film');
    const plan = dryPlan();
    fs.writeFileSync(path.join(out, 'film-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`explainer: dry run, ${plan.clips.length} beats and the title card, ${clock(plan.duration)}; wrote ${path.join(out, 'film-plan.json')} (--record to film it)`);
    return;
  }
  const take = args.mode === 'record' ? nextTake() : args.take;
  if (args.mode === 'record') {
    console.log(`explainer: recording into ${take}`);
    await record(take, args);
  }
  const { out, plan } = await require('./assemble').assemble(take);
  console.log(`explainer: wrote ${out} (${clock(plan.duration)})`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('explainer failed:', err);
    process.exit(1);
  });
}

module.exports = { main, parseSections, parseArgs, nextTake, dryPlan };
