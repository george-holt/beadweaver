#!/usr/bin/env node
'use strict';

/*
 * The "sling 300 beads and keep working" demo (bw-szyr.6, epic bw-szyr).
 *
 *   npm run demo:enqueue-large    (compiles first; --out <dir> sets the output, default docs/demos/bw-szyr.6;
 *                                  BW_ENQUEUE_RUN_SECONDS sets how long the run is watched after the sling, default 240)
 *
 * A fresh, isolated copy of bw-demo is seeded with 300 task beads across 15 epics (20 each; the seed is `bd import` of
 * one JSONL file, the way the complex scenario goes in). A real VS Code window (src/test/demo/enqueueLarge.demo.ts) slings
 * all 300 with the real Sling epic command (15 epics, each preview's Confirm), with a scripted stand-in for `claude` first on PATH
 * (scripts/demo/fake-claude.js), so launch, wait queue, admission, verify and merge-queue paths are the real ones; only
 * the agent's own work is scripted. The same host process measures its own event-loop delay (perf_hooks) every five
 * seconds while the demo drives it, and records the sling's return time. Writes screenshots/, recording.mp4 (+ .srt),
 * metrics.json and README.md under docs/demos/bw-szyr.6/.
 *
 * What a number here is: the host's own event-loop delay while the harness captures frames over DevTools, so it includes
 * the harness's work and is an upper bound on what a user's window would see. Sessions that have not finished when the
 * watch ends are stopped with the window; nothing is merged or pushed (no remote, scripted agent).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo.js');
const { recordFrames, captionSteps } = require('./recorder.js');

const ROOT = path.resolve(__dirname, '..', '..');

const EPICS = 15;
const PER_EPIC = 20;
/** Seconds each scripted session stays alive before it hands off. */
const LINGER_SECONDS = 25;
const SESSION_CAP = 6;

/** The "before" figures, from the epic's evidence (bw-jmuy, 2026-11-21; docs/drafts/launch-performance-2026-11-21.md). */
const BEFORE = { slungBeads: 11, freezesSeconds: [264, 101, 112], launchSeconds: 66 };
const CUSTOMER_VALUE =
  'Customer value: a user who slings a whole plan, 10 or 500 beads, keeps using VS Code. Today slinging 11 beads (bw-jmuy, 2026-11-21) froze the cockpit for 264 s, 101 s and 112 s in a row, and each launch took about a minute, so nobody can queue more than a handful of beads without losing the editor.';

const epicId = (e) => `demo-e${String(e).padStart(2, '0')}`;
const taskId = (e, t) => `${epicId(e)}-${String(t).padStart(2, '0')}`;
const EPIC_TITLES = [
  'Greeting formats', 'Language packs', 'Shell completions', 'Config loading', 'Error messages',
  'Help text', 'Colour output', 'Logging', 'Packaging', 'Install script',
  'Release notes', 'Telemetry opt-out', 'Locale detection', 'Docs site', 'Benchmarks',
];

/**
 * The JSONL rows `bd import` takes: `epics` epics, each with `perEpic` task children (each with a parent-child edge), ids
 * `demo-eNN` and `demo-eNN-TT`. A task after the fifth of its epic waits on the task five before it, so every epic is a
 * short ladder rather than a flat list (some waiting is what a real plan looks like).
 */
function buildLargeSeed({ epics = EPICS, perEpic = PER_EPIC } = {}) {
  const rows = [];
  for (let e = 1; e <= epics; e++) {
    const title = EPIC_TITLES[(e - 1) % EPIC_TITLES.length];
    rows.push({
      id: epicId(e),
      title: `${title}`,
      description: `${title}. A fixture epic of the enqueue-large demo (bw-szyr.6); there is nothing to implement.`,
      issue_type: 'epic',
      priority: 2,
      status: 'open',
      dependencies: [],
    });
    for (let t = 1; t <= perEpic; t++) {
      rows.push({
        id: taskId(e, t),
        title: `${title}: step ${t}`,
        description: `${title}, step ${t} of ${perEpic}. A fixture bead of the enqueue-large demo; the scripted session writes one small file.`,
        issue_type: 'task',
        priority: 2,
        status: 'open',
        acceptance_criteria: `1. The scripted session hands off ${taskId(e, t)}.`,
        dependencies: [
          { issue_id: taskId(e, t), depends_on_id: epicId(e), type: 'parent-child' },
          ...(t > 5 ? [{ issue_id: taskId(e, t), depends_on_id: taskId(e, t - 5), type: 'blocks' }] : []),
        ],
      });
    }
  }
  return rows;
}

