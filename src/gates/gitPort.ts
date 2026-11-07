/**
 * Real git for a team gate edit (bw-uvke.6): plumbing only, through a temporary index file, so no checkout or working tree is
 * touched and the branch appears fully formed. The branch is `bead/<id>`; `ensure` in beadWorkspaces.ts reuses an existing
 * branch of that name when a session is later started on the bead.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import type { GitPort } from './writePolicy';

const run = promisify(execFile);

export function realGitPort(repoRoot: string): GitPort {
  const git = async (args: string[], env?: NodeJS.ProcessEnv, input?: string): Promise<string> => {
    const child = run('git', args, { cwd: repoRoot, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000 });
    if (input !== undefined) { child.child.stdin?.end(input); }
    return (await child).stdout;
  };
  return {
    async resolve(ref) {
      try { return (await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || undefined; } catch { return undefined; }
    },
    async show(ref, file) {
      try { return await git(['show', `${ref}:${file}`]); } catch { return undefined; }
    },
    async commitFile(base, branch, file, content, message) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-team-edit-'));
      try {
        const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
        await git(['read-tree', base], env);
        const blob = (await git(['hash-object', '-w', '--stdin'], undefined, content)).trim();
        await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${file}`], env);
        const tree = (await git(['write-tree'], env)).trim();
        const commit = (await git(['commit-tree', tree, '-p', base, '-m', message])).trim();
        // A new ref only: never move an existing branch (the old value must be absent).
        await git(['update-ref', `refs/heads/${branch}`, commit, '0000000000000000000000000000000000000000']);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    async changedPaths(branch) {
      const out = await git(['diff', '--name-only', `${branch}~1`, branch]);
      return out.split(/\r?\n/).filter((l) => l !== '');
    },
  };
}
