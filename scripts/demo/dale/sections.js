#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:dale -- --section <n>[,<n>]`: the Dale cut's takes, one runner per section (docs/demos/flagship-dale).
 *
 *   --section 1     the terminals and the toast (section1.js, bw-dbjw.4), its own arguments passed through
 *   --section 0,2   the cold open and "The drafts" (bw-dbjw.5): one take in the seeded Dale workspace (seed.js), the
 *                   sidebar held for section 0, then section 2 as the script directs -- the epic's Customer value, the
 *                   early Sling and its warning, the Drafts page, a draft's [review] criterion, Approve on each row,
 *                   the epic's state bar. [--out <dir>] [--record] [--keep], as every promo shot takes them.
 *
 * Sections 0 and 2 run through the promo rig (scripts/demo/promo/harness.js runPromoScenario, realtime-recorder.js
 * under --record) and src/test/demo/daleSections02.demo.ts, which asserts what the screen shows and logs every click
 * (clickLog.ts) so the film can draw the pointer. A dry run (no --record) drives the same scenario off screen and
 * writes clicks.json and sections02.json into <out>; --record also writes recording.mp4. Each beat is held for its
 * window in the script (beatHolds), so the take lines up with the narration before any editing.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { seedDale, EPIC_ID, SESSION_CAP } = require('./seed.js');
const { BD } = require('../../seed-bw-demo.js');
const { parseBeats } = require('../run-narrate');
const { validateClicks } = require('../shared/cursor/clicks.js');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'flagship-dale', 'script.md');
const CHILDREN = [1, 2, 3].map((n) => `${EPIC_ID}.${n}`);
/** The draft opened on screen at 1:38: the one whose criteria include the [review] line (seed.js). */
const REVIEW_BEAD = `${EPIC_ID}.3`;
/**
 * The clicks daleSections02.demo.ts makes, in order: Open Dispatch, the panel's Dispatch tab, the epic's row, Sling
 * Next from the palette, Open Drafts, the [review] draft's row, Approve on each row, Open Dispatch again for the bar.
 */
const SCRIPTED_CLICKS = 7 + CHILDREN.length;
/**
 * A dry run's window is parked off screen at 1600x1000 (screen-helper.js offscreenEnv); at the promo's zoom 2 the
 * Dispatch panel is then under 1100 CSS px and hides its epic list (webview/dispatch/dispatch.css), which the 4K take
 * shows. Zoomed out, the dry run lays the panel out as the take does.
 */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };

/**
 * How long each beat of sections 0 and 2 is held, in seconds, read from the script's own beat windows: section 0's
 * one beat, then section 2's four (the epic, the early Sling, the drafts, the approvals).
 */
function beatHolds(markdown = fs.readFileSync(SCRIPT, 'utf8')) {
  const { beats } = parseBeats(markdown);
  const span = (b) => b.end - b.start;
  const cold = beats.filter((b) => b.slug === 'cold-open');
  const drafts = beats.filter((b) => b.slug === 'the-drafts');
  if (cold.length !== 1 || drafts.length !== 4) {
    throw new Error(`expected 1 cold-open beat and 4 the-drafts beats in ${SCRIPT}, got ${cold.length} and ${drafts.length}`);
  }
  const [epic, sling, open, approve] = drafts.map(span);
  return { coldOpen: span(cold[0]), epic, sling, drafts: open, approve };
}

/** `--section 0,2` -> `['0', '2']`; the section list and the arguments left for that section's runner. */
function parseSections(argv) {
  const i = argv.indexOf('--section');
  if (i < 0 || !argv[i + 1]) throw new Error('usage: --section 1 | --section 0,2 [--out <dir>] [--record] [--keep]');
  const sections = argv[i + 1].split(',').map((s) => s.trim());
  const key = sections.join(',');
  if (key !== '1' && key !== '0,2') throw new Error(`--section takes 1 or 0,2 (sections 0 and 2 are one take); got ${argv[i + 1]}`);
  return { sections, rest: [...argv.slice(0, i), ...argv.slice(i + 2)] };
}

/** The Dale workspace, with the epic approved off camera so the Drafts page lists only its three children (the human's call). */
function seedSections02(demo) {
  const seeded = seedDale(demo);
  execFileSync(BD, ['label', 'remove', EPIC_ID, 'draft'], { cwd: demo, stdio: ['ignore', 'pipe', 'pipe'] });
  return seeded;
}

/** Checks `<out>/clicks.json` is valid (clicks.js) and holds one entry per scripted click; returns it. */
function checkClicks(out) {
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(out, 'clicks.json'), 'utf8')));
  if (doc.clicks.length !== SCRIPTED_CLICKS) {
    throw new Error(`clicks.json has ${doc.clicks.length} clicks, the scenario scripts ${SCRIPTED_CLICKS}: ${doc.clicks.map((c) => c.label).join(', ')}`);
  }
  return doc;
}

async function runSections02(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir } = require('../promo/harness');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('dale-sections02');
  await runPromoScenario({
    demoScript: 'daleSections02.demo.js',
    seed: seedSections02,
    env: {
      BW_DALE_EPIC: EPIC_ID,
      BW_DALE_CHILDREN: JSON.stringify(CHILDREN),
      BW_DALE_REVIEW_BEAD: REVIEW_BEAD,
      BW_DALE_HOLDS: JSON.stringify(beatHolds()),
    },
    // The script's recording setup: two agents (seed.js SESSION_CAP). Nothing launches in these sections.
    settings: { 'beadweaver.lite.maxSessions': SESSION_CAP, ...(args.record ? {} : DRY_RUN_ZOOM) },
    out,
    record: args.record,
    keep: args.keep,
  });
  const clicks = checkClicks(out);
  console.log(`sections 0,2: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

async function main(argv) {
  const { sections, rest } = parseSections(argv);
  if (sections.join(',') === '1') return require('./section1').main(argv);
  return runSections02(rest);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('dale sections failed:', err);
    process.exit(1);
  });
}

module.exports = { main, parseSections, beatHolds, checkClicks, seedSections02, SCRIPTED_CLICKS, CHILDREN, REVIEW_BEAD };
