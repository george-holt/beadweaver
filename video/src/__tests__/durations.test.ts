import { describe, expect, it } from 'vitest';
import { FPS } from '../config';
import { CORE_DURATION_FRAMES, HIRING_DURATION_FRAMES, PRODUCT_DURATION_FRAMES } from '../timeline';

describe('Core duration', () => {
  it('is 58 seconds at 30fps (1740 frames)', () => {
    expect(FPS).toBe(30);
    expect(CORE_DURATION_FRAMES).toBe(1740);
  });
});

describe('ProductCut and HiringCut include Core', () => {
  it('ProductCut duration is at least Core (65s, 1950 frames)', () => {
    expect(PRODUCT_DURATION_FRAMES).toBeGreaterThan(CORE_DURATION_FRAMES);
    expect(PRODUCT_DURATION_FRAMES).toBe(1950);
  });

  it('HiringCut duration is at least Core (89s, 2670 frames)', () => {
    expect(HIRING_DURATION_FRAMES).toBeGreaterThan(CORE_DURATION_FRAMES);
    expect(HIRING_DURATION_FRAMES).toBe(2670);
  });
});
