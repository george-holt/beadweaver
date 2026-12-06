#!/usr/bin/env node
'use strict';

/*
 * `npm run demo:dale -- --section <n>[,<n>]`: the Dale cut's takes, one runner per section (docs/demos/flagship-dale).
 *
 *   --section 1     the terminals and the toast (section1.js, bw-dbjw.4), its own arguments passed through
 *   --section 0,2   the cold open and "The plan" (bw-dbjw.5, rewritten by bw-vjtr): one take in the Dale workspace with
 *                   its store emptied (seed.js clearBeads), the sidebar held for section 0, then section 2 as the
 *                   script directs -- the planning chat (plan-chat.js) showing the epic's Customer value and each
 *                   child's criteria, the [review] one among them, `yes` typed, the beads created, the epic's state
 *                   bar. [--out <dir>] [--record] [--keep], as every promo shot takes them.
 *   --section 3     "The team" (bw-dbjw.6): the plan confirmed off camera, Sling twice (no terminal), Show Session
 *                   typed and not run, the farewell bead's live question answered in the Ask form, its verify failing
 *                   and its verify log opened from Needs you, then Merge… on the README bead, its decision screen's
 *                   three buttons, Merge, and `git log --oneline -1` on main; then section 4's hold on the Dispatch
 *                   panel. Same options; writes clicks.json, beats.json and section3.json, and asserts events.json
 *                   (section3.js checkSection3Events).
 *
 * The whole film (all three takes, then assemble.js) is run.js: `npm run demo:dale -- --record`.
 *
 * Sections 0 and 2 run through the promo rig (scripts/demo/promo/harness.js runPromoScenario, realtime-recorder.js
 * under --record) and src/test/demo/daleSections02.demo.ts, which asserts what the screen shows and logs every click
 * (clickLog.ts) so the film can draw the pointer. A dry run (no --record) drives the same scenario off screen and
 * writes clicks.json and sections02.json into <out>; --record also writes recording.mp4. Each beat is held for its
 * window in the script (beatHolds), so the take lines up with the narration before any editing.
 */

const fs = require('node:fs');
const path = require('node:path');

const { seedDale, clearBeads, EPIC_ID, SESSION_CAP, DALE_STORE } = require('./seed.js');
const { parseBeats } = require('../run-narrate');
const { validateClicks } = require('../shared/cursor/clicks.js');
const { tempWorkspace } = require('../../temp-workspace.js');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'flagship-dale', 'script.md');
const CHILDREN = [1, 2, 3].map((n) => `${EPIC_ID}.${n}`);
/** The bead whose criteria include the [review] line (seed.js): read in the plan at 1:38, merged in section 3. */
const REVIEW_BEAD = `${EPIC_ID}.3`;
/** The clicks daleSections02.demo.ts makes, in order: `yes` typed into the planning chat, Open Dispatch, its Dispatch tab. */
const SCRIPTED_CLICKS = 3;
/**
 * A dry run's window is parked off screen at 1600x1000 (screen-helper.js offscreenEnv); at the promo's zoom 2 the
 * Dispatch panel is then under 1100 CSS px and hides its epic list (webview/dispatch/dispatch.css), which the 4K take
 * shows. Zoomed out, the dry run lays the panel out as the take does.
 */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };

/**
 * How long each beat of sections 0 and 2 is held, in seconds, read from the script's own beat windows: section 0's
 * one beat, then section 2's three (the plan in chat, reading it, the yes and the bar).
 */
function beatHolds(markdown = fs.readFileSync(SCRIPT, 'utf8')) {
  const { beats } = parseBeats(markdown);
  const span = (b) => b.end - b.start;
  const cold = beats.filter((b) => b.slug === 'cold-open');
  const plan = beats.filter((b) => b.slug === 'the-plan');
  if (cold.length !== 1 || plan.length !== 3) {
    throw new Error(`expected 1 cold-open beat and 3 the-plan beats in ${SCRIPT}, got ${cold.length} and ${plan.length}`);
  }
  const [shown, read, confirm] = plan.map(span);
  return { coldOpen: span(cold[0]), plan: shown, read, confirm };
}

