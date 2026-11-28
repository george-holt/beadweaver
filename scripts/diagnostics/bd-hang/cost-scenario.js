'use strict';

/*
 * The seeded state behind `npm run demo:cost` (bw-stxq.9): a plan user with set capacity readings, in four scenes.
 *
 *   1. demo-plan    a plan-only bead: its Bill is its share of the week and of the 5-hour window, no dollar charge.
 *   2. (strip)      the weekly statement: last week split into beads / other use / reserve / left unused, with the
 *                   unused share worth dollars "of your plan", at a plan price of $100 a month.
 *   3. demo-crossed the window runs out and extra usage starts (the capacity file's second step): the cockpit now
 *                   shows real money, the bead's Extra usage row and the month's extra usage against its cap.
 *   4. demo-heavy   a bead using about 8 times what the 11 merged beads of its type usually cost, flagged in a week
 *                   that is only 14% used (the flag is against its peers, not against a limit).
 *
 * Pure: every time is relative to `nowMs`, so the take reads the same whenever it is recorded. The two files it makes
 * are the ones the extension reads: `BW_DEMO_CAPACITY` (the readings the take is given, a second step crossing into
 * extra usage) and `BW_DEMO_CAPACITY_HISTORY` (the readings kept before it started, src/dispatch/demoCapacity.ts).
 */

const MIN = 60_000;
const MODEL = 'claude-opus-5-5';
/** Tokens of the seeded real session the usage is scaled from (explainer/seed.js SEEDED_USAGE: $1.37 for this many). */
const BASE_COST_USD = 1.37;
const BASE_TOKENS = { input_tokens: 2_140, output_tokens: 6_380, cache_read_input_tokens: 412_600, cache_creation_input_tokens: 38_450 };

/** `beadweaver.capacity.planMonthlyPrice` for the take, and the cap its extra usage has. */
const PLAN_MONTHLY_PRICE = 100;
const EXTRA_USAGE_LIMIT_CENTS = 5000;
const EXTRA_USAGE_USED_CENTS = 1250;
/** Seconds after the extension starts that the window runs out and extra usage begins. */
const CROSSING_AT_SECONDS = 150;

const PEER_COSTS_USD = [1.0, 1.1, 1.15, 1.2, 1.25, 1.3, 1.1, 1.35, 1.2, 1.4, 1.15];

/** `dispatch_usage` for a session that cost `costUsd` at list price: the seeded real session scaled to it. */
function usageOf(costUsd) {
  const k = costUsd / BASE_COST_USD;
  const t = Object.fromEntries(Object.entries(BASE_TOKENS).map(([key, v]) => [key, Math.round(v * k)]));
  return { total_cost_usd: costUsd, ...t, per_model: { [MODEL]: { ...t, cost_usd: costUsd } } };
}

/** What a bead recorded when it finished (src/dispatch/conventions.ts): usage, billing mode, share, and when it ran. */
function metaOf({ costUsd, mode, share, startedMinAgo, handoffMinAgo, merged }, nowMs) {
  const at = (minAgo) => new Date(nowMs - minAgo * MIN).toISOString();
  return {
    dispatch_usage: JSON.stringify(usageOf(costUsd)),
    billing_mode: mode,
    ...(share ? { dispatch_plan_share: JSON.stringify(share) } : {}),
    dispatch_started_at: at(startedMinAgo),
    ...(handoffMinAgo === undefined ? {} : { handoff_at: at(handoffMinAgo) }),
    ...(merged ? { merged_commit: '3f9c2a71d4e8b05c6a1f2e3d4c5b6a7980f1e2d3' } : {}),
  };
}

const DEMO_BEADS = {
  plan: 'demo-plan',
  crossed: 'demo-crossed',
  heavy: 'demo-heavy',
};

/** The beads to create: id, title, and the metadata `bd update --set-metadata` writes. Peers are merged `task`s. */
function scenarioBeads(nowMs) {
  const share = (week, window) => ({ week: { share: week, basis: 5 }, window: { share: window, basis: 5 } });
  // The first two peers are the beads that ran last week (their runs are what the statement counts as beads' use).
  const peerRuns = [
    { startedMinAgo: 6900, handoffMinAgo: 6800 },
    { startedMinAgo: 4000, handoffMinAgo: 3900 },
  ];
  const peers = PEER_COSTS_USD.map((costUsd, i) => ({
    id: `demo-peer-${String(i + 1).padStart(2, '0')}`,
    title: `Earlier greeting task ${i + 1}`,
    status: 'closed',
    metadata: metaOf({ costUsd, mode: 'plan', merged: true, share: share(4, 6), ...(peerRuns[i] ?? { startedMinAgo: 10500 - i * 10, handoffMinAgo: 10490 - i * 10 }) }, nowMs),
  }));
  return [
    ...peers,
    {
      id: DEMO_BEADS.plan,
      title: 'Add a farewell to the greeting',
      status: 'open',
      metadata: metaOf({ costUsd: 1.37, mode: 'plan', share: share(4, 6), startedMinAgo: 720, handoffMinAgo: 650 }, nowMs),
    },
    {
      id: DEMO_BEADS.crossed,
      title: 'Translate the greeting into three languages',
      status: 'open',
      // No handoff yet: its span runs to now, so extra usage that begins while it works is its own.
      metadata: metaOf({ costUsd: 4.2, mode: 'plan+extra', share: share(9, 21), startedMinAgo: 15 }, nowMs),
    },
    {
      id: DEMO_BEADS.heavy,
      title: 'Rework the greeting module',
      status: 'open',
      metadata: metaOf({ costUsd: 9.8, mode: 'plan', share: share(22, 48), startedMinAgo: 300, handoffMinAgo: 240 }, nowMs),
    },
  ];
}

