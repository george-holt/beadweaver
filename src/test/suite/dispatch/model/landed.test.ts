import * as assert from 'assert';
import { formatLandedAge, landedBeads } from '../../../../dispatch/model/landed';
import { bead, blocks, NOW } from './fixture';

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

suite('landedBeads', () => {
  test('a bead closed 3h59m ago is in the model; one closed 4h01m ago is not', () => {
    const inWindow = bead('bw-a', { status: 'closed', closedAt: new Date(NOW - (3 * HOUR + 59 * MIN)).toISOString() });
    const outOfWindow = bead('bw-b', { status: 'closed', closedAt: new Date(NOW - (4 * HOUR + 1 * MIN)).toISOString() });
    const ids = landedBeads([inWindow, outOfWindow], NOW).map((l) => l.id);
    assert.deepStrictEqual(ids, ['bw-a']);
  });

  test('unblocked lists exactly the dependents whose last open blocker was the landed bead and that are now ready', () => {
    const earlierBlocker = bead('bw-x', { status: 'closed', closedAt: new Date(NOW - 2 * HOUR).toISOString() });
    const lastBlocker = bead('bw-y', { status: 'closed', closedAt: new Date(NOW - 1 * HOUR).toISOString() });
    // Ready: both its blockers are closed; bw-y closed last, so bw-y gets the credit, not bw-x.
    const ready = bead('bw-ready', { dependencies: blocks('bw-x', 'bw-y') });
    // Still blocked: bw-z is a different, still-open blocker, so closing bw-y did not make it ready.
    const stillBlocked = bead('bw-stuck', { dependencies: [...blocks('bw-y'), ...blocks('bw-z')] });
    const stillOpenBlocker = bead('bw-z');

    const model = landedBeads([earlierBlocker, lastBlocker, ready, stillBlocked, stillOpenBlocker], NOW);
    const byId = new Map(model.map((l) => [l.id, l]));
    assert.deepStrictEqual(byId.get('bw-y')!.unblocked, ['bw-ready']);
    assert.deepStrictEqual(byId.get('bw-x')!.unblocked, []);
  });

  test('close times render minute-granular: 30s -> "now", 12m -> "12m", 130m -> "2h 10m"', () => {
    assert.strictEqual(formatLandedAge(30 * 1000), 'now');
    assert.strictEqual(formatLandedAge(12 * MIN), '12m');
    assert.strictEqual(formatLandedAge(130 * MIN), '2h 10m');
  });

  test('close time comes from the snapshot, not the clock at read', () => {
    const closedAt = '2026-10-10T01:23:45.000Z';
    const fromSnapshot = bead('bw-c', { status: 'closed', closedAt });
    const [entry] = landedBeads([fromSnapshot], Date.parse(closedAt) + 5000);
    assert.strictEqual(entry.closedAt, closedAt);
  });
});
