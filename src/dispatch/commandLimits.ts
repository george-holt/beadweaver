/**
 * The time limit of one verify or merge-queue command (bw-uwqd, bw-nfrt). Pure: the Gates page shows the same limits
 * verify applies.
 */

export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * Per-tier built-in limits (bw-uwqd). The kit tier took 414-597 s and the integration tier 485-599 s in verify, both
 * killed at the old one-size 600 s on a busy machine, so each gets room to spare; every other command keeps 10 minutes.
 * Reasons: docs/testing.md "Verify's command limits".
 */
export const KIT_TIER_TIMEOUT_MS = 30 * 60 * 1000;
export const INTEGRATION_TIER_TIMEOUT_MS = 20 * 60 * 1000;

/** The tiers a `gateTimeouts` key may name instead of one command. */
export const TIERS = ['kit', 'integration'] as const;
export type Tier = (typeof TIERS)[number];

/** The settings file's `gateTimeouts` (bw-nfrt): minutes, keyed by an exact command or by a tier name. */
export type CommandTimeouts = Readonly<Record<string, number>>;

/** A command's time limit and, for the timeout message, where it came from. */
export interface CommandLimit {
  ms: number;
  from: string;
}

/** The tier a command belongs to: the whole-tier npm scripts and `run-selected.js <tier>`. */
function tierOf(command: string): Tier | undefined {
  if (/\btest:kit\b|run-selected\.js\s+kit\b/.test(command)) {
    return 'kit';
  }
  return /\btest:integration(?:-host)?\b|run-selected\.js\s+(?:integration|host)\b/.test(command) ? 'integration' : undefined;
}

/** The limit for one command: its own `gateTimeouts` entry, else its tier's entry, else its tier's built-in limit, else 10 minutes. */
export function commandLimit(command: string, timeouts: CommandTimeouts = {}): CommandLimit {
  const tier = (TIERS as readonly string[]).includes(command) ? (command as Tier) : tierOf(command);
  const key = [command, tier].find((k): k is string => k !== undefined && Object.prototype.hasOwnProperty.call(timeouts, k));
  if (key !== undefined) {
    return { ms: timeouts[key] * 60 * 1000, from: `gateTimeouts[${JSON.stringify(key)}]` };
  }
  if (tier) {
    return { ms: tier === 'kit' ? KIT_TIER_TIMEOUT_MS : INTEGRATION_TIER_TIMEOUT_MS, from: `the built-in ${tier} limit` };
  }
  return { ms: DEFAULT_TIMEOUT_MS, from: 'the default limit' };
}

export function timeoutForCommand(command: string, timeouts?: CommandTimeouts): number {
  return commandLimit(command, timeouts).ms;
}

/** The last line of a killed command's output; `verify.ts`'s `killedByTimeout` reads its ending (bw-yjdk.3). */
export function timedOutLine(limit: number | CommandLimit): string {
  const ms = typeof limit === 'number' ? limit : limit.ms;
  const which = typeof limit === 'number' ? '' : `time limit reached (${Math.round(ms / 60000)} min, ${limit.from}): `;
  return `${which}command timed out after ${ms} ms and was killed`;
}
