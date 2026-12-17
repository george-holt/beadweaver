/*
 * The explainer film's Sling epic, Boundaries, Awareness, Steering and close (script.md sections 3's last beat, 5, 6, 7 and
 * 9; bw-zdzd.5, restructured by bw-zdzd.9, Sling epic since bw-yhez), one take in the explainer workspace (seed.js
 * seedExplainer: the spec-driven epic "Hello, visitor" and its eight pieces (spec.js: roots 1, 2 and 3; 4 waits on 1, 5 on 1
 * and 2, 6 on 3, 4 and 5, 7 on 6, 8 on 7; bw-kcmp), and seeded cost data on 1 for its Bill):
 *
 *   Sling epic  the user right-clicks the epic's header on the Dependencies graph and picks `Start Epic…`, then its
 *               preview's Confirm (bw-ddse), once, instead of slinging three times: no terminal opens;
 *               the Dispatch panel on the Dependencies graph as pieces 1, 2 and 3 start, the other five waiting (the beat
 *               that closes script.md section 3)
 *   Boundaries  the three agents already working lit under Active Beads > Working; then the trust beat on the Gates
 *               page (bw-qkbm): the Ready to merge stage with its Approval, the Merge gate's effective policy with its
 *               Locked chip and "Edit this gate..." (the team policy is committed to main by landTeamPolicy).
 *   Awareness   the Dispatch panel's Now tab: Working, Done and Needs You lit as they are named; piece 3 (Say goodbye) under Active Beads > Waiting on
 *               you as a Question; a right-click on its card and Show Session bring its session forward and the answer is typed there; it carries on.
 *               (Since bw-eptd.7 a Lite session asks in its own terminal: the script's Ask form and Answer group are
 *               Gas City only, the human's call to film today's path, 2026-10-27.)
 *   Steering    piece 1 (Parse arguments) goes to Verifying, then Ready to merge; Merge... opens its decision screen on
 *               "Beadweaver rebuilds": its Checks (all passed, the test run), then its criteria, each with its evidence and a
 *               screenshot embedded (BW_FAKE_EVIDENCE); then from the top: Customer value, the Bill, the three buttons;
 *               Merge; "queued for merge". The close is a blank slide and the title card: the take ends there.
 *
 * The take keeps draft 1.2's name and `--section 4,5,7`. Unlike Dale's section 3 no bead fails the gate and there is no
 * Show Session gag.
 * [--out <dir>] [--record] [--keep], as every promo shot takes them; reached through run.js
 * (`npm run demo:explainer -- --section 4,5,7`).
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { seedExplainer, EPIC_ID, MERGE_BEAD, ASK_BEAD, README_BEAD, LANDED_BEAD, SESSION_CAP } = require('./seed.js');
const { DALE_STORE } = require('../dale/seed.js');
const s3 = require('../dale/section3.js');
const { validateClicks } = require('../shared/cursor/clicks.js');
const { HELLO_PY, TEST_ARGS_PY, GATE_COMMAND } = require('./hello-app.js');
const { FRAME_SETTINGS, WINDOW_SHAPE } = require('./frame.js');

/** The capacity meters' set readings for the film (George, 2026-10-29): Window 34%, Week 48%. */
const DEMO_CAPACITY = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'footage', 'capacity.json');
const { tempWorkspace } = require('../../temp-workspace.js');

/**
 * The take's own billing conditions (bw-qwwa), so the Bill the film shows does not depend on the account that records it.
 * Plan billing is what classifyBilling (src/dispatch/billingMode.ts) says for no API route in the launch environment and a
 * capacity reading with extra usage off: capacity.json carries `extraUsage.isEnabled: false`, and these variables are blanked
 * (an empty key or switch counts as unset, and an empty value overrides the recorder's own in the host's environment).
 */
const API_ROUTE_VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];
const planBillingEnv = () => Object.fromEntries(API_ROUTE_VARIABLES.map((name) => [name, '']));

/**
 * The kept capacity rate (src/dispatch/keptRate.ts), seeded directly: a trend of readings is not built at take time. The merged
 * bead's 459,570 tokens (seed.js SEEDED_USAGE) at these rates are 4.0 points of the week and 6.0 of the 5-hour window.
 */
