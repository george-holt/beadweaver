export const FPS = 30;

export const WIDTH = 1920;
export const HEIGHT = 1080;

export const CORE_DURATION_SEC = 58;
export const CORE_DURATION_FRAMES = CORE_DURATION_SEC * FPS;

export interface ShotSlot {
  /** Slate label, e.g. "Shot 1". Shot 1 and Shot 2 each occupy two beat-sheet positions. */
  label: string;
  /** Start of this beat, in seconds from the top of Core. */
  startSec: number;
  /** Duration of this beat, in seconds. */
  durationSec: number;
}

/**
 * The 8 beat-sheet positions where a shot slate appears in Core, in order.
 * Source: epic bw-vzhd description, "Beat sheet (authoritative)".
 */
export const SHOT_SLOTS: ShotSlot[] = [
  { label: 'Shot 1', startSec: 0, durationSec: 6 }, // 0:00-0:06 chaos
  { label: 'Shot 1', startSec: 6, durationSec: 4 }, // 0:06-0:10 zoom
  { label: 'Shot 2', startSec: 16, durationSec: 6 }, // 0:16-0:22 graph reveal
  { label: 'Shot 2', startSec: 22, durationSec: 6 }, // 0:22-0:28 dispatch
  { label: 'Shot 3', startSec: 30, durationSec: 10 }, // 0:30-0:40 time-lapse
  { label: 'Shot 4', startSec: 40, durationSec: 4 }, // 0:40-0:44 needs-help
  { label: 'Shot 5', startSec: 46, durationSec: 6 }, // 0:46-0:52 conflict
  { label: 'Shot 6', startSec: 52, durationSec: 6 }, // 0:52-0:58 dogfood
];
