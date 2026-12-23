/** The real directory and process table behind `ClaudeSessionReader` (docs/design/dispatch-views.md §4.6). No `vscode` import. */

import * as fs from 'fs';
import * as path from 'path';
import { SessionFiles } from './claudeSessions';

/** `more`: other session folders (the confined sessions' own, bw-dhns.6), each empty when it is not there. */
export function nodeSessionFiles(dir: string, ...more: string[]): SessionFiles {
  const readDir = (from: string) =>
    fs
      .readdirSync(from)
      .filter((name) => name.endsWith('.json'))
      .flatMap((name) => {
        try {
          return [{ name, text: fs.readFileSync(path.join(from, name), 'utf8') }];
        } catch {
          return []; // removed between the listing and the read: the session just ended
        }
      });
  return {
    read: () => {
      const others = more.flatMap((from) => (fs.existsSync(from) ? readDir(from) : []));
      try {
        return [...readDir(dir), ...others];
      } catch (e) {
        if (others.length > 0) {
          return others;
        }
        throw e;
      }
    },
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
