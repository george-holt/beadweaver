import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CapacityReading, CapacityStore } from '../../../dispatch/capacity';
import { CAPACITY_HISTORY_FILE, CapacityHistory, capacityHistoryFor, nodeCapacityHistoryFile } from '../../../dispatch/capacityHistory';
import { capacitySourceFromEnv, DEMO_CAPACITY_ENV } from '../../../dispatch/demoCapacity';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-24T12:00:00.000Z');

function reading(windowPct: number, observedAt: Date, sessionId = 'probe'): CapacityReading {
  return {
    window: { utilization: windowPct, resetsAt: '2026-10-24T15:00:00.000Z' },
    week: { utilization: 40, resetsAt: '2026-10-28T10:00:00.000Z' },
    observedAt: observedAt.toISOString(),
    sessionId,
  };
}

suite('capacityHistory: readings survive a restart, age out, and skip corrupt lines (bw-hjrn.8 AC1)', () => {
  let dir: string;
  let file: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-caphistory-'));
    file = path.join(dir, CAPACITY_HISTORY_FILE);
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('readings recorded through one store are there for a new store over the same file', async () => {
    let next = reading(10, NOW);
    const first = new CapacityStore(async () => next, new CapacityHistory(nodeCapacityHistoryFile(file), () => NOW));
    await first.refresh();
    next = reading(20, new Date(NOW.getTime() + 120_000));
    await first.refresh();

    const restarted = new CapacityStore(async () => undefined, new CapacityHistory(nodeCapacityHistoryFile(file), () => NOW));
    assert.deepStrictEqual(restarted.history().map((r) => r.window?.utilization), [10, 20]);
    assert.deepStrictEqual(restarted.history()[1], next);
  });

  test('a reading older than 8 days is dropped at load and as time passes', () => {
    const old = reading(5, new Date(NOW.getTime() - 9 * DAY));
    const recent = reading(6, new Date(NOW.getTime() - 7 * DAY));
    fs.writeFileSync(file, `${JSON.stringify(old)}\n${JSON.stringify(recent)}\n`);
    let now = NOW;
    const history = new CapacityHistory(nodeCapacityHistoryFile(file), () => now);
    assert.deepStrictEqual(history.readings().map((r) => r.window?.utilization), [6]);
    assert.ok(!fs.readFileSync(file, 'utf8').includes(old.observedAt), 'the aged-out line is rewritten away at load');

    now = new Date(NOW.getTime() + 2 * DAY);
    history.record(reading(7, now));
    assert.deepStrictEqual(history.readings().map((r) => r.window?.utilization), [7]);
  });

  test('a corrupt line is skipped, not fatal, and the next append still lands on a line of its own', () => {
    const good = reading(30, NOW);
    fs.writeFileSync(file, `not json\n${JSON.stringify({ observedAt: 'nope' })}\n${JSON.stringify(good)}\n{"window":`);
    const history = new CapacityHistory(nodeCapacityHistoryFile(file), () => NOW);
    assert.deepStrictEqual(history.readings(), [good]);

    history.record(reading(31, new Date(NOW.getTime() + 1000)));
    const reloaded = new CapacityHistory(nodeCapacityHistoryFile(file), () => NOW);
    assert.deepStrictEqual(reloaded.readings().map((r) => r.window?.utilization), [30, 31]);
  });

  test('a file that cannot be read or written leaves the store working in memory', async () => {
    const warnings: string[] = [];
    const broken = new CapacityHistory(
      { read: () => { throw new Error('EACCES'); }, append: () => { throw new Error('EACCES'); }, write: () => { throw new Error('EACCES'); } },
      () => NOW,
      (m) => warnings.push(m),
    );
    const store = new CapacityStore(async () => reading(50, NOW), broken);
    await store.refresh();
    assert.strictEqual(store.latest()?.window?.utilization, 50);
    assert.strictEqual(store.history().length, 1);
    assert.ok(warnings.length >= 2, warnings.join('\n'));
  });
});

suite('capacityHistory: identical consecutive readings are stored once (bw-hjrn.8 AC2)', () => {
  test('a repeat of the latest reading (new time, new probe session) adds no line; a change, then a return, does', () => {
    const lines: string[] = [];
    const history = new CapacityHistory({ read: () => undefined, append: (t) => lines.push(t), write: () => assert.fail('nothing to compact') }, () => NOW);
    history.record(reading(10, NOW, 'a'));
    history.record(reading(10, new Date(NOW.getTime() + 120_000), 'b'));
    history.record(reading(10, new Date(NOW.getTime() + 240_000), 'c'));
    history.record(reading(11, new Date(NOW.getTime() + 360_000), 'd'));
    history.record(reading(10, new Date(NOW.getTime() + 480_000), 'e'));
    assert.strictEqual(lines.length, 3);
    assert.deepStrictEqual(history.readings().map((r) => r.sessionId), ['a', 'd', 'e']);
  });

  test('repeated lines already in the file collapse at load', () => {
    const r = reading(10, NOW);
    const text = `${JSON.stringify(r)}\n${JSON.stringify({ ...r, observedAt: new Date(NOW.getTime() + 1000).toISOString() })}\n`;
    let written: string | undefined;
    const history = new CapacityHistory({ read: () => text, append: () => {}, write: (t) => (written = t) }, () => NOW);
    assert.strictEqual(history.readings().length, 1);
    assert.strictEqual(written?.trim().split('\n').length, 1);
  });
});

suite('capacityHistory: the demo-capacity override never writes the history (bw-hjrn.8 AC3)', () => {
  let dir: string;
  setup(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-caphistory-demo-'))));
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('with BW_DEMO_CAPACITY set, the store gets no history and the file is never created', async () => {
    const demoFile = path.join(dir, 'capacity.json');
    fs.writeFileSync(demoFile, JSON.stringify({ window: { utilization: 82, resetsInMinutes: 40 }, week: { utilization: 61, resetsInMinutes: 1800 } }));
    const historyFile = path.join(dir, CAPACITY_HISTORY_FILE);
    const capacity = capacitySourceFromEnv({ [DEMO_CAPACITY_ENV]: demoFile }, () => assert.fail('no live probe'), (f) => fs.readFileSync(f, 'utf8'), () => NOW);
    assert.strictEqual(capacity.demo, true);
    const history = capacityHistoryFor(capacity, () => new CapacityHistory(nodeCapacityHistoryFile(historyFile), () => NOW));
    assert.strictEqual(history, undefined);

    const store = new CapacityStore(capacity.source, history);
    await store.refresh();
    await store.refresh();
    assert.strictEqual(store.latest()?.window?.utilization, 82, 'the set reading still reaches the meters');
    assert.strictEqual(fs.existsSync(historyFile), false);
    assert.deepStrictEqual(store.history(), []);
  });

  test('without the override, the live source gets the real history', async () => {
    const historyFile = path.join(dir, CAPACITY_HISTORY_FILE);
    const capacity = capacitySourceFromEnv({}, () => async () => reading(12, NOW), () => assert.fail('no file read'));
    const store = new CapacityStore(capacity.source, capacityHistoryFor(capacity, () => new CapacityHistory(nodeCapacityHistoryFile(historyFile), () => NOW)));
    await store.refresh();
    assert.strictEqual(fs.readFileSync(historyFile, 'utf8').trim().split('\n').length, 1);
  });
});
