import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isStealth, recordMode } from '../../backend/stealth';
import { gitBeadWorkspaces } from '../../dispatch/beadWorkspaces';

/**
 * bw-dfsv.5 AC1: in Stealth a handoff pushes nothing. Real git, a bare origin and a temp home; the same push in Shared is
 * the control, so the test cannot pass by pushing nowhere.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
}

suite('stealth no push', function () {
  this.timeout(60000);
  let root: string;
  let origin: string;
  let repo: string;
  let wt: string;
  let home: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stealth-nopush-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
    origin = path.join(root, 'origin.git');
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'T');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'root'), 'root');
    git(repo, 'add', 'root');
    git(repo, 'commit', '-q', '-m', 'add root');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    wt = path.join(repo, '.beads', 'worktrees', 'bw-a');
    git(repo, 'worktree', 'add', '-q', '-b', 'bead/bw-a', wt, 'main');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'a');
    git(wt, 'add', 'a.txt');
    git(wt, 'commit', '-q', '-m', 'add a.txt');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  const remoteRefs = (): string => git(repo, 'ls-remote', 'origin');

  test('a handoff in a Stealth repo leaves origin with no refs/heads/bead/* and no refs/dolt/*', async () => {
    recordMode(home, repo, 'stealth');
    const workspaces = gitBeadWorkspaces(repo, () => undefined, () => isStealth(home, repo));
    const pushed = await workspaces.push('bead/bw-a', wt, undefined);
    assert.strictEqual(pushed, undefined, 'nothing was pushed');
    const refs = remoteRefs();
    assert.ok(!/refs\/heads\/bead\//.test(refs), `no bead branch on origin:\n${refs}`);
    assert.ok(!/refs\/dolt\//.test(refs), `no dolt data on origin:\n${refs}`);
  });

  test('control: the same handoff in a Shared repo does push the bead branch', async () => {
    recordMode(home, repo, 'shared');
    const workspaces = gitBeadWorkspaces(repo, () => undefined, () => isStealth(home, repo));
    assert.ok(await workspaces.push('bead/bw-a', wt, undefined), 'a tip was pushed');
    assert.match(remoteRefs(), /refs\/heads\/bead\/bw-a/);
  });
});
