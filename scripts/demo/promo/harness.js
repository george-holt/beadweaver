'use strict';

/*
 * Shared runner for the promo capture scenarios (bw-vzhd.13, shot2..shot5.js): builds an isolated demo workspace
 * (the "complex" bw-demo scenario, scripts/demo-workspace.js, same as capture-dep-views.ts/capture-cockpit.ts use
 * for a realistic-looking backlog), layers the shot's own fixture beads onto it, puts the scripted stand-in
 * `claude` (scripts/demo/fake-claude.js) first on PATH, and drives the shot's own src/test/demo/promoShot*.demo.ts
 * through the real extension host (no webdriver/extest: the scenario only ever calls `vscode.commands.executeCommand`,
 * never clicks, the same mechanism scripts/demo/run-merge-cleanup-demo.js and run-flagship-demo.js already use).
 *
 * A dry run (the default) never positions a window or starts the real-time recorder: `--record` additionally asks
 * screen-helper.js to place the window (the same BW_DEMO_SCREEN/BW_DEMO_SCREEN_RECT mechanism every other demo
 * uses) and sets BW_PROMO_RECORD, which the demo script itself reads (scripts/demo/promo/capture-and-export.js)
 * to start/stop the real-time screen recorder (bw-vzhd.11) from inside the extension host, over the exact rect
 * screen-helper.js moved the window to -- no new window-placement code here.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createDemoRun, ensureVSCode } = require('../../demo-workspace.js');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../../workspace-settings.js');
const { resolveScreenEnv, getScreens, offscreenEnv } = require('../screen-helper.js');
const { commitDispatchCommand } = require('./fixtures.js');
const { timingShimDir, readCalls, shotTiming } = require('./bd-timing.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');

/** A directory holding claude.cmd/claude, a scripted stand-in (scripts/demo/fake-claude.js): the extension's own
 * launch and resume paths (a merge-queue conflict sent back to a bead's session is a resume, bw-eptd.8) run it instead
 * of spending real quota. */
function fakeClaudeDir() {
  const dir = tempWorkspace('bw-fake-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\nnode "${js}" %*\r\n`);
  } else {
    const sh = path.join(dir, 'claude');
    fs.writeFileSync(sh, `#!/bin/sh\nexec node "${js}" "$@"\n`);
    fs.chmodSync(sh, 0o755);
  }
  return dir;
}

/** The demo profile's User settings for a promo shot. */
function profileSettings(extra = {}) {
  return {
    // A fast, trivially-passing check in place of a real `npm test`: these scenarios are about dispatch/merge
    // state transitions, not re-proving any project's own test suite runs.
    'beadweaver.lite.verifyCommands': [process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true'],
    'beadweaver.lite.maxSessions': 5,
    // Background, not terminal (bw-vzhd.19): the scripted stand-in session (fake-claude.js) runs once and exits,
    // same shape every other scripted-session demo gives it (run-decision-demo.js, run-ask-demo.js) -- in terminal
    // mode (the extension's own default) its terminal is left open at a bare shell prompt once it exits, and the
    // dispatcher's later `/exit` (sent expecting a real, still-running interactive claude session to read it as a
    // slash command) lands on that shell instead, printing a red "'/exit' is not recognized" error into the footage.
    'beadweaver.lite.sessionMode': 'background',
    'security.workspace.trust.enabled': false,
    'workbench.startupEditor': 'none',
    // Promo footage is captured at 4K (promoScreenChoice), where zoom 0 reads too small once scaled down (bw-vzhd.18).
    'window.zoomLevel': 2,
    'window.dialogStyle': 'custom', // any confirmation dialog is then in the page: capturable and clickable over DevTools
    // VS Code's own Chat view ("Build with agent", a "Sign In" prompt) otherwise opens in the secondary side bar by
    // default on a fresh profile, and a separate "Sign In" entry appears in the title bar for as long as the
    // profile is signed out of Copilot; promo footage is about the Beadweaver cockpit, not either one (bw-vzhd.19).
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'chat.titleBar.signIn.enabled': false,
    ...extra,
  };
}

/** A session-command stand-in, `node "<script>" {id} {permissions} ...args`, in `mode` (terminal or background). */
function sessionCommandSettings(mode, script, args) {
  const js = script.replace(/\\/g, '/');
  return {
    'beadweaver.lite.sessionMode': mode,
    'beadweaver.lite.sessionCommand': [`node "${js}" {id} {permissions}`, ...args].join(' '),
  };
}

/**
 * Rev 2 (bw-vzhd.22): dispatch goes to hidden terminals (bw-eptd.2). fake-terminal-session.js stands in for the
 * interactive claude, the same stand-in run-show-session-demo.js uses: it stays at its prompt after its handoff
 * (`--stay` seconds), so the `/exit` the extension sends when the bead lands reaches it rather than a bare shell
 * (the reason profileSettings' default is background). `forbidden` (shot 8) is a command the session tries and
 * that the workspace's real PreToolUse guards deny.
 */
function terminalSessionSettings({ log, stay = 900, forbidden }) {
  const args = ['--log', `"${log.replace(/\\/g, '/')}"`, '--stay', String(stay)];
  if (forbidden) args.push('--forbidden', `"${forbidden}"`);
  return {
    ...sessionCommandSettings('terminal', path.join(ROOT, 'scripts', 'demo', 'fake-terminal-session.js'), args),
    ...(process.platform === 'win32' ? { 'terminal.integrated.defaultProfile.windows': 'PowerShell' } : {}),
  };
}

/** Rev 2 shot 4: a background session that asks one question through the real ask MCP server (promo-ask-session.js). */
function askSessionSettings({ log }) {
  return sessionCommandSettings('background', path.join(ROOT, 'scripts', 'demo', 'promo', 'promo-ask-session.js'), ['--log', `"${log.replace(/\\/g, '/')}"`]);
}

function writeProfileSettings(profile, extra = {}) {
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'User', 'settings.json'), JSON.stringify(profileSettings(extra), null, 2));
}