const KEPT_RATE = {
  week: { perMillionTokens: 8.7, basisCount: 5, learnedAt: '2026-11-01T00:00:00.000Z' },
  window: { perMillionTokens: 13, basisCount: 5, learnedAt: '2026-11-01T00:00:00.000Z' },
};
/** Where the extension reads it: the global storage of the take's own profile (`--user-data-dir`), never the recorder's. */
const keptRateFile = (profile) => path.join(profile, 'User', 'globalStorage', 'beadweaver.beadweaver', 'kept-rate.json');
function seedKeptRate(profile) {
  fs.mkdirSync(path.dirname(keptRateFile(profile)), { recursive: true });
  fs.writeFileSync(keptRateFile(profile), JSON.stringify(KEPT_RATE, null, 2));
}

/**
 * Piece 3 (Say goodbye) asks and stays Working to the end, and so does piece 2 (Greetings by language), the third root; piece 4
 * (Greet by name) waits on piece 1 alone, which is merged, and stays Working once it starts; pieces 5 to 8 wait on pieces
 * that never finish (5 on 2, 6 on 3, 7 on 6, 8 on 7), so the README ([review]) never runs in the film.
 */
const BLOCKED_BEAD = `${EPIC_ID}.4`;
const THIRD_ROOT = `${EPIC_ID}.2`;
/**
 * The pointer entries explainerSections457.demo.ts logs (bw-ccnp: every visible action has a target): Sling epic as the
 * user does it (bw-ddse) -- the pointer moved onto the epic's ⋯ (a hover entry, no click ring), the ⋯ opening its menu and
 * Start Epic… picked from it (3) -- and the preview's Confirm, which closes the preview and so returns the viewer to the
 * Dependencies graph with nothing re-opened (bw-cajp: no palette, no tab press), Show Gates for the trust beat
 * (typed into the palette, then its row picked: 2), Dispatch reopened after the Gates page (palette again: 2, bw-baqd), the
 * right-click on the asking bead's card and Show Session picked from its menu (2, bw-ekvv), the answer typed into its
 * terminal, the panel closed, the right-click on piece 1's card and Merge... picked from its menu (2, bw-baqd; its decision
 * screen is what Steering shows of the verify), the pointer resting on Merge and Merge pressed (2); the asking session's panel maximized so its whole dialog shows (1). The close films nothing.
 */
const SCRIPTED_CLICKS = 17;
/** The paint the take logs when the Dispatch panel is back after the Gates page: the film shows the window whole from there (assemble.js). */
const DISPATCH_BACK_PAINT = 'Dispatch panel back from Gates';
/**
 * The phrases each beat acts on (bw-zdzd.9), in the order it acts, as sections23.js CUES: the take waits for each
 * before its step. Draft 1.3's words. Steps that wait on a session (its question, its verify, the merge queue) cannot
 * be cued, only started in time: the ask goes up just before its beat (sessionEnv), the merge lands by the close.
 */
const CUES = {
  // The user right-clicks the epic and picks Start Epic… as it is said (bw-ddse); the preview stays up while the narration names
  // the plan (three start, five wait) and what follows from it, its list read; the camera goes to its buttons on "a cap on how
  // many run at once" and Confirm is pressed as "the plan goes in", so the launched board is on screen for under 5 s before the
  // next beat (bw-tuhx).
  sling: {
    start: 'launch the whole epic', // Sling epic: the right-click on the epic, the menu, Start Epic…
    buttons: 'a cap on how many run at once', // the preview's page at its buttons
    confirm: 'the plan goes in', // Confirm
    updates: 'and running agents come out', // the Dispatch panel's Dependencies graph, once all three pieces are working
  },
  parallel: {
    branch: 'its own branch', // the three beads under Active Beads > Working
  },
  // The trust beat opens on the gates diagram (assemble.js): the take's footage, and these cues, start on the rules.
  trust: {
    rules: 'You can set up your rules', // the Gates page opens: the Merge gate's effective policy and "Edit this gate..."
    locked: 'the rules live where', // the Locked chip: the team floor
  },
  aware: {
    working: 'Working,', // the Now tab's Working column
    done: 'done,', // its Done column: the seed's landed bead, alone (bw-jewa, bw-rzbq)
    waiting: 'waiting for you', // its Needs You column
  },
  ask: {
    arrives: 'they come to you', // right-click the card, pick Show Session: the question in its terminal
    answer: 'answer a single question', // the answer typed
  },
  verify: {
    word: 'nobody takes its word', // the bead under Ready to merge
    rebuild: 'Beadweaver rebuilds', // Merge...: the decision screen's Checks, all passed
    evidence: 'evidence for every criterion', // its criteria, each with its evidence embedded
    testing: 'tick its own boxes', // held on them
  },
  decide: {
    data: 'Only you know', // the decision screen from its top: Customer value, Checks (the Bill is not called out)
    asks: 'judge for yourself', // the three buttons
    back: 'send it back', // Reject with reason...
    steer: "You're steering", // Merge
  },
};

