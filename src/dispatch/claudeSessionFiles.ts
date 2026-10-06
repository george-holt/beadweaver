/** The real directory and process table behind `ClaudeSessionReader` (docs/design/dispatch-views.md §4.6). No `vscode` import. */

import * as fs from 'fs';
import * as path from 'path';
import { SessionFiles } from './claudeSessions';

export function nodeSessionFiles(dir: string): SessionFiles {
  return {
    read: () =>
      fs
        .readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .flatMap((name) => {
          try {
            return [{ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }];
          } catch {
            return []; // removed between the listing and the read: the session just ended
          }
        }),
    isAlive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === 'EPERM'; // exists, owned by someone else
      }
    },
  };
}
