import { SegmentKey, StatusBarHub, StatusSegment } from '../../../views/statusBarHub';

/** A hub that only records segments, for tests of a segment's own text that do not need the real item (bw-gtxu). */
export function fakeHub(): Pick<StatusBarHub, 'set'> & { segments: Map<SegmentKey, StatusSegment>; text(): string; tooltip(): string } {
  const segments = new Map<SegmentKey, StatusSegment>();
  return {
    segments,
    set: (key, segment) => void (segment ? segments.set(key, segment) : segments.delete(key)),
    text: () => [...segments.values()].map((s) => s.text).join(' · '),
    tooltip: () => [...segments.values()].map((s) => s.tooltip ?? '').join('\n\n'),
  };
}
