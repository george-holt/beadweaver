'use strict';
// Pre-stage bw-demo for the dispatch-cockpit demo capture.
// Seeded with `--scenario complex`, then labels are added to specific beads so every
// dispatch state is visible in the UI: running, needs-input, awaiting-merge.
// Run this BEFORE launching VS Code for capture-cockpit.
//
//   node scripts/demo/setup-demo-state.js [path-to-bw-demo]   (default: ~/source/bw-demo)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const bwDemoPath = process.argv[2] ?? path.join(os.homedir(), 'source', 'bw-demo');
// Held while this script seeds and stages: no other session reseeds bw-demo meanwhile (bw-vhyy).
const { acquire } = require('../demo-lock.js');

// Reuse the bd binary resolution from the seed script.
function bdBinary() {
  if (process.platform !== 'win32') return 'bd';
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
    if (fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) return exe;
  }
  return 'bd';
}
const BD = bdBinary();

function bd(cwd, ...args) {
  const result = spawnSync(BD, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`bd ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function stage() {
  // 1. Seed with complex scenario.
  console.log(`Seeding ${bwDemoPath} with complex scenario…`);
  execFileSync(process.execPath, [
    path.resolve(__dirname, '../seed-bw-demo.js'),
    '--scenario', 'complex',
    bwDemoPath,
  ], { stdio: 'inherit' });

  // 2. Stage dispatch labels on specific demo-play beads so all states are visible.
  //    demo-play1 → dispatch-running   (in-session: a Claude session is running)
  //    demo-play2 → dispatch-needs-merge (awaiting-merge: session filed done handoff, branch ready)
  //    eng4 already waits on you (dispatch-waiting, waiting_reason question) from the complex seed.
  //    cli4 already has draft from the complex seed.
  //    cli6/doc5 already have no acceptance criteria from the complex seed.
  const labels = [
    { id: 'demo-play2', label: 'dispatch-needs-merge' },
  ];

  for (const { id, label } of labels) {
    console.log(`  ${id} → ${label}`);
    bd(bwDemoPath, 'update', id, '--add-label', label);
  }

  // 3. Print summary so the caller can confirm state.
  console.log('\nDispatch state summary:');
  const running = bd(bwDemoPath, 'list', '--label=dispatch-running', '--format=json');
  const waiting = bd(bwDemoPath, 'list', '--label=dispatch-waiting', '--format=json');
  const needsMerge = bd(bwDemoPath, 'list', '--label=dispatch-needs-merge', '--format=json');
  for (const [state, json] of [['running', running], ['waiting', waiting], ['needs-merge', needsMerge]]) {
    try {
      const ids = JSON.parse(json).map((b) => b.id).join(', ');
      console.log(`  ${state}: ${ids || '(none)'}`);
    } catch {
      console.log(`  ${state}: (parse error)`);
    }
  }
  console.log('\nReady. Launch VS Code with bw-demo, then run: npm run demo:capture\n');
}

(async () => {
  const release = await acquire(bwDemoPath, 'setup-demo-state');
  try {
    stage();
  } finally {
    await release();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
