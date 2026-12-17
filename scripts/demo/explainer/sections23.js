/*
 * The explainer film's Intent and State (script.md section 3, "Intent and State: spec-driven development"; bw-zdzd.4,
 * restructured by bw-zdzd.9, replaced by the one spec-driven sequence in bw-yhez), one take in Dale's workspace with its
 * store emptied (spec.js clearBeads), each step on the narration's words:
 *
 *   request    a scripted Claude Code-style session (spec-chat.js, in the style of scripts/demo/dale/plan-chat.js): the
 *              user's request typed and sent
 *   questions  its two clarifying questions, each answered with one click (the request and the questions share a beat)
 *   spec       the agent writes docs/spec.md; the user opens it from Quick Open into VS Code's Markdown Editor, a tab in the Claude
 *              window's own group (one window at a time, bw-cajp), "Spec-driven development" as a lower third
 *   review     the runner types the user's README line into the spec, in place in the Markdown Editor, and saves
 *   plan       `/plan-epic from docs/spec.md`: the plan prints, piece 8 (the line just added) highlighted; then `yes` typed
 *              and the epic and its eight pieces created
 *   state      the README piece's bead panel, filled in: description, four criteria, design, notes, what it waits on
 *   graph      the Dispatch panel's Dependencies tab, drawn before the beat opens (an unshown graph-open mark), held
 *              whole with no card lit
 *
 * The take keeps draft 1.2's name, sections23, and its `--section 2,3`. [--out <dir>] [--record] [--keep], as every promo
 * shot takes them; reached through run.js (`npm run demo:explainer -- --section 2,3`). Sling epic is the next take's
 * (sections457), where the agents then run.
 *
 * Runs through the promo rig (scripts/demo/promo/harness.js runPromoScenario, realtime-recorder.js under --record) and
 * src/test/demo/explainerSections23.demo.ts, which asserts what the screen shows and what bd reports, and logs every
 * click (clickLog.ts) so the film can draw the pointer. A dry run (no --record) drives the same scenario off screen and
 * writes clicks.json and sections23.json into <out>; --record also writes recording.mp4. Each beat is held for as long
 * as the film shows it (beatHolds), so the take lines up with the narration before any editing.
 */
const fs = require('node:fs');
const path = require('node:path');

const { DALE_STORE } = require('../dale/seed.js');
const { SESSION_CAP } = require('./seed.js');
const spec = require('./spec.js');
const { validateClicks } = require('../shared/cursor/clicks.js');
const { FRAME_SETTINGS, WINDOW_SHAPE } = require('./frame.js');

const { EPIC_ID } = spec;

/** The capacity meters' set readings for the film (George, 2026-10-29): Window 34%, Week 48%. */
const DEMO_CAPACITY = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'footage', 'capacity.json');

const CHILDREN = spec.CHILDREN.map((c) => c.id);
/** The piece the take opens: the README one, carrying the user's line, the end of the chain (spec.js). */
const README_BEAD = `${EPIC_ID}.8`;
/**
 * The pointer entries explainerSections23.demo.ts logs, in order (bw-ccnp: every visible action has a target; the list is
 * pointer-targets.js's): the request typed (1); the four answers clicked (4); the spec opened from Quick Open into the Markdown
 * Editor, typed and picked (2); the user's line typed and saved (2); back to the Claude window (1); `/plan-epic` and `yes` typed
 * (2); the README piece's bead panel opened as a user opens it (bw-baqd): Open Dispatch (typed into the palette, then its row
 * picked: 2; the panel reopens on the Dependencies graph it was left on, so no tab press), a right-click on the piece's card and
 * Open Bead picked from its menu (2); the bead form closed (1) and a card pressed on each of three phrases (3), which takes the
 * viewer to the graph with no panel re-opened (bw-cajp). 20 in all.
 */
const SCRIPTED_CLICKS = 20;

/**
 * The phrases each beat acts on (bw-zdzd.9), in the order it acts: the take waits for each before its step, so the screen
 * moves with the narration's words (cues.js). Script.md section 3's words.
 */
