/**
 * The capacity gate (bw-yjdk.4): before the wait queue (waitQueue.ts) starts a queued bead, one pure decision --
 * start, ask or hold -- from the capacity outlook (capacityOutlook.ts, bw-hjrn.7) plus what a typical bead costs
 * (capacityCost.ts, bw-hjrn.10). Starting it would push a period past `100 - reserve` before that period resets
 * -> the queue starts nothing more and raises ONE ask; no answer means hold, and a held bead starts by itself
 * once the period resets. An answer lasts only until its period resets (its key carries the reset time), then
 * the gate asks again. A running bead is never touched: the gate only ever speaks about beads not yet started.
 *
 * Warn-and-ask framing: docs/decisions.md "Capacity warns and asks; it never silently holds work". No `vscode`
 * import; the answers live in globalState (extension.ts), handed in as a plain record.
 */

import type { CapacityPeriod, CapacityCost } from './capacityCost';
import type { CapacityOutlook, PeriodOutlook } from './capacityOutlook';
import { waitReasonBudget } from './conventions';

/** The three verbs of the ask. */
export type GateChoice = 'continue' | 'continue-one' | 'hold';

export interface GateAnswer {
  choice: GateChoice;
  /** `continue-one` only: the one start it allowed has been taken. */
  spent?: boolean;
}

/** A period's answer key: the period and its reset time, so an answer expires the moment the period resets. */
export function gateKey(period: CapacityPeriod, resetsAtMs: number): string {
  return `${period}:${new Date(resetsAtMs).toISOString()}`;
}

/** The ask the queue raises: one at a time, naming the period it is about. */
export interface CapacityAsk {
  period: CapacityPeriod;
  /** The answer key (`gateKey`). */
  key: string;
  resetISO: string;
  /** How many queued beads the pass would start next. */
  waiting: number;
  /** The per-bead share is unknown (no cost basis): the ask says so. */
  costUnknown: boolean;
  text: string;
}

export type GateDecision =
  | { kind: 'start'; /** A `continue-one` answer this start spends. */ spend?: string }
  | { kind: 'ask'; ask: CapacityAsk }
  | { kind: 'hold'; reason: string };

export interface GateInput {
  outlook: CapacityOutlook;
  cost?: CapacityCost;
  now: number;
  /** Answers by `gateKey`. */
  answers: Readonly<Record<string, GateAnswer>>;
  /** Queued beads the pass would start (for the ask's text). */
  waiting: number;
  /** Beads this pass already started: the reading is older than they are, so they count against it. */
  startedThisPass?: number;
  /** Extra usage (bw-stxq.5): enabled on the plan, and what a typical bead costs in money. Absent or disabled: no extra-usage ask. */
  extra?: { enabled: boolean; /** Major units of `currency`. */ typicalBeadCost?: number; currency?: string };
}

const NAMES: Record<CapacityPeriod, string> = { window: 'window', week: 'week' };

function hoursText(ms: number): string {
  const h = Math.max(1, Math.round(ms / 3_600_000));
  return h >= 48 ? `~${Math.round(h / 24)}d` : `~${h}h`;
}

/** Is starting one more bead past this period's reserve before it resets? A period whose reset has passed is not (the reading is stale). */
function overBy(p: PeriodOutlook, share: number | undefined, now: number, startedThisPass: number): 'already' | 'cost' | 'projection' | undefined {
  if (p.resetsAt <= now) {
    return undefined;
  }
  if (p.used + startedThisPass * (share ?? 0) >= p.reserveStart) {
    return 'already';
  }
  if (share !== undefined && p.used + (startedThisPass + 1) * share > p.reserveStart) {
    return 'cost';
  }
  if (p.state === 'will-run-out') {
    return 'projection';
  }
  return undefined;
}

/** The answer key of the extra-usage ask (bw-stxq.5): the same period and reset as `gateKey`, so it expires at the same moment. */
export function extraGateKey(period: CapacityPeriod, resetsAtMs: number): string {
  return `extra-${gateKey(period, resetsAtMs)}`;
}

/**
 * Would starting one more bead cross this period's limit itself (100%, not the reserve)? `fraction` is how much of that
 * bead would be extra usage (0-1), undefined when the projection alone says so and the bead's share is not known.
 */
function extraCrossing(p: PeriodOutlook, share: number | undefined, now: number, startedThisPass: number): { fraction?: number } | undefined {
  if (p.resetsAt <= now) {
    return undefined;
  }
  const used = p.used + startedThisPass * (share ?? 0);
  if (used >= 100) {
    return { fraction: 1 };
  }
  if (share !== undefined && share > 0 && used + share > 100) {
    return { fraction: Math.min(1, (used + share - 100) / share) };
  }
  return share === undefined && p.runsOutAt !== undefined ? {} : undefined;
}

