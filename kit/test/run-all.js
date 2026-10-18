#!/usr/bin/env node
/**
 * Runs every kit/test/test-*.js as its own process and prints one line per file plus a total.
 * Exits non-zero if any file fails (each file is a standalone script that exits non-zero on failure).
 *
 *   npm run test:kit
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

// bw-auda.5: a minimal, self-contained append to the shared test-run log (docs/testing.md, "Test reporter").
// Deliberately NOT a require of ../../scripts/test-log.js: kit/ is installed standalone into other repos
// (.claude/kit/, see kit/POLICY.md "Kit self-protection"), which have no scripts/test-log.js of their own --
// same reasoning scripts/kit/install.js already gives for duplicating kit-config.js's defaults rather than
// requiring the installed copy. Treats each test file as one test, named by its filename.
function appendRunLog({ files, failedFiles, durationMs }) {
  if (process.env.BW_TEST_LOG_DISABLE) return; // a meta-test of this script itself, not a real kit run
  try {
    const git = (args) => execFileSync('git', args, { cwd: __dirname, encoding: 'utf8' }).trim();
    const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const repoRoot = path.dirname(commonDir);
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    const bead = /^bead\/(.+)$/.exec(branch || '')?.[1];
    const line = {
      at: new Date().toISOString(),
      tier: 'kit',
      command: 'npm run test:kit',
      commit: git(['rev-parse', 'HEAD']),
      branch,
      bead,
      host: os.hostname(),
      passed: files.length - failedFiles.length,
      failed: failedFiles.length,
      skipped: 0,
      failingTests: failedFiles,
      durationMs,
    };
    const file = path.join(repoRoot, 'test-results', 'runs.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch {
    /* no git on PATH, or not inside a git repo: the test run itself still matters, so this never fails it */
  }
}

const files = fs.readdirSync(__dirname).filter((f) => /^test-.*\.js$/.test(f)).sort();
// bw-vzgs.3: the labelled guard corpus (kit/test/corpus/guards.jsonl) must run in every kit test
// pass, not just when someone remembers it is there -- a silently deleted or renamed
// test-corpus.js would otherwise drop out of this loop without a trace.
if (!files.includes('test-corpus.js')) {
  console.error('kit/test/run-all.js: test-corpus.js is missing from kit/test/ -- the guard corpus must run here.');
  process.exit(1);
}
let failed = 0;
const failedFiles = [];
const suiteStart = Date.now();
const timings = [];
for (const f of files) {
  console.log(`RUN   ${f}  (started ${new Date().toISOString()})`);
  const fileStart = Date.now();
  const r = spawnSync('node', [path.join(__dirname, f)], { encoding: 'utf8', timeout: 600000 });
  const elapsedS = (Date.now() - fileStart) / 1000;
  timings.push({ f, elapsedS });
  const ok = r.status === 0;
  if (!ok) {
    failed++;
    failedFiles.push(f);
  }
  const tail = (r.stdout + r.stderr).trim().split('\n').slice(-1)[0] || '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${f}  ${elapsedS.toFixed(1)}s  ${tail}`);
  if (!ok) console.log((r.stdout + r.stderr).split('\n').filter((l) => /fail|not ok|error/i.test(l)).slice(0, 10).join('\n'));
}
const suiteElapsedS = (Date.now() - suiteStart) / 1000;
const slowest = [...timings].sort((a, b) => b.elapsedS - a.elapsedS).slice(0, 5);
console.log(`\nSlowest files:`);
for (const t of slowest) console.log(`  ${t.elapsedS.toFixed(1)}s  ${t.f}`);
console.log(`\n${files.length - failed}/${files.length} test files passed  (${suiteElapsedS.toFixed(1)}s total)`);
appendRunLog({ files, failedFiles, durationMs: Date.now() - suiteStart });
process.exit(failed ? 1 : 0);
