/**
 * The latest `bd` call latencies (bw-szyr.2): `execBd` records every spawn here and admission reads the window
 * (src/dispatch/admission.ts) to tell a slow store from a healthy one. In memory, no I/O; the same seam the
 * runtime-performance trace's `bd` spans use, but always on.
 */

const WINDOW = 20;
const recent: number[] = [];

/** Records one bd call's latency (ms). */
export function recordBdLatency(ms: number): void {
  recent.push(ms);
  if (recent.length > WINDOW) {
    recent.shift();
  }
}

/** The latest bd call latencies (ms), oldest first. */
export function recentBdLatencies(): readonly number[] {
  return [...recent];
}

/** Test seam: forget what was recorded. */
export function resetBdLatencies(): void {
  recent.length = 0;
}
