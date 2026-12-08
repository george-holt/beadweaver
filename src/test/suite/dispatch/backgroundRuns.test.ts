import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readSlotEntries } from '../../../dispatch/backgroundRuns';

/** bw-skzw: the Background runs pane lists a slot only when its lock is really held. */
suite('backgroundRuns: slots that really hold a lock', () => {
  let dir: string;
  const record = (token: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    pid: process.pid,
    token,
    at: '2026-12-08T01:00:00.000Z',
    class: 'shadow',
    project: 'beadweaver',
    ...extra,
  });

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bgruns-'));
  });
  teardown(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a slot file whose lock is not held is not listed as running', async () => {
    // The killed run left slot-0.lock behind with a pid that happens to be alive (this process); nothing holds the lock.
    fs.writeFileSync(path.join(dir, 'slot-0.lock'), JSON.stringify(record('killed')));
    const asked: string[] = [];
    const rows = await readSlotEntries(dir, 'beadweaver', undefined, async (d) => {
      asked.push(d);
      return [];
    });
    assert.deepStrictEqual(asked, [dir]);
    assert.deepStrictEqual(rows, []);
  });

  test('a held slot of the project is listed as running; another project\'s is not', async () => {
    const rows = await readSlotEntries(dir, 'beadweaver', undefined, async () => [
      record('mine', { beads: ['bw-aaaa'], command: 'npm test' }),
      record('theirs', { project: 'other' }),
    ]);
    assert.deepStrictEqual(rows.map((r) => [r.token, r.state, r.command]), [['mine', 'running', 'npm test']]);
  });

  test('a waiter with a live pid still shows as waiting; one with a dead pid does not', async () => {
    fs.writeFileSync(path.join(dir, 'wait-1-1.json'), JSON.stringify(record('queued')));
    fs.writeFileSync(path.join(dir, 'wait-2-2.json'), JSON.stringify(record('gone', { pid: 2 ** 22 + 12345 })));
    const rows = await readSlotEntries(dir, 'beadweaver', undefined, async () => []);
    assert.deepStrictEqual(rows.map((r) => [r.token, r.state]), [['queued', 'waiting']]);
  });

  test('when the slot module cannot answer, no run is listed as running', async () => {
    const rows = await readSlotEntries(dir, 'beadweaver', undefined, async () => {
      throw new Error('no answer');
    });
    assert.deepStrictEqual(rows, []);
  });
});