const CUES = {
  request: {
    type: 'Your ideas come first', // the request typed and sent
  },
  // The questions share the request's beat: their footage, and these cues, start half way through it.
  questions: {
    askPlatform: 'help find gaps', // the first question
    platform: 'when you start with a clear goal', // Command line clicked
    askFeatures: 'A little time spent here', // the second question
    greet: 'saves a lot', // Greet by name ticked
    language: 'of time', // Choose a language ticked
    bye: 'on rewrites later', // Say goodbye ticked
  },
  spec: {
    write: 'This is spec-driven development', // the agent writes docs/spec.md; it opens with its preview
    lower: 'spec-driven development', // the lower third
  },
  review: {
    type: 'And you review it', // the user's line typed into the spec
    save: 'so you can just edit it', // saved: the preview updates
  },
  plan: {
    plan: 'turns the spec into a plan', // /plan-epic typed, and held at the prompt
    print: 'an epic, broken into eight pieces', // the plan prints (bw-zpxm: the command is held until here)
    line: 'the line you just added', // the README piece highlighted
    yes: 'until you say yes', // `yes` typed, once the question has been in frame for a moment (bw-zpxm)
  },
  state: {
    bead: 'This is State', // the README piece's bead panel: its criteria
    dependsOn: 'only what it needs to know', // what it waits on
  },
  graph: {
    page: 'The plan also defines', // the Dispatch panel's Dependencies tab, drawn
    ready: 'can start right away', // its three Ready pieces (no card lit: the graph is held whole)
    blocked: 'wait on a dependency', // its five Blocked pieces
    track: 'Agents are great at tracking details', // the paperwork a human would do by hand: a card pressed, the dependencies redrawn around it
  },
};

/** How long the lower third stays on screen, in seconds (script.md: "for four seconds"). */
const LOWER_THIRD_SECONDS = 4;
/** The lower third's words (script.md section 3). */
const LOWER_THIRD_TEXT = 'Spec-driven development';

/** As dale/sections.js: off screen at 1600x1000 the promo's zoom 2 hides the Dispatch panel's epic list; zoomed out it does not. */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };

/**
 * How long each beat is held, in seconds: as long as the film shows it, its voiced clip and tail (assemble.js
 * footageHolds, bw-zdzd.7) -- request, questions, spec, review, plan, state, graph.
 */
function beatHolds({ estimate = false } = {}) {
  const { footageHolds } = require('./assemble');
  const { voicedBeats, scriptBeats } = require('./align');
  return footageHolds(estimate ? scriptBeats().beats : voicedBeats(undefined, { trimmed: true }).beats).sections23;
}

/**
 * Each beat's word times into its footage (cues.js footageCues), from the voiced clips' faster-whisper timings cached
 * in narration/words.json (transcribed there first if a clip is new).
 */
function beatCues(options) {
  return require('./cues').takeCues('sections23', options);
}

/** Checks `<out>/clicks.json` is valid (clicks.js) and holds one entry per scripted click (`expected`); returns it. */
function checkClicks(out, expected = SCRIPTED_CLICKS) {
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(out, 'clicks.json'), 'utf8')));
  require('./pointer-targets').assertNoSidebarClicks(doc.clicks);
  // The Dispatch panel reopens on the tab it was left on, or on Now: then the take presses the Dependencies tab, one more logged click.
  const tabPress = doc.clicks.length === expected + 1 && doc.clicks.some((c) => /Dependencies tab$/.test(String(c.label)));
  if (doc.clicks.length !== expected && !tabPress) {
    throw new Error(`clicks.json has ${doc.clicks.length} clicks, the scenario scripts ${expected}: ${doc.clicks.map((c) => c.label).join(', ')}`);
  }
  return doc;
}

/**
 * Checks `<out>/sections23.json` recorded the README piece as the bright rows, both on "including the line you just added"
 * and after "yes" scrolled the terminal (bw-gpsr): its heading and its [review] criterion. Returns the evidence.
 */