const extra = (used) => ({ isEnabled: true, usedCredits: used, monthlyLimit: EXTRA_USAGE_LIMIT_CENTS });

/**
 * The readings kept before the take (`BW_DEMO_CAPACITY_HISTORY`): last week (its reset a day ago) ends 42% used, 20 of
 * it while the two peers' runs were going; this week has 14% used so far, with extra usage switched on and unused.
 */
function scenarioHistory() {
  const LAST_RESET = -1440;
  const NEXT_RESET = 8640;
  const r = (minutesAgo, weekUtil, weekResets, windowUtil, extraUsage) => ({
    minutesAgo,
    window: { utilization: windowUtil, resetsInMinutes: 180 },
    week: { utilization: weekUtil, resetsInMinutes: weekResets },
    ...(extraUsage ? { extraUsage } : {}),
  });
  return [
    r(9000, 0, LAST_RESET, 5),
    r(7000, 6, LAST_RESET, 10),
    r(6700, 14, LAST_RESET, 20),
    r(5000, 18, LAST_RESET, 12),
    r(3800, 30, LAST_RESET, 41),
    r(2600, 36, LAST_RESET, 25),
    r(1500, 42, LAST_RESET, 30),
    r(1400, 0, NEXT_RESET, 8),
    r(740, 5, NEXT_RESET, 30),
    r(640, 9, NEXT_RESET, 44),
    r(300, 12, NEXT_RESET, 52),
    r(20, 14, NEXT_RESET, 70, extra(0)),
  ];
}

/** The readings the take is given (`BW_DEMO_CAPACITY`): 72% of the window used, then, `CROSSING_AT_SECONDS` in, the window runs out and extra usage begins. */
function scenarioCapacity() {
  return {
    steps: [
      { atSeconds: 0, window: { utilization: 72, resetsInMinutes: 120 }, week: { utilization: 14, resetsInMinutes: 8640 }, extraUsage: extra(0) },
      { atSeconds: CROSSING_AT_SECONDS, window: { utilization: 100, resetsInMinutes: 95 }, week: { utilization: 15, resetsInMinutes: 8640 }, extraUsage: extra(EXTRA_USAGE_USED_CENTS) },
    ],
  };
}

/**
 * What the take must see, written in the user's terms (the strings the cockpit shows). `walkthrough` asserts each against
 * the page; cost-scenario.test.js asserts the numbers against the extension's own code.
 */
const EXPECT = {
  planBill: [
    ['Share of the week', 'about 4% (based on 5 beads)'],
    ['Share of the 5-hour window', 'about 6% (based on 5 beads)'],
  ],
  statement: {
    lastWeek: 'Last week: 20% beads, 22% other use, 10% reserve, 48% left unused',
    left: 'You left 48% of last week unused, about $11.05 of your plan',
    extraBefore: 'Extra usage this month: $0.00 of your $50.00 monthly limit (per the SDK documentation)',
    extraAfter: 'Extra usage this month: $12.50 of your $50.00 monthly limit (per the SDK documentation)',
  },
  crossedBill: [
    ['Share of the week', 'about 9% (based on 5 beads)'],
    ['Share of the 5-hour window', 'about 21% (based on 5 beads)'],
    ['Extra usage', '$12.50 (per the SDK documentation; $12.50 unattributed)'],
  ],
  heavyBill: [
    ['Share of the week', 'about 22% (based on 5 beads)'],
    ['Share of the 5-hour window', 'about 48% (based on 5 beads)'],
    ['Against similar beads', '8.2× the usual task (11 beads)'],
  ],
};

module.exports = {
  MIN,
  PLAN_MONTHLY_PRICE,
  EXTRA_USAGE_LIMIT_CENTS,
  EXTRA_USAGE_USED_CENTS,
  CROSSING_AT_SECONDS,
  PEER_COSTS_USD,
  DEMO_BEADS,
  EXPECT,
  usageOf,
  scenarioBeads,
  scenarioHistory,
  scenarioCapacity,
};
