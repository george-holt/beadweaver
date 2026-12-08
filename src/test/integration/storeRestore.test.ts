import * as assert from 'assert';
import { execFileSync } from 'child_process';
import { bdAvailable } from '../fakes/realBd';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execBd } from '../../backend/bdBackend';
import { Issue } from '../../backend/types';
import { deriveDispatch } from '../../dispatch/model/dispatch';
import { bdRestorePorts, pathArg, readRestoreJournal, restoreStore, undoRestore } from '../../dispatch/storeRestore';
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
