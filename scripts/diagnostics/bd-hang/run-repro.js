#!/usr/bin/env node
'use strict';

/*
 * Observation run for bw-qvwf: reproduces the 2026-11-27 pile-up as nearly as a branch without bw-stxq.9 allows, with the bd
 * call trace on, a cap on hung processes, and a capture of the oldest hung bd before anything is killed.
 *
 *   node scripts/diagnostics/bd-hang/run-repro.js [--out <dir>] [--seconds N] [--cap N] [--hung-after-ms N] [--no-dump]
 *
 * It does what run-cost-demo.js did (a throwaway embedded demo workspace, the cost scenario's 18 beads and metadata, the
 * downloaded test VS Code on it, the same drive: open demo-plan's panel over and over) with BEADWEAVER_TRACE on, and
 * stops at `--cap` hung bd processes (default 20), killing whole trees (cmd, node wrapper, bd.exe). It keeps the trace,
 * the window's logs and the captures in `--out`. Never touches the real bw-demo, a real repo, ~/.claude or the live store.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoRun, ensureVSCode } = require('../../demo-workspace.js');
const { BD } = require('../../seed-bw-demo');
const scenario = require('./cost-scenario.js');
const { watch } = require('./hang-watch.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const bd = (cwd, ...args) => execFileSync(BD, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** The cost scenario's beads, seeded as run-cost-demo.js's seedBeads does. */
function seedBeads(demo, nowMs) {
  for (const b of scenario.scenarioBeads(nowMs)) {
    bd(demo, 'create', '--id', b.id, '--title', b.title, '--description', 'A seeded bead for the cost demo.', '--acceptance', '1. The greeting is updated', '-t', 'task', '-p', '2', '--silent');
    for (const [key, value] of Object.entries(b.metadata)) bd(demo, 'update', b.id, '--set-metadata', `${key}=${value}`);
    if (b.status === 'closed') bd(demo, 'close', b.id, '--reason', 'Merged by the demo seed');
  }
}

function parse(argv) {
  const a = { out: path.join(os.tmpdir(), `bw-qvwf-repro-${Date.now()}`), seconds: 240, cap: 20, hungAfterMs: 20_000, dump: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else if (argv[i] === '--seconds') a.seconds = Number(argv[++i]);
    else if (argv[i] === '--cap') a.cap = Number(argv[++i]);
    else if (argv[i] === '--hung-after-ms') a.hungAfterMs = Number(argv[++i]);
    else if (argv[i] === '--no-dump') a.dump = false;
    else if (argv[i] === '--plain-drive') a.plainDrive = true; // with --cost: keep its env but drive with bdHang.demo.js (reopen demo-plan), not cost.demo.js
    else if (argv[i] === '--no-capacity') a.noCapacity = true; // with --cost: leave the capacity readings out (the counterfactual)
    else if (argv[i] === '--cost') a.cost = true; // drive src/test/demo/cost.demo.ts (bw-stxq.9) as the incident did; needs its code in this checkout
    else throw new Error(`unexpected argument ${argv[i]}`);
  }
  if (a.cap > 20) throw new Error('--cap above 20 could exhaust the machine; the bead sets 20 as the most');
  return a;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parse(process.argv.slice(2));
  fs.mkdirSync(args.out, { recursive: true });
  const log = (m) => console.log(`[repro ${new Date().toISOString()}] ${m}`);
  const run = await createDemoRun({ label: 'bw-qvwf repro' });
  const demo = run.demo;
  const profile = run.profile;
  seedBeads(demo, Date.now());
  log(`workspace ${demo}; profile ${profile}; out ${args.out}`);

  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify({ 'workbench.colorTheme': 'Default Dark Modern', 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', ...(args.cost ? { 'window.zoomLevel': 0, 'beadweaver.capacity.planMonthlyPrice': scenario.PLAN_MONTHLY_PRICE } : {}) }, null, 2),
  );
  // --cost: what run-cost-demo.js adds (capacity readings, the demo's own script and env), so the incident's code path runs.
  let costEnv = {};
  if (args.cost) {
    const files = path.join(args.out, 'cost-demo-files');
    const out = path.join(args.out, 'cost-demo-out');
    fs.mkdirSync(files, { recursive: true });
    fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(files, 'capacity.json'), JSON.stringify(scenario.scenarioCapacity(), null, 2));
    fs.writeFileSync(path.join(files, 'capacity-history.json'), JSON.stringify(scenario.scenarioHistory(), null, 2));
    costEnv = {
      ...require('../../demo/explainer/sections457.js').planBillingEnv(),
      BW_DEMO_SCRIPT: args.plainDrive ? 'bdHang.demo.js' : 'cost.demo.js',
      BW_DEMO_OUT: out,
      ...(args.noCapacity ? {} : { BW_DEMO_CAPACITY: path.join(files, 'capacity.json'), BW_DEMO_CAPACITY_HISTORY: path.join(files, 'capacity-history.json') }),
      BW_DEMO_LAUNCHED_AT: String(Date.now()),
    };
  }

  const trace = path.join(args.out, 'bd-trace.json');
  const { runTests } = require('@vscode/test-electron');
  let finished = false;
  const tests = runTests({
    vscodeExecutablePath: await ensureVSCode(),
    extensionDevelopmentPath: ROOT,
    extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
    launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
    extensionTestsEnv: {
      BW_DEMO_SCRIPT: 'bdHang.demo.js',
      BW_DEMO_PATH: demo,
      BW_DEMO_DEBUG_PORT: String(run.port),
      BW_DEMO_STORAGE: profile,
      BW_REPRO_SECONDS: String(args.seconds),
      BEADWEAVER_TRACE: trace,
      ...costEnv,
    },
  }).then(
    () => ((finished = true), 'tests passed'),
    (e) => ((finished = true), `tests ended: ${e && e.message}`),
  );

  const result = await watch({
    profile,
    store: demo,
    dir: path.join(args.out, 'captures'),
    cap: args.cap,
    hungAfterMs: args.hungAfterMs,
    deadlineMs: (args.seconds + 180) * 1000,
    isDone: () => finished,
    log,
    capturer: (o) => require('./hang-watch.js').capture({ ...o, dump: o.dump !== false && args.dump }),
  });
  log(`watch: ${result.reason}; most hung at once ${result.maxHung}; bd processes seen ${result.seenBd}; left behind ${result.leftBehind.length}`);
  log(await Promise.race([tests, new Promise((r) => setTimeout(() => r('tests still running after the kill'), 15_000))]));

  // The window's logs, copied out before the profile goes.
  const logsDir = path.join(args.out, 'window-logs');
  try {
    fs.cpSync(path.join(profile, 'logs'), logsDir, { recursive: true });
  } catch (e) {
    log(`could not copy the window logs: ${e.message}`);
  }
  fs.writeFileSync(path.join(args.out, 'result.json'), JSON.stringify({ ...result, captures: result.captures.map((c) => ({ label: c.label, pid: c.pid, steps: Object.keys(c.steps) })) }, null, 2));
  run.cleanup();
  log(`done; ${args.out}`);
  process.exit(result.leftBehind.length ? 2 : 0);
}

main().catch((err) => {
  console.error('repro failed:', err);
  process.exit(1);
});
