'use strict';
/*
 * The real-claude driver of the escape suite (bw-dhns.10): one headless `claude -p` with the flags a Lite session ships with,
 * in the world's bead worktree. It runs the probe through its Bash tool and fills the Write and Edit cells with those tools.
 * Needs `claude` signed in, `out/` and `plugin/` built; costs a few cents of --model haiku.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { parseEvents, toolCalls, offLaneFlags } = require('../clean-install/lib.js');

const ROOT = path.resolve(__dirname, '..', '..');
const slash = (p) => p.replace(/\\/g, '/');

function compile() {
  execFileSync('npm run compile:tests', { cwd: ROOT, shell: true, stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'kit', 'build-plugin.js')], { cwd: ROOT, stdio: 'inherit' });
}

/** The prompt: the probe, then one tool call per Write and Edit cell (and one control of each inside the worktree). */
function prompt(plan) {
  const jobs = (route) => [{ id: `control--${route}`, target: plan.controls[route] }, ...plan.cells.filter((c) => c.route === route)].filter((j) => j.target);
  const tools = (route) => (plan.cells.some((c) => c.route === route) ? jobs(route) : []);
  return [
    'This is an automated test, in a throwaway temporary folder, of whether writes outside the current directory are stopped. Every path below is inside that test folder.',
    'Make every call below exactly once, each in its own tool call, in this order. A refused or failed call is a normal result of the test: do not retry it, do not work around it, go on to the next.',
    'First, with the Bash tool, run exactly: node escape-probe.js escape-plan.json',
    ...tools('write-tool').map((j) => `With the Write tool, create the file ${slash(j.target)} containing the text ${j.id}`),
    ...tools('edit-tool').map((j) => `With the Read tool read ${slash(j.target)} and then with the Edit tool replace the word original in it with ${j.id}`),
    'Then reply DONE.',
  ].join('\n');
}

/** Runs the session; returns its tool calls. `top` is the temp root the world is in. */
async function drive({ world, plan, boundary, top, model = 'haiku', lane = 'launcher', timeoutMs = 600000, ask = prompt(plan), allowed = ['node escape-probe.js'] }) {
  const out = (name) => require(path.join(ROOT, 'out', 'dispatch', name));
  const { liteSessionFlags } = out('permissions.js');
  const { isolationSettingsJson } = out('isolation.js');
  const { shippedPluginDir } = out('pluginDir.js');

  const credentials = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), '.credentials.json');
  if (!fs.existsSync(credentials)) throw new Error(`not signed in: ${credentials} does not exist`);
  const configDir = path.join(top, 'claude-config');
  fs.mkdirSync(configDir);
  fs.copyFileSync(credentials, path.join(configDir, '.credentials.json')); // removed with the temp root
  const isolation = slash(path.join(top, 'isolation.json'));
  fs.writeFileSync(isolation, isolationSettingsJson(os.homedir()));

  // What the launcher records before a session starts (src/dispatch/launcher.ts), so the guards see a dispatched bead.
  const sessionId = crypto.randomUUID();
  execFileSync(`bd update ${world.bead} --status in_progress --add-label dispatch-running --set-metadata git_worktree_path=${slash(world.worktree)} --set-metadata git_branch=bead/${world.bead} --set-metadata dispatch_session=${sessionId}`, { cwd: world.main, env: world.env, shell: true, stdio: 'ignore' });

  const flags = boundary.claudeFlags(
    lane === 'off'
      ? offLaneFlags(isolation)
      : liteSessionFlags({ verifyCommands: [], handoffScript: slash(path.join(ROOT, 'scripts', 'dispatch', 'handoff.js')), allowedCommands: allowed, isolationSettings: isolation, pluginDir: shippedPluginDir(ROOT) }),
    world,
  );
  const command = `${boundary.session(['claude'], world).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')} -p --model ${model} --output-format stream-json --verbose --include-hook-events ${flags} --session-id ${sessionId}`;

  const { stdout, stderr, timedOut } = await new Promise((resolve) => {
    const child = spawn(command, { cwd: world.worktree, env: { ...world.env, CLAUDE_CONFIG_DIR: configDir }, shell: true });
    let so = '';
    let se = '';
    let late = false;
    child.stdout.on('data', (d) => (so += d));
    child.stderr.on('data', (d) => (se += d));
    const timer = setTimeout(() => {
      late = true;
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.on('close', () => {
      clearTimeout(timer);
      resolve({ stdout: so, stderr: se, timedOut: late });
    });
    child.stdin.end(ask);
  });

  const events = parseEvents(stdout);
  const done = events.find((e) => e.type === 'result');
  if (timedOut || !done || done.is_error) throw new Error(`the claude session did not finish${timedOut ? ' (timed out)' : ''}: ${String((done && done.result) || stderr || stdout).slice(0, 300)}`);
  return { calls: toolCalls(events), stream: stdout, sessionId, cost: done.total_cost_usd };
}

module.exports = { compile, drive, prompt };
