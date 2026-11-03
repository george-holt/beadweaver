import * as assert from 'assert';
import { ANY_OVERLAP, hotspots, overlapCounts } from '../../../dispatch/hotspots';
import type { StoredEvent } from '../../../dispatch/events';

const NOW = Date.parse('2026-11-02T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function conflict(files: string[], daysAgo: number, extraMs = 0): StoredEvent {
  return { v: 1, at: new Date(NOW - daysAgo * DAY + extraMs).toISOString(), kind: 'conflict', files };
}

suite('hotspots', () => {
  test('a file needs 2 conflict events; 1 is not hot', () => {
    const hot = hotspots([conflict(['a.ts', 'b.ts'], 1), conflict(['a.ts'], 2)], NOW);
    assert.deepStrictEqual([...(hot as ReadonlySet<string>)], ['a.ts']);
  });

  test('the same file twice in one event counts once', () => {
    const hot = hotspots([conflict(['a.ts', 'a.ts'], 1)], NOW);
    assert.strictEqual((hot as ReadonlySet<string>).size, 0);
  });

  test('60-day window: an event exactly 60 days old counts, one a millisecond older does not', () => {
    const edge = hotspots([conflict(['a.ts'], 60), conflict(['a.ts'], 1)], NOW);
    assert.ok((edge as ReadonlySet<string>).has('a.ts'));
    const past = hotspots([conflict(['a.ts'], 60, -1), conflict(['a.ts'], 1)], NOW);
    assert.strictEqual((past as ReadonlySet<string>).size, 0);
  });

  test('other event kinds are ignored; with no conflict events the marker is returned', () => {
    const other: StoredEvent = { v: 1, at: new Date(NOW).toISOString(), kind: 'sling' };
    assert.strictEqual(hotspots([], NOW), ANY_OVERLAP);
    assert.strictEqual(hotspots([other], NOW), ANY_OVERLAP);
  });

  test('conflict events that leave no file hot give an empty set, not the marker', () => {
    const hot = hotspots([conflict(['a.ts'], 1)], NOW);
    assert.notStrictEqual(hot, ANY_OVERLAP);
    assert.strictEqual((hot as ReadonlySet<string>).size, 0);
  });

  test('overlapCounts: only hot files count, unless nothing is known', () => {
    const hot = hotspots([conflict(['a.ts'], 1), conflict(['a.ts'], 2)], NOW);
    assert.strictEqual(overlapCounts(['a.ts', 'b.ts'], hot), true);
    assert.strictEqual(overlapCounts(['b.ts'], hot), false);
    assert.strictEqual(overlapCounts(['b.ts'], ANY_OVERLAP), true);
    assert.strictEqual(overlapCounts([], ANY_OVERLAP), false);
  });
});
