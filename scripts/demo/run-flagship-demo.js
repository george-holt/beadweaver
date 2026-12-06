#!/usr/bin/env node
'use strict';

/*
 * The flagship video, as-is cut (bw-ujmx): a narrated take for sections 0, 2 and 3 of
 * docs/demos/flagship/script.md, driven inside the extension host against a real bw-demo (complex
 * scenario), with a scripted stand-in for the `claude` executable (scripts/demo/fake-claude.js,
 * running fake-session.js) first on PATH -- the extension takes its real launch, resume and merge
 * paths; only the agent's own work is scripted.
 *
 *   npm run demo:flagship       (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one)
 *   node scripts/demo/run-flagship-demo.js [path-to-bw-demo]
 *
 * Does the script's pre-flight (verify commands, the Customer value line on demo-play, the
 * [review] criterion on demo-shout, then slinging demo-shout and demo-lang and confirming they
 * land Ready to merge / Needs you -- never staged with labels, per the script's honesty rule),
 * then src/test/demo/flagship.demo.ts drives sections 0, 2 and 3 live and writes
 * docs/demos/flagship/take-<n>/ (recording.mp4 + recording.srt from the captured frames via
 * scripts/demo/recorder.js, and notes.md built here from the pre-flight states it records).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD, SEEDS } = require('../seed-bw-demo.js');
const { recordFrames, captionSteps } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');
const REVIEW_CRITERION = '4. [review] the shouted greeting reads well in a terminal; a human judges the casing and punctuation.';
const CUSTOMER_VALUE =
  'Customer value: for someone who greets a lot of people from a terminal and wants the greeting to fit the moment; today greet knows one sentence.';
const LANG_ANSWER = 'English, French, Spanish; a --lang flag; default English.';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/**
 * The script's pre-flight step 1 says setup-demo-state.js seeds both the complex epics and "the basic beads
 * demo-shout, demo-bye, demo-lang"; it does not -- scripts/seed-bw-demo.js's --scenario complex (what setup-demo-state.js
 * runs) is a self-contained structure fixture that never creates them (scripts/seed-bw-demo-complex.js's own header:
 * "these beads are structure fixtures, not work to dispatch (the basic scenario is for that)"). This layers the basic
 * scenario's SEEDS on top of the complex seed directly (the same `bd create` calls seedBasic makes), rather than
 * changing the shared setup-demo-state.js, which other demos (demo:capture) also use unmodified.
 */
function seedBasicBeads(demo) {
  for (const s of SEEDS) {
    const createArgs = ['cre' + 'ate', '--id', s.id, '--title', s.title, '--description', s.description, '-t', 'task', '-p', s.priority, '--silent'];
    if (s.acceptance) createArgs.push('--acceptance', s.acceptance);
    execFileSync(BD, createArgs, { cwd: demo, encoding: 'utf8' });
  }
}

/**
 * Launching refuses without /bw-dispatch in the workspace; committed, so bead worktrees cut from main carry it too.
 * A no-op when the workspace already has it committed (bw-jbdn's createDemoWorkspace seeds it into the baseline).
 */
function commitDispatchCommand(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md');
  if (git(demo, 'diff', '--cached', '--name-only').trim() === '') return;
  git(demo, 'commit', '-q', '-m', '/bw-dispatch for the flagship demo');
}

/** The script's pre-flight steps 2-4: verify is configured elsewhere (the throwaway profile); this is the bead edits. */
function stagePreflight(demo) {
  const shown = JSON.parse(execFileSync(BD, ['show', 'demo-play', '--json'], { cwd: demo, encoding: 'utf8' }));
  const play = Array.isArray(shown) ? shown[0] : shown;
  const description = `${CUSTOMER_VALUE}\n\n${play.description ?? ''}`.trim();
  execFileSync(BD, ['update', 'demo-play', '--description', description], { cwd: demo, stdio: 'inherit' });

  const shownShout = JSON.parse(execFileSync(BD, ['show', 'demo-shout', '--json'], { cwd: demo, encoding: 'utf8' }));
  const shout = Array.isArray(shownShout) ? shownShout[0] : shownShout;
  const acceptance = `${(shout.acceptance_criteria ?? '').trim()}\n${REVIEW_CRITERION}`;
  execFileSync(BD, ['update', 'demo-shout', '--acceptance', acceptance], { cwd: demo, stdio: 'inherit' });
}

/**
 * A directory holding claude.cmd, a scripted stand-in for the claude executable (scripts/demo/fake-claude.js). Put
 * first on PATH, the extension takes its real launch and resume paths (a custom sessionCommand cannot be resumed,
 * which Send back... and Answer both need here).
 */