/**
 * The 1-based BW_DEMO_SCREEN a promo recording uses: BW_DEMO_SCREEN when set, else the primary monitor -- the 4K
 * screen on the capture machine -- rather than screen-helper's shared default, which names a monitor that need not
 * exist (bw-vzhd.18). Undefined (screen-helper's own default) when no screen reports itself primary.
 */
function promoScreenChoice(env, screens) {
  if (env.BW_DEMO_SCREEN) return env.BW_DEMO_SCREEN;
  const primary = screens.find((s) => s.primary);
  return primary ? String(primary.index + 1) : undefined;
}

/**
 * Where the shot's window goes: `--record` on the promo screen (promoScreenChoice); a dry run parked off screen
 * (screen-helper.js offscreenEnv, bw-vzhd.22) so it never covers the person's work while it runs, unless
 * BW_PROMO_VISIBLE=1 asks to watch it, which leaves it where VS Code opens it.
 */
function runScreenEnv({ record, env = process.env, screensFn = getScreens, platform = process.platform }) {
  if (record) {
    const screens = screensFn();
    return resolveScreenEnv({ choice: promoScreenChoice(env, screens), screensFn: () => screens, platform });
  }
  return env.BW_PROMO_VISIBLE === '1' ? {} : offscreenEnv(screensFn());
}

