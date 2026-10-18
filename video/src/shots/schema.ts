/**
 * Typed per-shot config: the checked-in half of a shot's setup (crop,
 * speed-up ranges, start offset). The other half, hand-specified zoom
 * rectangles, lives as zoom.json inside the shot's own recording folder
 * (docs/demos/promo/<shot>/) and is parsed with parseZoomJson from
 * ../lib/footage -- it isn't part of this typed config because it's edited
 * by hand against the real recording, not authored alongside the code.
 * Source: epic bw-vzhd description, "Footage contract".
 */
import { SpeedRange } from '../lib/timelapse';

export interface ShotConfig {
  /** Shot folder name under docs/demos/promo/, e.g. "shot-3". */
  id: string;
  /** Resolution of recording.mp4 as captured, e.g. 3840x2100 for the rig. */
  sourceWidth: number;
  sourceHeight: number;
  /** Centered-16:9-crop offset in source pixels; 0,0 is dead-center (default). */
  cropOffsetX?: number;
  cropOffsetY?: number;
  /** Seconds into recording.mp4 where this shot's logical t=0 begins; trims lead-in. */
  startOffsetSec?: number;
  /** Speed-up ranges in source seconds; omit or leave empty to play at 1x. */
  speedRanges?: SpeedRange[];
}
