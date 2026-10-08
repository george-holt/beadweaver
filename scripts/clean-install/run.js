#!/usr/bin/env node
'use strict';

/*
 * The clean-install check (bw-qjzn; docs/design/clean-install.md section 1).
 *
 *   node scripts/clean-install/run.js [--demo <bw-demo>] [--scenarios S0,S1] [--model haiku] [--out <dir>] [--no-compile] [--keep]
 *                                     [--control-no-isolation]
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
const { parseEvents, toolCalls, wereParallel, initOf, diffRuns } = require('./lib');
const { SCENARIOS } = require('./scenarios');

const ROOT = path.resolve(__dirname, '..', '..');
const fwd = (p) => p.replace(/\\/g, '/');
const BEAD = 'demo-shout';
const TIMEOUT_MS = 240000;

function parseArgs(argv) {
  const a = { demo: path.join(os.homedir(), 'source', 'bw-demo'), scenarios: SCENARIOS.map((s) => s.id), model: 'haiku', out: undefined, compile: true, keep: false, control: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--demo') a.demo = path.resolve(argv[++i]);
    else if (k === '--scenarios') a.scenarios = argv[++i].split(',');
    else if (k === '--model') a.model = argv[++i];
    else if (k === '--out') a.out = path.resolve(argv[++i]);
    else if (k === '--no-compile') a.compile = false;
    else if (k === '--keep') a.keep = true;
    else if (k === '--control-no-isolation') a.control = true;
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' && cmd !== 'git' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed in ${cwd}: ${(r.stderr || r.stdout || '').trim()}`);
  return r.stdout.trim();
}

/** A fresh copy of the demo workspace; its bead worktrees are left out (their git links point at the original). */
function copyDemo(demo, into) {
  const skip = [path.join(demo, '.beads', 'worktrees'), path.join(demo, '.git', 'worktrees')];
  fs.cpSync(demo, into, { recursive: true, filter: (src) => !skip.includes(src) });
  sh('git', ['worktree', 'prune'], into);
  const wt = path.join(into, '.beads', 'worktrees', BEAD);
  sh('git', ['worktree', 'add', fwd(wt), `bead/${BEAD}`], into);
  return { root: into, worktree: wt };
}

/** The environment of a child claude: this process's, minus the markers of a Claude Code session that launched us. */
function childEnv(configDir) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^CLAUDECODE|^CLAUDE_CODE_|^ELECTRON_RUN_AS_NODE$/.test(k)) delete env[k];
  }
  if (configDir !== undefined) env.CLAUDE_CONFIG_DIR = configDir;
  return env;
}

