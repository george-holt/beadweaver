import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CLEAR_SYNC_REMOTE_COMMAND, readSyncRemote, recordMode, remoteIdentity, stealthSyncRemoteWarning } from '../../../backend/stealth';

/** bw-dfsv.5 AC2: a Stealth store that syncs to the repo's own origin is reported once, with the clearing command. */
suite('stealth sync remote', () => {
  const ORIGIN = 'https://github.com/team/repo.git';
  let root: string;
  let home: string;
  let repo: string;

  const config = (text: string): void => {
    fs.mkdirSync(path.join(repo, '.beads'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.beads', 'config.yaml'), text);
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-sync-remote-'));
    home = path.join(root, 'home');
    repo = path.join(root, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  test('a Stealth store whose sync.remote is origin is reported once, with the command that clears it', () => {
    recordMode(home, repo, 'stealthOn');
    config('sync.remote: "git+https://github.com/team/repo.git"\n');
    const reported = new Set<string>();
    const first = stealthSyncRemoteWarning(home, repo, ORIGIN, reported);
    assert.ok(first, 'reported');
    assert.ok(first.includes(CLEAR_SYNC_REMOTE_COMMAND), first);
    assert.strictEqual(stealthSyncRemoteWarning(home, repo, ORIGIN, reported), undefined, 'not reported twice');
  });

  test('a Shared repo is not reported', () => {
    recordMode(home, repo, 'stealthOff');
    config('sync.remote: "git+https://github.com/team/repo.git"\n');
    assert.strictEqual(stealthSyncRemoteWarning(home, repo, ORIGIN), undefined);
  });

  test('a Stealth store with no sync.remote, or one that is not origin, is not reported', () => {
    recordMode(home, repo, 'stealthOn');
    config('issue-prefix: zz\n');
    assert.strictEqual(stealthSyncRemoteWarning(home, repo, ORIGIN), undefined);
    config('sync.remote: "git+https://example.com/elsewhere/backup.git"\n');
    assert.strictEqual(stealthSyncRemoteWarning(home, repo, ORIGIN), undefined);
  });

  test('parsing: nested sync.remote, and the url forms of one remote compare equal', () => {
    assert.strictEqual(readSyncRemote('sync:\n  remote: "git+ssh://git@github.com/team/repo.git"\n'), 'git+ssh://git@github.com/team/repo.git');
    assert.strictEqual(remoteIdentity('git@github.com:team/repo.git'), remoteIdentity('git+https://GitHub.com/team/repo/'));
  });
});
