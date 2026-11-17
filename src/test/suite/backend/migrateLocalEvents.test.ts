import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { MigrationStore, StoredComment, migrateLocalEvents } from '../../../backend/migrateLocalEvents';
import { formatEvent, BeadEvent } from '../../../dispatch/events';

const text = (event: BeadEvent, at: string) => formatEvent(event, at);
const T = (n: number) => `2026-11-10T00:00:0${n}.000Z`;

/** A fake store: rows by id, deletion recorded. */
function fakeStore(rows: StoredComment[]) {
  const live = [...rows];
  const store: MigrationStore = {
    eventComments: async () => live.filter((r) => r.text.startsWith('bw-event ')),
    deleteComments: async (ids) => {
      for (const id of ids) {
        live.splice(live.findIndex((r) => r.id === id), 1);
      }
    },
  };
  return { live, store };
}

function dirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-migrate-'));
  fs.mkdirSync(path.join(root, '.beads'));
  return { root, beads: path.join(root, '.beads') };
}

const fileOf = (beads: string, id: string) => path.join(beads, 'bw-events', `${id}.jsonl`);
const linesOf = (beads: string, id: string) => fs.readFileSync(fileOf(beads, id), 'utf8').trim().split('\n');

const phase = (at: string) => text({ kind: 'phase', phase: 'red' }, at);
const sling = (at: string) => text({ kind: 'sling' }, at);
const verify = text({ kind: 'verify', attempt: 1, passed: true, failed: [] }, T(5));
const merged = text({ kind: 'state', to: 'merged' }, T(6));

const rows = (): StoredComment[] => [
  { id: 'c1', issue_id: 'bw-1', text: phase(T(2)) },
  { id: 'c2', issue_id: 'bw-1', text: sling(T(1)) },
  { id: 'c3', issue_id: 'bw-1', text: verify },
  { id: 'c4', issue_id: 'bw-1', text: merged },
  { id: 'c5', issue_id: 'bw-1', text: 'bw-event {not json' },
  { id: 'c6', issue_id: 'bw-1', text: 'bw-event looks like one but a human wrote it' },
  { id: 'c7', issue_id: 'bw-2', text: sling(T(3)) },
];

suite('migrate local bw-events out of the store (bw-mmfm)', () => {
  test('AC1: copies local events to the per-bead file ordered by at', async () => {
    const d = dirs();
    const { store } = fakeStore(rows());
    await migrateLocalEvents(d.beads, store);
    assert.deepStrictEqual(linesOf(d.beads, 'bw-1'), [sling(T(1)), phase(T(2))]);
    assert.deepStrictEqual(linesOf(d.beads, 'bw-2'), [sling(T(3))]);
  });

  test('AC1: a rerun, and a file that already holds some lines, add nothing twice', async () => {
    const d = dirs();
    fs.mkdirSync(path.dirname(fileOf(d.beads, 'bw-1')), { recursive: true });
    fs.writeFileSync(fileOf(d.beads, 'bw-1'), `${phase(T(2))}\n${phase(T(9))}\n`);
    const first = fakeStore(rows());
    const report = await migrateLocalEvents(d.beads, first.store);
    assert.strictEqual(report.beads[0].added, 1, 'phase(T2) was already there');
    assert.deepStrictEqual(linesOf(d.beads, 'bw-1'), [sling(T(1)), phase(T(2)), phase(T(9))]);
    // The store still holds them (a crash before the delete): rerun with the same rows.
    const second = await migrateLocalEvents(d.beads, fakeStore(rows()).store);
    assert.deepStrictEqual(second.beads.map((b) => b.added), [0, 0]);
    assert.deepStrictEqual(linesOf(d.beads, 'bw-1'), [sling(T(1)), phase(T(2)), phase(T(9))]);
  });

  test('AC2: deletes only the copied comments; shared kinds, malformed and human comments stay', async () => {
    const d = dirs();
    const { live, store } = fakeStore(rows());
    const report = await migrateLocalEvents(d.beads, store);
    assert.deepStrictEqual(live.map((r) => r.id).sort(), ['c3', 'c4', 'c5', 'c6']);
    assert.deepStrictEqual(report.beads.map((b) => [b.id, b.found, b.deleted]), [['bw-1', 2, 2], ['bw-2', 1, 1]]);
  });

  test('AC2: nothing is deleted when the copy does not verify', async () => {
    const d = dirs();
    const { live, store } = fakeStore(rows());
    // Make the file path unwritable: a directory sits where bw-1.jsonl must be created.
    fs.mkdirSync(fileOf(d.beads, 'bw-1'), { recursive: true });
    await assert.rejects(migrateLocalEvents(d.beads, store));
    assert.strictEqual(live.length, rows().length);
  });

  test('AC3: a dry run reports per-bead counts and writes and deletes nothing', async () => {
    const d = dirs();
    const { live, store } = fakeStore(rows());
    const report = await migrateLocalEvents(d.beads, store, { dryRun: true });
    assert.strictEqual(report.dryRun, true);
    assert.deepStrictEqual(report.beads.map((b) => [b.id, b.found, b.added, b.deleted]), [['bw-1', 2, 2, 0], ['bw-2', 1, 1, 0]]);
    assert.strictEqual(fs.existsSync(path.join(d.beads, 'bw-events')), false);
    assert.strictEqual(live.length, rows().length);
  });

  test('AC4: comments(id) returns the same events before and after', async () => {
    const d = dirs();
    const { live, store } = fakeStore(rows());
    const run: BdRunner = async (args) => ({
      stdout: JSON.stringify(live.filter((r) => r.issue_id === args[1]).map((r) => ({ id: r.id, text: r.text }))),
    });
    const backend = new BdBackend(d.root, run);
    const events = async () => (await backend.comments('bw-1')).map((c) => c.text).sort();
    const before = await events();
    await migrateLocalEvents(d.beads, store);
    assert.deepStrictEqual(await events(), before);
    assert.strictEqual(before.length, 6);
  });
});
