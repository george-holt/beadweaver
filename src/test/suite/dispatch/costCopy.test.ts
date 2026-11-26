import * as assert from 'assert';
import type { CapacityReading } from '../../../dispatch/capacity';
import { buildCapacityStatement } from '../../../dispatch/capacityStatement';

const RESET = '2026-10-25T00:00:00.000Z';
const NOW = Date.parse('2026-10-26T12:00:00.000Z');
const reading = (hour: number, week: number): CapacityReading => ({
  window: undefined,
  week: { utilization: week, resetsAt: RESET },
  observedAt: `2026-10-20T${String(hour).padStart(2, '0')}:00:00.000Z`,
  sessionId: 'probe',
});

suite('costCopy', () => {
  test('every dollar string in the rendered statement carries "of your plan"', () => {
    for (const price of [20, 100, 200]) {
      const s = buildCapacityStatement([reading(10, 20), reading(14, 50)], [], 10, price, NOW)!;
      const dollars = s.lines.flatMap((l) => l.match(/\$\d+(?:\.\d+)?(?: of your plan)?/g) ?? []);
      assert.ok(dollars.length >= 2, 'the fixture renders dollars');
      for (const d of dollars) {
        assert.ok(d.endsWith(' of your plan'), d);
      }
    }
  });

  test('no rendered line addresses the user as "You" (bw-yhzq)', () => {
    for (const price of [undefined, 100]) {
      const s = buildCapacityStatement([reading(10, 20), reading(14, 50)], [], 10, price, NOW)!;
      for (const l of s.lines) {
        assert.ok(!/\bYou\b/.test(l), l);
      }
    }
  });

  test('without a price the statement has no dollar sign at all', () => {
    const s = buildCapacityStatement([reading(10, 20), reading(14, 50)], [], 10, undefined, NOW)!;
    assert.ok(!s.lines.join('\n').includes('$'));
  });
});
