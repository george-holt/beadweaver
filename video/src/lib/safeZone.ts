import { HEIGHT, WIDTH } from '../config';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The region that survives a centered 1:1 crop of a 1920x1080 16:9 frame. */
export const SAFE_ZONE: Box = {
  x: (WIDTH - HEIGHT) / 2,
  y: 0,
  width: HEIGHT,
  height: HEIGHT,
};

/** Inset from SAFE_ZONE so text never sits flush against the crop edge. */
export const SAFE_MARGIN = 72;

export const TEXT_SAFE_BOX: Box = {
  x: SAFE_ZONE.x + SAFE_MARGIN,
  y: SAFE_ZONE.y + SAFE_MARGIN,
  width: SAFE_ZONE.width - SAFE_MARGIN * 2,
  height: SAFE_ZONE.height - SAFE_MARGIN * 2,
};

/** True when `box` lies fully inside the region that survives a 1:1 crop. */
export function isWithinSafeZone(box: Box): boolean {
  return (
    box.x >= SAFE_ZONE.x &&
    box.y >= SAFE_ZONE.y &&
    box.x + box.width <= SAFE_ZONE.x + SAFE_ZONE.width &&
    box.y + box.height <= SAFE_ZONE.y + SAFE_ZONE.height
  );
}
