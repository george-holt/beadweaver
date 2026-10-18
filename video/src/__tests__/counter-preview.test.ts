import { describe, expect, it } from 'vitest';
import { computeCounterState } from '../lib/timelapse';
import { COUNTER_PREVIEW_EVENTS, COUNTER_PREVIEW_SPEED_RANGES } from '../components/CounterPreview';

/**
 * The exact counter text rendered by `npx remotion still src/index.ts
 * CounterPreview out/<file>.png --frame=<frame>` at two chosen frames (30fps),
 * confirmed visually against the rendered PNGs for bw-vzhd.5 AC6.
 */
describe('CounterPreview frames (AC6)', () => {
  it('frame 150 (output 5s) shows 8 merged, 4 interventions, 26:25 elapsed', () => {
    const state = computeCounterState(COUNTER_PREVIEW_EVENTS, COUNTER_PREVIEW_SPEED_RANGES, 150 / 30);
    expect(state).toEqual({ merged: 8, interventions: 4, elapsed: '26:25' });
  });

  it('frame 270 (output 9s) shows 17 merged, 7 interventions, 47:33 elapsed', () => {
    const state = computeCounterState(COUNTER_PREVIEW_EVENTS, COUNTER_PREVIEW_SPEED_RANGES, 270 / 30);
    expect(state).toEqual({ merged: 17, interventions: 7, elapsed: '47:33' });
  });
});
