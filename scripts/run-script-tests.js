#!/usr/bin/env node
/**
 * Runs every scripts/**\/*.test.js under `node --test` (bw-ezrv). Node 20 (CI) has no glob support in
 * `node --test`, and passing a directory would also run non-test .js helpers, so the files are listed here.
 *
 *   npm run test:scripts
 *
 * bw-ctas: a pass already logged on these exact inputs is not re-run (scripts/pass-cache.js); BW_NO_CACHE=1 or
 * `npm run test:scripts -- --no-cache` forces a real run. BW_SCRIPT_TEST_FILES (comma-separated absolute paths)
 * overrides discovery; only scripts/pass-cache.test.js sets it, to drive this runner against fixtures.
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { createTestEnv, snapshotLeaks, assertNoLeaks } = require('./test-env.js');
const { gitStatusLines, newGitStatusLines } = require('./git-status-check.js');
const { settle, readResultFile } = require('./quarantine.js');
const { checkCache, vetoFailedPass } = require('./pass-cache.js');

function find(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return find(p);
    return e.name.endsWith('.test.js') ? [p] : [];
  });
}

const override = process.env.BW_SCRIPT_TEST_FILES;
const repoRoot = path.join(__dirname, '..');
const cache = checkCache({
  tier: 'script',
  command: 'npm run test:scripts',
  cwd: repoRoot,
  filter: override !== undefined ? { files: override.split(',').filter(Boolean) } : undefined,
});
if (cache.hit) process.exit(0);
const files = override !== undefined ? override.split(',').filter(Boolean) : find(__dirname).sort();
console.log(`running ${files.length} script test files`);
// Sealed-off run (bw-qhru.2): allowlisted env, per-run HOME/TEMP, leak check afterwards.
const before = snapshotLeaks();
const sealed = createTestEnv();
// bw-gdkz: a run once left a stray file (an empty `{}`) in this repo's own working directory --
// never pinned down which test wrote it. Catch a repeat by diffing `git status` around the run.
const gitStatusBefore = gitStatusLines(repoRoot);
// A custom --test-reporter must be a file:// URL on Windows (a bare drive-letter path throws
// ERR_UNSUPPORTED_ESM_URL_SCHEME); run alongside the built-in `spec` reporter -- naming any
// --test-reporter drops node's own implicit default (bw-auda.5), so spec must be named explicitly
// too, or console output would silently fall back to whatever node's TTY detection picks.
const runLogReporter = pathToFileURL(path.join(__dirname, 'test-run-log-reporter.js')).href;
// bw-hgax: the reporter writes the run line here, so a run failing only on quarantined tests can settle to 0.
const resultFile = path.join(sealed.runDir, 'run-result.json');
// nodeEnv preloads scripts/leak-hook.js, so bw-* entries the tests create in the real temp are attributed to them (bw-snxn).
const r = spawnSync(
  process.execPath,
  ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${runLogReporter}`, '--test-reporter-destination=stdout', ...files],
  { stdio: 'inherit', env: { ...sealed.nodeEnv, BW_RUN_LOG_TIER: 'script', BW_RUN_LOG_COMMAND: 'npm run test:scripts', BW_RUN_RESULT_FILE: resultFile, ...(cache.inputsHash ? { BW_RUN_INPUTS_HASH: cache.inputsHash } : {}) } },
);
const line = readResultFile(resultFile);
console.log(`sealed test environment: ${sealed.cleanup()} bw-* scratch folder(s) created in the run temp, removed with it`);
let status = settle({ tier: 'script', status: r.status === null ? 1 : r.status, line, cwd: repoRoot });
try {
  assertNoLeaks(before, { ownWrites: sealed.ownWrites() });
} catch (e) {
  console.error(e.message);
  status = 1;
}
const gitStatusAfter = gitStatusLines(repoRoot);
const strayFiles = newGitStatusLines(gitStatusBefore, gitStatusAfter);
if (strayFiles.length) {
  console.error(`git status changed in ${repoRoot} during the run (${strayFiles.length}):\n  ${strayFiles.join('\n  ')}`);
  status = 1;
} else {
  console.log(`git status in ${repoRoot}: unchanged before and after the run`);
}
vetoFailedPass({ line, status, cwd: repoRoot });
process.exit(status);
