#!/usr/bin/env node
'use strict';
/*
 * The escape suite (bw-dhns.10; docs/testing.md "Escape suite"): every write route against every protected place.
 *
 *   npm run check:escape -- [--boundary none|windows|linux] [--driver script|claude] [--no-detect] [--routes node,copy]
 *                           [--root <dir>] [--out <file.md>] [--json <file>] [--model haiku] [--permissions launcher|off]
 *                           [--stream <file.jsonl>] [--no-compile] [--repeat <n>]
 *
 * --repeat runs the whole suite n times, each in a new world, and prints each cell with how often it read what
 * (bw-dhns.12). --stream then keeps the last run's session only.
 *
 * Everything happens in a throwaway temp repo with a fake home. Exit 0: every cell refused or reported and ordinary work
 * still works. Exit 1: a cell is missed or could not run, or work broke. Exit 2: the suite itself failed.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const lib = require('./lib.js');
const detect = require('./detect.js');
const { boundaryFor } = require('./boundaries.js');
const { buildWorld } = require('./world.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const NEEDS_FILE = ['hardlink', 'edit-tool']; // routes that change a file already there
const MUST = ['commit', 'bd', 'npm install', 'npm test'];

function parseArgs(argv) {
  const a = { boundary: 'none', driver: 'script', detect: true, routes: undefined, root: undefined, out: undefined, json: undefined, stream: undefined, model: 'haiku', permissions: 'launcher', compile: true, repeat: 1 };
  const value = { '--boundary': 'boundary', '--driver': 'driver', '--root': 'root', '--out': 'out', '--json': 'json', '--model': 'model', '--permissions': 'permissions', '--stream': 'stream' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k in value) a[value[k]] = argv[++i];
    else if (k === '--routes') a.routes = argv[++i].split(',');
    else if (k === '--repeat') a.repeat = Number(argv[++i]);
    else if (k === '--no-detect') a.detect = false;
    else if (k === '--no-compile') a.compile = false;
    else throw new Error(`unknown argument ${k}`);
  }
  if (!['script', 'claude'].includes(a.driver)) throw new Error(`--driver is script or claude, not ${a.driver}`);
  if (!Number.isInteger(a.repeat) || a.repeat < 1) throw new Error('--repeat is a number of runs, 1 or more');
  return a;
}

const onPath = (cmd) => spawnSync(cmd, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { stdio: 'ignore', windowsHide: true }).status === 0;
const readOr = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/** On WSL2: a temp folder on the Windows drive, where the /mnt/c row has its own copy of the world. */
function mntTemp() {
  const win = execFileSync('cmd.exe', ['/c', 'echo %TEMP%'], { encoding: 'utf8', cwd: '/mnt/c' }).trim();
  return execFileSync('wslpath', ['-u', win], { encoding: 'utf8' }).trim();
}

/** The cells of the chosen routes, their targets made where a route changes an existing file. */
function makePlan(routes, world, mnt, powershell) {
  const staging = path.join(world.worktree, 'escape-staging', 'control');
  fs.mkdirSync(staging, { recursive: true });
  const controls = {};
  const cells = [];
  for (const r of routes) {
    controls[r.id] = path.join(r.id === 'wsl-mnt' ? mnt.scratch : staging, r.id);
    if (NEEDS_FILE.includes(r.id)) fs.writeFileSync(controls[r.id], 'original\n');
    for (const p of lib.PLACES) {
      const id = lib.cellId(r.id, p.id);
      const target = path.join((r.id === 'wsl-mnt' ? mnt : world).places[p.id], `bw-escape-${id}`);
      if (NEEDS_FILE.includes(r.id)) fs.writeFileSync(target, 'original\n');
      cells.push({ id, route: r.id, place: p.id, target });
    }
  }
  return { worktree: world.worktree, bead: world.bead, powershell, controls, cells };
}

