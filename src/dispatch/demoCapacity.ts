/**
 * A set capacity reading for tests and recorded demos (bw-tgnf), fed through the same `CapacitySource` seam the
 * live probe uses (capacity.ts), so the cockpit's Window/Week meters draw it with no demo-only rendering path.
 * Footage otherwise shows the recorder's own plan usage, which is private, varies between takes and is blank
 * until the first probe answers.
 *
 * Turned on only by `BW_DEMO_CAPACITY` naming a JSON file (docs/testing.md "Setting the capacity meters"); unset
 * or blank is the live probe, exactly as before. Set but unreadable or malformed is "no reading" plus a warning,
 * never the live probe: a take that asked for chosen values must not quietly show the recorder's real ones.
 *
 * File shape: one reading, or `{ "steps": [...] }` for a meter that climbs during a take:
 *
 *   { "window": { "utilization": 82, "resetsInMinutes": 40 }, "week": { "utilization": 61, "resetsInMinutes": 1800 } }
 *
 * `resetsInMinutes` is relative to when the source starts (extension activation, i.e. the take's start), so the
 * pace projection reads the same whenever a take is recorded. A step's `atSeconds` (default 0) is when it takes
 * over, from that same start; `window`/`week` null or absent is "no reading" for that meter, as from the probe.
 *
 * No `vscode` import.
 */

import type { CapacityReading, CapacitySource, CapacityWindow } from './capacity';

export const DEMO_CAPACITY_ENV = 'BW_DEMO_CAPACITY';

export interface DemoCapacityWindow {
  /** Percentage of the window used, 0-100, as the probe reports it. */
  utilization: number;
  /** Minutes from the source's start until the window resets. */
  resetsInMinutes: number;
}

export interface DemoCapacityStep {
  /** Seconds from the source's start when this step takes over; 0 when absent. */
  atSeconds: number;
  window: DemoCapacityWindow | undefined;
  week: DemoCapacityWindow | undefined;
  /** Whether extra usage is switched on, as the probe's `extra_usage.is_enabled` says it; undefined is a reading that does not carry the field (bw-qwwa). */
  extraUsageEnabled?: boolean;
}

function toDemoWindow(raw: unknown, where: string): DemoCapacityWindow | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const w = raw as Partial<DemoCapacityWindow>;
  if (typeof w !== 'object' || typeof w.utilization !== 'number' || typeof w.resetsInMinutes !== 'number' || w.resetsInMinutes < 0) {
    throw new Error(`${where} needs a numeric "utilization" and a non-negative numeric "resetsInMinutes"`);
  }
  return { utilization: w.utilization, resetsInMinutes: w.resetsInMinutes };
}

/** The steps in a `BW_DEMO_CAPACITY` file, sorted by `atSeconds`. Throws, naming the problem, on any shape it cannot read. */
export function parseDemoCapacity(text: string): DemoCapacityStep[] {
  const doc = JSON.parse(text) as { steps?: unknown } | null;
  if (typeof doc !== 'object' || doc === null) {
    throw new Error('expected a JSON object');
  }
  const raws: unknown[] = doc.steps === undefined ? [doc] : Array.isArray(doc.steps) ? doc.steps : [];
  if (raws.length === 0) {
    throw new Error('"steps" must be a non-empty array');
  }
  return raws
    .map((raw, n): DemoCapacityStep => {
      const s = raw as { atSeconds?: unknown; window?: unknown; week?: unknown; extraUsage?: unknown };
      const where = doc.steps === undefined ? 'the reading' : `step ${n + 1}`;
      if (s.atSeconds !== undefined && (typeof s.atSeconds !== 'number' || s.atSeconds < 0)) {
        throw new Error(`${where}: "atSeconds" must be a non-negative number`);
      }
      const enabled = (s.extraUsage as { isEnabled?: unknown } | undefined | null)?.isEnabled;
      if (s.extraUsage !== undefined && s.extraUsage !== null && typeof enabled !== 'boolean') {
        throw new Error(`${where}: "extraUsage" needs a boolean "isEnabled"`);
      }
      return {
        atSeconds: (s.atSeconds as number | undefined) ?? 0,
        window: toDemoWindow(s.window, `${where}: "window"`),
        week: toDemoWindow(s.week, `${where}: "week"`),
        ...(typeof enabled === 'boolean' ? { extraUsageEnabled: enabled } : {}),
      };
    })
    .sort((a, b) => a.atSeconds - b.atSeconds);
}

/** Serves `steps` as `CapacityReading`s: the last step whose `atSeconds` has passed, reset times anchored at the moment this is called. */
export function demoCapacitySource(steps: readonly DemoCapacityStep[], now: () => Date = () => new Date()): CapacitySource {
  const start = now().getTime();
  const at = (w: DemoCapacityWindow | undefined): CapacityWindow | undefined =>
    w && { utilization: w.utilization, resetsAt: new Date(start + w.resetsInMinutes * 60_000).toISOString() };
  return async () => {
    const t = now();
    const elapsedS = (t.getTime() - start) / 1000;
    const step = [...steps].reverse().find((s) => s.atSeconds <= elapsedS) ?? steps[0];
    return {
      window: at(step.window),
      week: at(step.week),
      observedAt: t.toISOString(),
      sessionId: 'demo',
      ...(step.extraUsageEnabled === undefined ? {} : { extraUsage: { isEnabled: step.extraUsageEnabled, monthlyLimit: undefined, usedCredits: undefined, utilization: undefined, currency: undefined } }),
    };
  };
}

/**
 * The capacity source extension.ts gives `CapacityStore`: the live probe (built by `live`, only then) when
 * `BW_DEMO_CAPACITY` is unset or blank; the file's set reading otherwise. `demo` says which, so the caller can
 * poll a set source often enough for a step to show on time.
 */
export function capacitySourceFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  live: () => CapacitySource,
  readFile: (file: string) => string,
  now: () => Date = () => new Date(),
  warn: (message: string) => void = () => {},
): { source: CapacitySource; demo: boolean } {
  const file = env[DEMO_CAPACITY_ENV]?.trim();
  if (!file) {
    return { source: live(), demo: false };
  }
  try {
    return { source: demoCapacitySource(parseDemoCapacity(readFile(file)), now), demo: true };
  } catch (err) {
    warn(`${DEMO_CAPACITY_ENV}=${file}: ${err instanceof Error ? err.message : String(err)}; the capacity meters show no reading (the live probe stays off while ${DEMO_CAPACITY_ENV} is set)`);
    const none: CapacitySource = async (): Promise<CapacityReading | undefined> => undefined;
    return { source: none, demo: true };
  }
}
