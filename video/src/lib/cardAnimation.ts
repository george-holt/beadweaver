import { FPS } from '../config';

export const CARD_DURATION_SEC = 2.5;
export const CARD_DURATION_FRAMES = CARD_DURATION_SEC * FPS; // 75 frames @ 30fps

export const FADE_FRAMES = 15; // 0.5s fade in/out

/**
 * Opacity for a simple fade-in/fade-out: 0 at the first and last frame of
 * the card, full opacity from fadeFrames in until fadeFrames from the end.
 * The fade is clamped to half the duration so a very short card never holds
 * at 0 the whole way through.
 */
export function fadeOpacity(
  frame: number,
  durationInFrames: number,
  fadeFrames: number = FADE_FRAMES,
): number {
  if (durationInFrames <= 0) {
    return 1;
  }
  const clampedFade = Math.max(1, Math.min(fadeFrames, Math.floor(durationInFrames / 2)));
  const fadeIn = frame / clampedFade;
  const framesFromEnd = durationInFrames - 1 - frame;
  const fadeOut = framesFromEnd / clampedFade;
  return Math.max(0, Math.min(1, fadeIn, fadeOut));
}
