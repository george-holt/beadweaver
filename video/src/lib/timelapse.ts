import { EventKind, TimelapseEvent } from './events';

/**
 * A constant-rate stretch of a shot's time-lapse, in source seconds.
 * rate is a speed multiplier: source seconds elapsed per output second.
 * Shape matches the speed ranges fed to Footage (bw-vzhd.4), so a shot's
 * config can be shared between the two.
 */
export interface SpeedRange {
  fromSec: number;
  toSec: number;
  rate: number;
}

/**
 * The constant speed-up rate that fits a recording of `durationSec` into an
 * output slot of `slotSec` seconds: rate * slotSec >= durationSec.
 */
export function pickTimelapseSpeed(durationSec: number, slotSec = 10): number {
  if (durationSec <= 0) {
    throw new Error(`pickTimelapseSpeed: durationSec must be > 0, got ${durationSec}`);
  }
  return Math.ceil(durationSec / slotSec);
}

/** Source time elapsed after `outputSec` of output, walking through `ranges` in order. */
export function sourceTimeAtOutputSec(ranges: SpeedRange[], outputSec: number): number {
  if (ranges.length === 0) {
    throw new Error('sourceTimeAtOutputSec: ranges must not be empty');
  }

  let outputElapsed = 0;
  for (const range of ranges) {
    const rangeOutputDuration = (range.toSec - range.fromSec) / range.rate;
    if (outputSec <= outputElapsed + rangeOutputDuration) {
      return range.fromSec + (outputSec - outputElapsed) * range.rate;
    }
    outputElapsed += rangeOutputDuration;
  }

  // Past the last range: extrapolate at its rate rather than throw, since a
  // frame a hair past the shot's last declared range is a rounding artifact,
  // not a real request for time outside the shot.
  const last = ranges[ranges.length - 1];
  return last.toSec + (outputSec - outputElapsed) * last.rate;
}

/** Formats a source-time duration as the clock the counter overlay shows, e.g. "10:00". */
export function formatElapsed(sourceSec: number): string {
  const totalSeconds = Math.max(0, Math.floor(sourceSec));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Event kinds that count as an "intervention" in the counter overlay: a
 * moment the autonomous pipeline could not resolve by itself and signalled
 * for attention. needs-input blocks on a question; conflict blocks on a
 * merge collision. conflict-resolved, verify-pass/fail, running, dispatched
 * and merged are routine progress, not interventions.
 */
export const INTERVENTION_KINDS: readonly EventKind[] = ['needs-input', 'conflict'];

export interface CounterState {
  merged: number;
  interventions: number;
  elapsed: string;
}

/**
 * The counter overlay's state at `outputSec` of output, given a shot's events and speed
 * ranges. `events` must already be sorted by t (as parseEventLog returns it).
 */
export function computeCounterState(
  events: TimelapseEvent[],
  ranges: SpeedRange[],
  outputSec: number,
): CounterState {
  const sourceSec = sourceTimeAtOutputSec(ranges, outputSec);

  let merged = 0;
  let interventions = 0;
  for (const event of events) {
    if (event.t > sourceSec) break; // events is sorted by t
    if (event.kind === 'merged') merged += 1;
    if (INTERVENTION_KINDS.includes(event.kind)) interventions += 1;
  }

  return { merged, interventions, elapsed: formatElapsed(sourceSec) };
}