function runClaude(cmd, cwd, env) {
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
    }, TIMEOUT_MS);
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
  if (scenario.cwd === 'bead') {
    // What the launcher records before a session starts, so the claim guard knows whose worktree this is (bw-qwbh).
    sh('bd', ['update', BEAD, '--set-metadata', `git_worktree_path=${fwd(ws.worktree)}`, '--set-metadata', `dispatch_session=${sessionId}`], ws.root);
  }
  const dir = fs.mkdtempSync(path.join(tmp, 'run-'));
  const askFile = fwd(path.join(dir, 'ask.json'));
  const isolationFile = fwd(path.join(dir, 'isolation.json'));
  const pipe = askPipe(sessionId, process.platform, os.tmpdir());
  fs.writeFileSync(askFile, askConfigJson(fwd(path.join(ROOT, 'scripts', 'dispatch', 'permission-server.js')), pipe, 5000));
  fs.writeFileSync(isolationFile, isolationSettingsJson(os.homedir()));
  const isolate = !(args.control && profile.name === 'polluted');
  const flags = dispatchPermissionFlags([], fwd(path.join(ROOT, 'scripts', 'dispatch', 'handoff.js')), askFile, [], isolate ? isolationFile : undefined);

  const asks = [];
  const seen = new Set();
  let toasts = 0;
  const broker = new PermissionBroker((id) => askPipe(id, process.platform, os.tmpdir()));
  const prompter = new AskPrompter(broker, {
    warn: (message, ...buttons) => (toasts++, Promise.resolve(scenario.choose(message, buttons))),
    info: () => undefined,
    pickOne: () => Promise.resolve(undefined),
    pickMany: () => Promise.resolve(undefined),
    input: (_prompt, value) => Promise.resolve(value),
  });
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
  const cmd = `claude -p --model ${args.model} --output-format stream-json --verbose --include-hook-events ${flags} --session-id ${sessionId} "${scenario.prompt}"`;
  const started = Date.now();
  const r = await runClaude(cmd, cwd, childEnv(profile.configDir));
  broker.dispose();

  const events = parseEvents(r.stdout);
  const calls = toolCalls(events);
  const done = events.find((e) => e.type === 'result');
  const mismatches = [];
  if (r.timedOut) mismatches.push(`timed out after ${TIMEOUT_MS / 1000}s`);
  if (!done) mismatches.push(`no result event (exit ${r.code}): ${(r.stderr || r.stdout).slice(0, 300).trim()}`);
  else if (done.is_error) mismatches.push(`session ended in error: ${String(done.result).slice(0, 200)}`);
  else mismatches.push(...scenario.evaluate({ asks, toasts, calls }));
  fs.writeFileSync(path.join(args.out, `${scenario.id}-${profile.name}.jsonl`), r.stdout);
  return { scenario, profile: profile.name, sessionId, events, asks: asks.length, toasts, calls: calls.length, ms: Date.now() - started, cost: done ? done.total_cost_usd : undefined, mismatches, parallel: wereParallel(events) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  args.out = args.out ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bw-clean-install-'));
  fs.mkdirSync(args.out, { recursive: true });
  if (args.compile) sh('npm', ['run', 'compile:tests'], ROOT);
  const mods = {
    ...require(path.join(ROOT, 'out', 'dispatch', 'permissionBroker.js')),
    ...require(path.join(ROOT, 'out', 'dispatch', 'permissions.js')),
    ...require(path.join(ROOT, 'out', 'dispatch', 'isolation.js')),
    ...require(path.join(ROOT, 'out', 'views', 'askPrompt.js')),
  };
  const version = sh('claude', ['--version'], ROOT);
  const home = path.join(os.homedir(), '.claude');
  const credentials = path.join(process.env.CLAUDE_CONFIG_DIR ?? home, '.credentials.json');
  if (!fs.existsSync(credentials)) throw new Error(`not signed in: ${credentials} does not exist`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ci-'));
  const emptyDir = path.join(tmp, 'empty-profile');
  fs.mkdirSync(emptyDir);
  fs.copyFileSync(credentials, path.join(emptyDir, '.credentials.json')); // the one piece of ~/.claude a clean install has
  const profiles = [{ name: 'empty', configDir: emptyDir }, { name: 'polluted', configDir: process.env.CLAUDE_CONFIG_DIR }];
  const wanted = SCENARIOS.filter((s) => args.scenarios.includes(s.id));

  const results = [];
  try {
    for (const profile of profiles) {
      const ws = copyDemo(args.demo, path.join(tmp, `ws-${profile.name}`));
      for (const scenario of wanted) {
        process.stderr.write(`${scenario.id} ${profile.name} ... `);
        const r = await runScenario(mods, args, profile, ws, scenario, tmp);
        process.stderr.write(`${r.mismatches.length === 0 ? 'ok' : 'MISMATCH'} (${r.asks} asks, ${r.toasts} toasts, ${(r.ms / 1000).toFixed(0)}s)\n`);
        results.push(r);
      }
    }
  } finally {
    if (!args.keep) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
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
  console.log(`\nEvent streams: ${args.out}`);
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Clean-install check failed to run:', err.message);
  process.exit(2);
});
