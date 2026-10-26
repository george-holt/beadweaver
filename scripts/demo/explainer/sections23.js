'use strict';

/*
 * The explainer film's sections 2 and 3 (bw-zdzd.4; docs/demos/explainer/script.md 1:50-2:25 and 2:25-3:25), one take
 * in Dale's workspace with its store emptied (scripts/demo/dale/seed.js clearBeads): the Beadweaver sidebar, then the
 * Dispatch panel's Dispatch tab with nothing planned yet, for section 2; then section 3 as the script directs -- the
 * planning chat (scripts/demo/dale/plan-chat.js) opening on the epic's Customer value, the rest of the plan with its
 * [review] criterion and its one question, `yes` typed, and the new epic's 7-state bar on the Dispatch panel, two Ready
 * and one Blocked. Unlike Dale's take there is no cold open and no early Sling. [--out <dir>] [--record] [--keep], as
 * every promo shot takes them; reached through run.js (`npm run demo:explainer -- --section 2,3`).
 *
 * Runs through the promo rig (scripts/demo/promo/harness.js runPromoScenario, realtime-recorder.js under --record) and
 * src/test/demo/explainerSections23.demo.ts, which asserts what the screen shows and what bd reports, and logs every
 * click (clickLog.ts) so the film can draw the pointer. A dry run (no --record) drives the same scenario off screen and
 * writes clicks.json and sections23.json into <out>; --record also writes recording.mp4. Each beat is held for its
 * window in the script (beatHolds), so the take lines up with the narration before any editing.
 *
 * The scripted Drafts page and Approve (the bead's first wording) went with bw-pyyk: the planning chat's yes is the
 * approval, as the script's section 3 now says (the human's call, 2026-10-26).
 */

const fs = require('node:fs');
const path = require('node:path');

const { clearBeads, EPIC_ID, SESSION_CAP, DALE_STORE } = require('../dale/seed.js');
const { parseBeats } = require('../run-narrate');
const { validateClicks } = require('../shared/cursor/clicks.js');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md');
const CHILDREN = [1, 2, 3].map((n) => `${EPIC_ID}.${n}`);
/** The bead whose criteria include the [review] line (dale/seed.js). */
const REVIEW_BEAD = `${EPIC_ID}.3`;
/**
 * The clicks explainerSections23.demo.ts makes, in order: Open Dispatch and its Dispatch tab (section 2), `yes` typed
 * into the planning chat and Open Dispatch again for the new epic's bar (section 3).
 */
const SCRIPTED_CLICKS = 4;
/** As dale/sections.js: off screen at 1600x1000 the promo's zoom 2 hides the Dispatch panel's epic list; zoomed out it does not. */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };

/**
 * How long each beat is held, in seconds, read from the script's own beat windows: section 2's one beat (the idea),
 * then section 3's three (the plan's Customer value, the rest of the plan, the yes and the bar).
 */
function beatHolds(markdown = fs.readFileSync(SCRIPT, 'utf8')) {
  const { beats } = parseBeats(markdown);
  const span = (b) => b.end - b.start;
  const idea = beats.filter((b) => b.slug === 'the-idea-work-items');
  const plan = beats.filter((b) => b.slug === 'fix-one-decide-before');
  if (idea.length !== 1 || plan.length !== 3) {
    throw new Error(`expected 1 the-idea-work-items beat and 3 fix-one-decide-before beats in ${SCRIPT}, got ${idea.length} and ${plan.length}`);
  }
  const [shown, read, confirm] = plan.map(span);
  return { idea: span(idea[0]), plan: shown, read, confirm };
}

/** Checks `<out>/clicks.json` is valid (clicks.js) and holds one entry per scripted click (`expected`); returns it. */
function checkClicks(out, expected = SCRIPTED_CLICKS) {
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(out, 'clicks.json'), 'utf8')));
  if (doc.clicks.length !== expected) {
    throw new Error(`clicks.json has ${doc.clicks.length} clicks, the scenario scripts ${expected}: ${doc.clicks.map((c) => c.label).join(', ')}`);
  }
  return doc;
}

/** Dale's workspace with nothing in its store: the planning chat's `yes` creates the epic and its children on camera. */
function seedSections23(demo) {
  clearBeads(demo);
  return { epic: EPIC_ID, children: CHILDREN };
}

async function runSections23(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir } = require('../promo/harness');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('explainer-sections23');
  await runPromoScenario({
    demoScript: 'explainerSections23.demo.js',
    seed: seedSections23,
    env: {
      BW_EXPLAINER_EPIC: EPIC_ID,
      BW_EXPLAINER_CHILDREN: JSON.stringify(CHILDREN),
      BW_EXPLAINER_REVIEW_BEAD: REVIEW_BEAD,
      BW_EXPLAINER_HOLDS: JSON.stringify(beatHolds()),
      // The planning chat runs in a terminal under this same node.
      BW_EXPLAINER_NODE: process.execPath,
      BW_EXPLAINER_PLAN_CHAT: path.join(__dirname, '..', 'dale', 'plan-chat.js'),
    },
    settings: {
      // The recording setup the explainer shares with Dale: two agents (dale/seed.js SESSION_CAP). Nothing launches here.
      'beadweaver.lite.maxSessions': SESSION_CAP,
      // The DOM renderer, so the scenario can read the planning chat off the screen (.xterm-rows).
      'terminal.integrated.gpuAcceleration': 'off',
      ...(args.record ? {} : DRY_RUN_ZOOM),
    },
    out,
    record: args.record,
    keep: args.keep,
    store: DALE_STORE,
    bdTiming: args.bdTiming,
  });
  const clicks = checkClicks(out);
  console.log(`sections 2,3: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

module.exports = { runSections23, beatHolds, checkClicks, seedSections23, SCRIPTED_CLICKS, CHILDREN, REVIEW_BEAD };
