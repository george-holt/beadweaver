'use strict';
/**
 * Content-addressed pass cache for the script and integration tiers (bw-ctas; docs/testing.md "The pass
 * cache"). Before running, a runner computes its inputs hash (scripts/test-log.js `inputsHash`: the working
 * tree including uncommitted and untracked files, package-lock.json, the node version, the command and its
 * filter) and looks in the shared run log for a run of the same tier on that key. When the latest real run on
 * the key passed, the tests are not run again: the runner appends a row marked `cached` that cites that run's
 * `at`, `commit` and `durationMs`, and exits 0. A cached row is never evidence by itself -- it points at the
 * run that is (docs/verification.md).
 *
 *   const { hit, inputsHash } = checkCache({ tier, command, cwd, filter });
 *   if (hit) exit 0; else run, passing inputsHash to the reporter as BW_RUN_INPUTS_HASH;
 *   vetoFailedPass({ line, status })   // after the runner's own checks settled its exit status
 *
 * Bypass: BW_NO_CACHE=1 or --no-cache. Off whenever BW_TEST_LOG_DISABLE is set (a meta-test's fixture run).
 */
const fs = require('node:fs');
const path = require('node:path');
const { appendRun, inputsHash, sharedLogFile } = require('./test-log.js');

function readJsonl(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((l) => {
    if (!l.trim()) return [];
    try {
      return [JSON.parse(l)];
    } catch {
      return []; // a torn line from a concurrent append
    }
  });
}

/** Runs whose tests passed but whose runner then failed them (a leak, stray files, a closed quarantine entry), beside the log. */
function vetoFile(logFile) {
  return path.join(path.dirname(logFile), 'pass-cache-vetoes.jsonl');
}

function readVetoes(logFile) {
  return readJsonl(vetoFile(logFile));
}

const isPass = (r) => r.failed === 0 && r.passed > 0 && !r.setupFailed;

/**
 * The run a cache hit cites, or null: the LATEST real (non-cached) row of `tier` on `inputsHash`, when it
 * passed and was not vetoed. Latest, so a pass followed by a failure on the same inputs (a flake) is a miss.
 */
function findPass(rows, { tier, inputsHash: key }, vetoes = []) {
  if (!key) return null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.cached || r.tier !== tier || r.inputsHash !== key) continue;
    if (!isPass(r)) return null;
    return vetoes.some((v) => v.at === r.at && v.inputsHash === key) ? null : r;
  }
  return null;
}

function bypassed(argv = process.argv.slice(2), env = process.env) {
  return env.BW_NO_CACHE === '1' || argv.includes('--no-cache');
}

/**
 * Looks the run up. `{ inputsHash, hit }`: `hit` is the cached row it appended (null on a miss, a bypass,
 * or with logging disabled); `inputsHash` is the key for the real run's own row (null when there is none).
 */
function checkCache({ tier, command, cwd = process.cwd(), filter, logFile, argv = process.argv.slice(2), env = process.env, log = console }) {
  if (env.BW_TEST_LOG_DISABLE) return { inputsHash: null, hit: null };
  const start = Date.now();
  const key = inputsHash({ cwd, command, filter });
  if (!key) return { inputsHash: null, hit: null };
  if (bypassed(argv, env)) {
    log.log(`pass cache: bypassed (${env.BW_NO_CACHE === '1' ? 'BW_NO_CACHE=1' : '--no-cache'}); running ${tier} for real`);
    return { inputsHash: key, hit: null };
  }
  const file = logFile ?? sharedLogFile(cwd);
  const src = findPass(readJsonl(file), { tier, inputsHash: key }, readVetoes(file));
  if (!src) return { inputsHash: key, hit: null };
  const hit = appendRun(
    {
      tier,
      command,
      passed: src.passed,
      failed: 0,
      skipped: src.skipped ?? 0,
      failingTests: [],
      durationMs: Date.now() - start,
      ...(filter ? { scope: filter } : {}),
      inputsHash: key,
      cached: { at: src.at, commit: src.commit, durationMs: src.durationMs },
    },
    { cwd, logFile: file },
  );
  log.log(
    `pass cache: ${tier} already passed on these exact inputs (${key}) at ${src.at}, commit ${src.commit} (${src.passed} passed, ${src.durationMs} ms) -- not re-run; that run is the evidence. Force a real run with BW_NO_CACHE=1 or --no-cache.`,
  );
  return { inputsHash: key, hit };
}

/** Marks `line` (a run whose tests all passed) as no cache source when the runner still exited non-zero. */
function vetoFailedPass({ line, status, logFile, cwd = process.cwd(), env = process.env }) {
  // A meta-test's fixture run is not logged, so it is never a cache source either: nothing to veto.
  if (env.BW_TEST_LOG_DISABLE || status === 0 || !line || !line.inputsHash || !isPass(line)) return;
  const file = vetoFile(logFile ?? sharedLogFile(cwd));
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ at: line.at, tier: line.tier, inputsHash: line.inputsHash, status })}\n`);
  } catch (e) {
    console.warn(`pass cache: could not record ${file}: ${e.message}`);
  }
}

module.exports = { checkCache, findPass, bypassed, vetoFailedPass, readVetoes, vetoFile };