/**
 * The Gates page in the trust beat (bw-rzpw): shown at its top and held, then scrolled to the Merge gate slowly enough to
 * follow. Take 3 opened it behind the beat's mark (3 s blank) and it appeared already scrolled. The minimums are the
 * bead's acceptance floor; the plan is what the scenario does (a margin over them).
 */
const GATES_MIN = { topHoldS: 1.5, scrollS: 2 };
const GATES_PLAN = { topHoldS: 2, scrollS: 3 };

/**
 * Checks the Gates page's recorded timing (sections457.json `gatesPage`): held at its top for at least GATES_MIN.topHoldS,
 * then scrolled over at least GATES_MIN.scrollS, with the page's content on screen before the beat's mark. Returns it.
 */
function checkGatesPage(g) {
  if (!g || typeof g !== 'object') throw new Error('sections457.json has no gatesPage timing');
  if (g.contentBeforeMark !== true) throw new Error('the Gates page was not on screen with its content before the trust beat was marked');
  if (!(g.topHoldS >= GATES_MIN.topHoldS)) throw new Error(`the Gates page was held at its top ${g.topHoldS}s, under ${GATES_MIN.topHoldS}s`);
  if (!(g.scrollS >= GATES_MIN.scrollS)) throw new Error(`the Gates page scrolled over ${g.scrollS}s, under ${GATES_MIN.scrollS}s`);
  if (!(g.scrolledPx > 0)) throw new Error('the Gates page did not scroll to the Merge gate');
  return g;
}

/** Each beat's word times into this take's footage (cues.js takeCues). */
function beatCues(options) {
  return require('./cues').takeCues('sections457', options);
}

/** As sections23.js: off screen at 1600x1000 the promo's zoom 2 hides the Dispatch panel's epic list; zoomed out it does not. */
const DRY_RUN_ZOOM = { 'window.zoomLevel': -2 };
/** How many seconds before the ask beat the farewell bead's session raises its question, so it is up on its words. */
/**
 * The reconciler moves a bead to Waiting on you only on its poll, every 60 s since bw-mjzh.5 (src/dispatch/stall.ts
 * CHECK_EVERY_MS; a store change just schedules the next poll), so the question goes up that much earlier for the bead to
 * read Waiting by its words. Without it take 11 (2026-11-17) timed out waiting for the bead to show as waiting (bw-yhez).
 */
const RECONCILE_POLL_SECONDS = 60;
const ASK_EARLY = 4 + RECONCILE_POLL_SECONDS;
/** The earliest a recorded take's question goes up, in seconds: after both Starts and the Working pane read under capture. */
const MIN_ASK_AFTER = 60;
/** Long enough that the asking bead is still Working when the take ends; its hidden terminal closes with the window. */
const STAYS_WORKING = 3600;

/**
 * How long each beat is held, in seconds: as long as the film shows it, its voiced clip and tail (assemble.js
 * footageHolds, bw-zdzd.7) -- Sling epic, the agents working, the trust beat, Awareness, the ask, the verify (the
 * decision screen's Checks and evidence) and the decision.
 */
function beatHolds({ estimate = false } = {}) {
  const { footageHolds } = require('./assemble');
  const { voicedBeats, scriptBeats } = require('./align');
  return footageHolds(estimate ? scriptBeats().beats : voicedBeats(undefined, { trimmed: true }).beats).sections457;
}

