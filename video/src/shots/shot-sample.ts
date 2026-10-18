import { ShotConfig } from './schema';

/**
 * Sample shot config matching fixtures/shot-sample/ and the 60s synthetic
 * recording at fixtures/test-3840x2100.mp4 (made by scripts/make-test-video.sh):
 * a 10x speed-up over the whole clip, consuming 6s of output.
 */
export const shotSample: ShotConfig = {
  id: 'shot-sample',
  sourceWidth: 3840,
  sourceHeight: 2100,
  cropOffsetX: 0,
  cropOffsetY: 0,
  startOffsetSec: 0,
  speedRanges: [{ fromSec: 0, toSec: 60, rate: 10 }],
};
