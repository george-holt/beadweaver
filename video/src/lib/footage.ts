/**
 * Pure helpers for the Footage component: output-frame -> source-time
 * mapping, the centered 16:9 crop, and the zoom-rectangle transform.
 * Source: epic bw-vzhd description, "Footage contract".
 */
import { SpeedRange, sourceTimeAtOutputSec } from './timelapse';

export { SpeedRange };

const TARGET_ASPECT = 16 / 9;
const ZOOM_ASPECT_TOLERANCE = 0.01;
const ZOOM_EASE_SEC = 0.4;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(Math.max(value, lo), hi);
}

/** Source time elapsed at `frame` of output, given a shot's speed ranges (empty = real time). */
export function sourceSecForOutputFrame(ranges: SpeedRange[], frame: number, fps: number): number {
  const outputSec = frame / fps;
  if (ranges.length === 0) {
    return outputSec;
  }
  return sourceTimeAtOutputSec(ranges, outputSec);
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The centered 16:9 crop of a `sourceWidth`x`sourceHeight` source, shifted by
 * an offset in source pixels and clamped so the rect stays inside the
 * source. Only one dimension is ever cropped (the source is reduced to 16:9
 * by trimming width or height, whichever is in excess), matching a plain
 * centered crop rather than a letterboxed one.
 */
export function computeCrop(
  sourceWidth: number,
  sourceHeight: number,
  offsetX = 0,
  offsetY = 0,
): CropRect {
  const sourceAspect = sourceWidth / sourceHeight;
  let w: number;
  let h: number;
  if (sourceAspect > TARGET_ASPECT) {
    h = sourceHeight;
    w = Math.round(h * TARGET_ASPECT);
  } else {
    w = sourceWidth;
    h = Math.round(w / TARGET_ASPECT);
  }

  const baseX = (sourceWidth - w) / 2;
  const baseY = (sourceHeight - h) / 2;
  const x = clamp(baseX + offsetX, 0, sourceWidth - w);
  const y = clamp(baseY + offsetY, 0, sourceHeight - h);
  return { x, y, w, h };
}

export interface ZoomRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ZoomRange {
  atSec: number;
  durationSec: number;
  rect: ZoomRect;
}

export interface Transform {
  /** Magnification relative to the source's native resolution; 1 = no zoom. */
  scale: number;
  /** Translation as a percentage of the source element's own box (CSS translate %). */
  translateXPercent: number;
  translateYPercent: number;
}

export const IDENTITY_TRANSFORM: Transform = { scale: 1, translateXPercent: 0, translateYPercent: 0 };

/**
 * Rejects a zoom rect whose aspect isn't 16:9 (within a rounding tolerance).
 * Documented rule (AC3): rects of another aspect are rejected rather than
 * letterboxed, since a hand-specified rect in zoom.json is a mistake to fix
 * at the source, not a shape to accommodate.
 */
function assertSixteenByNine(rect: ZoomRect): void {
  const aspect = rect.w / rect.h;
  if (Math.abs(aspect - TARGET_ASPECT) > ZOOM_ASPECT_TOLERANCE) {
    throw new Error(
      `footage: zoom rect must be 16:9, got ${rect.w}x${rect.h} (aspect ${aspect.toFixed(3)})`,
    );
  }
}

/**
 * The full-zoom transform for `rect`, magnifying relative to the source's
 * native width so that `rect` would fill a frame the same width as the
 * source. Throws if `rect` isn't 16:9 (see assertSixteenByNine).
 */
export function computeZoomTransform(sourceWidth: number, sourceHeight: number, rect: ZoomRect): Transform {
  assertSixteenByNine(rect);
  const scale = sourceWidth / rect.w;
  const centerX = rect.x + rect.w / 2;
  const centerY = rect.y + rect.h / 2;
  return {
    scale,
    translateXPercent: (0.5 - centerX / sourceWidth) * 100,
    translateYPercent: (0.5 - centerY / sourceHeight) * 100,
  };
}

function easeInOut(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * How "zoomed in" a zoom range is at `sourceSec`: 0 outside its window, 1
 * through its hold ([atSec, atSec+durationSec]), eased in/out over
 * `easeSec` on either side of the hold.
 */
export function zoomProgressAtSec(zoom: ZoomRange, sourceSec: number, easeSec = ZOOM_EASE_SEC): number {
  const holdStart = zoom.atSec;
  const holdEnd = zoom.atSec + zoom.durationSec;
  if (sourceSec >= holdStart && sourceSec <= holdEnd) {
    return 1;
  }
  if (sourceSec > holdStart - easeSec && sourceSec < holdStart) {
    return easeInOut((sourceSec - (holdStart - easeSec)) / easeSec);
  }
  if (sourceSec > holdEnd && sourceSec < holdEnd + easeSec) {
    return easeInOut(1 - (sourceSec - holdEnd) / easeSec);
  }
  return 0;
}

export function lerpTransform(a: Transform, b: Transform, t: number): Transform {
  return {
    scale: a.scale + (b.scale - a.scale) * t,
    translateXPercent: a.translateXPercent + (b.translateXPercent - a.translateXPercent) * t,
    translateYPercent: a.translateYPercent + (b.translateYPercent - a.translateYPercent) * t,
  };
}

/**
 * The transform at `sourceSec`, given a shot's zoom ranges: identity outside
 * every range's window, eased toward/away from the first range whose window
 * contains `sourceSec` (ranges are not expected to overlap).
 */
export function transformAtSec(
  zooms: ZoomRange[],
  sourceWidth: number,
  sourceHeight: number,
  sourceSec: number,
): Transform {
  for (const zoom of zooms) {
    const progress = zoomProgressAtSec(zoom, sourceSec);
    if (progress > 0) {
      const full = computeZoomTransform(sourceWidth, sourceHeight, zoom.rect);
      return lerpTransform(IDENTITY_TRANSFORM, full, progress);
    }
  }
  return IDENTITY_TRANSFORM;
}

function describe(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

function parseZoomRect(raw: unknown, path: string): ZoomRect {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${path}: rect must be an object`);
  }
  const rect = raw as Record<string, unknown>;
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    if (typeof rect[key] !== 'number' || !Number.isFinite(rect[key])) {
      throw new Error(`${path}: rect.${key} must be a finite number, got ${describe(rect[key])}`);
    }
  }
  return { x: rect.x as number, y: rect.y as number, w: rect.w as number, h: rect.h as number };
}

function parseZoomRange(raw: unknown, index: number): ZoomRange {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`zoom.json: zoom ${index} must be an object`);
  }
  const zoom = raw as Record<string, unknown>;
  if (typeof zoom.atSec !== 'number' || !Number.isFinite(zoom.atSec)) {
    throw new Error(`zoom.json: zoom ${index} has a non-numeric atSec (${describe(zoom.atSec)})`);
  }
  if (typeof zoom.durationSec !== 'number' || !Number.isFinite(zoom.durationSec) || zoom.durationSec < 0) {
    throw new Error(`zoom.json: zoom ${index} has an invalid durationSec (${describe(zoom.durationSec)})`);
  }
  return {
    atSec: zoom.atSec,
    durationSec: zoom.durationSec,
    rect: parseZoomRect(zoom.rect, `zoom.json: zoom ${index}.rect`),
  };
}

/** Validates a parsed zoom.json payload (an array of ZoomRange) and returns it sorted by atSec. */
export function parseZoomJson(raw: unknown): ZoomRange[] {
  if (!Array.isArray(raw)) {
    throw new Error('zoom.json: expected an array of zoom ranges');
  }
  const zooms = raw.map((item, index) => parseZoomRange(item, index));
  return [...zooms].sort((a, b) => a.atSec - b.atSec);
}