function moneyText(amount: number, currency: string | undefined): string {
  const fixed = amount.toFixed(2);
  return currency === undefined || currency === 'USD' ? `$${fixed}` : `${fixed} ${currency}`;
}

function extraAskFor(period: CapacityPeriod, p: PeriodOutlook, fraction: number | undefined, input: GateInput): CapacityAsk {
  const n = Math.max(1, input.waiting);
  const next = n === 1 ? 'the next bead' : `the next ${n}`;
  const typical = input.extra?.typicalBeadCost;
  const known = fraction !== undefined && typical !== undefined;
  const estimate = known
    ? `The estimated extra cost is about ${moneyText(fraction * typical, input.extra?.currency)} for the first bead.`
    : 'What it would cost is not known yet: the cost is not known until beads have run on this plan.';
  return {
    period,
    key: extraGateKey(period, p.resetsAt),
    resetISO: new Date(p.resetsAt).toISOString(),
    waiting: n,
    costUnknown: !known,
    text: `Starting ${next} would go past the ${NAMES[period]} limit into extra usage, which bills beyond the plan. ${estimate} Continue / Continue just this one / Hold until reset`,
  };
}

function askFor(period: CapacityPeriod, p: PeriodOutlook, over: 'already' | 'cost' | 'projection', input: GateInput, costUnknown: boolean): CapacityAsk {
  const n = Math.max(1, input.waiting);
  const next = n === 1 ? 'the next bead' : `the next ${n}`;
  const when = over === 'already' ? undefined : (p.reachesReserveAt ?? p.runsOutAt);
  const early = Math.max(0, p.resetsAt - (when ?? input.now));
  const lead =
    over === 'already'
      ? `The ${NAMES[period]} is already past the user’s reserve (${Math.round(p.used)}% used).`
      : `Starting ${next} would run out the ${NAMES[period]} ${hoursText(early)} early.`;
  const unknown = costUnknown ? ' What a bead costs is not known yet, so this is the projection alone.' : '';
  return {
    period,
    key: gateKey(period, p.resetsAt),
    resetISO: new Date(p.resetsAt).toISOString(),
    waiting: n,
    costUnknown,
    text: `${lead}${unknown} Continue / Continue just this one / Hold until reset`,
  };
}

/**
 * Start, ask or hold. Per period that starting one more bead would push over: an unanswered period asks (week
 * first, its reset is the later one); a `hold` answer, or a spent `continue-one`, holds until that period's reset;
 * `continue` and an unspent `continue-one` let the bead start. No reading or no outlook for a period: nothing to
 * gate on, so it starts.
 */
export function decideGate(input: GateInput): GateDecision {
  const started = input.startedThisPass ?? 0;
  const periods: [CapacityPeriod, PeriodOutlook | undefined][] = [
    ['week', input.outlook.week],
    ['window', input.outlook.window],
  ];
  let holdReason: string | undefined;
  let spend: string | undefined;
  /** Apply the answer under `key` (if any) to this ask: the ask to raise, or nothing (a hold or spend is recorded). */
  const settle = (period: CapacityPeriod, p: PeriodOutlook, key: string, ask: () => CapacityAsk): CapacityAsk | undefined => {
    const answer = input.answers[key];
    // An exhausted "just this one" asks again rather than holding silently (it is the answer that ran out, not a no).
    if (!answer || (answer.choice === 'continue-one' && answer.spent)) {
      return ask();
    }
    if (answer.choice === 'hold') {
      holdReason ??= waitReasonBudget(period, new Date(p.resetsAt).toISOString());
    } else if (answer.choice === 'continue-one') {
      spend ??= key;
    }
    return undefined;
  };
  for (const [period, p] of periods) {
    if (!p) {
      continue;
    }
    const share = input.cost?.[period].typicalShare;
    const over = overBy(p, share, input.now, started);
    if (over) {
      const ask = settle(period, p, gateKey(period, p.resetsAt), () => askFor(period, p, over, input, share === undefined));
      if (ask) {
        return { kind: 'ask', ask };
      }
    }
    // bw-stxq.5: crossing the limit itself, with extra usage on, is the moment a start begins costing new money.
    const extra = input.extra?.enabled ? extraCrossing(p, share, input.now, started) : undefined;
    if (extra) {
      const ask = settle(period, p, extraGateKey(period, p.resetsAt), () => extraAskFor(period, p, extra.fraction, input));
      if (ask) {
        return { kind: 'ask', ask };
      }
    }
  }
  if (holdReason !== undefined) {
    return { kind: 'hold', reason: holdReason };
  }
  return spend !== undefined ? { kind: 'start', spend } : { kind: 'start' };
}
