'use strict';

/*
 * What a take keeps of its own run (bw-ybjy): the full console output (the runner's prints, the extension host's
 * stdout/stderr that @vscode/test-electron forwards, mocha's results and failure message) in <out>/console.log, and the
 * VS Code window's logs (the Beadweaver output channel among them, under exthost/<publisher.extension>/) copied from the
 * profile's logs folder to <out>/vscode-logs. Both are written whether the run passed or failed: a failed take's folder
 * alone says why (take-10 needed the human to paste the terminal).
 *
 *   const logs = startRunLogs(out, profile);
 *   try { await runTests(...) } catch (err) { logs.fail(err); throw err } finally { logs.finish() }
 *
 * `finish` must run before the profile is deleted.
 */

const fs = require('node:fs');
const path = require('node:path');

const CONSOLE_LOG = 'console.log';
const VSCODE_LOGS = 'vscode-logs';

function startRunLogs(out, profile) {
  fs.mkdirSync(out, { recursive: true });
  const consoleFile = path.join(out, CONSOLE_LOG);
  const fd = fs.openSync(consoleFile, 'w');
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;
  const tee = (orig) =>
    function write(chunk, ...rest) {
      try {
        fs.writeSync(fd, typeof chunk === 'string' ? chunk : Buffer.from(chunk));
      } catch {
        // a log that cannot be written must not stop the take
      }
      return orig.call(this, chunk, ...rest);
    };
  process.stdout.write = tee(origOut);
  process.stderr.write = tee(origErr);
  let done = false;
  return {
    consoleFile,
    /** Puts a failure in the console log (with its stack), as the runner is about to throw it. */
    fail(err) {
      try {
        fs.writeSync(fd, `\nrun failed: ${err && err.stack ? err.stack : err}\n`);
      } catch {
        // see tee
      }
    },
    finish() {
      if (done) return;
      done = true;
      process.stdout.write = origOut;
      process.stderr.write = origErr;
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
      const logs = profile ? path.join(profile, 'logs') : undefined;
      if (logs && fs.existsSync(logs)) {
        const dest = path.join(out, VSCODE_LOGS);
        fs.rmSync(dest, { recursive: true, force: true });
        try {
          fs.cpSync(logs, dest, { recursive: true });
        } catch (err) {
          console.warn(`run-logs: could not copy ${logs} (${err.code ?? err.message})`);
        }
      }
    },
  };
}

module.exports = { startRunLogs, CONSOLE_LOG, VSCODE_LOGS };
