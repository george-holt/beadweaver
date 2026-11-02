'use strict';
/**
 * Live test-run progress (bw-awcj, docs/design/progress.md "Test-run progress"): a runner that knows which
 * bead(s) it runs for (BW_RUN_BEADS, set by the dispatcher's verify and the merge queue; else the branch's
 * bead) writes `{done, total, failed, file}` to `test-results/progress/<bead>.json` beside runs.jsonl, a few
 * times a second at most, and removes it when the run ends. The extension host polls those files; nothing
 * is streamed, so the source works for any runner that can write a file, and never touches the bead store.
 *
 * Plain JS like test-log.js: required from the vscode-hosted mocha runner, the node mocha reporter and the
 * extension host alike. Every write is best effort -- progress must never fail a run.
 */
const fs = require('node:fs');
const path = require('node:path');

/** A progress file not rewritten for this long belongs to a run that died without cleaning up. */
const STALE_MS = 2 * 60 * 1000;
/** At most one write per this many ms, except a failure, which is written at once. */
const THROTTLE_MS = 500;

function progressDirFor(logFile) {
  return path.join(path.dirname(logFile), 'progress');
}

/** Beads a run is for: BW_RUN_BEADS (a batch lists several), else the one the branch names. */
function beadsOf(env, branchBead) {
  const listed = (env.BW_RUN_BEADS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return listed.length ? listed : branchBead ? [branchBead] : [];
}

/**
 * A progress writer for one run. `update({done, total, failed, file})` is throttled; `finish()` removes
 * the files. With no bead to key on (a human's own `npm test` on main) it does nothing.
 */
function createWriter({ dir, beads, tier, now = Date.now, pid = process.pid }) {
  const files = beads.map((b) => path.join(dir, `${b}.json`));
  let last = 0;
  let lastFailed = 0;
  const startedAt = now();
  return {
    files,
    update(p) {
      if (!files.length) return;
      const t = now();
      if (t - last < THROTTLE_MS && p.failed === lastFailed) return;
      last = t;
      lastFailed = p.failed;
      const body = JSON.stringify({ pid, tier, startedAt, at: t, done: p.done, failed: p.failed, ...(p.total ? { total: p.total } : {}), ...(p.file ? { file: p.file } : {}) });
      try {
        fs.mkdirSync(dir, { recursive: true });
        for (const f of files) fs.writeFileSync(f, body);
      } catch {
        /* best effort */
      }
    },
    finish() {
      for (const f of files) fs.rmSync(f, { force: true });
    },
  };
}

/**
 * Wires a writer to a mocha runner: total from the runner (unknown under --parallel, where it is omitted),
 * done on each pass/fail/pending, the current file from the test that just ended.
 */
function trackMochaProgress(runner, { dir, beads, tier }) {
  const w = createWriter({ dir, beads, tier });
  let done = 0;
  let failed = 0;
  const tick = (test) => w.update({ done, failed, total: runner.total, file: test && test.file ? path.basename(test.file) : undefined });
  runner.on('start', () => tick());
  runner.on('pass', (t) => { done++; tick(t); });
  runner.on('pending', (t) => { done++; tick(t); });
  runner.on('fail', (t) => { done++; failed++; tick(t); });
  runner.on('end', () => w.finish());
  return w;
}

/**
 * Live progress by bead id from `dir`: files whose pid is gone or that went quiet for STALE_MS are ignored
 * (and removed), so a crashed run never shows as running. A torn or malformed file is skipped.
 */
function readProgress(dir, { now = Date.now, alive = isAlive } = {}) {
  const out = new Map();
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    try {
      const p = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof p.done !== 'number' || typeof p.failed !== 'number' || typeof p.at !== 'number' || typeof p.startedAt !== 'number') continue;
      if (now() - p.at > STALE_MS || !alive(p.pid)) {
        fs.rmSync(file, { force: true });
        continue;
      }
      out.set(name.slice(0, -5), { done: p.done, failed: p.failed, startedAt: p.startedAt, ...(typeof p.total === 'number' ? { total: p.total } : {}), ...(typeof p.file === 'string' ? { file: p.file } : {}) });
    } catch {
      /* torn or being written */
    }
  }
  return out;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

module.exports = { progressDirFor, beadsOf, createWriter, trackMochaProgress, readProgress, STALE_MS, THROTTLE_MS };
