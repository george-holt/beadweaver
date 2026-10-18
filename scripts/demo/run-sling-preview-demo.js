#!/usr/bin/env node
'use strict';

/*
 * The "Sling preview" demo (bw-jmqz.1).
 *
 *   npm run demo:sling-preview       (compiles first; a fresh isolated bw-demo by default; a path argument targets that one, --keep keeps the fresh one, --out <dir> sets the output)
 *   node scripts/demo/run-sling-preview-demo.js [path-to-bw-demo]
 *
 * Resets bw-demo (scripts/seed-bw-demo.js: DESTROYS its beads, bead branches and worktrees), adds an epic with
 * three children (one blocked by another, one carrying a [review] criterion) plus two already-merged beads for
 * the estimate's basis, and opens it in a downloaded VS Code with this extension and a throwaway profile.
 * src/test/demo/slingPreview.demo.ts drives it (spotlights the epic's graph, then runs Sling Epic… and captures
 * the real preview tab it opens) and writes docs/demos/sling-preview/ (screenshots, walkthrough.md). No session
 * is ever launched here, so there is no scripted `claude` stand-in to wire up.
 *
 * Renamed from run-decision-demo.js (bw-jmqz.7): `demo:decision`/`run-decision-demo.js` was this bead's
 * placeholder name from bw-jmqz.1, before bw-jmqz.7 (the epic's real customer-value-thread demo) needed those
 * names for a different, composite demo. See bw-jmqz.6's close reason for where this was first flagged.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertNoSessionCommandOverride } = require('../workspace-settings.js');
const { createDemoRun, parseRunArgs, ensureVSCode } = require('../demo-workspace.js');
const { resolveScreenEnv } = require('./screen-helper.js');
const { BD } = require('../seed-bw-demo');

const ROOT = path.resolve(__dirname, '..', '..');
const EPIC = 'demo-cmts';

function usage(json) {
  return JSON.stringify({
    total_cost_usd: json.dollars,
    input_tokens: Math.round(json.tokens * 0.6),
    output_tokens: Math.round(json.tokens * 0.4),
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    per_model: {},
  });
}

/** The epic Sling Epic… previews: three children, a blocker edge and a [review] criterion, plus two
 * already-merged beads elsewhere so the preview's estimate has real medians, not "no history yet". */
function addSlingPreviewFixture(demo) {
  const create = (args) => execFileSync(BD, ['create', ...args, '--silent'], { cwd: demo, encoding: 'utf8' });

  create([
    '--id', EPIC, '--title', 'Inline review comments', '-t', 'epic', '-p', '1',
    '--description', 'Customer value: a reviewer who currently pastes code into chat to leave feedback, so they can comment in place instead.\n\nAdds inline comment threads to the diff view: a data model, the thread UI, and resolve/reopen.',
  ]);
  create([
    '--id', 'demo-cmt-a', '--title', 'Comment data model', '-t', 'task', '-p', '1',
    '--description', 'Add the Comment and Thread types and their store.',
    '--acceptance', '1. Comment and Thread persist across reload',
  ]);
  execFileSync(BD, ['update', 'demo-cmt-a', '--parent=' + EPIC, '--json'], { cwd: demo, encoding: 'utf8' });

  create(['--id', 'demo-cmt-b', '--title', 'Comment thread UI', '-t', 'task', '-p', '1', '--description', 'Render threads in the diff gutter; add and reply.', '--deps', 'blocked-by:demo-cmt-a']);
  execFileSync(BD, ['update', 'demo-cmt-b', '--parent=' + EPIC, '--json'], { cwd: demo, encoding: 'utf8' });

  create([
    '--id', 'demo-cmt-c', '--title', 'Resolve and reopen a thread', '-t', 'task', '-p', '1',
    '--description', 'Resolve collapses a thread; reopen brings it back.',
    '--acceptance', '1. Resolve collapses the thread\n2. [review] The resolved style reads clearly at a glance',
  ]);
  execFileSync(BD, ['update', 'demo-cmt-c', '--parent=' + EPIC, '--json'], { cwd: demo, encoding: 'utf8' });

  const histories = [
    { id: 'demo-hist-a', title: 'Add the login throttle', startedMinutesAgo: 60, wallClockMin: 28, retries: 0, dollars: 1.84, tokens: 9600 },
    { id: 'demo-hist-b', title: 'Fix the stale cache on rename', startedMinutesAgo: 120, wallClockMin: 52, retries: 1, dollars: 3.1, tokens: 15400 },
  ];
  for (const h of histories) {
    const started = new Date(Date.now() - h.startedMinutesAgo * 60_000);
    const handoff = new Date(started.getTime() + h.wallClockMin * 60_000);
    create([
      '--id', h.id, '--title', h.title, '-t', 'task', '-p', '2', '--status', 'closed',
      '--description', 'Fixture: already merged, so the sling preview\'s estimate has real medians.',
      '--metadata', JSON.stringify({
        merged_commit: `${h.id}0000000000000000000000000000000000000000`.slice(0, 40),
        dispatch_started_at: started.toISOString(),
        handoff_at: handoff.toISOString(),
        dispatch_retry_count: String(h.retries),
        dispatch_usage: usage(h),
      }),
    ]);
  }
}

async function main() {
  delete process.env.ELECTRON_RUN_AS_NODE; // see src/test/runTest.ts
  const args = parseRunArgs(process.argv.slice(2));
  // A fresh isolated workspace, port and profile per run (bw-evtx); an explicit path targets that one, under its lock.
  const run = await createDemoRun({ demo: args.demo, keep: args.keep, label: 'demo:sling-preview' });
  const demo = run.demo;
  const out = args.out ?? path.join(ROOT, 'docs', 'demos', 'sling-preview');

  if (args.demo) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seed-bw-demo.js'), demo], { stdio: 'inherit' }); // a fresh workspace is already seeded
  assertNoSessionCommandOverride(demo);
  addSlingPreviewFixture(demo);

  const profile = run.profile;
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'User', 'settings.json'),
    JSON.stringify(
      {
        'beadweaver.lite.maxSessions': 3,
        'terminal.integrated.defaultProfile.windows': 'PowerShell',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'window.zoomLevel': 0,
      },
      null,
      2,
    ),
  );

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });

  const { runTests } = require('@vscode/test-electron');
  try {
    await runTests({
      vscodeExecutablePath: await ensureVSCode(),
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(ROOT, 'out', 'test', 'demo', 'index'),
      launchArgs: [demo, '--user-data-dir', profile, `--remote-debugging-port=${run.port}`, '--disable-workspace-trust'],
      extensionTestsEnv: { BW_DEMO_SCRIPT: 'slingPreview.demo.js', BW_DEMO_PATH: demo, BW_DEMO_OUT: out, BW_DEMO_DEBUG_PORT: String(run.port), BW_DEMO_STORAGE: profile, ...resolveScreenEnv() },
    });
  } finally {
    run.cleanup();
  }
  console.log(`Sling preview demo written to ${path.relative(ROOT, out)}`);
}

main().catch((err) => {
  console.error('Sling preview demo failed:', err);
  process.exit(1);
});
