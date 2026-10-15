/**
 * The real `ProcessRunner`: a session as a detached-from-any-terminal background process
 * (docs/design/lite-v0.md, bw-rdcs.2). No `vscode` import.
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { ProcessRunner } from './sessions';

/**
 * `claude` finds a project's uncommitted `.claude/commands` only when the cwd's drive letter is upper-case
 * (bw-hkcn: `c:/...` answers "isn't a command in this session", `C:/...` runs it; separator and shell do not matter).
 */
export function upperDriveLetter(p: string): string {
  return p.replace(/^[a-z](?=:)/, (d) => d.toUpperCase());
}

export const shellProcessRunner: ProcessRunner = {
  spawn(command, cwd, onExit, logFile) {
    let done = false;
    let fd: number | undefined;
    const finish = (code?: number | null) => {
      if (!done) {
        done = true;
        if (fd !== undefined) {
          try {
            fs.closeSync(fd);
          } catch {
            // the log is a diagnostic aid: never let it break the exit report
          }
        }
        onExit(code ?? undefined);
      }
    };
    // bw-rdcs.18: the session's stdout and stderr go to a per-bead log (appended: a retry or resume adds to the same file),
    // so a session that dies or cannot hand off leaves something to read. A log that cannot be opened falls back to discarding.
    if (logFile !== undefined) {
      try {
        fs.mkdirSync(path.dirname(logFile), { recursive: true });
        fd = fs.openSync(logFile, 'a');
        fs.writeSync(fd, `--- ${new Date().toISOString()} session started in ${cwd}
`);
      } catch {
        fd = undefined;
      }
    }
    // The command line comes from a setting or the launcher's own template, as it did when it was typed into a terminal.
    const child = spawn(command, { cwd: upperDriveLetter(cwd), shell: true, stdio: ['ignore', fd ?? 'ignore', fd ?? 'ignore'], windowsHide: true });
    child.on('error', (err) => {
      if (fd !== undefined) {
        try {
          fs.writeSync(fd, `could not start: ${err.message}
`);
        } catch {
          // as above
        }
      }
      finish();
    });
    child.on('close', (code) => finish(code));
    return { kill: () => void child.kill() };
  },
};
