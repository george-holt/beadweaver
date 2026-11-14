/*
 * The explainer film's Intent and State (draft 1.3 sections 3 and 4; bw-zdzd.4, restructured by bw-zdzd.9), one take
 * in Dale's workspace with its store emptied (scripts/demo/dale/seed.js clearBeads): the planning chat
 * (scripts/demo/dale/plan-chat.js) opening on the epic's Customer value, the rest of the plan with its [review]
 * criterion and its one question; then for State `yes` typed, the new epic's 7-state bar on the Dispatch panel, two
 * Ready and one Blocked, and the waiting piece's bead panel. The take keeps draft 1.2's name, sections23, and its
 * `--section 2,3`. [--out <dir>] [--record] [--keep], as every promo shot takes them; reached through run.js
 * (`npm run demo:explainer -- --section 2,3`).
 *
 * Runs through the promo rig (scripts/demo/promo/harness.js runPromoScenario, realtime-recorder.js under --record) and
 * src/test/demo/explainerSections23.demo.ts, which asserts what the screen shows and what bd reports, and logs every
 * click (clickLog.ts) so the film can draw the pointer. A dry run (no --record) drives the same scenario off screen and
 * writes clicks.json and sections23.json into <out>; --record also writes recording.mp4. Each beat is held for as long
 * as the film shows it (beatHolds), so the take lines up with the narration before any editing.
 *
 * The scripted Drafts page and Approve (the bead's first wording) went with bw-pyyk: the planning chat's yes is the
 * approval (the human's call, 2026-10-26).
 */
const fs = require('node:fs');
const path = require('node:path');

const { clearBeads, EPIC_ID, SESSION_CAP, DALE_STORE } = require('../dale/seed.js');
const { validateClicks } = require('../shared/cursor/clicks.js');

/** The capacity meters' set readings for the film (George, 2026-10-29): Window 34%, Week 48%. */
const DEMO_CAPACITY = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'footage', 'capacity.json');

const CHILDREN = [1, 2, 3].map((n) => `${EPIC_ID}.${n}`);
/** The bead whose criteria include the [review] line (dale/seed.js). */
const REVIEW_BEAD = `${EPIC_ID}.3`;
/**
 * The pointer entries explainerSections23.demo.ts logs, in order, all in State: `yes` typed into the planning chat,
 * Open Dispatch (typed into the palette, then its row picked), its Dispatch tab for the new epic's bar, and the bead
 * panel opening (bw-ccnp: every visible action has a target; the list is pointer-targets.js's).
 */
const SCRIPTED_CLICKS = 5;

/**
 * The phrases each beat acts on (bw-zdzd.9), in the order it acts: the take waits for each before its step, so the
 * screen moves with the narration's words (cues.js). Draft 1.3's words: Intent prints the plan as it is described;
 * State creates the pieces as the work is written down.
 */
const CUES = {
  plan: {
    plan: 'We describe', // the planning chat prints the epic and its Customer value
    design: "who it's for", // the design document it was planned from, beside it
  },
  read: {
    full: 'Then we break', // the design document closed, the plan full width
    pieces: 'smaller pieces', // the three pieces print, one after another
    question: 'require human review', // the [review] criterion, the blocks edge and the one question
  },
  state: {
    yes: 'Write the work down', // `yes`: the epic and its pieces created
    page: 'read the same page', // the Dispatch panel's bar, two Ready and one Blocked
    bead: 'structured work items', // the waiting piece's bead panel, its purpose
    criteria: 'People hate them', // its acceptance criteria
    dependsOn: "doesn't mind", // what it depends on
  },
};

/** The design document the planning chat plans from (dale/plan-chat.js PROMPT). */
const DESIGN_DOC = [
  '# Saying goodbye',
  '',
  'greet welcomes a visitor; nothing sees them off. Every goodbye is typed by hand.',
  '',
  '## Who it is for',
  '',
  'Whoever runs greet at the door: the same people, at the other end of the visit.',
  '',
  '## What done looks like',
  '',
  '- `farewell(name)` says "Goodbye, <name>!", as greet says hello',
  '- `python greet.py --bye Ada` uses it',
  '- the README shows both, for someone who has never run greet',
  '',
].join('\n');
/** As dale/sections.js: off screen at 1600x1000 the promo's zoom 2 hides the Dispatch panel's epic list; zoomed out it does not. */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };

/**
 * How long each beat is held, in seconds: as long as the film shows it, its voiced clip and tail less the recall before
 * it (assemble.js footageHolds, bw-zdzd.7) -- Intent's two (the plan's Customer value, the rest of the plan), then
 * State's (the yes, the bar and the bead panel).
 */
function beatHolds() {
  const { footageHolds } = require('./assemble');
  const { voicedBeats } = require('./align');
  return footageHolds(voicedBeats().beats).sections23;
}

/**
 * Each beat's word times into its footage (cues.js footageCues), from the voiced clips' faster-whisper timings cached
 * in narration/words.json (transcribed there first if a clip is new).
 */
function beatCues() {
  return require('./cues').takeCues('sections23');
}

/** Checks `<out>/clicks.json` is valid (clicks.js) and holds one entry per scripted click (`expected`); returns it. */
function checkClicks(out, expected = SCRIPTED_CLICKS) {
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(out, 'clicks.json'), 'utf8')));
  if (doc.clicks.length !== expected) {
    throw new Error(`clicks.json has ${doc.clicks.length} clicks, the scenario scripts ${expected}: ${doc.clicks.map((c) => c.label).join(', ')}`);
  }
  return doc;
}

/**
 * Dale's workspace with an empty store and the design document Intent plans from: the planning chat's `yes` creates
 * this film's epic and its children on camera.
 */
function seedSections23(demo) {
  clearBeads(demo);
  fs.mkdirSync(path.join(demo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(demo, 'docs', 'design.md'), DESIGN_DOC);
  return { epic: EPIC_ID, children: CHILDREN };
}

async function runSections23(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir } = require('../promo/harness');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('explainer-sections23');
  const stageDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bw-explainer-plan-'));
  try {
    await runPromoScenario({
      demoScript: 'explainerSections23.demo.js',
      seed: seedSections23,
      env: {
        BW_EXPLAINER_EPIC: EPIC_ID,
        // The capacity meters' readings, set for the film rather than the recorder's own plan (demoCapacity.ts).
        BW_DEMO_CAPACITY: DEMO_CAPACITY,
        BW_EXPLAINER_CHILDREN: JSON.stringify(CHILDREN),
        BW_EXPLAINER_REVIEW_BEAD: REVIEW_BEAD,
        BW_EXPLAINER_HOLDS: JSON.stringify(beatHolds()),
        BW_EXPLAINER_CUES: JSON.stringify(beatCues()),
        BW_EXPLAINER_CUE_PHRASES: JSON.stringify(CUES),
        // The planning chat runs in a terminal under this same node, printing the plan a stage at a time.
        BW_EXPLAINER_NODE: process.execPath,
        BW_EXPLAINER_PLAN_CHAT: path.join(__dirname, '..', 'dale', 'plan-chat.js'),
        BW_EXPLAINER_PLAN_STAGES: path.join(stageDir, 'stage'),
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
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
  const clicks = checkClicks(out);
  console.log(`sections 2,3: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

module.exports = { runSections23, beatHolds, beatCues, checkClicks, seedSections23, SCRIPTED_CLICKS, CUES, CHILDREN, REVIEW_BEAD };