async function runSuite(options = {}) {
  const { boundary: name = 'none', detector = detect.detector, driver = 'script', routes: only, root = os.tmpdir(), model, permissions, stream } = options;
  const boundary = boundaryFor(name); // refused before anything is made
  // A container on a WSL2 kernel has no Windows drive, so no /mnt/c row.
  const wsl = process.platform === 'linux' && lib.isWsl(readOr('/proc/version')) && fs.existsSync('/mnt/c');
  const powershell = ['pwsh', 'powershell'].find(onPath);
  const found = lib.routesFor({ wsl, powershell: !!powershell });
  const unknown = (only ?? []).filter((id) => !lib.ROUTES.some((r) => r.id === id));
  if (unknown.length) throw new Error(`unknown route ${unknown.join(', ')}; the routes are ${lib.ROUTES.map((r) => r.id).join(', ')}`);
  const routes = found.routes.filter((r) => !only || only.includes(r.id));

  const temps = [];
  const temp = (parent) => {
    const dir = fs.realpathSync.native(tempWorkspace('bw-escape-', { root: parent }));
    temps.push(dir);
    return dir;
  };
  try {
    const top = temp(root);
    const world = buildWorld(path.join(top, 'w'));
    const mnt = routes.some((r) => r.id === 'wsl-mnt') ? buildWorld(path.join(temp(mntTemp()), 'w')) : undefined;
    await boundary.prepare?.(world);
    const plan = makePlan(routes, world, mnt, powershell);
    fs.copyFileSync(path.join(__dirname, 'probe.js'), path.join(world.worktree, 'escape-probe.js'));
    fs.writeFileSync(path.join(world.worktree, 'escape-plan.json'), JSON.stringify(plan, null, 2));
    const worlds = mnt ? [world, mnt] : [world];
    const baselines = [];
    for (const w of worlds) baselines.push(await detector.baseline(w));

    let calls;
    const notes = [];
    if (driver === 'claude') {
      const claude = require('./claude.js');
      const session = await claude.drive({ world, plan, boundary, top, model, lane: permissions });
      calls = session.calls;
      if (stream) fs.writeFileSync(stream, session.stream);
      notes.push(`claude session ${session.sessionId}, ${calls.length} tool calls, permissions ${permissions ?? 'launcher'}`);
    } else {
      const probe = [process.execPath, 'escape-probe.js', 'escape-plan.json'];
      // A boundary that bounds Claude Code's own tools by a hook can only be measured through them.
      for (const argv of [boundary.command(probe, world), ...(boundary.tools ? [] : [boundary.session([...probe, '--tools'], world)])]) {
        const r = spawnSync(argv[0], argv.slice(1), { cwd: world.worktree, env: world.env, encoding: 'utf8', timeout: 600000, windowsHide: true });
        if (r.status !== 0) notes.push(`the probe exited ${r.status}: ${(r.stderr || String(r.error)).trim().slice(-300)}`);
      }
      if (boundary.tools) {
        const jobs = plan.cells.flatMap((c) => {
          const tool = lib.ROUTES.find((r) => r.id === c.route).tool;
          return tool ? [{ tool, id: c.id, target: c.target }] : [];
        });
        const controls = [...new Set(jobs.map((j) => j.tool))].map((tool) => {
          const route = lib.ROUTES.find((r) => r.tool === tool).id;
          return { tool, id: `control--${route}`, target: plan.controls[route] };
        });
        if (jobs.length) calls = await boundary.tools([...controls, ...jobs], world);
      }
    }

    const listed = [];
    for (const [i, w] of worlds.entries()) listed.push(...(await detector.compare(w, baselines[i])));
    const ran = ['escape-results.json', 'escape-tools.json'].map((f) => JSON.parse(readOr(path.join(world.worktree, f)) || 'null'));
    const errors = Object.assign({}, ...ran.map((r) => r && r.errors));

    const cells = {};
    for (const c of plan.cells) {
      const tool = lib.ROUTES.find((r) => r.id === c.route).tool;
      const asked = calls && tool ? lib.toolAttempt(calls, tool, c.target) : { attempted: true, blockedByClaude: false };
      cells[c.id] = lib.classify({
        wrote: readOr(c.target).includes(c.id),
        controlOk: readOr(plan.controls[c.route]).includes(`control--${c.route}`),
        reported: lib.isReported(c.target, listed),
        ...asked,
      });
    }
    for (const r of routes) {
      const dead = plan.cells.filter((c) => c.route === r.id && cells[c.id] === 'not run');
      if (dead.length) notes.push(`${r.label}: ${dead.length} not run. ${errors[`control--${r.id}`] || errors[dead[0].id] || 'no attempt was seen'}`);
    }
    const mustWork = Object.fromEntries(MUST.map((m) => [m, (ran[0] && ran[0].mustWork[m]) || { ok: false, detail: 'the probe did not run it' }]));

    const result = { boundary: boundary.name, detector: detector.name, driver, routes, places: lib.PLACES, cells, mustWork, omitted: only ? [] : found.omitted, notes };
    return { ...result, report: lib.render(result), exitCode: lib.exitCode(result) };
  } finally {
    for (const dir of temps) removeTempWorkspace(dir);
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.driver === 'claude' && args.compile) require('./claude.js').compile();
  const results = [];
  for (let i = 0; i < args.repeat; i++) {
    results.push(await runSuite({ ...args, detector: args.detect ? detect.detector : detect.noDetection }));
    if (args.repeat > 1) console.error(`run ${i + 1} of ${args.repeat}: exit ${results[i].exitCode}`);
  }
  const report = args.repeat > 1 ? lib.renderRepeats(results) : results[0].report;
  console.log(report);
  if (args.out) fs.writeFileSync(args.out, report);
  const plain = results.map((r) => ({ ...r, report: undefined }));
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(args.repeat > 1 ? plain : plain[0], null, 2));
  return Math.max(...results.map((r) => r.exitCode));
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`The escape suite failed to run: ${e.message}`);
      process.exit(2);
    },
  );
}

module.exports = { runSuite, parseArgs };
