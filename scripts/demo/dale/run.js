#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:dale`: the Dale cut (docs/demos/flagship-dale, bw-dbjw).
 *
 *   --record [--keep]        records every take into a new docs/demos/flagship-dale/take-<n>/ -- section1/ (the
 *                            terminal-chaos take), sections02/ (sections 0 and 2), section3/ (section 3 and section 4's
 *                            hold) -- then assembles take-<n>/film.mp4 from them (assemble.js). Takes are gitignored.
 *   --assemble <take-dir>    assembles film.mp4 again from a take already recorded, e.g. after re-voicing the narration
 *   --section <n>[,<n>] ...  one section's take only (sections.js)
 *   (nothing)                a dry run: the film's plan from the script's windows and the voiced clips, written to a
 *                            scratch folder as film-plan.json, nothing recorded
 *
 * Recordings run one at a time on the primary (4K) screen (scripts/demo/promo/harness.js promoScreenChoice).
 */

const fs = require('node:fs');
const path = require('node:path');
const sections = require('./sections');
const assemble = require('./assemble');

const DEMO_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'flagship-dale');

function parseArgs(argv) {
  if (argv.includes('--section')) return { mode: 'section', argv };
  const a = { mode: 'dry', keep: false, take: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--record') a.mode = 'record';
    else if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--assemble') {
      a.mode = 'assemble';
      a.take = argv[++i];
      if (!a.take) throw new Error('--assemble wants the take folder, e.g. docs/demos/flagship-dale/take-1');
      a.take = path.resolve(a.take);
    } else throw new Error(`unexpected argument ${argv[i]}; usage: --record [--keep] | --assemble <take-dir> | --section <n> ...`);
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

/** Every take, one at a time, into `take`: section 1, sections 0 and 2, section 3 (with section 4's hold). */
async function record(take, { keep }) {
  const flags = ['--record', ...(keep ? ['--keep'] : [])];
  await sections.main(['--section', '1', '--out', path.join(take, 'section1'), ...flags]);
  await sections.main(['--section', '0,2', '--out', path.join(take, 'sections02'), ...flags]);
  await sections.main(['--section', '3', '--out', path.join(take, 'section3'), ...flags]);
}

/** The film's plan without any take: each take as long as the script's windows for its beats, no marks, no cursor. */
function dryPlan() {
  const beats = assemble.narratedBeats();
  const length = {};
  beats.forEach((b, i) => {
    const [take] = assemble.BEAT_SOURCES[i];
    length[take] = (length[take] ?? 0) + (b.end - b.start);
  });
  return assemble.planFilm({
    beats,
    takes: {
      sections02: { duration: length.sections02, cursor: true },
      section1: { duration: length.section1, cursor: false, recompose: true },
      section3: { duration: length.section3, cursor: true },
    },
  });
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.mode === 'section') return sections.main(args.argv);
  if (args.mode === 'dry') {
    const out = require('../promo/harness').scratchOutDir('dale-film');
    const plan = dryPlan();
    fs.writeFileSync(path.join(out, 'film-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`dale: dry run, ${plan.segments.length} beats and the title card, ${plan.duration.toFixed(1)}s; wrote ${path.join(out, 'film-plan.json')} (--record to film it)`);
    return;
  }
  const take = args.mode === 'record' ? nextTake() : args.take;
  if (args.mode === 'record') {
    console.log(`dale: recording into ${take}`);
    await record(take, args);
  }
  const { out, plan } = await assemble.assemble(take);
  console.log(`dale: wrote ${out} (${Math.floor(plan.duration / 60)}:${String(Math.round(plan.duration % 60)).padStart(2, '0')})`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('dale failed:', err);
    process.exit(1);
  });
}

module.exports = { main, parseArgs, nextTake, dryPlan };