/**
 * Seconds a recorded take holds the graph with the three pieces running, between Sling epic and the next beat, for the cold
 * open's shot of it (scripts/demo/cold-open/plan.js uses 5.7 s; bw-djga). The explainer never shows it.
 */
const COLD_OPEN_HOLD_S = 6.5;

/**
 * The env the stand-in `claude` (fake-claude.js) reads: the farewell bead asks Dale's question in its own terminal
 * once the Slings are on screen (BW_FAKE_TERMINAL_ASK, as a Lite session asks since bw-eptd.7) and then stays Working;
 * the README bead hands off as the question goes up: its verify (about 25 s in the 2026-10-27 take) runs under the ask,
 * so it is Ready to merge as the 4:30 beat starts.
 */
function sessionEnv({ record, holds }) {
  // ASK_EARLY: the 2026-10-28 take (bw-zdzd.9) put the question on screen about 4s after "A question arrives".
  const beforeAsk = holds.sling + COLD_OPEN_HOLD_S + holds.parallel + holds.trust + holds.aware;
  // A dry run's 20s was shorter than the second bead's Start on 2026-11-12 (bw-bjgd): the ask moved the first bead to
  // Needs You before the scenario saw both Working. The merged bead still lingers past the ask, as a take's does.
  // A recorded take's two Starts and pane reads under capture took longer than the holds' 36s (2026-11-14, bw-dnkp):
  // the ask came first again. So the question never goes up before MIN_ASK_AFTER; a late question only lengthens the
  // wait, which the film's pacing plays faster.
  const askAfter = record ? Math.max(beforeAsk - ASK_EARLY, MIN_ASK_AFTER) : 45;
  const mergeLingers = record ? askAfter + 4 : 60;
  return {
    BW_FAKE_TERMINAL_ASK: ASK_BEAD,
    BW_FAKE_TERMINAL_ASK_INPUT: JSON.stringify(s3.question(ASK_BEAD)),
    BW_FAKE_TERMINAL_ASK_AFTER: String(askAfter),
    // Piece 2 starts when piece 1 merges and stays Working, like the asking piece, so the close is the same however long it takes.
    BW_FAKE_LINGERS: `${ASK_BEAD}:${STAYS_WORKING},${THIRD_ROOT}:${STAYS_WORKING},${MERGE_BEAD}:${mergeLingers},${BLOCKED_BEAD}:${STAYS_WORKING}`,
    // The merged bead's session idles at its prompt after its handoff, as a real one does, so Merge closes its terminal
    // and the queue can remove its worktree (an exited stand-in left a shell holding it, 2026-10-27).
    BW_FAKE_STAYS: MERGE_BEAD,
    // Steering's evidence, embedded in the decision screen beside each criterion (George, 2026-11-20: not a raw log).
    BW_FAKE_EVIDENCE: JSON.stringify({ [MERGE_BEAD]: MERGE_EVIDENCE }),
    // The terminal shows only the question and the typed answer, and the decision screen's Handoff reads like a session's
    // own write-up, not "Scripted session: no real work" (bw-decx).
    BW_FAKE_QUIET: '1',
    BW_FAKE_HANDOFF: MERGE_HANDOFF,
    BW_FAKE_SUMMARY: MERGE_SUMMARY,
    // Piece 1 commits a working hello.py and its six tests (hello-app.js), so verify's pytest run has something to count.
    BW_FAKE_OUTPUT: JSON.stringify({ [MERGE_BEAD]: { file: 'hello.py', content: HELLO_PY, also: [{ file: 'test_args.py', content: TEST_ARGS_PY }] } }),
  };
}

/** The decision screen's Summary line for the merged piece: no "Scripted session" (bw-kjyw, AC1). */
const MERGE_SUMMARY = 'Built hello.py and test_args.py for Parse arguments.';

/** The merged piece's Handoff paragraph on the decision screen: what a session would say it built. */
const MERGE_HANDOFF = 'Built hello.py, which parses --name, --lang and --bye: the greeting runs in English, French or Spanish, and --bye sees the person off. Its six tests are in test_args.py; both criteria are checked by running the app and by those tests.';