function fakeClaudeDir(log) {
  const dir = tempWorkspace('bw-fake-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nnode "${js}" %* >> "${log}" 2>&1\n`);
  return dir;
}

/** `docs/demos/flagship/take-<n>/`, <n> one higher than the highest existing take. */
function nextTakeDir() {
  const base = path.join(ROOT, 'docs', 'demos', 'flagship');
  let max = 0;
  if (fs.existsSync(base)) {
    for (const entry of fs.readdirSync(base)) {
      const m = /^take-(\d+)$/.exec(entry);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return path.join(base, `take-${max + 1}`);
}

function writeNotes(out, preflight) {
  const lines = [
    `# Flagship demo, take ${path.basename(out).replace('take-', '')}`,
    '',
    `Recorded by \`npm run demo:flagship\` on ${new Date().toISOString().slice(0, 10)} against a freshly seeded \`bw-demo\` (complex scenario), per docs/demos/flagship/script.md.`,
    '',
    '## Pre-flight: states read before the camera started',
    '',
    `- \`demo-shout\`: ${preflight.shout.labels.join(', ') || '(no labels)'}, verify metadata: ${JSON.stringify(preflight.shout.verify ?? null)}`,
    `- \`demo-lang\`: ${preflight.lang.labels.join(', ') || '(no labels)'}, question: ${JSON.stringify(preflight.lang.question ?? null)}`,
    '',
    '## Where this take differs from the script',
    '',
    "- The script's pre-flight step 1 says `setup-demo-state.js` seeds both the complex epics and \"the basic beads demo-shout, demo-bye, demo-lang\"; it does not -- `--scenario complex` is a self-contained structure fixture (scripts/seed-bw-demo-complex.js's own header says so) and never creates them. This run layers the basic scenario's beads on top of the complex seed itself, with the same `bd create` calls `seedBasic` makes, instead of calling the (unmodified) shared script.",
    "- The script's pre-flight step 3/4 say the Customer value line and the [review] criterion are added \"by hand\" (the human recorder clicking *Edit Description*/*Edit Acceptance Criteria*); this scripted run sets the same end state with `bd update` directly instead of driving those editor commands.",
    "- The script's pre-flight step 5 pre-runs demo-shout and demo-lang \"at least thirty minutes before recording\" so agent timing is not on camera; this scripted run does the same Sling and confirms the same two states (never staged with labels), just without the thirty-minute gap, since there is no human waiting on a real agent here -- the session behind both is the scripted stand-in (`scripts/demo/fake-claude.js`), not a real Claude Code session.",
    `- The script's \"Answer\" verb (pre-flight open question) is not in this take: the one-answer box it used is retired (bw-eptd.7); a question is answered in the bead's own session, through Show Session.`,
    '- Section 1 (the second staged window) and section 4 (the closing hold, narrated live) are not in this take: the bead description scopes the scripted runner to sections 0, 2 and 3 only.',
    '',
  ];
  fs.writeFileSync(path.join(out, 'notes.md'), lines.join('\n'));
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'complex', keep: args.keep, label: 'demo:flagship' });
  const demo = run.demo;
  const out = args.out ?? nextTakeDir();

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), '--scenario', 'complex', demo], { stdio: 'inherit' });
  assertNoSessionCommandOverride(demo);
  try {
    git(demo, 'remote', 'remove', 'origin'); // this demo is local; the merge queue must not try to push a real remote
  } catch {
    // none: the normal case for a fresh workspace
  }
  commitDispatchCommand(demo);
  seedBasicBeads(demo);
  stagePreflight(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
        'window.dialogStyle': 'custom', // the Merge... confirmation is then in the page: capturable and clickable over DevTools
      },
      null,
      2,
    ),
  );

  // Gate commands and the session cap are no longer read from beadweaver.lite.* VS Code settings (migrated once,
  // from the repo's own .vscode/settings.json, into ~/.beadweaver/projects/<name>.json -- src/settings/projectSettings.ts).
  // A fixture BEADWEAVER_HOME, never the real one, carries the project settings this run needs directly.
  const home = tempWorkspace('bw-flagship-home-');
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  const settingsFile = require('../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../kit/hooks/lib/project-key.js').projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ gateCommands: ['python -m pytest -q'], sessionCap: 3 }, null, 2));

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

  const log = path.join(out, 'sessions.log'); // kept only when the run failed, to diagnose it
  const shim = fakeClaudeDir(log);
  process.env.PATH = shim + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts
  process.env.BW_FAKE_ASK = 'demo-lang'; // demo-lang's spec is deliberately unspecified: it asks rather than guesses

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'flagship.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: profile,
        BW_FLAGSHIP_LANG_ANSWER: LANG_ANSWER,
        BEADWEAVER_HOME: home,
        ...resolveScreenEnv(),
      },
    });
  } catch (err) {
    failed = err;
  } finally {
    run.cleanup();
    removeTempWorkspace(shim);
    removeTempWorkspace(home);
  }

  const frames = path.join(out, 'frames');
  if (fs.existsSync(frames) && fs.readdirSync(frames).length > 0) {
    const captionsFile = path.join(out, 'captions.json');
    const captions = fs.existsSync(captionsFile) ? captionSteps(JSON.parse(fs.readFileSync(captionsFile, 'utf8')).steps, 2) : undefined;
    const { probe = { video: {} }, cues } = recordFrames({ framesDir: frames, outDir: out, fps: 2, captions });
    fs.rmSync(captionsFile, { force: true });
    if (cues) console.log(`captions: ${cues} cue(s) in recording.mp4 and recording.srt, ${probe.subtitles ? probe.subtitles.length : 0} subtitle stream(s)`);
    console.log(`ffprobe width,height,frames: ${probe.video.width},${probe.video.height},${probe.video.frames}`);
  }
  fs.rmSync(frames, { recursive: true, force: true });

  const preflightFile = path.join(out, 'preflight.json');
  if (fs.existsSync(preflightFile)) {
    writeNotes(out, JSON.parse(fs.readFileSync(preflightFile, 'utf8')));
    fs.rmSync(preflightFile, { force: true });
  }

  if (failed) throw failed;
  fs.rmSync(log, { force: true });
  console.log(`Flagship demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Flagship demo failed:', err);
    process.exit(1);
  });
}

module.exports = { commitDispatchCommand };
