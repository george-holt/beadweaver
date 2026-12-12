'use strict';
// The watchdog of one isolated demo workspace (bw-tzrz), started detached by createDemoWorkspace (demo-workspace.js):
//   node demo-watchdog.js <owner pid> <run root> <workspace dir> <bd>
// While the owner lives it only waits. Once the owner is gone without having removed the run root -- killed, so no
// exit handler ran (Ctrl-C on Windows, a closed terminal, a dispatched session ended) -- it stops the workspace's
// Dolt server and removes the root; also when the owner's cleanup() ran but could not remove the root (it stops the
// watchdog only after a successful removal). It exits as soon as the root is gone, whoever removed it.
// reapOrphans (bw-qsgz) is the safety net for a watchdog that died with its owner: on Windows the test runner's Job
// Object kills both, while dolt sql-server daemonizes out of the job and survives. createDemoWorkspace calls it first.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const POLL_MS = 1000;
const REMOVE_WAIT_MS = 5 * 60 * 1000;

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function serverPid(dir) {
  try {
    return Number(fs.readFileSync(path.join(dir, '.beads', 'dolt-server.pid'), 'utf8').trim()) || undefined;
  } catch {
    return undefined;
  }
}

/** Stops `dir`'s Dolt server, if any, and removes `root`, retrying the removal for up to `removeWaitMs`. Synchronous. */
function reap(root, dir, bd, { removeWaitMs = REMOVE_WAIT_MS } = {}) {
  const pid = serverPid(dir);
  if (pid !== undefined) {
    try { execFileSync(bd, ['dolt', 'stop'], { cwd: dir, stdio: 'ignore', timeout: 30000, windowsHide: true }); } catch { /* killed below */ }
    if (alive(pid)) try { process.kill(pid); } catch { /* gone */ }
    for (let i = 0; i < 40 && alive(pid); i++) sleepSync(250);
  }
  // Whatever held the workspace past the owner's own cleanup may hold it a while longer.
  for (let deadline = Date.now() + removeWaitMs; ; sleepSync(POLL_MS)) {
    try {
      // removeTree clears the read-only git object files that make a plain rmSync fail with EPERM on Windows (bw-fuyk).
      require('./win-rm.js').removeTree(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      return;
    } catch (e) {
      if (Date.now() > deadline) throw e;
    }
  }
}

/**
 * Reaps every `<tmp>/bw-demo-*` run root whose owner.pid names a dead process (bw-qsgz). A root with no owner.pid --
 * one kept on purpose (watch: false), one older than owner.pid, one still being created -- is never touched. A
 * removal that fails is left for the next sweep, or for the root's own watchdog.
 */
function reapOrphans(bd, tmp = require('node:os').tmpdir()) {
  let names;
  try { names = fs.readdirSync(tmp); } catch { return; }
  for (const name of names) {
    if (!name.startsWith('bw-demo-')) continue;
    const root = path.join(tmp, name);
    let owner;
    try { owner = Number(fs.readFileSync(path.join(root, 'owner.pid'), 'utf8').trim()); } catch { continue; }
    if (!owner || alive(owner)) continue;
    try { reap(root, path.join(root, 'bw-demo'), bd, { removeWaitMs: 15000 }); } catch { /* the next sweep tries again */ }
  }
}

async function main([ownerArg, root, dir, bd]) {
  const owner = Number(ownerArg);
  for (;;) {
    if (!fs.existsSync(root)) return;
    if (!alive(owner)) return reap(root, dir, bd);
    await sleep(POLL_MS);
  }
}

module.exports = { reap, reapOrphans, OWNER_FILE: 'owner.pid' };

if (require.main === module) main(process.argv.slice(2)).catch(() => process.exit(1));