/** The verify gate: pytest in the bead's worktree (hello-app.js), instead of the Dale film's `node ... check` with its absolute path. */
const gateCommands = () => [GATE_COMMAND];

/**
 * The merged piece's evidence (Parse arguments, spec.js piece 1): a screenshot per criterion and the test run's summary.
 * Committed under docs/images/: verify's media check refuses images outside the allowed folders (scripts/media-rule.js),
 * and the decision screen shows a criterion's image only from the bead's worktree, not from the shared .beads/bw-media/.
 */
const EVIDENCE_DIR = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'footage');
const shot = (name) => ({ rel: `docs/images/${name}.png`,from: path.join(EVIDENCE_DIR, `evidence-${name}.png`) });
const MERGE_EVIDENCE = {
  files: [shot('hello-run'), shot('pytest-run')],
  criteria: {
    1: { evidence: 'Ran `python hello.py` in a fresh copy: it printed Hello, world! (and greeted Ada, in French, and saw her off).', media: [shot('hello-run').rel] },
    2: { evidence: 'python -m pytest -q: 6 passed in 0.04s; test_args.py covers --name, --lang and --bye.', media: [shot('pytest-run').rel] },
  },
};

/** The number typed into the farewell bead's terminal: s3.ANSWER's place among the question's options. */
function answerKey() {
  return String(s3.question(ASK_BEAD).questions[0].options.findIndex((o) => o.label === s3.ANSWER) + 1);
}

/** Checks `<out>/clicks.json` is valid (clicks.js) and holds one entry per scripted click (`expected`); returns it. */
function checkClicks(out, expected = SCRIPTED_CLICKS) {
  const doc = validateClicks(JSON.parse(fs.readFileSync(path.join(out, 'clicks.json'), 'utf8')));
  require('./pointer-targets').assertNoSidebarClicks(doc.clicks);
  if (doc.clicks.length !== expected) {
    throw new Error(`clicks.json has ${doc.clicks.length} clicks, the scenario scripts ${expected}: ${doc.clicks.map((c) => c.label).join(', ')}`);
  }
  return doc;
}

/**
 * The team's gate policy for the trust beat (bw-qkbm): the Merge gate needs a person (what the take does anyway) and the
 * team has locked it there, so the Gates page shows an effective-policy block with a Locked chip. Launch is untouched:
 * the take Slings.
 */
const TEAM_POLICY = {
  gates: { merge: { lock: { minimum: 'human-before' }, entries: [{ type: 'human', mode: 'human-before' }] } },
};

/**
 * Commits {@link TEAM_POLICY} to the workspace's main as `.beadweaver/settings.json` and points the integration ref at
 * it (the team layer is read from the landed tree, as scripts/demo/run-gates-demo.js landTeamSettings does), before any
 * bead has a branch, so every bead branch starts from it.
 */
function landTeamPolicy(demo) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd: demo, encoding: 'utf8' });
  fs.mkdirSync(path.join(demo, '.beadweaver'), { recursive: true });
  fs.writeFileSync(path.join(demo, '.beadweaver', 'settings.json'), `${JSON.stringify(TEAM_POLICY, null, 2)}\n`);
  git('add', '.beadweaver/settings.json');
  git('commit', '-q', '-m', 'Team gate policy for the explainer film');
  git('update-ref', 'refs/beadweaver/main', git('rev-parse', 'main').trim());
}

/**
 * The explainer workspace as section 3 leaves it, plus the team's gate policy on main and a BEADWEAVER_HOME of its own
 * whose project file carries the gate check and the two-session cap (as dale/sections.js seedSection3: the extension
 * reads gate commands from there).
 */
function seedSections457(demo) {
  const seeded = seedExplainer(demo);
  landTeamPolicy(demo);
  const home = tempWorkspace('bw-explainer-home-', { keep: 'sections 4,5,7 BEADWEAVER_HOME' });
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  const settingsFile = require('../../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../../kit/hooks/lib/project-key.js').projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ gateCommands: gateCommands(), sessionCap: SESSION_CAP }, null, 2));
  // The Claude Code config dir the cockpit reads session files from and the asking session writes its own into: never
  // the person's ~/.claude.
  const claudeConfig = tempWorkspace('bw-explainer-claude-', { keep: 'sections 4,5,7 CLAUDE_CONFIG_DIR' });
  return { ...seeded, home, claudeConfig };
}

