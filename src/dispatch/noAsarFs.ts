/**
 * Electron's patched `fs` treats any path ending in `.asar` as an archive: `stat`/`readdir` on one opens it
 * and keeps the handle open for the process's lifetime, which on Windows locks the file for good (bw-ajmk —
 * a worktree that downloaded VS Code for `npm test` carries `node_modules.asar`, and that lock turns the
 * leftover `fs.rm` in `git worktree remove --force`'s cleanup into a stuck `EBUSY`). `process.noAsar` is
 * Electron's own switch to disable that patch entirely; set for the duration of a call, it makes `fs` behave
 * like plain Node's. Outside Electron (the test runner, a `bd` CLI) there is nothing patched to disable, so
 * this is a harmless no-op there.
 */
export async function withoutAsar<T>(fn: () => Promise<T>): Promise<T> {
  const proc = process as NodeJS.Process & { noAsar?: boolean };
  const before = proc.noAsar;
  proc.noAsar = true;
  try {
    return await fn();
  } finally {
    proc.noAsar = before;
  }
}
