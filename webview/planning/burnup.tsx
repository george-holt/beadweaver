import type { BurnupPoint } from '../../src/views/planningModel';

const W = 200;
const H = 40;

/**
 * An epic's burn-up (bw-1wr.5) as inline SVG: cumulative created and closed per day, both on one scale (0 to the
 * last created count), so the gap between the lines is the open work. Draws the host's points; derives nothing.
 */
export function Burnup({ points }: { points: readonly BurnupPoint[] }) {
  if (points.length === 0) {
    return null;
  }
  const top = Math.max(1, points[points.length - 1].created);
  const x = (k: number) => (points.length === 1 ? [0, W] : [(k / (points.length - 1)) * W]);
  const line = (value: (p: BurnupPoint) => number) =>
    points.flatMap((p, k) => x(k).map((px) => `${px.toFixed(1)},${(H - (value(p) / top) * H).toFixed(1)}`)).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const label = `Burn-up ${first.day} to ${last.day}: ${last.created} created, ${last.closed} closed`;
  return (
    <svg class="burnup" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <title>{label}</title>
      <polyline class="burnup-created" points={line((p) => p.created)} vector-effect="non-scaling-stroke" />
      <polyline class="burnup-closed" points={line((p) => p.closed)} vector-effect="non-scaling-stroke" />
    </svg>
  );
}
