import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { effectiveGates } from '../../gates/readPolicy';

/** bw-uvke.4 AC1: the repo layer of the gate policy is the landed tree, not a working tree or a bead branch. Real git. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

suite('gate policy: read (landed tree)', function () {
  this.timeout(60000);
  let root: string;
  let repo: string;
  const SETTINGS = '.beadweaver/settings.json';
  const gates = (mode: string) => JSON.stringify({ gates: { merge: { entries: [{ type: 'human', mode }] } } });

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gates-landed-'));
    repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(root, 'home'));
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    fs.mkdirSync(path.join(repo, '.beadweaver'));
    fs.writeFileSync(path.join(repo, SETTINGS), gates('automatic'));
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'main'));
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const merge = () => effectiveGates({ home: path.join(root, 'home'), name: 'repo', repoRoot: repo }).policy.merge;

  test('a working-tree edit and a bead-branch edit change nothing until they land', () => {
    assert.deepStrictEqual([merge().mode, merge().entries[0].layer], ['automatic', 'repo']);

    fs.writeFileSync(path.join(repo, SETTINGS), gates('human-before'));
    assert.strictEqual(merge().mode, 'automatic', 'a working-tree edit is not the landed tree');
    git(repo, 'checkout', '-q', '--', SETTINGS);

    const wt = path.join(repo, '.beads', 'worktrees', 'bw-g');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-g', wt, 'main');
    fs.writeFileSync(path.join(wt, SETTINGS), gates('human-before'));
    git(wt, 'add', SETTINGS);
    git(wt, 'commit', '-q', '-m', 'bead edits gates');
    assert.strictEqual(merge().mode, 'automatic', 'a bead-branch edit has no effect until it lands');

    git(repo, 'update-ref', 'refs/beadweaver/main', git(wt, 'rev-parse', 'HEAD'));
    assert.strictEqual(merge().mode, 'human-before', 'once it lands the next read sees it');
  });
});
