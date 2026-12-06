import { spawnBdProcess } from './bdProcess';

/**
 * Usage metrics of the two tools Beadweaver runs (bw-egej.2). bd 1.3.1 sends anonymous usage figures (command names, bd version, OS
 * platform) to gastownhall-eventsapi.com by default; Dolt sends its own to doltremoteapi.dolthub.com by default. Beadweaver changes
 * neither unless the user ticks the setup page's switch, which turns both off (`bd metrics off`, `dolt config --global metrics.disabled
 * true`) and can turn both back on. Both settings are user-global (bd's under the XDG config folder, Dolt's in ~/.dolt), so a test
 * passes an isolated home through `env` and never touches the real ones (docs/testing.md).
 */

/** Runs `bd` or `dolt` with `args` and resolves with stdout; rejects when the command exits non-zero. */
export type MetricsRunner = (command: 'bd' | 'dolt', args: string[]) => Promise<string>;

/** The real runner; `env` overrides the process environment (a test's isolated HOME, USERPROFILE, XDG_CONFIG_HOME, APPDATA). */
export function realMetricsRunner(env?: Record<string, string>): MetricsRunner {
  return async (command, args) =>
    (await spawnBdProcess(args, process.cwd(), undefined, env, command === 'dolt' ? { command: 'dolt', shell: false } : {})).stdout;
}

export interface UsageMetricsStatus {
  /** Whether bd sends its usage figures; undefined when bd could not be asked. */
  bdOn: boolean | undefined;
  /** Whether Dolt sends its usage figures: on unless `metrics.disabled` is true (also when it cannot be read). */
  doltOn: boolean;
}

/** `bd metrics` prints "Anonymous usage metrics: ON" or "... OFF" first. */
export function parseBdMetrics(stdout: string): boolean | undefined {
  const m = /Anonymous usage metrics:\s*(ON|OFF)/i.exec(stdout);
  return m ? m[1].toUpperCase() === 'ON' : undefined;
}

export async function readUsageMetrics(run: MetricsRunner): Promise<UsageMetricsStatus> {
  const bdOn = await run('bd', ['metrics']).then(parseBdMetrics, () => undefined);
  // `dolt config --get` exits non-zero when the key is unset, and unset means Dolt sends them.
  const doltOn = await run('dolt', ['config', '--global', '--get', 'metrics.disabled']).then(
    (out) => out.trim().toLowerCase() !== 'true',
    () => true,
  );
  return { bdOn, doltOn };
}

/** Turns both tools' usage figures off (`off` true) or back on; rejects with the first failing command's error. */
export async function setUsageMetricsOff(run: MetricsRunner, off: boolean): Promise<void> {
  await run('bd', ['metrics', off ? 'off' : 'on']);
  await run('dolt', ['config', '--global', '--set', 'metrics.disabled', off ? 'true' : 'false']);
}

/**
 * Applies the setup page's switch. A message without a boolean `usageMetricsOff` changes nothing ("not choosing changes nothing").
 * Returns the status line to append, or undefined when nothing was asked.
 */
export async function applyUsageMetricsChoice(run: MetricsRunner, message: unknown): Promise<{ ok: boolean; message: string } | undefined> {
  const off = (message as { usageMetricsOff?: unknown } | undefined)?.usageMetricsOff;
  if (typeof off !== 'boolean') {
    return undefined;
  }
  try {
    await setUsageMetricsOff(run, off);
  } catch (err) {
    return { ok: false, message: `Usage figures were not changed: ${err instanceof Error ? err.message : String(err)}` };
  }
  return { ok: true, message: off ? 'bd and Dolt no longer send usage figures.' : 'bd and Dolt send usage figures again.' };
}
