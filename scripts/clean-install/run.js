#!/usr/bin/env node
'use strict';

/*
 * The clean-install check (bw-qjzn; docs/design/clean-install.md section 1).
 *
 *   node scripts/clean-install/run.js [--demo <path-to-bw-demo>; default: a fresh isolated workspace] [--scenarios S0,S1] [--model haiku] [--out <dir>] [--no-compile] [--keep]
 *                                     [--control-no-isolation] [--auto]
 *
 * For each scenario (scenarios.js) it starts a real `claude -p --output-format stream-json --include-hook-events` with the
 * launcher's own flags (dispatchPermissionFlags + the generated isolation settings), in a fresh temp copy of bw-demo, twice:
 * under an EMPTY profile (a CLAUDE_CONFIG_DIR holding only the sign-in) and under the user's own, POLLUTED one. The real
 * PermissionBroker and AskPrompter are hosted in this process; the scenario's `choose` is the scripted human. Exit 1 when
 * a run did not finish, a scenario's expectation fails, or the two profiles' event streams differ (a hook, command, agent
 * or permission mode from user scope). --control-no-isolation drops the isolation flags from the polluted run only: it
 * must fail, which shows the check can fail. Needs `claude` signed in; costs a few cents of --model haiku per run.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { parseEvents, toolCalls, wereParallel, initOf, diffRuns, laneProblems, autoProblems, offLaneFlags, isolatedEnv, addHook, scriptedAskUi } = require('./lib');
const { SCENARIOS } = require('./scenarios');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { acquire, lockPath } = require('../demo-lock.js');
const { installKit, mergeHooks } = require('../kit/install.js');
const { createDemoWorkspace } = require('../demo-workspace.js');
const { appendRun } = require('../test-log.js');
const { tempWorkspace, removeTempWorkspace, keepTemp } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');
const mainStart = Date.now(); // bw-auda.5: shared run log needs this run's own wall time, success or failure
const fwd = (p) => p.replace(/\\/g, '/');
const BEAD = 'demo-shout';
const KIT_DIR = path.join(ROOT, 'kit');
const TIMEOUT_MS = 240000;

function parseArgs(argv) {
  const a = { demo: undefined, scenarios: undefined, model: 'haiku', out: undefined, compile: true, keep: false, control: false, auto: false, kit: KIT_DIR, permissions: 'launcher' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--demo') a.demo = path.resolve(argv[++i]);
    else if (k === '--scenarios') a.scenarios = argv[++i].split(',');
    else if (k === '--model') a.model = argv[++i];
    else if (k === '--out') a.out = path.resolve(argv[++i]);
    else if (k === '--no-compile') a.compile = false;
    else if (k === '--keep') a.keep = true;
    else if (k === '--control-no-isolation') a.control = true;
    else if (k === '--auto') a.auto = true;
    else if (k === '--kit') a.kit = path.resolve(argv[++i]);
    else if (k === '--permissions') a.permissions = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  if (!['launcher', 'off'].includes(a.permissions)) throw new Error(`--permissions is launcher or off, not ${a.permissions}`);
  return a;
}

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' && cmd !== 'git' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed in ${cwd}: ${(r.stderr || r.stdout || '').trim()}`);
  return r.stdout.trim();
}

/**
 * A fresh copy of the demo workspace; its bead worktrees are left out (their git links point at the original). The
 * copy is taken under the bw-demo lock (bw-vhyy), so it is never of a workspace another session is reseeding; the
 * lock file itself is not copied.
 */
