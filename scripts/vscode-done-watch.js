'use strict';
// A VS Code test run that is over but whose window never closes (bw-fuyk).
//
// On a GitHub macOS runner the extension host finishes its tests and exits ("Extension host exiting with code 0"), and
// then VS Code's main process stays up with no window until the job's own time limit cancels it: @vscode/test-electron's
// runTests() resolves only when VS Code exits, so the job hung for 45 minutes after the tests were already done. The
// extension-host side (src/test/suite/index.ts, src/test/bench/index.ts) writes a small "done" file when its runner has
// finished, and the launcher (src/test/runTest.ts, src/test/bench/runBench.ts) stops waiting for the window a short grace
// period after it appears. Only macOS does this: elsewhere VS Code exits by itself and nothing here runs.
const fs = require('fs');

const DONE_ENV = 'BW_TEST_DONE_FILE';

/** Extension-host side: records that the runner finished, `ok` false when it threw. A no-op where no launcher asked for it. */
function signalDone(ok, env = process.env, detail = '') {
  const file = env[DONE_ENV];
  if (!file) return;
  try {
    fs.writeFileSync(file, JSON.stringify({ ok, detail, at: new Date().toISOString() }));
  } catch {
    // the launcher then waits for the window to close, as before
  }
}

/**
 * Launcher side: resolves with `runPromise`'s result, or, on macOS, `graceMs` after the done file appears, with that
 * file's verdict (a rejection when it says the runner failed). `state.orphaned` is true when the run was ended this way,
 * so the caller exits the process itself: VS Code is still running and would otherwise keep it alive.
 */
function untilDone(runPromise, doneFile, { platform = process.platform, graceMs = 30000, pollMs = 1000, state = {} } = {}) {
  if (platform !== 'darwin') return runPromise;
  return new Promise((resolve, reject) => {
    let timer;
    let seenAt;
    const stop = () => clearInterval(timer);
    runPromise.then(
      (v) => { stop(); resolve(v); },
      (e) => { stop(); reject(e); },
    );
    timer = setInterval(() => {
      if (seenAt === undefined) {
        if (!fs.existsSync(doneFile)) return;
        seenAt = Date.now();
      }
      if (Date.now() - seenAt < graceMs) return;
      stop();
      state.orphaned = true;
      let verdict = { ok: false };
      try {
        verdict = JSON.parse(fs.readFileSync(doneFile, 'utf8'));
      } catch {
        // an unreadable verdict counts as a failure
      }
      if (verdict.ok) resolve(undefined);
      else reject(new Error(`the tests failed (VS Code had not closed its window, so its exit code is not known)${verdict.detail ? `:\n${verdict.detail}` : ''}`));
    }, pollMs);
  });
}

module.exports = { DONE_ENV, signalDone, untilDone };
