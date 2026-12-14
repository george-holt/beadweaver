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
const { readTiers } = require('./script-test-tiers.js');
const { handIn } = require('./tracked-files.js');

/**
 * bw-qhkb.3: the tooling tests are two lists (scripts/script-test-tiers.json). Default: the integration list, the files
 * that start processes (`npm run test:scripts`, tier `script`). `--unit`: the unit list, the files that start none, run
 * by `npm test` as tier `unit` under scripts/script-test-guard.js, so one that starts a process fails there and says
 * which list it belongs in.
 */
const unitMode = process.argv.includes('--unit');
const tier = unitMode ? 'unit' : 'script';
const command = unitMode ? 'npm test' : 'npm run test:scripts';

const override = process.env.BW_SCRIPT_TEST_FILES;
const repoRoot = path.join(__dirname, '..');
// The pass cache is the script tier's (bw-ctas); the unit run is always real, like the other unit runners.
const cache = unitMode
  ? { hit: false }
  : checkCache({
      tier: 'script',
      command: 'npm run test:scripts',
      cwd: repoRoot,
      filter: override !== undefined ? { files: override.split(',').filter(Boolean) } : undefined,
    });
if (cache.hit) process.exit(0);
const listed = readTiers()[unitMode ? 'unit' : 'integration'].map((f) => path.join(repoRoot, f));
const files = override !== undefined ? override.split(',').filter(Boolean) : listed;
console.log(`running ${files.length} ${unitMode ? 'unit' : 'integration'} script test files`);
// Sealed-off run (bw-qhru.2): allowlisted env, per-run HOME/TEMP, leak check afterwards.
const before = snapshotLeaks();
const sealed = createTestEnv();
// Every guard hit lands here, so a hit the test swallowed still fails the run (scripts/script-test-guard.js).
const guardLog = path.join(sealed.runDir, 'script-guard-hits.log');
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
// bw-fmsy: the unit repo rules that compare a folder with `git ls-files` read the list from here, not from a process they start.
const trackedFilesEnv = unitMode ? handIn(path.join(sealed.runDir, 'tracked-files.txt')) : {};
// nodeEnv preloads scripts/leak-hook.js, so bw-* entries the tests create in the real temp are attributed to them (bw-snxn).
const r = spawnSync(
  process.execPath,
  [
    ...(unitMode ? ['--require', path.join(__dirname, 'script-test-guard-preload.js')] : []),
    '--test', '--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${runLogReporter}`, '--test-reporter-destination=stdout', ...files,
  ],
  { stdio: 'inherit', env: { ...sealed.nodeEnv, BW_RUN_LOG_TIER: tier, BW_RUN_LOG_COMMAND: command, BW_RUN_RESULT_FILE: resultFile, ...(unitMode ? { BW_SCRIPT_GUARD_LOG: guardLog } : {}), ...trackedFilesEnv, ...(cache.inputsHash ? { BW_RUN_INPUTS_HASH: cache.inputsHash } : {}) } },
);
const line = readResultFile(resultFile);
const guardHits = unitMode && fs.existsSync(guardLog) ? fs.readFileSync(guardLog, 'utf8').trim() : '';
console.log(`sealed test environment: ${sealed.cleanup()} bw-* scratch folder(s) created in the run temp, removed with it`);
let status = settle({ tier, status: r.status === null ? 1 : r.status, line, cwd: repoRoot });
if (guardHits) {
  console.error(`a unit tooling test started a process (even if it swallowed the error); move its file from "unit" to "integration" in scripts/script-test-tiers.json:\n  ${guardHits.split('\n').join('\n  ')}`);
  status = 1;
}
try {
  assertNoLeaks(before, { ownWrites: sealed.ownWrites() });
} catch (e) {
  console.error(e.message);
  status = 1;
}
// bw-fuyk: a PowerShell started with no LOCALAPPDATA (a process Windows' WMI launches, scripts/quiet-launch.js) writes its module
// cache to Microsoft/Windows/PowerShell/ModuleAnalysisCache under its working directory, which is this checkout. That folder is
// PowerShell's, not a test's leftover source: remove it when it holds nothing else, so it neither fails the run nor stays behind.
if (process.platform === 'win32') {
  const stray = path.join(repoRoot, 'Microsoft');
  try {
    const held = fs.readdirSync(stray, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
    if (!gitStatusBefore.some((l) => l.includes('Microsoft/')) && held.every((n) => n === 'ModuleAnalysisCache')) {
      // Say when it appeared and when it was last written: the log's timestamps then show which tests were running (the writer is not known yet).
      const cache = fs.readdirSync(stray, { recursive: true, withFileTypes: true }).find((e) => e.isFile());
      const made = fs.statSync(stray).birthtime.toISOString();
      const wrote = cache ? fs.statSync(path.join(cache.parentPath ?? cache.path, cache.name)).mtime.toISOString() : 'n/a';
      console.error(`note: PowerShell's module cache appeared in ${stray} (folder created ${made}, cache last written ${wrote}); removed`);
      fs.rmSync(stray, { recursive: true, force: true });
    }
  } catch {
    // none there
  }
}
const gitStatusAfter = gitStatusLines(repoRoot);
const strayFiles = newGitStatusLines(gitStatusBefore, gitStatusAfter);
if (strayFiles.length) {
  console.error(`git status changed in ${repoRoot} during the run (${strayFiles.length}):\n  ${strayFiles.join('\n  ')}`);
  // bw-fuyk: a stray folder is named but not what is in it; list a few files so the test that wrote it can be found from the log.
  for (const line of strayFiles) {
    const rel = line.replace(/^\S+\s+/, '').replace(/^"|"$/g, '');
    try {
      const full = path.join(repoRoot, rel);
      const names = fs.statSync(full).isDirectory() ? fs.readdirSync(full, { recursive: true }).slice(0, 15) : [];
      if (names.length) console.error(`  ${rel} holds: ${names.join(', ')}`);
    } catch {
      // gone already
    }
  }
  status = 1;
} else {
  console.log(`git status in ${repoRoot}: unchanged before and after the run`);
}
if (!unitMode) vetoFailedPass({ line, status, cwd: repoRoot });
process.exit(status);
