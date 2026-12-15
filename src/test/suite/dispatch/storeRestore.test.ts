import * as assert from 'assert';
import {
  describeAge,
  describeConfirm,
  describeResult,
  isRemoteBackup,
  lastUndoable,
  pathArg,
  RestoreEntry,
  RestorePorts,
  restoreStore,
  undoRestore,
} from '../../../dispatch/storeRestore';

/** Ports that record every call, so a test can say what ran and in what order. */
function fakePorts(over: Partial<{ busy: string[]; confirm: boolean; saveError: string; replaceError: string; journal: RestoreEntry[] }> = {}) {
  const calls: string[] = [];
  const journal: RestoreEntry[] = over.journal ?? [];
  const busy = [...(over.busy ?? [])];
  let clock = Date.parse('2026-12-06T12:00:00Z');
  const ports: RestorePorts = {
    busyReason: () => busy.shift(),
    async inspect(p) {
      calls.push(`inspect:${p}`);
      return { path: p, at: Date.parse('2026-12-03T12:00:00Z') };
    },
    async beadCount() {
      calls.push('beadCount');
      return 5;
    },
    async saveCurrent() {
      calls.push('save');
      if (over.saveError) {
        throw new Error(over.saveError);
      }
      return '/snap/1';
    },
    async confirm() {
      calls.push('confirm');
      return over.confirm ?? true;
    },
    async replaceWith(p) {
      calls.push(`replace:${p}`);
      if (over.replaceError) {
        throw new Error(over.replaceError);
      }
    },
    journal: (e) => journal.push(e),
    readJournal: () => journal,
    now: () => (clock += 1000),
  };
  return { ports, calls, journal };
}

suite('isRemoteBackup (bw-wwvx)', () => {
  test('a URL is a remote; a folder is not', () => {
    for (const r of ['https://github.com/u/r.git', 'git+https://github.com/u/r', 'file:///tmp/x', 'ssh://git@h/r', 'git@github.com:u/r.git']) {
      assert.strictEqual(isRemoteBackup(r), true, r);
    }
    for (const f of ['C:\\Users\\x\\backup', '/home/x/backup', 'relative/backup', 'D:/backup']) {
      assert.strictEqual(isRemoteBackup(f), false, f);
    }
  });
});

suite('restoreStore (bw-egej.9)', () => {
  test('cleans up what inspect made, however the restore ends (bw-wwvx)', async () => {
    for (const confirm of [true, false]) {
      const { ports } = fakePorts({ confirm });
      let cleaned = 0;
      await restoreStore({ ...ports, cleanup: async () => void cleaned++ }, '/backup');
      assert.strictEqual(cleaned, 1, `confirm=${confirm}`);
    }
  });

  test('saves the current store before it replaces anything, then journals where it is saved', async () => {
    const { ports, calls, journal } = fakePorts();
    const r = await restoreStore(ports, '/backup');
    assert.strictEqual(r.kind, 'restored');
    assert.ok(calls.indexOf('save') < calls.indexOf('replace:/backup'), calls.join(','));
    assert.strictEqual(journal.length, 1);
    assert.strictEqual(journal[0].saved, '/snap/1');
    assert.strictEqual(journal[0].kind, 'restore');
  });

  test('a running session or merge refuses it, before the dialog and again after it; nothing is written', async () => {
    const first = fakePorts({ busy: ['a session is running'] });
    assert.deepStrictEqual(await restoreStore(first.ports, '/backup'), { kind: 'refused', reason: 'a session is running' });
    assert.deepStrictEqual(first.calls, []);

    const late = fakePorts({ busy: [undefined as unknown as string, 'a merge is in progress'] });
    assert.deepStrictEqual(await restoreStore(late.ports, '/backup'), { kind: 'refused', reason: 'a merge is in progress' });
    assert.ok(!late.calls.includes('save') && !late.calls.some((c) => c.startsWith('replace')));
    assert.deepStrictEqual(late.journal, []);
  });

  test('a declined confirmation writes nothing', async () => {
    const { ports, calls, journal } = fakePorts({ confirm: false });
    assert.deepStrictEqual(await restoreStore(ports, '/backup'), { kind: 'declined' });
    assert.ok(!calls.includes('save'));
    assert.deepStrictEqual(journal, []);
  });

  test('when saving the current store fails nothing is replaced', async () => {
    const { ports, calls, journal } = fakePorts({ saveError: 'disk full' });
    const r = await restoreStore(ports, '/backup');
    assert.strictEqual(r.kind, 'failed');
    assert.ok(!calls.some((c) => c.startsWith('replace')));
    assert.strictEqual(journal[0].ok, false);
  });

  test('a failed replace names the saved copy, and that copy can be undone to', async () => {
    const { ports, journal } = fakePorts({ replaceError: 'boom' });
    const r = await restoreStore(ports, '/backup');
    assert.strictEqual(r.kind, 'failed');
    assert.strictEqual(r.kind === 'failed' ? r.saved : '', '/snap/1');
    assert.ok(describeResult(r).includes('/snap/1'));
    assert.strictEqual(lastUndoable(journal), undefined, 'a failed entry is not undoable');
  });

  test('undo restores the saved copy once; a second undo is a redo of the restore', async () => {
    const { ports, calls } = fakePorts();
    assert.deepStrictEqual(await undoRestore(ports), { kind: 'nothing-to-undo' });
    await restoreStore(ports, '/backup');
    const undone = await undoRestore(ports);
    assert.strictEqual(undone.kind, 'restored');
    assert.ok(calls.includes('replace:/snap/1'));
    const redo = await undoRestore(ports);
    assert.strictEqual(redo.kind, 'restored');
  });

  test('the confirmation names the backup\'s age, that local changes are replaced, and that multi-person use is untested', () => {
    const text = describeConfirm({ kind: 'restore', backup: { path: '/b', at: Date.parse('2026-12-03T12:00:00Z') }, now: Date.parse('2026-12-06T12:00:00Z') });
    assert.ok(text.includes('3 days old'), text);
    assert.ok(/since then is replaced/.test(text), text);
    assert.ok(/more than one person is untested and can lose data/.test(text), text);
    assert.ok(/Undo restore/.test(text), text);
  });

  test('ages read plainly', () => {
    assert.strictEqual(describeAge(30_000), 'less than a minute old');
    assert.strictEqual(describeAge(5 * 60_000), '5 minutes old');
    assert.strictEqual(describeAge(3 * 3600_000), '3 hours old');
  });

  test('a path is quoted for the Windows shell only, and one a shell could read is refused', () => {
    assert.strictEqual(pathArg('C:/a b', 'win32'), '"C:/a b"');
    assert.strictEqual(pathArg('/a b', 'linux'), '/a b');
    assert.throws(() => pathArg('a & calc', 'win32'));
  });
});
