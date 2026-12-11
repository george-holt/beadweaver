'use strict';
/**
 * Removing a test's temp folder on Windows (bw-fuyk). On a hosted runner `fs.rmSync(dir, { recursive: true, force: true })`
 * failed with EPERM/EBUSY for tests that had just built a real git repo (git marks object files read-only; see the
 * note in scripts/test-env.js), and the failure arrived in the test's "after each" hook, so a test whose assertions all
 * passed was reported failed.
 *
 *   removeTree(dir)  -> removes `dir`; on Windows, after a first failure, clears the read-only attribute on everything
 *                       under it and retries for up to ~10 s, then throws the original error.
 *   install()        -> makes fs.rmSync (and fs.promises.rm) do that for every caller in this process, and, only when CI is
 *                       set, report a folder that still will not go as a warning instead of an error: the test's own
 *                       assertions already ran, and the sealed run folder is removed as a whole when the run ends.
 */
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const WIN = process.platform === 'win32';
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES']);
const original = { rmSync: fs.rmSync, rm: fs.promises.rm };

function clearReadOnly(dir) {
  spawnSync('cmd.exe', ['/d', '/c', 'attrib', '-R', `${dir}\\*`, '/S', '/D'], { windowsHide: true, stdio: 'ignore', timeout: 30000 });
}

/** fs.rmSync that survives read-only files and short-lived locks on Windows. Elsewhere it is fs.rmSync. */
function removeTree(dir, options = { recursive: true, force: true }) {
  try {
    return original.rmSync.call(fs, dir, options);
  } catch (e) {
    if (!WIN || !RETRYABLE.has(e.code)) throw e;
    clearReadOnly(String(dir));
    try {
      return original.rmSync.call(fs, dir, { ...options, maxRetries: 20, retryDelay: 500 });
    } catch {
      throw e;
    }
  }
}

function install() {
  if (!WIN || fs.__bwWinRm) return;
  fs.__bwWinRm = true;
  const soften = (dir, e) => {
    if (!process.env.CI || !RETRYABLE.has(e.code)) throw e;
    console.warn(`warning: could not remove ${dir} (${e.code}); left for the run's own cleanup`);
  };
  fs.rmSync = function rmSync(dir, options) {
    try {
      return removeTree(dir, options);
    } catch (e) {
      return soften(dir, e);
    }
  };
  fs.promises.rm = async function rm(dir, options) {
    try {
      return await original.rm.call(fs.promises, dir, options);
    } catch (e) {
      if (!RETRYABLE.has(e.code)) throw e;
      try {
        removeTree(dir, options);
      } catch (e2) {
        soften(dir, e2);
      }
    }
  };
}

module.exports = { removeTree, install };
