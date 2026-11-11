#!/usr/bin/env node
'use strict';
/*
 * Launch-a-bead-by-id perf capture (landed from bw-augu's scratch harness by bw-bjfw, with --serve).
 *
 *   node perf/run.js [--runs N] [--via toolbar,sidebar] [--serve on|off] [--keep] [--out <dir>] [--workspace <existing ws>]
 *
 * Builds an isolated server-mode demo workspace (scripts/demo-workspace.js), imports a `bd export` of beadweaver's own
 * bead store into it (read-only on the live store), opens it in a downloaded VS Code with a throwaway profile and a
 * scratch BEADWEAVER_HOME, and runs scenario.js in the extension host. The session a launch starts is perf/linger.js, a
 * stand-in that spends no Claude quota. `--serve on` sets beadweaver.lite.useBdServe (bw-bjfw) on a free loopback port.
 * Outputs in <out>:
 *   renderer-trace-<n>.json  Chromium trace of the whole window (workbench + webviews, with the extension host's CPU
 *                            profile), per iteration; `perf/hostbusy.js` reads it, `perf/compare-serve.js` tabulates it
 *   host-trace.json          Beadweaver's own extension-host spans (bd/git subprocesses, derivation), beadweaver.trace.path
 *   steps.json / summary.md  per-step wall-clock marks for every iteration
 *   shots/                   screenshots at each step
 * The measured extension is the built dist/ of this checkout: `npm run compile` first.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const { createDemoWorkspace, createDemoRun, ensureVSCode, freePort } = require(path.join(ROOT, 'scripts', 'demo-workspace.js'));

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i < 0 ? def : process.argv[i + 1];
}
const RUNS = Number(arg('--runs', '2'));
const VIAS = arg('--via', 'toolbar,sidebar').split(',');
const SERVE = arg('--serve', 'off') === 'on';
const KEEP = process.argv.includes('--keep');
const OUT = path.resolve(arg('--out', path.join(__dirname, 'out', new Date().toISOString().replace(/[:.]/g, '-'))));
const { BD } = require(path.join(ROOT, 'scripts', 'seed-bw-demo.js'));

function bd(cwd, args) {
  return execFileSync(BD, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE;
  fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });
  let wsPath = arg('--workspace');
  let ws;
  if (!wsPath) {
    const t0 = Date.now();
    const dump = path.join(OUT, 'beads.jsonl');
    bd(ROOT, ['export', '-o', dump]);
    ws = createDemoWorkspace({ scenario: 'basic', store: 'server', watch: !KEEP });
    wsPath = ws.path;
    console.log(`workspace ${wsPath}; importing ${fs.readFileSync(dump, 'utf8').split('\n').filter(Boolean).length} beads...`);
    bd(wsPath, ['import', dump]);
    console.log(`workspace ready in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  const ready = JSON.parse(bd(wsPath, ['ready', '--json', '--exclude-type=epic,decision', '--limit', '0']));
  // Startable: acceptance criteria present (a bead without them has no Start Bead…) and no labels (gates, design-review, human-only...).
  const avoid = new Set((arg('--avoid', '') || '').split(',').filter(Boolean));
  const candidates = ready.filter((b) => /^bw-[a-z]+$/.test(b.id) && !avoid.has(b.id) && ['task', 'bug', 'feature', 'chore'].includes(b.issue_type ?? 'task') && (b.acceptance_criteria ?? '').trim() !== '' && (b.labels ?? []).length === 0);
  console.log(`${candidates.length} startable candidates`);
  const iterations = [];
  for (let r = 0; r < RUNS; r++) for (const via of VIAS) iterations.push({ via, id: candidates[Math.floor(((iterations.length + 1) * candidates.length) / (RUNS * VIAS.length + 1))].id });
  console.log(`${ready.length} ready beads; iterations: ${iterations.map((i) => `${i.via}:${i.id}`).join(' ')}`);

  const run = await createDemoRun({ demo: wsPath, keep: true, label: 'perf:launch-by-id' });
  const home = path.join(path.dirname(run.profile), 'beadweaver-home');
  fs.mkdirSync(home, { recursive: true });
  process.env.BEADWEAVER_HOME = home; // never the real ~/.beadweaver: latency samples land here
  fs.mkdirSync(path.join(run.profile, 'User'), { recursive: true });
  const servePort = await freePort();
  const settings = {
    'workbench.colorTheme': 'Default Dark Modern',
    'security.workspace.trust.enabled': false,
    'workbench.startupEditor': 'none',
    'window.titleBarStyle': 'custom',
    'window.menuStyle': 'custom',
    'workbench.view.alwaysShowHeaderActions': true,
    'window.newWindowDimensions': 'maximized',
    'beadweaver.setup.promptOnOpen': false,
    'beadweaver.trace.path': path.join(OUT, 'host-trace.json'),
    'beadweaver.lite.sessionCommand': `node "${path.join(__dirname, 'linger.js')}" {id}`,
    'beadweaver.lite.useBdServe': SERVE,
    'beadweaver.lite.bdServePort': servePort,
  };
  console.log(`bd serve: ${SERVE ? `on, port ${servePort}` : 'off'}`);
  fs.writeFileSync(path.join(run.profile, 'User', 'settings.json'), JSON.stringify(settings, null, 2));

  const { runTests } = require(path.join(ROOT, 'node_modules', '@vscode', 'test-electron'));
  let failed;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      // Inside the extension's folder: VS Code hands each extension its own `vscode` API object by the requiring file's
      // path, so only a scenario under ROOT shares the extension's (needed to answer the first-session modal).
      extensionTestsPath: path.join(__dirname, 'scenario.js'),
      launchArgs: [wsPath, '--user-data-dir', run.profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_PATH: wsPath,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_PERF_OUT: OUT,
        BW_PERF_ITERATIONS: JSON.stringify(iterations),
        BEADWEAVER_HOME: home,
        BW_PERF_BD: BD,
      },
    });
  } catch (e) {
    failed = e;
  } finally {
    try {
      fs.cpSync(home, path.join(OUT, 'beadweaver-home'), { recursive: true });
    } catch {
      /* nothing written */
    }
    if (SERVE) {
      // The extension stops its serve on dispose; a host killed by the runner may not have. Never leave one listening.
      try {
        execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='bd.exe'" | Where-Object { $_.CommandLine -match 'serve --addr 127.0.0.1:${servePort}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { stdio: 'ignore' });
      } catch {
        /* none left */
      }
    }
    run.cleanup();
    if (ws && !KEEP) ws.cleanup();
    else console.log(`kept workspace ${wsPath} (reuse with --workspace)`);
  }
  console.log(`output: ${OUT}`);
  if (failed) throw failed;
}

main().catch((e) => {
  console.error('perf capture failed:', e);
  process.exit(1);
});
