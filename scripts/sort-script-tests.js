#!/usr/bin/env node
'use strict';
/**
 * Sorts the tooling tests mechanically (bw-qhkb.3), the way bw-qhru.4 sorted the src tests: run each
 * scripts/**\/*.test.js alone under the process guard (scripts/script-test-guard.js) and let the guard decide.
 *   - the guard fired (even if the test swallowed the error)  -> integration
 *   - no guard hit, the file passed                           -> unit
 *   - no guard hit, the file failed                           -> reported as "failed", for a person to look at
 * Prints the result as JSON in the shape of scripts/script-test-tiers.json; with --write, writes that file.
 *
 *   node scripts/sort-script-tests.js [--write] [--jobs N]
 *
 * Re-run it when a tooling test starts or stops starting a process. The unit run itself (`npm test`) keeps enforcing
 * the result: a unit-listed file that starts a process fails there and names this file's list.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createTestEnv } = require('./test-env.js');
const { listedFiles, TIERS_FILE } = require('./script-test-tiers.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const PRELOAD = path.join(__dirname, 'script-test-guard-preload.js');

function runOne(file, env, logFile) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--require', PRELOAD, '--test', file], {
      cwd: REPO_ROOT,
      env: { ...env, BW_SCRIPT_GUARD_LOG: logFile },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      const hit = fs.existsSync(logFile) && fs.readFileSync(logFile, 'utf8').trim().length > 0;
      const skipped = Number(/^# skipped (\d+)/m.exec(out)?.[1] ?? 0);
      resolve({ file, code, hit, skipped, tail: out.split('\n').slice(-40).join('\n') });
    });
  });
}

async function sort({ files, jobs }) {
  const sealed = createTestEnv();
  const results = [];
  let next = 0;
  try {
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        const logFile = path.join(sealed.runDir, `guard-${i}.log`);
        results[i] = await runOne(files[i], sealed.nodeEnv, logFile);
      }
    };
    await Promise.all(Array.from({ length: jobs }, worker));
  } finally {
    sealed.cleanup();
  }
  const rel = (r) => path.relative(REPO_ROOT, r.file).split(path.sep).join('/');
  return {
    unit: results.filter((r) => !r.hit && r.code === 0).map(rel),
    integration: results.filter((r) => r.hit).map(rel),
    failed: results.filter((r) => !r.hit && r.code !== 0).map((r) => ({ file: rel(r), code: r.code, tail: r.tail })),
    // A skipped test never reached the guard: a skip on a missing tool or folder (a venv, out/) can hide a spawn. Check these by hand.
    skippedUnit: results.filter((r) => !r.hit && r.code === 0 && r.skipped > 0).map((r) => `${rel(r)} (${r.skipped})`),
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const jobsAt = argv.indexOf('--jobs');
  const jobs = jobsAt >= 0 ? Number(argv[jobsAt + 1]) : Math.max(2, Math.min(6, os.cpus().length - 1));
  const files = listedFiles().map((f) => path.join(REPO_ROOT, f));
  const r = await sort({ files, jobs });
  for (const f of r.failed) console.error(`FAILED without a guard hit (${f.code}): ${f.file}\n${f.tail}\n`);
  if (r.skippedUnit.length) console.log(`unit files with skipped tests (a skip can hide a process start; read why):\n  ${r.skippedUnit.join('\n  ')}`);
  console.log(`unit ${r.unit.length}, integration ${r.integration.length}, failed without a hit ${r.failed.length}`);
  if (argv.includes('--write')) {
    const body = { unit: r.unit.sort(), integration: [...r.integration, ...r.failed.map((f) => f.file)].sort() };
    fs.writeFileSync(TIERS_FILE, `${JSON.stringify(body, null, 2)}\n`);
    console.log(`wrote ${path.relative(REPO_ROOT, TIERS_FILE)}`);
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { sort };
