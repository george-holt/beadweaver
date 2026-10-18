import { describe, expect, it } from 'vitest';
import {
  INTERVENTION_KINDS,
  SpeedRange,
  computeCounterState,
  formatElapsed,
  pickTimelapseSpeed,
  sourceTimeAtOutputSec,
} from '../lib/timelapse';
import { TimelapseEvent } from '../lib/events';

describe('pickTimelapseSpeed', () => {
  it('fits a 1800s recording into a 10s slot at 180x', () => {
    expect(pickTimelapseSpeed(1800, 10)).toBe(180);
  });

  it('rate * slotSec >= duration for a range of inputs', () => {
    for (const durationSec of [1, 9, 10, 11, 599, 600, 601, 3599, 3600, 3601]) {
      for (const slotSec of [6, 8, 10]) {
        const rate = pickTimelapseSpeed(durationSec, slotSec);
        expect(rate * slotSec).toBeGreaterThanOrEqual(durationSec);
      }
    }
  });

  it('throws on duration <= 0', () => {
    expect(() => pickTimelapseSpeed(0, 10)).toThrow();
    expect(() => pickTimelapseSpeed(-5, 10)).toThrow();
  });
});

describe('formatElapsed', () => {
  it('formats 600 seconds as 10:00', () => {
    expect(formatElapsed(600)).toBe('10:00');
  });
});

describe('sourceTimeAtOutputSec', () => {
  it('maps source 600s at 30x to 20s of output', () => {
    const ranges: SpeedRange[] = [{ fromSec: 0, toSec: 600, rate: 30 }];
    expect(sourceTimeAtOutputSec(ranges, 20)).toBe(600);
    expect(formatElapsed(sourceTimeAtOutputSec(ranges, 20))).toBe('10:00');
  });

  it('is monotonic across a range boundary', () => {
    const ranges: SpeedRange[] = [
      { fromSec: 0, toSec: 300, rate: 30 },
      { fromSec: 300, toSec: 900, rate: 60 },
    ];
    const atBoundary = sourceTimeAtOutputSec(ranges, 10); // end of first range
    const justAfter = sourceTimeAtOutputSec(ranges, 10.5);
    expect(atBoundary).toBe(300);
    expect(justAfter).toBeGreaterThan(atBoundary);
  });
});

const EVENTS: TimelapseEvent[] = [
  { t: 0, kind: 'dispatched', beadId: 'bw-aqzt' },
  { t: 20, kind: 'running', beadId: 'bw-aqzt' },
  { t: 300, kind: 'verify-pass', beadId: 'bw-aqzt' },
  { t: 320, kind: 'merged', beadId: 'bw-aqzt' },
  { t: 400, kind: 'needs-input', beadId: 'bw-bdrk' },
  { t: 450, kind: 'conflict', beadId: 'bw-cfgm' },
  { t: 460, kind: 'conflict-resolved', beadId: 'bw-cfgm' },
  { t: 500, kind: 'verify-fail', beadId: 'bw-bdrk' },
  { t: 600, kind: 'verify-pass', beadId: 'bw-bdrk' },
  { t: 620, kind: 'merged', beadId: 'bw-bdrk' },
];
const RANGES: SpeedRange[] = [{ fromSec: 0, toSec: 620, rate: 1 }];

describe('computeCounterState', () => {
  it('shows 0 merged at source t=0', () => {
    expect(computeCounterState(EVENTS, RANGES, 0).merged).toBe(0);
  });

  it('shows k merged right after the k-th merged event', () => {
    expect(computeCounterState(EVENTS, RANGES, 320).merged).toBe(1);
    expect(computeCounterState(EVENTS, RANGES, 620).merged).toBe(2);
  });

  it('counts exactly the documented intervention kinds', () => {
    expect(INTERVENTION_KINDS).toEqual(['needs-input', 'conflict']);
    // needs-input@400 and conflict@450 count; conflict-resolved@460, verify-fail@500,
    // verify-pass/dispatched/running/merged do not.
    expect(computeCounterState(EVENTS, RANGES, 399).interventions).toBe(0);
    expect(computeCounterState(EVENTS, RANGES, 400).interventions).toBe(1);
    expect(computeCounterState(EVENTS, RANGES, 460).interventions).toBe(2);
    expect(computeCounterState(EVENTS, RANGES, 620).interventions).toBe(2);
  });

  it('shows the accelerated elapsed clock', () => {
    const ranges: SpeedRange[] = [{ fromSec: 0, toSec: 600, rate: 30 }];
    expect(computeCounterState(EVENTS, ranges, 20).elapsed).toBe('10:00');
  });
});