/** The ids of the task beads of a seed, in sling order (epic by epic). */
const taskIds = (rows) => rows.filter((r) => r.issue_type === 'task').map((r) => r.id);

const seconds = (ms) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);

/**
 * README.md for the run. It opens with the epic's Customer value line and the before figures next to the measured after
 * figures (AC2), then the evidence list. `m` is metrics.json as enqueueLarge.demo.ts writes it.
 */
function renderReadme(m, { asOf = new Date().toISOString().slice(0, 10) } = {}) {
  const starts = m.startGapsSeconds ?? [];
  const meanGap = starts.length ? starts.reduce((a, b) => a + b, 0) / starts.length : undefined;
  const verdict =
    m.slingReturnMs <= 2000 && m.maxEventLoopDelayMs < 300
      ? 'The sling returned within 2 s and the largest event-loop delay stayed under 300 ms.'
      : m.maxEventLoopDelayMs >= 1000
        ? 'The largest event-loop delay passed 1 s: this run does not meet the bar.'
        : 'This run sits between the bars; read the figures below.';
  return `# Demo: sling 300 beads and keep working (bw-szyr.6)

${CUSTOMER_VALUE}

Reproduce: \`npm run demo:enqueue-large\` (generated ${asOf}).

## Before and after

| | Before (11 beads slung, bw-jmuy) | After (${m.slung} beads slung, this run) |
|---|---|---|
| Cockpit freezes | 264 s, 101 s and 112 s in a row | longest stall: ${m.maxEventLoopDelayMs} ms (largest event-loop delay in the run) |
| Time for the sling to return | not measured; the cockpit was frozen for minutes | ${m.slingReturnMs} ms |
| Time per session launch | 66 s per launch | ${meanGap !== undefined ? `${seconds(meanGap * 1000)} s between starts on average; ${m.peakRunning} sessions at the busiest` : 'no session started in the watch'} |

${verdict}

## What this run measured

- **Seed:** ${m.epics} epics, ${m.slung} task beads, each epic a short ladder (a task waits on the one five before it), in an isolated copy of bw-demo.
- **Sling:** Sling epic on each of the ${m.epics} epics, each confirmed in its preview. The slowest sling returned in **${m.slingReturnMs} ms** (${(m.epicSlingMs ?? []).join(', ')} ms per epic; ${m.slingTotalMs} ms from the first Sling epic to the last return, including opening each preview). ${m.queuedAfterSling} beads showed as queued at the first sample.
- **Event-loop delay** (the extension host's own, sampled every 5 s over ${m.watchedSeconds} s after the sling, ${m.samples.length} samples): p50 ${m.p50Ms} ms, p99 ${m.p99Ms} ms, **max ${m.maxEventLoopDelayMs} ms**. The harness captures a frame twice a second over DevTools inside the same host, so this is an upper bound on what an idle window would see.
- **Sessions:** ${m.startedInWatch} started within ${m.watchedSeconds} s, at most ${m.peakRunning} at once, the rest waiting for headroom (session cap ${SESSION_CAP}, then the admission budget, bw-szyr.2). Each scripted session lasts ${LINGER_SECONDS} s.

## Evidence in this folder

- \`recording.mp4\` (+ \`recording.srt\`): the sidebar, the Dispatch panel and the sling, from the click to the end of the watch.
- \`screenshots/\`: ${(m.screenshots ?? []).join(', ') || 'none'}.
- \`metrics.json\`: the figures above and the 5-second timeline (event-loop delay, beads queued, running and done).

## What to judge ([review], criterion 1)

Can the user sling 300 beads and keep using the cockpit? Yes if the recording shows the sling returning within 2 s, the sidebar updating while sessions start one at a time, and the largest event-loop delay during the run under 300 ms. No if any screen stays blank for seconds, or the delay passes 1 s.
`;
}

