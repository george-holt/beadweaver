'use strict';

/*
 * The explainer film's sections 4, 5 and 7 (bw-zdzd.5; docs/demos/explainer/script.md 3:25-4:30, 4:30-5:25 and
 * 6:15), one take in the explainer workspace (seed.js seedExplainer: Dale's epic and three children, .1 and .3 Ready,
 * .2 waiting on .1, and seeded cost data on .3 for its Bill):
 *
 *   3:25  Sling twice from the palette: no terminal opens, two beads Working.
 *   3:45  held on the Dispatch panel under the PILOT slide.
 *   4:05  the farewell bead under Active Beads > Waiting on you as a Question; Talk brings its session forward and the
 *         answer is typed there; it carries on. (Since bw-eptd.7 a Lite session asks in its own terminal: the script's
 *         Ask form and Answer group are Gas City only, the human's call to film today's path, 2026-10-27.)
 *   4:30  the README bead goes to Verifying, then Ready to merge; its verify log opened.
 *   4:50  Merge... opens its decision screen (Customer value, Checks 5 of 5, the Bill, the [review] criterion, the three
 *         buttons); Merge; "queued for merge"; it lands under Active Beads > Done.
 *   5:46  the Dispatch panel after the merge, under the guardrail paragraph (the refused push was dropped, 2026-10-28).
 *   6:50  the loop's real instance: this film's own bead (LOOP_BEAD) opened, the two criteria from George's review typed
 *         into it and saved, then the Dispatch panel with the film epic's bar.
 *   7:21  the close on the Dispatch panel: one Done, one Working, one waiting on it.
 *
 * Unlike Dale's section 3 no bead fails the gate and there is no Show Session gag. As built today (the human's call,
 * 2026-10-27): View Verify Log is offered only on a failed bead, so the take opens the passing bead's recorded log
 * through the same command, a stand-in for a row pick (bw-ruag offers it on Ready to merge); the state bar has no Done
 * segment, so a merged bead is shown under Active Beads > Done; and .2 waits on .1, so section 7 shows it Blocked, not
 * Ready. [--out <dir>] [--record] [--keep], as every promo shot takes them; reached through run.js
 * (`npm run demo:explainer -- --section 4,5,7`).
 */

const fs = require('node:fs');
const path = require('node:path');

const { seedExplainer, EPIC_ID, MERGE_BEAD, SESSION_CAP } = require('./seed.js');
const { DALE_STORE } = require('../dale/seed.js');
const s3 = require('../dale/section3.js');
const { validateClicks } = require('../shared/cursor/clicks.js');
const { tempWorkspace } = require('../../temp-workspace.js');

/** The farewell bead asks and stays Working to the end; .2 waits on it; the [review] README bead is merged. */
const ASK_BEAD = `${EPIC_ID}.1`;
const BLOCKED_BEAD = `${EPIC_ID}.2`;
/**
 * The clicks explainerSections457.demo.ts makes: Sling Next twice, Talk on the asking bead's row, the answer typed into
 * its terminal, the README bead's row for its verify log, its row for Merge..., Merge, Open Dispatch for the guardrail
 * beat, then the loop shot's criteria field, its Save, and Open Dispatch for the film epic's bar.
 */
const SCRIPTED_CLICKS = 11;
/**
 * The loop shot's bead (script.md section 6, 6:50): this film's own assembly bead, mirrored into the demo store with the
 * criteria it was planned with, then the two George's review of a cut added (2026-10-27), typed in and saved on camera.
 * George's choice over the script's bw-zdzd.6 timing report, which was planned from the start (2026-10-28).
 */
const LOOP_BEAD = {
  epic: { id: 'demo-explainer', title: 'Explainer film: the need, what Beads is, and how Beadweaver works', description: 'Customer value: engineers and PMs who want to delegate more to AI, including technical PMs who are not developers, can say back the problem, the method and their own role.' },
  id: 'demo-explainer.7',
  title: 'Explainer film: the assembled film -- slides, takes, narration, captions and cursor',
  before: '1. The film plays sections 0-7 in order, each narration clip at its beat and each slide where the script directs\n2. [review] A viewer can say back the problem, the method and their own role',
  added: ['3. captions burned in only, no soft subtitles beside the film', '4. no slide text where the captions go'],
};

/** The loop shot's epic and bead as `bd import` rows: the bead in progress, its criteria as planned. */
function loopRows() {
  const { epic, id, title, before } = LOOP_BEAD;
  return [
    { id: epic.id, title: epic.title, description: epic.description, issue_type: 'epic', priority: 2, status: 'open', dependencies: [] },
    { id, title, acceptance_criteria: before, issue_type: 'task', priority: 2, status: 'in_progress', dependencies: [{ issue_id: id, depends_on_id: epic.id, type: 'parent-child' }] },
  ];
}
/** As sections23.js: off screen at 1600x1000 the promo's zoom 2 hides the Dispatch panel's epic list; zoomed out it does not. */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };
/** Long enough that the asking bead is still Working when the take ends; its hidden terminal closes with the window. */
const STAYS_WORKING = 3600;

