import { describe, expect, it } from 'vitest';
import { CORE_DURATION_FRAMES, FPS } from '../config';
import { PRODUCT_DURATION_FRAMES, PRODUCT_ENDING_DURATION_FRAMES } from '../ProductCut';
import { HIRING_DURATION_FRAMES, HIRING_ENDING_DURATION_FRAMES } from '../HiringCut';

describe('Core duration', () => {
  it('is 58 seconds at 30fps (1740 frames)', () => {
    expect(FPS).toBe(30);
    expect(CORE_DURATION_FRAMES).toBe(1740);
  });
});

describe('ProductCut and HiringCut include Core', () => {
  it('ProductCut duration equals Core + its ending', () => {
    expect(PRODUCT_DURATION_FRAMES).toBe(CORE_DURATION_FRAMES + PRODUCT_ENDING_DURATION_FRAMES);
  });

  it('HiringCut duration equals Core + its ending', () => {
    expect(HIRING_DURATION_FRAMES).toBe(CORE_DURATION_FRAMES + HIRING_ENDING_DURATION_FRAMES);
  });
});
