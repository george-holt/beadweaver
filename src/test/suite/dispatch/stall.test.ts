import * as assert from 'assert';
import { StallMonitor, StallDeps, lastActivityMs } from '../../../dispatch/stall';
import { Issue } from '../../../backend/types';

const MIN = 60_000;
const T0 = Date.parse('2026-10-04T10:00:00Z');

function running(id: string, updatedMinsAfterT0: number): Issue {
  return {
    id, title: id, status: 'in_progress', priority: 1, issueType: 'task',
    labels: ['dispatch-running'], dependencies: [],
    updatedAt: new Date(T0 + updatedMinsAfterT0 * MIN).toISOString(),
  };
}

/** A fake clock plus a scheduler that fires only when the test advances the clock. */
function harness(over: Partial<StallDeps> & { issues?: Issue[] } = {}) {
  let now = T0;
  let issues = over.issues ?? [];
  const worktree: Record<string, number | undefined> = {};
  const reports: string[][] = [];
  let tick: (() => void) | undefined;
  let cleared = 0;
  const deps: StallDeps = {
    now: () => now,
    stallAfterMinutes: () => 10,
    listRunning: async () => issues,
    worktreeActivityMs: async (i) => worktree[i.id],
    onChange: (ids) => reports.push([...ids]),
    setInterval: (fn) => { tick = fn; return 1; },
    clearInterval: () => { cleared++; tick = undefined; },
    ...over,
  };
  return {
    monitor: new StallMonitor(deps),
    worktree, reports,
    setIssues: (i: Issue[]) => { issues = i; },
    advance: async (mins: number) => { now += mins * MIN; tick?.(); await new Promise((r) => setImmediate(r)); },
    cleared: () => cleared,
  };
}

suite('dispatch/stall', () => {
  test('lastActivityMs takes the later of bead update and worktree change', () => {
    assert.strictEqual(lastActivityMs(running('a', 0), undefined), T0);
    assert.strictEqual(lastActivityMs(running('a', 0), T0 + 5 * MIN), T0 + 5 * MIN);
    assert.strictEqual(lastActivityMs(running('a', 7), T0 + 5 * MIN), T0 + 7 * MIN);
  });

  test('a running bead is not stalled until N minutes pass without activity', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(9);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    await h.advance(2);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('a held bead is never flagged stalled, however long it sits idle (bw-eptd.5)', async () => {
    const held: Issue = { ...running('a', 0), labels: ['dispatch-running', 'hold'] };
    const h = harness({ issues: [held] });
    h.monitor.start();
    await h.advance(20);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('exactly N minutes idle is not yet stalled', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(10);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('worktree change resets the timer even when the bead is not updated', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(9);
    h.worktree['a'] = T0 + 9 * MIN;
    await h.advance(5);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    await h.advance(6);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('a bead update clears a stall', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(15);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
    h.setIssues([running('a', 15)]);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('onChange fires only when the stalled set changes', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(11);
    await h.advance(1);
    await h.advance(1);
    assert.deepStrictEqual(h.reports, [['a']]);
  });

  test('a bead that leaves the running set is dropped', async () => {
    const h = harness({ issues: [running('a', 0)] });
    h.monitor.start();
    await h.advance(11);
    h.setIssues([]);
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    assert.deepStrictEqual(h.reports, [['a'], []]);
  });

  test('the threshold is read each tick, so a setting change applies live', async () => {
    let n = 30;
    const h = harness({ issues: [running('a', 0)], stallAfterMinutes: () => n });
    h.monitor.start();
    await h.advance(12);
    assert.deepStrictEqual(h.monitor.stalled(), []);
    n = 5;
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('a non-positive or non-numeric threshold disables detection', async () => {
    const h = harness({ issues: [running('a', 0)], stallAfterMinutes: () => 0 });
    h.monitor.start();
    await h.advance(120);
    assert.deepStrictEqual(h.monitor.stalled(), []);
  });

  test('a failing listing keeps the previous result and does not throw', async () => {
    let fail = false;
    const h = harness({
      issues: [running('a', 0)],
      listRunning: async () => { if (fail) { throw new Error('bd down'); } return [running('a', 0)]; },
    });
    h.monitor.start();
    await h.advance(11);
    fail = true;
    await h.advance(1);
    assert.deepStrictEqual(h.monitor.stalled(), ['a']);
  });

  test('stop cancels the interval', () => {
    const h = harness();
    h.monitor.start();
    h.monitor.stop();
    assert.strictEqual(h.cleared(), 1);
  });
});
