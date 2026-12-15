import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readSetupGitDetails } from '../../views/setupGit';

/** bw-whwv: what the setup page reads from git after it has opened, against real temporary repositories. */
function folder(): string {
  const repo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-setupgit-')), 'team-repo');
  fs.mkdirSync(repo, { recursive: true });
  return repo;
}

suite('setup page git details (bw-whwv)', () => {
  test('tracked beads, local branches and the default branch come from a few async git reads', async () => {
    const repo = folder();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo, windowsHide: true });
    git('init', '-q', '-b', 'trunk');
    fs.mkdirSync(path.join(repo, '.beads'));
    fs.writeFileSync(path.join(repo, '.beads', 'issues.jsonl'), '');
    git('add', '-A');
    git('commit', '-q', '-m', 'one');
    git('branch', 'feature');
    git('branch', 'main');
    const d = await readSetupGitDetails(repo);
    assert.strictEqual(d.tracked, true);
    assert.deepStrictEqual([...d.branches].sort(), ['feature', 'main', 'trunk']);
    assert.strictEqual(d.defaultBranch, 'main', 'main wins when origin/HEAD says nothing');
    assert.strictEqual(d.folder.hasGit, true);
  });

  test('origin/HEAD names the default branch when its branch exists', async () => {
    const repo = folder();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo, windowsHide: true });
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'one');
    git('branch', 'develop');
    git('update-ref', 'refs/remotes/origin/develop', 'HEAD');
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
    const d = await readSetupGitDetails(repo);
    assert.strictEqual(d.defaultBranch, 'develop');
    assert.deepStrictEqual([...d.branches].sort(), ['develop', 'main'], 'remote-tracking refs are not local branches');
  });

  test('a folder that is not a repository answers with empty details and never rejects', async () => {
    const d = await readSetupGitDetails(folder());
    assert.deepStrictEqual([d.tracked, d.branches, d.defaultBranch, d.folder.hasGit], [false, [], undefined, false]);
  });
});
