import { describe, expect, it } from 'vitest';
import { FPS } from '../config';
import { PRODUCT_DURATION_FRAMES } from '../ProductCut';
import { HIRING_DURATION_FRAMES } from '../HiringCut';
import { computeAudioPlacement, computeFadeOutVolume, MUSIC_CONFIG } from './music';

describe('computeAudioPlacement', () => {
  it('trims the track so that track time cueInTrackSec lands on output time cuePointSec', () => {
    const placement = computeAudioPlacement(20, 13, FPS);
    expect(placement.sequenceFromFrames).toBe(0);
    expect(placement.trimBeforeFrames).toBe(20 * FPS - 13 * FPS);

    // track time at output 13s = trimBeforeFrames + 13s of playback = 20s.
    const trackTimeAtCueSec = placement.trimBeforeFrames / FPS + 13;
    expect(trackTimeAtCueSec).toBe(20);
  });

  it('delays the Audio start instead of trimming negative track time', () => {
    const placement = computeAudioPlacement(5, 13, FPS);
    expect(placement.trimBeforeFrames).toBe(0);
    expect(placement.sequenceFromFrames).toBe((13 - 5) * FPS);
  });

  it('changing cuePointSec alone (same cueInTrackSec) changes the offset', () => {
    const atThirteen = computeAudioPlacement(MUSIC_CONFIG.cueInTrackSec, 13, FPS);
    const atTwenty = computeAudioPlacement(MUSIC_CONFIG.cueInTrackSec, 20, FPS);
    expect(atThirteen).not.toEqual(atTwenty);
  });
});

describe('computeFadeOutVolume', () => {
  const fadeOutFrames = MUSIC_CONFIG.fadeOutDurationSec * FPS; // 60 frames (2s @ 30fps)

  it('is 1.0 mid-composition', () => {
    const midFrame = Math.round(PRODUCT_DURATION_FRAMES / 2);
    expect(computeFadeOutVolume(midFrame, PRODUCT_DURATION_FRAMES, fadeOutFrames)).toBe(1);
  });

  it('is 0 at the final frame of ProductCut', () => {
    const finalFrame = PRODUCT_DURATION_FRAMES - 1;
    expect(computeFadeOutVolume(finalFrame, PRODUCT_DURATION_FRAMES, fadeOutFrames)).toBe(0);
  });

  it('is 0 at the final frame of HiringCut', () => {
    const finalFrame = HIRING_DURATION_FRAMES - 1;
    expect(computeFadeOutVolume(finalFrame, HIRING_DURATION_FRAMES, fadeOutFrames)).toBe(0);
  });

  it('ramps linearly over the fade-out duration', () => {
    const fadeStartFrame = PRODUCT_DURATION_FRAMES - fadeOutFrames;
    const quarter = computeFadeOutVolume(
      fadeStartFrame + Math.round(fadeOutFrames / 4),
      PRODUCT_DURATION_FRAMES,
      fadeOutFrames,
    );
    const half = computeFadeOutVolume(
      fadeStartFrame + Math.round(fadeOutFrames / 2),
      PRODUCT_DURATION_FRAMES,
      fadeOutFrames,
    );
    expect(quarter).toBeGreaterThan(half);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
  });

  it('fade-out starts at a different absolute frame for ProductCut vs HiringCut', () => {
    const productFadeStart = PRODUCT_DURATION_FRAMES - fadeOutFrames;
    const hiringFadeStart = HIRING_DURATION_FRAMES - fadeOutFrames;
    expect(productFadeStart).not.toBe(hiringFadeStart);

    // At ProductCut's fade-start frame, HiringCut (which ends much later) is still full volume.
    expect(computeFadeOutVolume(productFadeStart, HIRING_DURATION_FRAMES, fadeOutFrames)).toBe(1);
  });

  it('respects a configurable fade-out duration', () => {
    const shortFade = 10;
    const fadeStartFrame = PRODUCT_DURATION_FRAMES - shortFade;
    expect(computeFadeOutVolume(fadeStartFrame - 1, PRODUCT_DURATION_FRAMES, shortFade)).toBe(1);
    expect(computeFadeOutVolume(PRODUCT_DURATION_FRAMES - 1, PRODUCT_DURATION_FRAMES, shortFade)).toBe(0);
  });
});
