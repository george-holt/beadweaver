'use strict';
/**
 * Temp workspaces that go away when the process does (bw-qtsp). See docs/testing.md, "Temp workspaces".
 *
 *   tempWorkspace(prefix, { root, keep }) -> dir: fs.mkdtempSync(<root>/<prefix>), removed when the process exits --
 *                        on a normal finish, process.exit(n) or an uncaught exception alike -- unless `keep` or
 *                        BW_KEEP_TEMP=1, which print the path instead (`keep` may be a string: the reason printed).
 *                        root defaults to tempRoot(): the folder BW_TEMP_DIR names, else os.tmpdir() (bw-xwpv).
 *   removeTempWorkspace(dir) -> removes it now (or prints it, when kept) and forgets it.
 *   keepTemp(env)        -> whether BW_KEEP_TEMP=1 is set.
 *
 * A kill (Ctrl-C, a closed terminal, taskkill) runs no exit handler; scripts/sweep-temp.js is for what that leaves.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const keepTemp = (env = process.env) => env.BW_KEEP_TEMP === '1';

/**
 * bw-xwpv: the one Beadweaver temp folder, `beadweaver.tempFolder` carried as BW_TEMP_DIR (src/dispatch/tempFolder.ts is
 * the extension host's side of this). Unset: os.tmpdir(). A named folder that is missing, not a folder or not writable
 * throws an Error whose message is for the user, so a run stops before it starts.
 */
function tempRoot(env = process.env) {
  const named = (env.BW_TEMP_DIR || '').trim();
  if (!named) return os.tmpdir();
  const root = path.resolve(named);
  const fail = (why) => new Error(`The temp folder ${root} ${why}. Fix or clear the "Temp folder" setting (beadweaver.tempFolder, or BW_TEMP_DIR); nothing was started.`);
  let isDir;
  try {
    isDir = fs.statSync(root).isDirectory();
  } catch {
    throw fail('does not exist');
  }
  if (!isDir) throw fail('is not a folder');
  try {
    fs.rmdirSync(fs.mkdtempSync(path.join(root, 'bw-probe-')));
  } catch {
    throw fail('cannot be written to');
  }
  return root;
}

// dir -> why it is kept (false: removed)
const owned = new Map();
let hooked = false;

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
  const keep = owned.get(dir);
  owned.delete(dir);
  if (keep) console.error(`kept temp workspace (${typeof keep === 'string' ? keep : 'BW_KEEP_TEMP=1 or --keep'}): ${dir}`);
  else removeDir(dir);
}

function tempWorkspace(prefix, { root = tempRoot(), keep = false } = {}) {
  const dir = fs.mkdtempSync(path.join(root, prefix));
  owned.set(dir, keep || keepTemp() || false);
  if (!hooked) {
    hooked = true;
    process.on('exit', () => {
      for (const d of [...owned.keys()]) release(d);
    });
  }
  return dir;
}

function removeTempWorkspace(dir) {
  if (owned.has(dir)) release(dir);
}

module.exports = { tempWorkspace, removeTempWorkspace, keepTemp, removeDir, tempRoot };