/**
 * How long each beat is held, in seconds: as long as the film shows it, its voiced clip and tail less any recall before
 * it (assemble.js footageHolds, bw-zdzd.7) -- Sling, PILOT, the ask, the verify log, the decision, the guardrail beat on
 * the Dispatch panel, the loop shot, and section 7's close.
 */
function beatHolds() {
  const { footageHolds } = require('./assemble');
  const { voicedBeats } = require('./align');
  return footageHolds(voicedBeats().beats).sections457;
}

/**
 * The env the stand-in `claude` (fake-claude.js) reads: the farewell bead asks Dale's question in its own terminal
 * once the Slings are on screen (BW_FAKE_TERMINAL_ASK, as a Lite session asks since bw-eptd.7) and then stays Working;
 * the README bead hands off as the question goes up: its verify (about 25 s in the 2026-10-27 take) runs under the ask,
 * so it is Ready to merge as the 4:30 beat starts.
 */
function sessionEnv({ record, holds }) {
  const askAfter = record ? holds.sling + holds.pilot : 20;
  const mergeLingers = record ? holds.sling + holds.pilot : 30;
  return {
    BW_FAKE_TERMINAL_ASK: ASK_BEAD,
    BW_FAKE_TERMINAL_ASK_INPUT: JSON.stringify(s3.question(ASK_BEAD)),
    BW_FAKE_TERMINAL_ASK_AFTER: String(askAfter),
    BW_FAKE_LINGERS: `${ASK_BEAD}:${STAYS_WORKING},${MERGE_BEAD}:${mergeLingers}`,
    // The merged bead's session idles at its prompt after its handoff, as a real one does, so Merge closes its terminal
    // and the queue can remove its worktree (an exited stand-in left a shell holding it, 2026-10-27).
    BW_FAKE_STAYS: MERGE_BEAD,
  };
}

/** The number typed into the farewell bead's terminal: s3.ANSWER's place among the question's options. */
function answerKey() {
  return String(s3.question(ASK_BEAD).questions[0].options.findIndex((o) => o.label === s3.ANSWER) + 1);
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
 * The explainer workspace as section 3 leaves it, plus a BEADWEAVER_HOME of its own whose project file carries the gate
 * check and the two-session cap (as dale/sections.js seedSection3: the extension reads gate commands from there).
 */
function seedSections457(demo) {
  const seeded = seedExplainer(demo);
  const home = tempWorkspace('bw-explainer-home-', { keep: 'sections 4,5,7 BEADWEAVER_HOME' });
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', `${path.basename(demo)}.json`), JSON.stringify({ gateCommands: [s3.checkCommand()], sessionCap: SESSION_CAP }, null, 2));
  // The Claude Code config dir the cockpit reads session files from and the asking session writes its own into: never
  // the person's ~/.claude.
  const claudeConfig = tempWorkspace('bw-explainer-claude-', { keep: 'sections 4,5,7 CLAUDE_CONFIG_DIR' });
  // Imported by the scenario only at the loop shot, so the film's bead is never in play for Sling or Active Beads before.
  const loopFile = path.join(home, 'loop-bead.jsonl');
  fs.writeFileSync(loopFile, loopRows().map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { ...seeded, home, claudeConfig, loopFile };
}

async function runSections457(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir, sessionCommandSettings } = require('../promo/harness');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('explainer-sections457');
  const holds = beatHolds();
  await runPromoScenario({
    demoScript: 'explainerSections457.demo.js',
    seed: seedSections457,
    env: (seeded) => ({
      BEADWEAVER_HOME: seeded.home,
      CLAUDE_CONFIG_DIR: seeded.claudeConfig,
      BW_EXPLAINER_EPIC: EPIC_ID,
      BW_EXPLAINER_ASK_BEAD: ASK_BEAD,
      BW_EXPLAINER_MERGE_BEAD: MERGE_BEAD,
      BW_EXPLAINER_BLOCKED_BEAD: BLOCKED_BEAD,
      BW_EXPLAINER_ANSWER: s3.ANSWER,
      BW_EXPLAINER_ANSWER_KEY: answerKey(),
      BW_EXPLAINER_HOLDS: JSON.stringify(holds),
      BW_EXPLAINER_LOOP_FILE: seeded.loopFile,
      BW_EXPLAINER_LOOP_EPIC: LOOP_BEAD.epic.id,
      BW_EXPLAINER_LOOP_BEAD: LOOP_BEAD.id,
      BW_EXPLAINER_LOOP_ADDED: JSON.stringify(LOOP_BEAD.added),
      ...sessionEnv({ record: args.record, holds }),
    }),
    settings: {
      'beadweaver.lite.maxSessions': SESSION_CAP,
      // fake-claude.js as the session command, as dale/sections.js runSection3 does: its live ask reaches the broker.
      ...sessionCommandSettings(path.join(__dirname, '..', 'fake-claude.js'), ['--session-id', '{session}', '"/bw-dispatch {id}"']),
      // The DOM renderer, so the scenario can read the asking session's question off the screen (.xterm-rows).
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
  console.log(`sections 4,5,7: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

module.exports = { runSections457, beatHolds, sessionEnv, answerKey, checkClicks, seedSections457, loopRows, SCRIPTED_CLICKS, LOOP_BEAD, ASK_BEAD, BLOCKED_BEAD, MERGE_BEAD };