/** BW_FAKE_LINGERS for every task: `id:seconds,...`. */
const lingersFor = (ids) => ids.map((id) => `${id}:${LINGER_SECONDS}`).join(',');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/** Replaces the workspace's beads with the large seed (one `bd import`), then commits /bw-dispatch so bead worktrees carry it. */
function seedLarge(demo) {
  const existing = JSON.parse(execFileSync(BD, ['list', '--all', '--json', '--limit', '0'], { cwd: demo, encoding: 'utf8' })).map((b) => b.id);
  if (existing.length) execFileSync(BD, ['delete', ...existing, '--cascade', '--force'], { cwd: demo, stdio: 'ignore' });
  const rows = buildLargeSeed();
  const scratch = tempWorkspace('bw-enqueue-large-seed-');
  const file = path.join(scratch, 'large.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  try {
    execFileSync(BD, ['import', file], { cwd: demo, stdio: 'inherit' });
  } finally {
    removeTempWorkspace(scratch);
  }
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md');
  if (git(demo, 'diff', '--cached', '--name-only').trim() !== '') git(demo, 'commit', '-q', '-m', '/bw-dispatch for the enqueue-large demo');
  return rows;
}

/** A directory holding claude.cmd, the scripted stand-in for the claude executable (as run-flagship-demo.js does). */
function fakeClaudeDir(log) {
  const dir = tempWorkspace('bw-fake-claude-');
  const js = path.join(ROOT, 'scripts', 'demo', 'fake-claude.js');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\nnode "${js}" %* >> "${log}" 2>&1\n`);
  return dir;
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  const run = await createDemoRun({ demo: args.demo, scenario: 'basic', keep: args.keep, label: 'demo:enqueue-large' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'bw-szyr.6');

  try {
    git(demo, 'remote', 'remove', 'origin'); // local demo: nothing may try to push a real remote
  } catch {
    // none: the normal case for a fresh workspace
  }
  const rows = seedLarge(demo);
  const ids = taskIds(rows);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify({ 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.zoomLevel': 0, 'window.dialogStyle': 'custom' }, null, 2),
  );
  // A fixture BEADWEAVER_HOME, never the real one, carries this run's project settings (as run-flagship-demo.js does).
  const home = tempWorkspace('bw-enqueue-large-home-');
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  const settingsFile = require('../../kit/hooks/lib/project-key.js').projectSettingsFile(home, require('../../kit/hooks/lib/project-key.js').projectKey(demo));
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ gateCommands: ['python -m pytest -q'], sessionCap: SESSION_CAP }, null, 2));

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

  const log = path.join(out, 'sessions.log'); // kept only when the run failed
  const shim = fakeClaudeDir(log);
  process.env.PATH = shim + path.delimiter + process.env.PATH; // inherited by the VS Code that runTests starts
  process.env.BW_FAKE_LINGERS = lingersFor(ids);

  const { runTests } = require('@vscode/test-electron');
  let failed = null;
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: {
        BW_DEMO_SCRIPT: 'enqueueLarge.demo.js',
        BW_DEMO_PATH: demo,
        BW_DEMO_OUT: out,
        BW_DEMO_DEBUG_PORT: String(run.port),
        BW_DEMO_STORAGE: profile,
        BW_ENQUEUE_IDS: ids.join(','),
        BW_ENQUEUE_EPICS: String(EPICS),
        BW_ENQUEUE_RUN_SECONDS: process.env.BW_ENQUEUE_RUN_SECONDS ?? '240',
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
    const { probe = { video: {} } } = recordFrames({ framesDir: frames, outDir: out, fps: 2, captions });
    fs.rmSync(captionsFile, { force: true });
    console.log(`ffprobe width,height,frames: ${probe.video.width},${probe.video.height},${probe.video.frames}`);
  }
  fs.rmSync(frames, { recursive: true, force: true });

  const metricsFile = path.join(out, 'metrics.json');
  if (fs.existsSync(metricsFile)) {
    const metrics = JSON.parse(fs.readFileSync(metricsFile, 'utf8'));
    fs.writeFileSync(path.join(out, 'README.md'), renderReadme(metrics));
  }

  if (failed) throw failed;
  fs.rmSync(log, { force: true });
  console.log(`Enqueue-large demo written to ${path.relative(ROOT, out)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Enqueue-large demo failed:', err);
    process.exit(1);
  });
}

module.exports = { buildLargeSeed, taskIds, renderReadme, lingersFor, BEFORE, CUSTOMER_VALUE, EPICS, PER_EPIC };