/**
 * Section 3's four beats, in seconds, from the script: the two Slings, the ask, the verify log, the decision screen;
 * then section 4's hold on the Dispatch panel, filmed at the end of the same take (bw-dbjw.8).
 */
function section3Holds(markdown = fs.readFileSync(SCRIPT, 'utf8')) {
  const { beats } = parseBeats(markdown);
  const team = beats.filter((b) => b.slug === 'the-team');
  const ending = beats.filter((b) => b.slug === 'ending');
  if (team.length !== 4 || ending.length !== 1) throw new Error(`expected 4 the-team beats and 1 ending beat in ${SCRIPT}, got ${team.length} and ${ending.length}`);
  const [sling, ask, verify, merge] = team.map((b) => b.end - b.start);
  return { sling, ask, verify, merge, ending: ending[0].end - ending[0].start };
}

/** `--section 0,2` -> `['0', '2']`; the section list and the arguments left for that section's runner. */
function parseSections(argv) {
  const i = argv.indexOf('--section');
  if (i < 0 || !argv[i + 1]) throw new Error('usage: --section 1 | --section 0,2 | --section 3 [--out <dir>] [--record] [--keep]');
  const sections = argv[i + 1].split(',').map((s) => s.trim());
  const key = sections.join(',');
  if (!['1', '0,2', '3'].includes(key)) throw new Error(`--section takes 1, 0,2 or 3 (sections 0 and 2 are one take); got ${argv[i + 1]}`);
  return { sections, rest: [...argv.slice(0, i), ...argv.slice(i + 2)] };
}

/** The Dale workspace with nothing in its store: the planning chat's `yes` creates the epic and its children on camera. */
function seedSections02(demo) {
  clearBeads(demo);
  return { epic: EPIC_ID, children: CHILDREN };
}

/** Checks `<out>/clicks.json` is valid (clicks.js) and holds one entry per scripted click (`expected`); returns it. */
function checkClicks(out, expected = SCRIPTED_CLICKS) {
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(out, 'clicks.json'), 'utf8')));
  if (doc.clicks.length !== expected) {
    throw new Error(`clicks.json has ${doc.clicks.length} clicks, the scenario scripts ${expected}: ${doc.clicks.map((c) => c.label).join(', ')}`);
  }
  return doc;
}

/** Section 3's beads: the farewell bead asks and fails verify; the [review] README bead is merged; .2 stays blocked on .1. */
const ASK_BEAD = CHILDREN[0];
const BLOCKED_BEAD = CHILDREN[1];
/**
 * The clicks daleSection3.demo.ts makes: Sling Next twice from the palette, the ask's row under Needs you, the
 * answer's option and Submit answer in the Ask form, the failed bead's row for View Verify Log, the README bead's row
 * for Merge…, Merge on its decision screen, and Open Dispatch for section 4's hold.
 */
const SECTION3_CLICKS = 9;

/**
 * The workspace as section 2 leaves it, the plan confirmed off camera: the epic and its three children, .1 and .3
 * Ready, .2 Blocked. Also a BEADWEAVER_HOME of its own, whose project file carries the gate check and the two-session
 * cap: the extension reads its gate commands from there (src/extension.ts verifyCommands), not from the profile's
 * verifyCommands, and the run must not write into the person's own ~/.beadweaver.
 */
function seedSection3(demo, { gateCommands }) {
  const seeded = seedDale(demo);
  const home = tempWorkspace('bw-dale-home-', { keep: 'section 3 BEADWEAVER_HOME' });
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  const settingsFile = require('../../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../../kit/hooks/lib/project-key.js').projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ gateCommands, sessionCap: SESSION_CAP }, null, 2));
  return { ...seeded, home };
}

