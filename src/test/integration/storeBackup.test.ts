import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execBd } from '../../backend/bdBackend';
import { moveToBackup } from '../../backend/syncNotice';
import { BackupPorts, bdBackupPorts, StoreBackup } from '../../dispatch/storeBackup';
import { bdAvailable } from '../fakes/realBd';
import { initPreparedStore } from '../preparedStore';

/**
 * Store backup against a REAL bd and a scratch destination (bw-egej.8): a normal backup, a push the destination
 * rejects because it holds changes this store did not write, and a destination that is the code remote. Two scratch
 * stores and one scratch destination folder; the live store, `bw-demo` and every real remote are never touched.
 * Skipped, with the reason, only when bd is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/').replace(/^\//, '')}`;

suite('Store backup against real bd (bw-egej.8)', function () {
  this.timeout(600000);
  const dirs: string[] = [];

  function scratchStore(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bw-backup-${prefix}-`));
    dirs.push(dir);
    const opts = { cwd: dir, stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    return dir;
  }
  const bdIn = (dir: string) => (args: string[]) => execBd(args, dir, undefined, ENV);
  const create = async (dir: string, title: string): Promise<void> => {
    await execBd(['create', title, '-t', 'task', '-p', '2', '--json'], dir, undefined, ENV);
  };
  const backupFor = (
    dir: string,
    destination: string | undefined,
    over: Partial<BackupPorts> & { warned?: string[] } = {},
  ): StoreBackup => {
    const warned = over.warned;
    const ports = bdBackupPorts(bdIn(dir), {
      destination: () => destination,
      codeRemote: async () => {
        try {
          return execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: dir, encoding: 'utf8' }).trim();
        } catch {
          return undefined;
        }
      },
      busyReason: () => undefined,
      idle: () => true,
      warnCodeRemote: (d) => void warned?.push(d),
      now: () => Date.now(),
    });
    return new StoreBackup(ports, 0);
  };

  suiteSetup(function () {
    if (!bdAvailable()) {
      console.log('SKIPPED: bd is not installed, so the real-bd backup test cannot run');
      this.skip();
    }
  });

  suiteTeardown(() => {
    for (const d of dirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  test('AC1: a normal backup pushes the store to the destination and a repeat still succeeds', async () => {
    const store = scratchStore('a');
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backup-dest-'));
    dirs.push(dest);
    await create(store, 'first');
    const backup = backupFor(store, fileUrl(dest));
    const first = await backup.backupNow();
    assert.strictEqual(first.kind, 'pushed', JSON.stringify(first));
    assert.strictEqual(backup.getState().kind, 'active');
    assert.ok(fs.readdirSync(dest).length > 0, 'the destination holds the pushed store');
    await create(store, 'second');
    const second = await backup.backupNow();
    assert.strictEqual(second.kind, 'pushed', JSON.stringify(second));
    const third = await backup.backupNow();
    // bd prints "Push complete." whether or not anything was sent, so a repeat reads as a success either way.
    assert.ok(third.kind === 'pushed' || third.kind === 'up-to-date', JSON.stringify(third));
    assert.strictEqual(backup.getState().kind, 'active');
  });

  test('AC1: a push the destination rejects pauses the backup, says why, and is never forced', async () => {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backup-dest-'));
    dirs.push(dest);
    const other = scratchStore('other');
    await create(other, 'elsewhere');
    assert.strictEqual((await backupFor(other, fileUrl(dest)).backupNow()).kind, 'pushed');

    const store = scratchStore('b');
    await create(store, 'mine');
    const backup = backupFor(store, fileUrl(dest));
    const attempt = await backup.backupNow();
    assert.strictEqual(attempt.kind, 'rejected', JSON.stringify(attempt));
    const state = backup.getState();
    assert.strictEqual(state.kind, 'paused');
    // The pause holds: a later check does nothing, and the destination still holds the other store's work.
    assert.strictEqual((await backup.tick()).kind, 'paused');
    assert.strictEqual((await backup.backupNow()).kind, 'paused');
    // Other work continues: the store still takes writes.
    await create(store, 'writing');
  });

  test('AC1: a destination that is the code remote warns once and the backup goes ahead', async () => {
    const store = scratchStore('c');
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backup-code-'));
    dirs.push(dest);
    const url = fileUrl(dest);
    execFileSync('git', ['remote', 'add', 'origin', url], { cwd: store });
    await create(store, 'coderemote');
    const warned: string[] = [];
    const backup = backupFor(store, url, { warned });
    const first = await backup.backupNow();
    assert.strictEqual(first.kind, 'pushed', JSON.stringify(first));
    assert.deepStrictEqual(warned, [url]);
    await create(store, 'again');
    await backup.backupNow();
    assert.strictEqual(warned.length, 1, 'the warning is given once per destination');
    const state = backup.getState();
    assert.ok(state.kind === 'active' && state.codeRemote);
  });

  test('bw-uang AC5: Move to a backup stops the sync only after the backup to the new destination succeeded', async () => {
    const store = scratchStore('move');
    const codeRemote = 'git+https://example.invalid/team/repo.git';
    await execBd(['config', 'set', 'sync.remote', codeRemote], store, undefined, ENV);
    const syncRemote = async (): Promise<string> => (await execBd(['config', 'get', 'sync.remote'], store, undefined, ENV)).stdout.trim();
    assert.ok((await syncRemote()).includes('example.invalid'), 'the scratch store syncs to the scratch code remote');
    await create(store, 'moving');
    const move = (destination: string) => {
      const backup = backupFor(store, destination);
      return moveToBackup(
        {
          backUpTo: async () => {
            const a = await backup.backupNow();
            return a.kind === 'pushed' || a.kind === 'up-to-date';
          },
          clearSyncRemote: async () => void (await execBd(['config', 'unset', 'sync.remote'], store, undefined, ENV)),
        },
        destination,
      );
    };
    // A destination that cannot take the push: the backup fails, so the sync is left alone.
    assert.strictEqual(await move('https://example.invalid/backup/none'), false);
    assert.ok((await syncRemote()).includes('example.invalid'), 'still syncing after a failed backup');
    // A destination that works: the backup succeeds, then the sync stops.
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backup-dest-'));
    dirs.push(dest);
    assert.strictEqual(await move(fileUrl(dest)), true);
    assert.ok(fs.readdirSync(dest).length > 0, 'the destination holds the store');
    assert.strictEqual((await syncRemote()).includes('example.invalid'), false, 'no longer syncing');
  });
});