function checkSpotlight(out) {
  const evidence = JSON.parse(fs.readFileSync(path.join(out, 'sections23.json'), 'utf8'));
  for (const key of ['readmeBright', 'readmeBrightAfterYes']) {
    const rows = evidence[key];
    if (!Array.isArray(rows)) throw new Error(`sections23.json has no ${key}`);
    for (const need of ['README shows every command', '[review]']) {
      if (!rows.some((t) => String(t).includes(need))) throw new Error(`sections23.json ${key} has no bright row with "${need}": ${JSON.stringify(rows)}`);
    }
  }
  return evidence;
}

/**
 * Dale's workspace (its basic repo) with an empty store and no docs/spec.md: the scripted session writes the spec on
 * camera, and its `yes` creates this film's epic and its pieces.
 */
function seedSections23(demo) {
  spec.clearBeads(demo);
  fs.rmSync(path.join(demo, 'docs', 'spec.md'), { force: true });
  return { epic: EPIC_ID, children: CHILDREN };
}

/** The take's VS Code settings: `record` false is a dry run, zoomed out. */
function takeSettings({ record }) {
  return {
    // The recording setup the explainer shares with Dale: two agents (dale/seed.js SESSION_CAP). Nothing launches here.
    'beadweaver.lite.maxSessions': SESSION_CAP,
    // The DOM renderer, so the scenario can read the session off the screen (.xterm-rows).
    'terminal.integrated.gpuAcceleration': 'off',
    // The spec drawn large enough to read at film size, in the editor and its preview (George, 2026-11-20: the session's
    // text was the right size, the spec's too small). The terminal keeps its own size.
    'editor.fontSize': 22,
    'markdown.preview.fontSize': 22,
    // The spec opens in VS Code's Markdown Editor (the rendered page, edited in place), not as text with a preview beside it
    // (bw-cajp): "Set default for .md", which Quick Open then honours.
    'workbench.editorAssociations': { '*.md': 'vscode.markdown.editor' },
    // No activity bar beside the closed sidebar (frame.js, bw-vjme).
    ...FRAME_SETTINGS,
    ...(record ? {} : DRY_RUN_ZOOM),
  };
}

async function runSections23(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir } = require('../promo/harness');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('explainer-sections23');
  const stageDir = require('../../temp-workspace').tempWorkspace('bw-explainer-plan-');
  try {
    await runPromoScenario({
      demoScript: 'explainerSections23.demo.js',
      seed: seedSections23,
      env: {
        // A home of its own, as sections457.js has: the machine's ~/.beadweaver says which Beadweaver is installed, and its
        // notice that main has moved on stopped the take before it started (bw-djga).
        BEADWEAVER_HOME: path.join(stageDir, 'home'),
        BW_EXPLAINER_EPIC: EPIC_ID,
        // The capacity meters' readings, set for the film rather than the recorder's own plan (demoCapacity.ts).
        BW_DEMO_CAPACITY: DEMO_CAPACITY,
        BW_EXPLAINER_CHILDREN: JSON.stringify(CHILDREN),
        BW_EXPLAINER_README_BEAD: README_BEAD,
        BW_EXPLAINER_HOLDS: JSON.stringify(beatHolds()),
        BW_EXPLAINER_CUES: JSON.stringify(beatCues()),
        BW_EXPLAINER_CUE_PHRASES: JSON.stringify(CUES),
        // The scripted session runs in a terminal under this same node, playing the stage the take names.
        BW_EXPLAINER_NODE: process.execPath,
        BW_EXPLAINER_SPEC_CHAT: path.join(__dirname, 'spec-chat.js'),
        BW_EXPLAINER_STAGE_FILE: path.join(stageDir, 'stage'),
      },
      settings: takeSettings(args),
      shape: WINDOW_SHAPE,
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
  checkSpotlight(out);
  console.log(`sections 2,3: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

module.exports = {
  runSections23, beatHolds, beatCues, checkClicks, checkSpotlight, seedSections23, takeSettings, SCRIPTED_CLICKS, CUES, CHILDREN, README_BEAD,
  LOWER_THIRD_SECONDS, LOWER_THIRD_TEXT,
};
