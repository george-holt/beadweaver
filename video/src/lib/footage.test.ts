import { describe, expect, it } from 'vitest';
import {
  IDENTITY_TRANSFORM,
  SpeedRange,
  ZoomRange,
  computeCrop,
  computeZoomTransform,
  parseZoomJson,
  sourceSecForOutputFrame,
  transformAtSec,
  zoomProgressAtSec,
} from './footage';

const FPS = 30;

describe('sourceSecForOutputFrame', () => {
  it('plays at real time with no speed ranges', () => {
    expect(sourceSecForOutputFrame([], 0, FPS)).toBe(0);
    expect(sourceSecForOutputFrame([], 30, FPS)).toBe(1);
  });

  it('a 10x range over source 60s consumes 6s of output', () => {
    const ranges: SpeedRange[] = [{ fromSec: 0, toSec: 60, rate: 10 }];
    expect(sourceSecForOutputFrame(ranges, 6 * FPS, FPS)).toBe(60);
    expect(sourceSecForOutputFrame(ranges, 6 * FPS - 1, FPS)).toBeLessThan(60);
  });

  it('is monotonic and continuous across a speed-range boundary', () => {
    const ranges: SpeedRange[] = [
      { fromSec: 0, toSec: 60, rate: 10 }, // 6s of output
      { fromSec: 60, toSec: 120, rate: 1 }, // 60s of output
    ];
    const atBoundary = sourceSecForOutputFrame(ranges, 6 * FPS, FPS);
    const justBefore = sourceSecForOutputFrame(ranges, 6 * FPS - 1, FPS);
    const justAfter = sourceSecForOutputFrame(ranges, 6 * FPS + 1, FPS);
    expect(atBoundary).toBe(60);
    expect(justBefore).toBeLessThan(atBoundary);
    expect(justAfter).toBeGreaterThan(atBoundary);

    let previous = -Infinity;
    for (let frame = 0; frame <= 7 * FPS; frame++) {
      const sourceSec = sourceSecForOutputFrame(ranges, frame, FPS);
      expect(sourceSec).toBeGreaterThanOrEqual(previous);
      previous = sourceSec;
    }
  });
});

describe('computeCrop', () => {
  it('yields a centered 3733x2100 16:9 region of a 3840x2100 source', () => {
    const crop = computeCrop(3840, 2100);
    expect(crop).toEqual({ x: 53.5, y: 0, w: 3733, h: 2100 });
  });

  it('shifts by an offset in source pixels', () => {
    const crop = computeCrop(3840, 2100, 20, 0);
    expect(crop.x).toBe(73.5);
  });

  it('clamps offsets so the crop stays inside the source', () => {
    const farRight = computeCrop(3840, 2100, 100000, 0);
    expect(farRight.x).toBe(3840 - 3733);
    const farLeft = computeCrop(3840, 2100, -100000, 0);
    expect(farLeft.x).toBe(0);
  });
});

describe('computeZoomTransform / transformAtSec', () => {
  const rect = { x: 1000, y: 500, w: 1280, h: 720 };

  it('maps a 1280x720 rect of a 3840x2100 source to scale 3', () => {
    const transform = computeZoomTransform(3840, 2100, rect);
    expect(transform.scale).toBeCloseTo(3, 10);
  });

  it('centers the rect: translate moves its center to frame center', () => {
    const transform = computeZoomTransform(3840, 2100, rect);
    const centerX = rect.x + rect.w / 2;
    const centerY = rect.y + rect.h / 2;
    expect(transform.translateXPercent).toBeCloseTo((0.5 - centerX / 3840) * 100, 10);
    expect(transform.translateYPercent).toBeCloseTo((0.5 - centerY / 2100) * 100, 10);
  });

  it('is identity outside the zoom window and full zoom at its hold frames', () => {
    const zoom: ZoomRange = { atSec: 10, durationSec: 2, rect };
    expect(zoomProgressAtSec(zoom, 0)).toBe(0);
    expect(zoomProgressAtSec(zoom, 9)).toBe(0);
    expect(zoomProgressAtSec(zoom, 11)).toBe(1); // within [10, 12] hold
    expect(zoomProgressAtSec(zoom, 20)).toBe(0);

    expect(transformAtSec([zoom], 3840, 2100, 0)).toEqual(IDENTITY_TRANSFORM);
    const atHold = transformAtSec([zoom], 3840, 2100, 11);
    expect(atHold.scale).toBeCloseTo(3, 10);
    expect(transformAtSec([zoom], 3840, 2100, 20)).toEqual(IDENTITY_TRANSFORM);
  });

  it('eases in/out between identity and full zoom around the hold', () => {
    const zoom: ZoomRange = { atSec: 10, durationSec: 2, rect };
    const midEaseIn = transformAtSec([zoom], 3840, 2100, 9.8);
    expect(midEaseIn.scale).toBeGreaterThan(1);
    expect(midEaseIn.scale).toBeLessThan(3);
  });
});

describe('zoom rect aspect validation (AC3)', () => {
  it('rejects a zoom rect whose aspect is not 16:9', () => {
    expect(() => computeZoomTransform(3840, 2100, { x: 0, y: 0, w: 1000, h: 1000 })).toThrow(/16:9/);
  });

  it('accepts a rect within rounding tolerance of 16:9', () => {
    expect(() => computeZoomTransform(3840, 2100, { x: 0, y: 0, w: 1920, h: 1080 })).not.toThrow();
  });
});

describe('parseZoomJson', () => {
  it('parses and sorts zoom ranges by atSec', () => {
    const raw = [
      { atSec: 10, durationSec: 2, rect: { x: 1000, y: 500, w: 1280, h: 720 } },
      { atSec: 1, durationSec: 1, rect: { x: 0, y: 0, w: 1280, h: 720 } },
    ];
    const zooms = parseZoomJson(raw);
    expect(zooms.map((z) => z.atSec)).toEqual([1, 10]);
  });

  it('rejects a non-array payload', () => {
    expect(() => parseZoomJson({})).toThrow();
  });

  it('rejects a zoom missing rect fields', () => {
    expect(() => parseZoomJson([{ atSec: 0, durationSec: 1, rect: { x: 0, y: 0, w: 10 } }])).toThrow();
  });
});
