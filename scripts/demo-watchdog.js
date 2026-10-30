'use strict';
// The watchdog of one isolated demo workspace (bw-tzrz), started detached by createDemoWorkspace (demo-workspace.js):
//   node demo-watchdog.js <owner pid> <run root> <workspace dir> <bd>
// While the owner lives it only waits. Once the owner is gone without having removed the run root -- killed, so no
// exit handler ran (Ctrl-C on Windows, a closed terminal, a dispatched session ended) -- it stops the workspace's
// Dolt server and removes the root; also when the owner's cleanup() ran but could not remove the root (it stops the
// watchdog only after a successful removal). It exits as soon as the root is gone, whoever removed it.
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

function serverPid(dir) {
  try {
    return Number(fs.readFileSync(path.join(dir, '.beads', 'dolt-server.pid'), 'utf8').trim()) || undefined;
  } catch {
    return undefined;
  }
}

async function reap(root, dir, bd) {
  const pid = serverPid(dir);
  if (pid !== undefined) {
    try { execFileSync(bd, ['dolt', 'stop'], { cwd: dir, stdio: 'ignore', timeout: 30000, windowsHide: true }); } catch { /* killed below */ }
    if (alive(pid)) try { process.kill(pid); } catch { /* gone */ }
    for (let i = 0; i < 40 && alive(pid); i++) await sleep(250);
  }
  // Whatever held the workspace past the owner's own cleanup may hold it a while longer.
  for (let deadline = Date.now() + REMOVE_WAIT_MS; ; await sleep(POLL_MS)) {
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      return;
    } catch (e) {
      if (Date.now() > deadline) throw e;
    }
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

if (require.main === module) main(process.argv.slice(2)).catch(() => process.exit(1));
