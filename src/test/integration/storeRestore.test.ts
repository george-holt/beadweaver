import * as assert from 'assert';
import { execFileSync } from 'child_process';
import { bdAvailable } from '../fakes/realBd';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execBd } from '../../backend/bdBackend';
import { Issue } from '../../backend/types';
import { bdBackupPorts } from '../../dispatch/storeBackup';
import { deriveDispatch } from '../../dispatch/model/dispatch';
import { bdRestorePorts, LONG_PATHS_ENV, pathArg, readRestoreJournal, restoreStore, undoRestore } from '../../dispatch/storeRestore';
import { initPreparedStore } from '../preparedStore';

/**
 * Restore and undo against a REAL bd in a throwaway embedded workspace (bw-egej.9 AC1): the store is replaced from a
 * backup (not merged), the store as it was is saved first and comes back on undo, and a running session refuses it.
 * Scratch stores only; skipped, with the reason, only when bd is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

suite('Store restore against real bd (bw-egej.9)', function () {
  this.timeout(300000);
  let dir = '';
  let backupDir = '';
  const bd = async (args: string[]): Promise<string> => (await execBd(args, dir, undefined, ENV)).stdout;
  const create = async (title: string): Promise<string> => (JSON.parse(await bd(['create', title, '-t', 'task', '-p', '2', '--json'])) as { id: string }).id;
  const titles = async (): Promise<string[]> => (JSON.parse(await bd(['list', '--all', '-n', '0', '--json'])) as Array<{ title: string }>).map((i) => i.title).sort();
  const ports = (busy?: string, confirmed = true) =>
    bdRestorePorts(dir, bd, { busyReason: () => busy, confirm: async () => confirmed });

  suiteSetup(async function () {
    if (!bdAvailable()) {
      console.log('SKIPPED: bd is not installed, so the real-bd restore test cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-restore-'));
    backupDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-restore-bk-')), 'backup');
    const opts = { cwd: dir, stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    await create('kept-1');
    await create('kept-2');
    await bd(['backup', 'init', pathArg(backupDir)]);
    await bd(['backup', 'sync']);
    // After the backup: one bead the backup does not have, and one the dispatcher started that has no session.
    await create('after-backup');
    const running = await create('running-no-session');
    await bd(['update', running, '--claim']);
    await bd(['update', running, '--add-label', 'dispatch-running']);
  });

  suiteTeardown(() => {
    // When suiteSetup skipped (no bd) both are still '': path.dirname('') is '.', the checkout, and rmSync('.') deleted it (bw-ufnv).
    for (const d of [dir, backupDir ? path.dirname(backupDir) : '']) {
      if (!d) {
        continue;
      }
      try {
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  test('AC1: a running session refuses the restore and leaves the store as it was', async () => {
    const before = await titles();
    const r = await restoreStore(ports('a session is running. Restore when no session is running.'), backupDir);
    assert.strictEqual(r.kind, 'refused');
    assert.deepStrictEqual(await titles(), before);
    assert.deepStrictEqual(readRestoreJournal(dir), []);
  });

  test('AC1: restore replaces the whole store (no merge) after saving the current one, and undo brings it back', async () => {
    const current = await titles();
    assert.ok(current.includes('after-backup'));

    const restored = await restoreStore(ports(), backupDir);
    assert.strictEqual(restored.kind, 'restored', JSON.stringify(restored));
    assert.deepStrictEqual(await titles(), ['kept-1', 'kept-2'], 'the store is the backup, not the backup merged with what was there');
    const journal = readRestoreJournal(dir);
    assert.strictEqual(journal.length, 1);
    assert.ok(journal[0].saved && fs.existsSync(journal[0].saved), 'the store as it was is saved on disk');
    assert.strictEqual(journal[0].beadsBefore, current.length);
    assert.strictEqual(journal[0].beadsAfter, 2);

    const undone = await undoRestore(ports());
    assert.strictEqual(undone.kind, 'restored', JSON.stringify(undone));
    assert.deepStrictEqual(await titles(), current, 'undo puts every bead back');

    // Undo is spent until something else is restored; the one after it is a redo.
    const redo = await undoRestore(ports());
    assert.strictEqual(redo.kind, 'restored', JSON.stringify(redo));
    assert.deepStrictEqual(await titles(), ['kept-1', 'kept-2']);
    assert.strictEqual((await undoRestore(ports())).kind, 'restored');
    assert.deepStrictEqual(await titles(), current);
  });

  test('AC1: a declined confirmation changes nothing', async () => {
    const before = await titles();
    const r = await restoreStore(ports(undefined, false), backupDir);
    assert.strictEqual(r.kind, 'declined');
    assert.deepStrictEqual(await titles(), before);
  });

  // bw-wwvx: Back up store pushes to a Dolt remote; Restore reads that same place.
  suite('from the Dolt remote Back up store pushes to (bw-wwvx)', () => {
    const work: string[] = [];
    const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/').replace(/^\//, '')}`;

    /** Backs the store at `dir` up to `url` exactly as the extension does (bdBackupPorts), then adds a bead the backup lacks. */
    async function backUpTo(url: string): Promise<string[]> {
      // The push is Back up's, not Restore's: on Windows it needs long paths too when the store sits deep (deferred, see the handoff).
      const backupPorts = bdBackupPorts(async (args) => execBd(args, dir, undefined, { ...ENV, ...LONG_PATHS_ENV }), {
        destination: () => url, codeRemote: async () => undefined, busyReason: () => undefined, idle: () => true, warnCodeRemote: () => undefined, now: () => Date.now(),
      });
      await backupPorts.setRemote(url, false);
      const pushed = await backupPorts.push();
      assert.ok(pushed.kind === 'pushed' || pushed.kind === 'up-to-date', JSON.stringify(pushed));
      const atBackup = await titles();
      await create('made-after-remote-backup');
      return atBackup;
    }
    const remotePorts = (scratchRoot?: string) =>
      bdRestorePorts(dir, bd, { busyReason: () => undefined, confirm: async () => true, scratchRoot: scratchRoot === undefined ? undefined : () => scratchRoot, bdIn: async (args, cwd, extra) => (await execBd(args, cwd, undefined, { ...ENV, ...extra })).stdout });

    suiteTeardown(() => {
      for (const d of work) {
        try {
          fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
          // A leftover temp directory is not a failure.
        }
      }
    });

    test('AC1: restore replaces the store from the scratch file:// remote the backup was pushed to, and leaves no scratch behind', async () => {
      const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-restore-remote-'));
      work.push(remote);
      const atBackup = await backUpTo(fileUrl(remote));
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-restore-scratch-'));
      work.push(scratch);

      const r = await restoreStore(remotePorts(scratch), fileUrl(remote));
      assert.strictEqual(r.kind, 'restored', JSON.stringify(r));
      assert.deepStrictEqual(await titles(), atBackup, 'the store is what was pushed, not merged with the bead made after');
      assert.deepStrictEqual(fs.readdirSync(scratch), [], 'the scratch store is removed');
      assert.strictEqual(readRestoreJournal(dir).at(-1)?.from, fileUrl(remote));
    });

    test('AC2: restoring from a git-hosted remote works when the store path is deeper than MAX_PATH', async function () {
      if (process.platform !== 'win32') {
        this.skip(); // MAX_PATH is a Windows limit
      }
      const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-restore-bare-'));
      work.push(bare);
      execFileSync('git', ['init', '--bare', '-q', '-b', 'main', '.'], { cwd: bare, stdio: 'ignore' });
      // Dolt will not push to a git remote that has no branch: give it the one empty commit a hosted repo starts with.
      const seed = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-restore-seed-'));
      work.push(seed);
      const g = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: seed, stdio: 'ignore' });
      g('init', '-q', '-b', 'main', '.');
      g('commit', '-q', '--allow-empty', '-m', 'init');
      g('push', '-q', bare, 'main');
      const url = `git+${fileUrl(bare)}`;
      const atBackup = await backUpTo(url);
      // git's remote cache under the scratch store is about 135 characters below the scratch root and its pack files about 65
      // more. git itself refuses a git dir past about 220, so the root is padded to 72: the folders fit, only the pack files
      // pass MAX_PATH (the bw-wwvx failure).
      const tmp = os.tmpdir();
      if (tmp.length > 80) {
        this.skip(); // the temp dir is already too deep to build a root of the right length under it
      }
      const deep = path.join(tmp, 'd'.repeat(72 - tmp.length - 1));
      fs.mkdirSync(deep, { recursive: true });
      work.push(deep);

      const r = await restoreStore(remotePorts(deep), url);
      assert.strictEqual(r.kind, 'restored', JSON.stringify(r));
      assert.deepStrictEqual(await titles(), atBackup);
    });
  });

  test('a restored in-progress bead with no session shows as Session lost through the existing handling', async () => {
    // The raw rows are bd's snake_case; the model reads the backend's shape.
    const raw = JSON.parse(await bd(['list', '--all', '-n', '0', '--json'])) as Array<{ id: string; title: string; status: string; priority: number; issue_type: string; labels?: string[] }>;
    const issues = raw.map((r) => ({ id: r.id, title: r.title, status: r.status, priority: r.priority, issueType: r.issue_type, labels: r.labels ?? [], dependencies: [] }) as unknown as Issue);
    const running = issues.find((i) => i.title === 'running-no-session');
    assert.ok(running, 'the in-progress bead survived the round trip');
    assert.strictEqual(running.status, 'in_progress');
    // Well past the start grace, with no registered session, as after a restore.
    const model = deriveDispatch(
      { issues, liveSessions: new Set<string>(), now: Date.now() + 3600_000 },
      { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 },
    );
    assert.deepStrictEqual(running.labels, ['dispatch-running'], 'the label survived the round trip');
    assert.strictEqual(model.items.find((i) => i.id === running.id)?.state, 'session-lost', JSON.stringify({ ids: model.items.map((i) => i.id), running }));
  });
});
