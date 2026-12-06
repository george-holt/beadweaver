import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';
import { bdSpawn } from '../fakes/realBd';

/**
 * bw-vbsy.6: the bead store's settings (`metadata.json`, `config.yaml`), bd's git hook shims and the interaction log
 * are not part of the repo. A store belongs to one person on one machine; the files say how it is reached, so they
 * change with the checked-out branch and would be published with the repo. Bead worktrees reach the store through the
 * ignored `.beads/redirect` (pinWorktreeStore), so nothing is read from a checked-out tracked file.
 *
 * The first test reads this repo's own index. The second uses this repo's `.beads/.gitignore` in a scratch repo with
 * real bd, sealed HOME: the store's files stay untracked after `git add -A`, and `bd show` works from a new worktree.
 * Skipped (second test only) when bd or dolt is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false', BD_NO_METRICS: '1' };
const REPO = path.resolve(__dirname, '../../../');

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const available = (cmd: string): boolean =>
  (cmd === 'bd' ? bdSpawn(['version'], { stdio: 'ignore' }) : spawnSync(cmd, ['version'], { stdio: 'ignore' })).status === 0;

suite('the bead store is not tracked with the code (bw-vbsy.6)', function () {
  this.timeout(180000);

  test('git ls-files .beads prints only the ignore file and the README', () => {
    const tracked = git(REPO, 'ls-files', '.beads').split('\n').filter(Boolean).sort();
    assert.deepStrictEqual(tracked, ['.beads/.gitignore', '.beads/README.md']);
  });

  test('bd show works from a new worktree while the store files stay untracked', async function () {
    if (!available('bd') || !available('dolt')) {
      console.log('SKIPPED: bd or dolt is not installed');
      this.skip();
    }
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vbsy6-'));
    const home = path.join(root, 'home');
    const main = path.join(root, 'main');
    fs.mkdirSync(home);
    fs.mkdirSync(main);
    const bd = (args: string[], cwd: string) => bdSpawn(args, { cwd, env: { ...process.env, ...ENV, HOME: home, USERPROFILE: home } });
    try {
      git(main, 'init', '-q', '-b', 'main');
      git(main, 'config', 'user.email', 't@example.com');
      git(main, 'config', 'user.name', 't');
      assert.strictEqual(bd(['init', '--server', '--prefix', 'vb6', '--quiet', '--skip-hooks'], main).status, 0, 'bd init');
      // This repo's own ignore rules, in place of the ones bd init wrote.
      fs.copyFileSync(path.join(REPO, '.beads', '.gitignore'), path.join(main, '.beads', '.gitignore'));
      const made = bd(['create', 'hello', '--silent'], main);
      assert.strictEqual(made.status, 0, `bd create: ${made.stderr}`);
      const id = made.stdout.trim();
      // bd init commits those files itself; untrack them as this bead did, then prove `add -A` does not bring them back.
      git(main, 'rm', '-r', '-q', '--cached', '--ignore-unmatch', '.beads/metadata.json', '.beads/config.yaml', '.beads/interactions.jsonl', '.beads/hooks');
      git(main, 'add', '-A');
      git(main, 'commit', '-qm', 'untrack the store', '--allow-empty');
      for (const f of ['metadata.json', 'config.yaml']) {
        assert.ok(fs.existsSync(path.join(main, '.beads', f)), `${f} exists on disk`);
      }
      const tracked = git(main, 'ls-files', '.beads').split('\n').filter(Boolean);
      assert.deepStrictEqual(tracked.filter((f) => f !== '.beads/.gitignore' && f !== '.beads/README.md'), [], 'only the ignore file and README');

      const w = await gitBeadWorkspaces(main).ensure('vb6-a');
      assert.ok(!fs.existsSync(path.join(w.path, '.beads', 'metadata.json')), 'the worktree has no store settings of its own');
      const r = bd(['show', id, '--json'], w.path);
      assert.strictEqual(r.status, 0, `bd show failed: ${r.stderr}`);
      assert.ok(r.stdout.includes('hello'), 'it showed the main store\'s bead');
    } finally {
      bd(['dolt', 'stop'], main);
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // a Windows file lock on the scratch repo is not a test failure
      }
    }
  });
});
