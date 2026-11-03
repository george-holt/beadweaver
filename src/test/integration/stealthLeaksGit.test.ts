import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';

// bw-dfsv.4: the real workspace hands the Stealth leak check the full message of every commit beyond the base.
const ID = 'bw-dfsv.4';

suite('stealth leak check (real git)', () => {
  test('stealth leak check: the real workspace lists the commits beyond the base, full message each', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-leak-'));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-leak-tmp-'));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    try {
      git('init', '-q', '-b', 'main');
      fs.writeFileSync(path.join(dir, 'a.txt'), '1');
      git('add', '.');
      git('commit', '-q', '-m', `base ${ID}`);
      git('checkout', '-q', '-b', 'bead/x');
      fs.writeFileSync(path.join(dir, 'b.txt'), '2');
      git('add', '.');
      git('commit', '-q', '-m', 'first', '-m', `body mentions ${ID}`);
      fs.writeFileSync(path.join(dir, 'c.txt'), '3');
      git('add', '.');
      git('commit', '-q', '-m', 'second');
      const ws = gitVerifyWorkspace(dir, { tmpDir: tmp });
      try {
        const commits = (await ws.branchCommits!()).map((c) => c.message);
        assert.deepStrictEqual(commits, ['second', `first\n\nbody mentions ${ID}`]);
      } finally {
        await ws.dispose?.();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