async function runSection3(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir, sessionCommandSettings } = require('../promo/harness');
  const s3 = require('./section3');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('dale-section3');
  const holds = section3Holds();
  await runPromoScenario({
    demoScript: 'daleSection3.demo.js',
    seed: (demo) => seedSection3(demo, { gateCommands: [s3.checkCommand()] }),
    env: (seeded) => ({
      BEADWEAVER_HOME: seeded.home,
      BW_DALE_EPIC: EPIC_ID,
      BW_DALE_ASK_BEAD: ASK_BEAD,
      BW_DALE_MERGE_BEAD: REVIEW_BEAD,
      BW_DALE_BLOCKED_BEAD: BLOCKED_BEAD,
      BW_DALE_ANSWER: s3.ANSWER,
      BW_DALE_TOOL_USE_ID: s3.TOOL_USE_ID,
      BW_DALE_HOLDS: JSON.stringify(holds),
      // The README bead stays in flight through the Slings and the ask, so it reaches Ready to merge in the 2:45 beat.
      ...s3.sessionEnv({ askBead: ASK_BEAD, lingers: { [REVIEW_BEAD]: args.record ? holds.sling + holds.ask : 15 } }),
    }),
    settings: {
      'beadweaver.lite.maxSessions': SESSION_CAP,
      // fake-claude.js as the session command, given a launch's own shape (permission flags, session id, /bw-dispatch):
      // launched as a stand-in `claude` on PATH instead, its live ask found no listener on its pipe (dry run,
      // 2026-10-23: "Beadweaver is not reachable (ENOENT)"), while a session command's ask reaches the broker, as in
      // promo shot 4. Nothing here is resumed (verifyRetries 0), which a session command could not be.
      ...sessionCommandSettings(path.join(__dirname, '..', 'fake-claude.js'), ['--session-id', '{session}', '"/bw-dispatch {id}"']),
      // No automatic retry: the farewell bead, caught by the gate check (seedSection3's project file), waits under Needs
      // you, where View Verify Log is offered (the human's call, 2026-10-23).
      'beadweaver.lite.verifyRetries': 0,
      ...(args.record ? {} : DRY_RUN_ZOOM),
    },
    out,
    record: args.record,
    keep: args.keep,
    store: DALE_STORE,
    bdTiming: args.bdTiming,
  });
  const clicks = checkClicks(out, SECTION3_CLICKS);
  const failures = s3.checkSection3Events(JSON.parse(fs.readFileSync(path.join(out, 'events.json'), 'utf8')), { askBead: ASK_BEAD, mergeBead: REVIEW_BEAD });
  if (failures.length) throw new Error(`section 3 events.json: ${failures.join('; ')}`);
  console.log(`section 3: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; events.json checked; wrote ${out}`);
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
      // The planning chat runs in a terminal under this same node.
      BW_DALE_NODE: process.execPath,
      BW_DALE_PLAN_CHAT: path.join(__dirname, 'plan-chat.js'),
    },
    settings: {
      // The script's recording setup: two agents (seed.js SESSION_CAP). Nothing launches in these sections.
      'beadweaver.lite.maxSessions': SESSION_CAP,
      // The DOM renderer, so the scenario can read the planning chat off the screen (.xterm-rows), as terminal-chaos.js does.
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
  console.log(`sections 0,2: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

async function main(argv) {
  const { sections, rest } = parseSections(argv);
  if (sections.join(',') === '1') return require('./section1').main(argv);
  if (sections.join(',') === '3') return runSection3(rest);
  return runSections02(rest);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('dale sections failed:', err);
    process.exit(1);
  });
}

module.exports = { main, parseSections, beatHolds, section3Holds, checkClicks, seedSections02, seedSection3, SCRIPTED_CLICKS, SECTION3_CLICKS, CHILDREN, REVIEW_BEAD, ASK_BEAD };
