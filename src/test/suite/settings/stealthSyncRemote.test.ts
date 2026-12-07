import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readSyncRemote, recordMode, remoteIdentity } from '../../../backend/stealth';
import { KEEP_SYNCING, keepSyncing, moveToBackup, MOVE_TO_BACKUP, syncNoticeForRepo } from '../../../backend/syncNotice';

/** bw-uang (was bw-dfsv.5): a store that syncs to the repo's own origin gets one notice, Stealth or not, until Keep syncing. */
suite('sync to the code remote notice', () => {
  const ORIGIN = 'https://github.com/team/repo.git';
  const SYNC = 'sync.remote: "git+https://github.com/team/repo.git"\n';
  let root: string;
  let home: string;
  let repo: string;

  const config = (text: string): void => {
    fs.mkdirSync(path.join(repo, '.beads'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.beads', 'config.yaml'), text);
  };
  const kept = () => {
    const keys = new Set<string>();
    return { has: (k: string) => keys.has(k), add: (k: string) => void keys.add(k) };
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-sync-remote-'));
    home = path.join(root, 'home');
    repo = path.join(root, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  for (const mode of ['stealthOn', 'stealthOff'] as const) {
    test(`AC1/AC2 (${mode}): one notice offers Move to a backup and Keep syncing, and says what the push means`, () => {
      recordMode(home, repo, mode);
      config(SYNC);
      const notice = syncNoticeForRepo(home, repo, ORIGIN, kept());
      assert.ok(notice, 'shown');
      assert.deepStrictEqual(notice.choices, [MOVE_TO_BACKUP, KEEP_SYNCING]);
      assert.match(notice.text, /off-machine copy/);
      assert.match(notice.text, /anyone with access to that remote can read the beads/i);
      assert.match(notice.text, /one person per store/);
      assert.match(notice.text, /not supported/);
    });
  }

  test('AC3: Keep syncing is remembered for that repo and remote and the notice does not return', () => {
    recordMode(home, repo, 'stealthOff');
    config(SYNC);
    const store = kept();
    assert.ok(syncNoticeForRepo(home, repo, ORIGIN, store));
    keepSyncing(repo, 'git+https://github.com/team/repo.git', store);
    assert.strictEqual(syncNoticeForRepo(home, repo, ORIGIN, store), undefined, 'a later session');
    // A different remote for the same repo is a new question.
    config('sync.remote: "git+https://github.com/team/other.git"\n');
    assert.strictEqual(syncNoticeForRepo(home, repo, 'https://github.com/team/other.git', store)?.choices.length, 2);
  });

  test('a store with no sync.remote, or one that is not origin, gets no notice', () => {
    recordMode(home, repo, 'stealthOn');
    config('issue-prefix: zz\n');
    assert.strictEqual(syncNoticeForRepo(home, repo, ORIGIN, kept()), undefined);
    config('sync.remote: "git+https://example.com/elsewhere/backup.git"\n');
    assert.strictEqual(syncNoticeForRepo(home, repo, ORIGIN, kept()), undefined);
  });

  test('AC5 (model): the sync stops only when the backup succeeded', async () => {
    let cleared = 0;
    const clearSyncRemote = async (): Promise<void> => void (cleared += 1);
    assert.strictEqual(await moveToBackup({ backUpTo: async () => false, clearSyncRemote }, 'file:///d'), false);
    assert.strictEqual(cleared, 0);
    assert.strictEqual(await moveToBackup({ backUpTo: async () => true, clearSyncRemote }, 'file:///d'), true);
    assert.strictEqual(cleared, 1);
  });

  test('parsing: nested sync.remote, and the url forms of one remote compare equal', () => {
    assert.strictEqual(readSyncRemote('sync:\n  remote: "git+ssh://git@github.com/team/repo.git"\n'), 'git+ssh://git@github.com/team/repo.git');
    assert.strictEqual(remoteIdentity('git@github.com:team/repo.git'), remoteIdentity('git+https://GitHub.com/team/repo/'));
  });
});