/**
 * The take's VS Code settings: `record` false is a dry run, zoomed out. `sessionCommandSettings` is the harness's (the
 * session command stand-in); without it (a test) the take's settings are the others alone.
 */
function takeSettings({ record }, sessionCommandSettings) {
  return {
    'beadweaver.lite.maxSessions': SESSION_CAP,
    // fake-claude.js as the session command, as dale/sections.js runSection3 does: its live ask reaches the broker.
    ...(sessionCommandSettings ? sessionCommandSettings(path.join(__dirname, '..', 'fake-claude.js'), ['--session-id', '{session}', '"/bw-dispatch {id}"']) : {}),
    // The DOM renderer, so the scenario can read the asking session's question off the screen (.xterm-rows).
    'terminal.integrated.gpuAcceleration': 'off',
    // No activity bar beside the closed sidebar (frame.js, bw-vjme).
    ...FRAME_SETTINGS,
    ...(record ? {} : DRY_RUN_ZOOM),
  };
}

async function runSections457(argv) {
  const { runPromoScenario, parseShotArgs, scratchOutDir, sessionCommandSettings } = require('../promo/harness');
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('explainer-sections457');
  const holds = beatHolds();
  await runPromoScenario({
    demoScript: 'explainerSections457.demo.js',
    seed: seedSections457,
    env: (seeded, { profile }) => {
      seedKeptRate(profile);
      return {
      ...planBillingEnv(),
      BEADWEAVER_HOME: seeded.home,
      CLAUDE_CONFIG_DIR: seeded.claudeConfig,
      BW_EXPLAINER_EPIC: EPIC_ID,
      // The capacity meters' readings, set for the film rather than the recorder's own plan (demoCapacity.ts).
      BW_DEMO_CAPACITY: DEMO_CAPACITY,
      BW_EXPLAINER_ASK_BEAD: ASK_BEAD,
      BW_EXPLAINER_MERGE_BEAD: MERGE_BEAD,
      BW_EXPLAINER_BLOCKED_BEAD: BLOCKED_BEAD,
      BW_EXPLAINER_THIRD_ROOT: THIRD_ROOT,
      BW_EXPLAINER_LANDED_BEAD: LANDED_BEAD,
      BW_EXPLAINER_README_BEAD: README_BEAD,
      BW_EXPLAINER_ANSWER: s3.ANSWER,
      BW_EXPLAINER_ANSWER_KEY: answerKey(),
      BW_EXPLAINER_HOLDS: JSON.stringify(holds),
      BW_EXPLAINER_GATES_PLAN: JSON.stringify(GATES_PLAN),
      BW_EXPLAINER_CUES: JSON.stringify(beatCues()),
      BW_EXPLAINER_CUE_PHRASES: JSON.stringify(CUES),
      BW_EXPLAINER_COLD_OPEN_HOLD: String(COLD_OPEN_HOLD_S),
      ...sessionEnv({ record: args.record, holds }),
      };
    },
    settings: takeSettings(args, sessionCommandSettings),
    shape: WINDOW_SHAPE,
    out,
    record: args.record,
    keep: args.keep,
    store: DALE_STORE,
    bdTiming: args.bdTiming,
  });
  const clicks = checkClicks(out);
  console.log(`sections 4,5,7: ${clicks.clicks.length} clicks in ${path.join(out, 'clicks.json')}; wrote ${out}`);
}

module.exports = { COLD_OPEN_HOLD_S, API_ROUTE_VARIABLES, DEMO_CAPACITY, KEPT_RATE, planBillingEnv, keptRateFile, seedKeptRate, DISPATCH_BACK_PAINT, GATES_MIN, GATES_PLAN, checkGatesPage, runSections457, takeSettings, gateCommands, beatHolds, beatCues, CUES, ASK_EARLY, RECONCILE_POLL_SECONDS, sessionEnv, answerKey, checkClicks, seedSections457, landTeamPolicy, TEAM_POLICY, SCRIPTED_CLICKS, ASK_BEAD, BLOCKED_BEAD, THIRD_ROOT, MERGE_BEAD, README_BEAD };
