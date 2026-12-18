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
 *
 * The terminal gets less than the file (bw-zvbd): VS Code 1.151 prints "[AgentHost] No signed-in session resolved for
 * resource: https://api.github.com" hundreds of times a take, which buried the runner's own lines and the failure message.
 * Lines matching TERMINAL_NOISE are dropped from the terminal only; console.log keeps every byte. To drop whole lines the
 * terminal side is line-buffered per stream: a line is printed when its newline arrives, and `finish` prints what is left.
 */

const fs = require('node:fs');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');

const CONSOLE_LOG = 'console.log';
const VSCODE_LOGS = 'vscode-logs';

/** Lines VS Code itself repeats in a window with no GitHub sign-in: kept in console.log, not printed to the terminal. */
const TERMINAL_NOISE = [/^\[AgentHost\] No signed-in session resolved for resource: /, /^\[CloudSandboxApi\] No 'github' session with scopes /];
const isTerminalNoise = (line) => TERMINAL_NOISE.some((re) => re.test(line));

function startRunLogs(out, profile) {
  fs.mkdirSync(out, { recursive: true });
  const consoleFile = path.join(out, CONSOLE_LOG);
  const fd = fs.openSync(consoleFile, 'w');
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;
  const flushes = [];
  const tee = (orig, stream) => {
    const decoder = new StringDecoder('utf8'); // a chunk may end inside a multi-byte character
    let pending = ''; // the terminal's unfinished last line
    flushes.push(() => {
      const rest = pending + decoder.end();
      pending = '';
      if (rest && !isTerminalNoise(rest)) orig.call(stream, rest);
    });
    return function write(chunk, ...rest) {
      try {
        fs.writeSync(fd, typeof chunk === 'string' ? chunk : Buffer.from(chunk));
      } catch {
        // a log that cannot be written must not stop the take
      }
      const text = pending + (typeof chunk === 'string' ? chunk : decoder.write(Buffer.from(chunk)));
      const end = text.lastIndexOf('\n') + 1;
      pending = text.slice(end);
      const kept = text
        .slice(0, end)
        .split(/(?<=\n)/)
        .filter((line) => !isTerminalNoise(line))
        .join('');
      const cb = typeof rest[rest.length - 1] === 'function' ? rest[rest.length - 1] : undefined;
      if (kept) return orig.call(this, kept, cb);
      if (cb) process.nextTick(cb);
      return true;
    };
  };
  process.stdout.write = tee(origOut, process.stdout);
  process.stderr.write = tee(origErr, process.stderr);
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
      for (const flush of flushes) flush();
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

module.exports = { startRunLogs, isTerminalNoise, CONSOLE_LOG, VSCODE_LOGS };
