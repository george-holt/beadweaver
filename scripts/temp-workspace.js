'use strict';
/**
 * Temp workspaces that go away when the process does (bw-qtsp). See docs/testing.md, "Temp workspaces".
 *
 *   tempWorkspace(prefix, { root, keep }) -> dir: fs.mkdtempSync(<root>/<prefix>), removed when the process exits --
 *                        on a normal finish, process.exit(n) or an uncaught exception alike -- unless `keep` or
 *                        BW_KEEP_TEMP=1, which print the path instead (`keep` may be a string: the reason printed).
 *                        root defaults to os.tmpdir().
 *   removeTempWorkspace(dir) -> removes it now (or prints it, when kept) and forgets it. `dir` may be the path
 *                        tempWorkspace returned or its real path. Warns for a folder this process did not make.
 *   keepTemp(env)        -> whether BW_KEEP_TEMP=1 is set.
 *
 * A kill (Ctrl-C, a closed terminal, taskkill) runs no exit handler; scripts/sweep-temp.js is for what that leaves.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const keepTemp = (env = process.env) => env.BW_KEEP_TEMP === '1';

// dir -> { real, keep: why it is kept (false: removed) }
const owned = new Map();
const forgotten = new Set();
let hooked = false;

// os.tmpdir() can sit behind a link (macOS: /var -> /private/var), so a folder has two names (bw-jsdb).
function realPath(dir) {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir; // already removed
  }
}

// Git marks object files read-only, and just-exited git/bd/dolt children can hold a directory for a moment on
// Windows: retry for a few seconds (synchronously: exit handlers cannot wait), then report rather than throw.
function removeDir(dir, { waitMs = 5000, warn = console.error } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return true;
    } catch (e) {
      if (Date.now() > deadline) {
        warn(`could not remove temp workspace ${dir}: ${e.message}`);
        return false;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

function release(dir) {
  const { real, keep } = owned.get(dir);
  owned.delete(dir);
  forgotten.add(dir).add(real);
  if (keep) console.error(`kept temp workspace (${typeof keep === 'string' ? keep : 'BW_KEEP_TEMP=1 or --keep'}): ${dir}`);
  else removeDir(dir);
}

function tempWorkspace(prefix, { root = os.tmpdir(), keep = false } = {}) {
  const dir = fs.mkdtempSync(path.join(root, prefix));
  owned.set(dir, { real: realPath(dir), keep: keep || keepTemp() || false });
  if (!hooked) {
    hooked = true;
    process.on('exit', () => {
      for (const d of [...owned.keys()]) release(d);
    });
  }
  return dir;
}

function removeTempWorkspace(dir) {
  const real = realPath(dir);
  const key = owned.has(dir) ? dir : [...owned].find(([, o]) => o.real === real)?.[0];
  if (key !== undefined) release(key);
  else if (!forgotten.has(dir) && !forgotten.has(real)) console.error(`not a temp workspace of this process, left alone: ${dir}`);
}

module.exports = { tempWorkspace, removeTempWorkspace, keepTemp, removeDir };