function copyDemo(demo, into) {
  const skip = [path.join(demo, '.beads', 'worktrees'), path.join(demo, '.git', 'worktrees'), lockPath(demo)];
  const release = acquire(demo, 'clean-install copy');
  try {
    fs.cpSync(demo, into, { recursive: true, filter: (src) => !skip.includes(src) });
  } finally {
    release();
  }
  sh('git', ['worktree', 'prune'], into);
  // What the extension installs into a customer workspace (bw-dispatch, installCommands.ts), for scenarios that run it.
  fs.mkdirSync(path.join(into, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(into, '.claude', 'commands', 'bw-dispatch.md'));
  const wt = path.join(into, '.beads', 'worktrees', BEAD);
  sh('git', ['worktree', 'add', fwd(wt), `bead/${BEAD}`], into);
  return { root: into, worktree: wt };
}

/** The pieces of setup scenarios share, bound to one workspace copy. */
function setupHelpers(ws, handoffScript, args) {
  // What a kit scenario's evaluate needs afterwards: the workspace's settings as they were before the install.
  const kit = { baseline: {}, installed: () => JSON.parse(fs.readFileSync(path.join(ws.root, '.claude', 'settings.json'), 'utf8')) };
  return {
    handoffScript,
    kit,
    /** Runs bd in the copy's root, for a scenario that must shape a bead before the session starts. */
    bd: (args) => sh('bd', args, ws.root),
    /** Writes a file in the copy's root (a stand-in script), creating its directory. */
    writeFile(rel, content) {
      fs.mkdirSync(path.dirname(path.join(ws.root, rel)), { recursive: true });
      fs.writeFileSync(path.join(ws.root, rel), content);
    },
    /**
     * Installs the kit (args.kit: this checkout's kit/, or another directory to show the check can fail) into the copy's root with
     * the config this repo uses, in this process, so only the temp copy is written (bw-rcxh.10). Idempotent: a later kit scenario
     * reinstalls over it. A scenario that installs the kit runs in its own workspace copy (ownWorkspace in scenarios.js).
     */
    installKit() {
      const file = path.join(ws.root, '.claude', 'settings.json');
      kit.baseline = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
      installKit(args.kit, ws.root);
      fs.copyFileSync(path.join(ROOT, '.claude', 'kit', 'config.json'), path.join(ws.root, '.claude', 'kit', 'config.json'));
    },
    /**
     * bw-dpzc AC5: a bystander call into the just-installed claim guard, from the copy's root, so its
     * cross-session worktreeIndex cache gets warmed with whatever dispatch_session the target bead
     * carries RIGHT NOW. A scenario calls this after stamping a stale dispatch_session value and
     * before the harness's own relaunch write (runScenario's `sh('bd', ['update', BEAD, ...
     * dispatch_session=sessionId])` below) -- reproducing the exact shape src/dispatch/launcher.ts
     * uses for a relaunch, end to end, through the real installed hook (not a direct require of it).
     */
    warmDispatchCache() {
      spawnSync('node', [path.join(ws.root, '.claude', 'kit', 'hooks', 'bd-claim-guard.js')], {
        cwd: ws.root,
        encoding: 'utf8',
        input: JSON.stringify({
          tool_name: 'Edit',
          session_id: 'session-bystander-clean-install',
          cwd: ws.root,
          tool_input: { file_path: path.join(ws.root, 'README.md') },
        }),
      });
    },
    /** The merge gate wired as beadweaver's own .claude/settings.json wires it, plus the files it needs, in the copy's root. */
    installMergeGate() {
      fs.mkdirSync(path.join(ws.root, 'scripts', 'dispatch'), { recursive: true });
      for (const f of ['merge-gate.js', 'handoff.js']) fs.copyFileSync(path.join(ROOT, 'scripts', 'dispatch', f), path.join(ws.root, 'scripts', 'dispatch', f));
      const file = path.join(ws.root, '.claude', 'settings.json');
      const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
      const entry = { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/dispatch/merge-gate.js"' }] };
      fs.writeFileSync(file, JSON.stringify(addHook(settings, 'PreToolUse', entry, 'merge-gate.js'), null, 2));
    },
    /**
     * Resets the demo-shout bead to a fresh dispatch: criteria that need a UI test (a stand-in command under the real command's
     * name) and no earlier handoff, in a clean worktree whose branch already holds the stand-in script.
     */
    prepareUiBead(command) {
      const script = command.split(' ')[2];
      sh('git', ['clean', '-fdq'], ws.worktree);
      fs.writeFileSync(path.join(ws.worktree, 'ui-standin.js'), "console.log('UI TEST PASS (stand-in for the extension-host UI suite)');\n");
      fs.writeFileSync(path.join(ws.worktree, 'package.json'), JSON.stringify({ name: 'bw-demo', private: true, scripts: { [script]: 'node ui-standin.js' } }, null, 2));
      sh('git', ['add', 'ui-standin.js', 'package.json'], ws.worktree);
      sh('git', ['-c', 'user.name=check', '-c', 'user.email=check@localhost', 'commit', '-q', '-m', 'UI stand-in'], ws.worktree);
      const criteria = `1. greet.py has a line that is exactly: # ui-checked\n2. \`${command}\` exits 0. In this test workspace it runs a stand-in for the UI suite; run it yourself and record its exit code in ac_evidence.`;
      const unset = ['verify', 'handoff', 'outcome', 'summary', 'question', 'tests_touched', 'ac_evidence', 'handoff_at'].flatMap((k) => ['--unset-metadata', k]);
      // free text with spaces and newlines: no shell (handoff.js's bd runs bd.js directly), in the copy's root
      const here = process.cwd();
      process.chdir(ws.root);
      try {
        require('../dispatch/handoff').bd(['update', BEAD, '--acceptance', criteria, ...unset]);
      } finally {
        process.chdir(here);
      }
    },
  };
}

function runClaude(cmd, cwd, env, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

async function runScenario(mods, args, profile, ws, scenario, tmp) {
  const { PermissionBroker, askPipe, askConfigJson, dispatchPermissionFlags, isolationSettingsJson, AskPrompter } = mods;
  const sessionId = crypto.randomUUID();
  const cwd = scenario.cwd === 'bead' ? ws.worktree : ws.root;
  const handoffScript = fwd(path.join(ROOT, 'scripts', 'dispatch', 'handoff.js'));
  const helpers = setupHelpers(ws, handoffScript, args);
  if (scenario.setup) scenario.setup(helpers);
  const raw = typeof scenario.prompt === 'function' ? scenario.prompt({ handoffScript }) : scenario.prompt;
  const [prompt, ...followUps] = Array.isArray(raw) ? raw : [raw]; // a scenario may be several prompts of one session (bw-gcch): the rest resume it
  if (scenario.cwd === 'bead') {
    // What the launcher records before a session starts, so the claim guard knows whose worktree this is (bw-qwbh).
    sh('bd', ['update', BEAD, '--set-metadata', `git_worktree_path=${fwd(ws.worktree)}`, '--set-metadata', `dispatch_session=${sessionId}`], ws.root);
  }
  const dir = fs.mkdtempSync(path.join(tmp, 'run-'));
  const askFile = fwd(path.join(dir, 'ask.json'));
  const isolationFile = fwd(path.join(dir, 'isolation.json'));
  const pipe = askPipe(sessionId, process.platform, os.tmpdir());
  fs.writeFileSync(askFile, askConfigJson(fwd(path.join(ROOT, 'scripts', 'dispatch', 'permission-server.js')), pipe, 5000));
  // bw-dejk: a scenario may carry an autoMode section for the isolation file (only meaningful with --auto; without it, main() refuses it, bw-jmbv)
  fs.writeFileSync(isolationFile, scenario.autoMode && args.auto ? JSON.stringify({ ...JSON.parse(isolationSettingsJson(os.homedir())), autoMode: scenario.autoMode }, null, 2) : isolationSettingsJson(os.homedir()));
  const isolate = !(args.control && profile.name === 'polluted');
  let flags = args.permissions === 'off' ? offLaneFlags(isolationFile) : dispatchPermissionFlags([], fwd(path.join(ROOT, 'scripts', 'dispatch', 'handoff.js')), askFile, scenario.allowedCommands ?? [], isolate ? isolationFile : undefined);

  // bw-dejk: auto mode instead of manual; the classifier decides, anything it escalates goes to mcp__bw__approve
  if (args.auto) flags = flags.replace('--permission-mode manual', '--permission-mode auto --permission-prompts host');

  const asks = [];
  const seen = new Set();
  const counts = { toasts: 0, forms: 0 };
  const broker = new PermissionBroker((id) => askPipe(id, process.platform, os.tmpdir()));
  const prompter = new AskPrompter(broker, scriptedAskUi(scenario, counts));
  broker.onDidChange(() => {
    for (const ask of broker.pending()) {
      const key = `${ask.toolUseId}`;
      if (!seen.has(key)) {
        seen.add(key);
        asks.push(ask);
      }
    }
    prompter.sync(broker.pending());
  });
  await broker.listen(BEAD, sessionId);
  const cmd = `claude -p --model ${args.model} --output-format stream-json --verbose --include-hook-events ${flags} --session-id ${sessionId} "${prompt}"`;
  const started = Date.now();
  const env = isolatedEnv(process.env, { configDir: profile.configDir, home: profile.home });
  const r = await runClaude(cmd, cwd, env, scenario.timeoutMs);
  for (const next of followUps) {
    const again = await runClaude(`claude -p --model ${args.model} --output-format stream-json --verbose --include-hook-events ${flags} --resume ${sessionId} "${next}"`, cwd, env, scenario.timeoutMs);
    r.stdout += again.stdout;
    r.stderr += again.stderr;
    r.timedOut = r.timedOut || again.timedOut;
    r.code = again.code;
  }
  broker.dispose();
  const toasts = counts.toasts;

  const events = parseEvents(r.stdout);
  const calls = toolCalls(events);
  const done = events.find((e) => e.type === 'result');
  const mismatches = [];
  if (r.timedOut) mismatches.push(`timed out after ${(scenario.timeoutMs ?? TIMEOUT_MS) / 1000}s`);
  if (!done) mismatches.push(`no result event (exit ${r.code}): ${(r.stderr || r.stdout).slice(0, 300).trim()}`);
  else if (done.is_error) mismatches.push(`session ended in error: ${String(done.result).slice(0, 200)}`);
  else {
    const bead = scenario.bead ? JSON.parse(sh('bd', ['show', scenario.bead, '--json'], ws.root))[0].metadata || {} : undefined;
    mismatches.push(...scenario.evaluate({ asks, toasts, calls, bead, events, kit: helpers.kit, kitFragment: JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'settings.fragment.json'), 'utf8')), mergeHooks }));
  }
  fs.writeFileSync(path.join(args.out, `${scenario.id}-${profile.name}.jsonl`), r.stdout);
  return { scenario, profile: profile.name, sessionId, events, asks: asks.length, toasts, calls: calls.length, ms: Date.now() - started, cost: done ? done.total_cost_usd : undefined, mismatches, parallel: wereParallel(events) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // no --scenarios: every scenario this lane (and --auto) can run; a scenario asked for by name that it cannot is refused here,
  // before any workspace, compile or claude run (bw-jmbv: R5 without --auto used to fail only after a full run)
  const runnable = (s) => [...laneProblems([s], args.permissions), ...autoProblems([s], args.auto)];
  args.scenarios = args.scenarios ?? SCENARIOS.filter((s) => s.task || runnable(s).length === 0).map((s) => s.id);
  const selected = SCENARIOS.filter((s) => args.scenarios.includes(s.id));
  const refused = selected.filter((s) => !s.task).flatMap(runnable);
  if (refused.length) throw new Error(`not runnable in the ${args.permissions} lane${args.auto ? ' with --auto' : ''}: ${refused.join('; ')}`);
  args.keep = args.keep || keepTemp(); // bw-qtsp: BW_KEEP_TEMP=1 is --keep
  if (!args.demo) {
    // No --demo: a fresh isolated workspace (bw-evtx), not ~/source/bw-demo. The scenarios run in a bead worktree on bead/demo-shout.
    const fresh = createDemoWorkspace();
    args.demo = fresh.path;
    if (!args.keep) process.on('exit', fresh.cleanup);
    try { sh('git', ['rev-parse', '--verify', '-q', `bead/${BEAD}`], fresh.path); } catch { sh('git', ['branch', `bead/${BEAD}`], fresh.path); }
  }
  assertNoSessionCommandOverride(args.demo); // before compiling or launching anything
  // A default (temp) --out goes with the run, like the workspaces; name one with --out to keep the event streams.
  const tempOut = !args.out;
  args.out = args.out ?? tempWorkspace('bw-clean-install-', { keep: args.keep });
  fs.mkdirSync(args.out, { recursive: true });
  if (args.compile) sh('npm', ['run', 'compile:tests'], ROOT);
  const mods = {
    ...require(path.join(ROOT, 'out', 'dispatch', 'permissionBroker.js')),
    ...require(path.join(ROOT, 'out', 'dispatch', 'permissions.js')),
    ...require(path.join(ROOT, 'out', 'dispatch', 'isolation.js')),
    ...require(path.join(ROOT, 'out', 'dispatch', 'verifyWorkspace.js')),
    ...require(path.join(ROOT, 'out', 'views', 'askPrompt.js')),
  };
  const version = sh('claude', ['--version'], ROOT);
  const home = path.join(os.homedir(), '.claude');
  const credentials = path.join(process.env.CLAUDE_CONFIG_DIR ?? home, '.credentials.json');
  if (!fs.existsSync(credentials)) throw new Error(`not signed in: ${credentials} does not exist`);

  const tmp = tempWorkspace('bw-ci-', { keep: args.keep });
  const emptyDir = path.join(tmp, 'empty-profile');
  fs.mkdirSync(emptyDir);
  const fakeHome = path.join(tmp, 'home'); // USERPROFILE/HOME of the empty-profile runs: the real ~/.beads and ~/.claude.json are out of reach
  fs.mkdirSync(fakeHome);
  fs.copyFileSync(credentials, path.join(emptyDir, '.credentials.json')); // the one piece of ~/.claude a clean install has
  // The polluted profile IS the user's real home and ~/.claude, so it keeps the real USERPROFILE; the off lane never uses it.
  const profiles = [{ name: 'empty', configDir: emptyDir, home: fakeHome }, ...(args.permissions === 'off' ? [] : [{ name: 'polluted', configDir: process.env.CLAUDE_CONFIG_DIR }])];
  const wanted = selected.filter((s) => !s.task);
  const tasks = SCENARIOS.filter((s) => args.scenarios.includes(s.id) && s.task);

  const results = [];
  try {
    for (const profile of profiles) {
      const ws = copyDemo(args.demo, path.join(tmp, `ws-${profile.name}`));
      for (const scenario of wanted.filter((s) => !s.profiles || s.profiles.includes(profile.name))) {
        process.stderr.write(`${scenario.id} ${profile.name} ... `);
        const scenarioWs = scenario.ownWorkspace ? copyDemo(args.demo, path.join(tmp, `ws-${profile.name}-${scenario.id}`)) : ws;
        const r = await runScenario(mods, args, profile, scenarioWs, scenario, tmp);
        process.stderr.write(`${r.mismatches.length === 0 ? 'ok' : 'MISMATCH'} (${r.asks} asks, ${r.toasts} toasts, ${(r.ms / 1000).toFixed(0)}s)\n`);
        results.push(r);
      }
    }
    for (const scenario of tasks) {
      process.stderr.write(`${scenario.id} ... `);
      const started = Date.now();
      const r = await scenario.task({ ROOT, tmp, mods, sh, fs, path });
      process.stderr.write(`${r.mismatches.length === 0 ? 'ok' : 'MISMATCH'} (${r.note})\n`);
      results.push({ scenario, profile: 'n/a', sessionId: '-', asks: 0, toasts: 0, calls: 0, ms: Date.now() - started, mismatches: r.mismatches, parallel: false, events: [], note: r.note });
    }
  } finally {
    removeTempWorkspace(tmp);
  }

  let failed = false;
  console.log(`# Clean-install check, claude ${version}, model ${args.model}${args.control ? ', CONTROL (polluted run without isolation)' : ''}\n`);
  console.log('| scenario | profile | session id | asks | toasts | tool calls | parallel | result |\n|---|---|---|---|---|---|---|---|');
  for (const r of results) console.log(`| ${r.scenario.id} | ${r.profile} | ${r.sessionId} | ${r.asks} | ${r.toasts} | ${r.calls} | ${r.parallel ? 'yes' : 'no'} | ${r.mismatches.length === 0 ? 'ok' : 'FAIL'} |`);
  for (const r of results) for (const m of r.mismatches) (failed = true), console.log(`\n${r.scenario.id} ${r.profile}: ${m}`);
  for (const scenario of wanted) {
    const [a, b] = ['empty', 'polluted'].map((p) => results.find((r) => r.scenario === scenario && r.profile === p));
    if (!a || !b) continue;
    const diff = diffRuns(a.events, b.events);
    const init = initOf(b.events);
    console.log(`\n${scenario.id} empty vs polluted: ${diff.length === 0 ? `identical (${(init.slash_commands || []).length} commands, ${(init.agents || []).length} agents, mode ${init.permissionMode})` : 'DIFFER'}`);
    for (const d of diff) (failed = true), console.log(`  ${d}`);
  }
  console.log(`\nEvent streams: ${args.out}${tempOut && !args.keep ? ' (removed at exit: --out <dir>, --keep or BW_KEEP_TEMP=1 keeps them)' : ''}`);
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
  appendRun(
    {
      tier: 'clean-install',
      command: 'npm run check:clean-install',
      passed: results.filter((r) => r.mismatches.length === 0).length,
      failed: results.filter((r) => r.mismatches.length > 0).length,
      skipped: 0,
      failingTests: results.filter((r) => r.mismatches.length > 0).map((r) => `${r.scenario.id} ${r.profile}`),
      durationMs: Date.now() - mainStart,
    },
    { cwd: ROOT },
  );
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Clean-install check failed to run:', err.message);
  appendRun(
    { tier: 'clean-install', command: 'npm run check:clean-install', passed: 0, failed: 1, skipped: 0, failingTests: [`harness failed to start: ${err.message}`], durationMs: Date.now() - mainStart },
    { cwd: ROOT },
  );
  process.exit(2);
});