function git(cwd, ...args) {
  return require('node:child_process').execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/**
 * Runs one promo shot scenario end to end.
 *
 *   demoScript   the compiled src/test/demo/<name>.js file name (BW_DEMO_SCRIPT)
 *   seed(demo)   lays the shot's own beads onto the freshly built workspace; returns whatever the caller's test wants back
 *   env          extra env vars for the extension host (e.g. BW_FAKE_ASK, BW_PROMO_BEAD), OR a function of
 *                `seeded` (seed(demo)'s own return value) returning them -- most shots need the id(s) seed()
 *                just created (e.g. BW_FAKE_ASK=<id>), which do not exist until after it has run
 *   settings     extra User settings for the shot's profile (e.g. terminalSessionSettings), OR a function of
 *                `{ seeded, sessionLog }` returning them; `sessionLog` (<out>/session.log, also BW_SESSION_LOG) is where a
 *                stand-in given `--log` writes what it printed
 *   out          directory the demo script writes recording.mp4/recording-meta.json/events.json into
 *   record       when true, positions the window and sets BW_PROMO_RECORD so the demo script actually captures the screen
 *   keep         keep the demo workspace afterward (debugging only); a server-mode store's server keeps running too
 *   store        'embedded' (default) or 'server' (bw-tvbc): the demo workspace's bd store mode (createDemoWorkspace)
 *   bdTiming     when true, times every bd call the extension host makes (bd-timing.js) into <out>/bd-calls.jsonl, and
 *                writes <out>/bd-timing.json: first dispatched to last merged (events.json) beside the bd call summary
 *
 * Resolves to `{ demo, out, seeded }` once the extension-host run (and everything it wrote) is finished.
 */
async function runPromoScenario({ demoScript, seed, env = {}, settings = {}, out, record = false, keep = false, store = 'embedded', bdTiming = false }) {
  if (!out) throw new Error('runPromoScenario needs an `out` directory');
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  fs.mkdirSync(out, { recursive: true });

  const run = await createDemoRun({ scenario: 'complex', store, keep, label: demoScript });
  const demo = run.demo;
  console.log(`${demoScript}: workspace ${demo}`);
  try {
    git(demo, 'remote', 'remove', 'origin'); // local-only: the merge queue must not try to push a real remote
  } catch {
    // none: the normal case for a fresh workspace
  }
  assertNoSessionCommandOverride(demo);
  commitDispatchCommand(demo);
  const seeded = seed ? seed(demo) : undefined;
  const resolvedEnv = typeof env === 'function' ? env(seeded) : env;
  const sessionLog = path.join(out, 'session.log');
  fs.rmSync(sessionLog, { force: true });
  // Where screen-helper.js records how the window was placed (IsZoomed, rects): capture-all.js's maximized check.
  const placementFile = path.join(out, 'window-placement.json');
  fs.rmSync(placementFile, { force: true });

  writeProfileSettings(run.profile, typeof settings === 'function' ? settings({ seeded, sessionLog }) : settings);

  const shim = fakeClaudeDir();
  const prevPath = process.env.PATH;
  const bdLog = path.join(out, 'bd-calls.jsonl');
  fs.rmSync(bdLog, { force: true });
  const timing = bdTiming ? timingShimDir(bdLog) : undefined; // resolves the real bd before PATH changes
  process.env.PATH = [shim, ...(timing ? [timing] : []), prevPath].join(path.delimiter);

  const screenEnv = runScreenEnv({ record });

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', run.profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: demoScript,
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_STORAGE: run.profile,
        BW_PROMO_RECORD: record ? '1' : '',
        // The window's own DevTools port (launchArgs above): the scenario reads and clicks the decision screen, the Ask
        // form and the Now tab through it (src/test/demo/promoUi.ts), the same way decision.demo.ts does.
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_SESSION_LOG: sessionLog,
        BW_DEMO_PLACEMENT_FILE: placementFile,
        ...screenEnv,
        ...resolvedEnv,
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    process.env.PATH = prevPath;
    removeTempWorkspace(shim);
    if (timing) removeTempWorkspace(timing);
    if (!keep) run.cleanup();
  }
  if (bdTiming) {
    const eventsFile = path.join(out, 'events.json');
    const events = fs.existsSync(eventsFile) ? JSON.parse(fs.readFileSync(eventsFile, 'utf8')) : [];
    const result = { store, ...shotTiming(events, readCalls(bdLog)) };
    fs.writeFileSync(path.join(out, 'bd-timing.json'), `${JSON.stringify(result, null, 2)}\n`);
    console.log(`${demoScript}: bd timing (${store} store) ${JSON.stringify(result)}`);
  }
  if (failed) throw failed;
  return { demo: keep ? demo : undefined, out, seeded };
}

/** `[--out <dir>] [--record] [--keep] [--server-store] [--bd-timing]`, the CLI shape every shotN.js shares. */
function parseShotArgs(argv) {
  const a = { out: undefined, record: false, keep: false, store: 'embedded', bdTiming: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--record') a.record = true;
    else if (argv[i] === '--keep') a.keep = true;
    else if (argv[i] === '--server-store') a.store = 'server';
    else if (argv[i] === '--bd-timing') a.bdTiming = true;
    else throw new Error(`unexpected argument ${argv[i]}; usage: [--out <dir>] [--record] [--keep] [--server-store] [--bd-timing]`);
  }
  return a;
}

/**
 * A fresh output folder under the OS temp dir, used when `--out` is not given. Kept at exit, pass or fail: it holds
 * the shot's screenshots and recording, which a failed run needs most (bw-qtsp); scripts/sweep-temp.js clears old ones.
 */
function scratchOutDir(label) {
  return tempWorkspace(`bw-promo-${label}-`, { keep: 'shot output' });
}

module.exports = { runPromoScenario, parseShotArgs, scratchOutDir, profileSettings, promoScreenChoice, runScreenEnv, sessionCommandSettings, terminalSessionSettings, askSessionSettings };
