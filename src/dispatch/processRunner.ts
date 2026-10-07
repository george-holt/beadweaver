/**
 * The real `ProcessRunner`: a session as a detached-from-any-terminal background process
 * (docs/design/lite-v0.md, bw-rdcs.2). No `vscode` import.
 */

import { spawn } from 'child_process';
import type { ProcessRunner } from './sessions';

export const shellProcessRunner: ProcessRunner = {
  spawn(command, cwd, onExit) {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        onExit();
      }
    };
    // The command line comes from a setting or the launcher's own template, as it did when it was typed into a terminal.
    const child = spawn(command, { cwd, shell: true, stdio: 'ignore', windowsHide: true });
    child.on('error', finish);
    child.on('close', finish);
  },
};
