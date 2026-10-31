# Cost: show what the user actually pays, in the terms they pay it (draft, 2026-10-31)

## 1. Principle

**Costs are shown the way the user is billed.** Beadweaver works out how each user pays, and every cost
figure uses that payment's own unit:

- *capacity* for usage covered by a plan;
- *money* for usage billed per token, either beyond the plan (extra usage) or on an API key.

No figure claims a charge that isn't one. Today every figure is a list-price estimate (tokens times API
prices: `costPrices.ts`, the `cost-state` total in `dispatch_usage`). That is the real charge only for API
users. For plan users it overstates cost by at least 39×. In the week that reset on Oct 28, about 150
beads came to about $740 at list price and used 75% of a weekly cap that costs about $23 of a $100/month plan.

Dollar amounts may appear for plan usage only as a stated **equivalence**, never as a charge: "worth $X
of your plan". That holds for the statements where the comparison helps a decision, mainly capacity left
unused.

## 2. How the user pays (detected, not asked)

There are three billing situations, and the capacity probe already sees most of what we need to tell
them apart. Its `/usage` control request (`capacity.ts`, SDK 0.3.296 `SDKControlGetUsageResponse`) reports:

- `rate_limits_available` (false for API-key, Bedrock and Vertex sessions);
- the 5-hour, 7-day and per-model weekly windows;
- `extra_usage`: `is_enabled`, `monthly_limit`, `used_credits`, `utilization`, `currency`.

Each session's init message reports `apiKeySource`, which is `ANTHROPIC_API_KEY`, `apiKeyHelper`,
`/login managed key`, or `none` for a claude.ai login.

| Situation | How we know | What the user pays | Unit shown |
|---|---|---|---|
| **Plan only** | rate limits available, extra usage off | a fixed monthly price | capacity (share of the week and the window), plus the plan price as context |
| **Plan + extra usage** | rate limits available, `extra_usage.is_enabled` | the fixed price, plus prepaid credits at API rates once a limit is reached, up to their monthly cap | capacity until a limit, then real money |
| **API** | rate limits unavailable; `apiKeySource` names a key, or a Bedrock/Vertex environment | per token at their rates | real money |

Extra usage is "usage credits" in Anthropic's help center: prepaid, optional auto-reload, a monthly
spending cap or unlimited, billed at standard API rates, separate from the subscription, and shared
between chat and Claude Code. The monthly API credits included with Max are not usable for it.

The billing mode is read per session where possible, not assumed for the whole workspace. A dispatched
session runs in its own terminal with its own environment, so a stray `ANTHROPIC_API_KEY` puts it on API
billing while the probe still sees the plan (testing.md). The session's billing mode is recorded on the
bead (proposed key `billing_mode`). A session whose mode differs from the probe's is flagged, because
that is the most expensive mistake this design can catch.

The plan's monthly price isn't in the usage response, so it's a setting. Without it, plan figures still
work in capacity and the dollar equivalences are left out, with a prompt to set it. The plan's name
isn't in the response either.

## 3. Plan only

**A bead's cost** is the capacity it used: its attributed share of the week and of the 5-hour window
(`capacityCost.ts`, split by token share across concurrent beads, with a basis count). It's also
reported against a per-model weekly window when one exists and is the tighter limit. Example: "Used
1.8% of your week and 9% of a 5-hour window." The Bill shows no per-bead dollar charge. The token cost
at API rates stays available in the Why section as evidence for comparing calls, labeled as "at API
rates, not what you pay".

**The period's statement** puts capacity next to the plan price. For the week:

- used by beads;
- used by Beadweaver itself (section 6);
- other use (interactive sessions, claude.ai chat: total minus what's attributed);
- the reserve (`weekReservePercent`, shown neutrally);
- **left unused**: usable capacity that reset without being used.

The left-unused line is where a dollar equivalence earns its place: "You left 20% of last week unused.
That's about $4.60 of your plan. This month so far: about $19 of your $100." Equivalence =
unused share × the plan's price for that period. Capacity inside the reserve is never counted as left
unused, because keeping it is a choice, not waste.

**Encouraging use** is phrased as room and when it resets, with the equivalence as a caveated aside:
"22% of the week resets unused Wed 15:00, about $5 of your plan. 4 ready beads would fit." The nudge
only proposes beads that are already ready.

## 4. Plan + extra usage

Until a limit is reached, it's exactly plan only. Past a limit, work costs real money at API rates, so
from that point on the figures are real charges:

- **A bead's extra cost** is the list-price cost of its calls made while extra usage was in use. The
  probe's reading over time tells us when that was (`used_credits` rising, or the window at 100%). Our
  per-call sum is cross-checked against the change in `used_credits` over the same span, and when the
  two disagree, `used_credits` is the authority.
- **The month's statement** adds extra usage spent against the user's monthly cap
  (`monthly_limit`): "Extra usage this month: $14.20 of your $50 cap."
- **Crossing into extra usage is a decision point.** The queue asks before launching work projected
  to cross a limit ("This would likely start using extra usage, about $3"), and a running bead that
  crosses one gets an alert. The bead shows both kinds of cost: "1.8% of your week + $2.10 extra usage".

## 5. API only

This is the simplest case: cost is the real charge, and the list-price figures we compute today are
nearly right. What changes:

- the figure is labeled as a charge;
- a price-multiplier setting (default 1) covers enterprise discounts and Bedrock/Vertex rates;
- an optional monthly budget with a reserve; unspent budget doesn't expire, so the meter shows pace
  ("on track to spend $310 of $400") instead of "use it or lose it".

Beadweaver never asks for an admin key, so reconciling with the invoice is out of scope. **Nobody on the
team uses this mode yet.** It ships last, behind the plan modes, and its first real user validates it.

## 6. Noticing overspend, in the user's own unit

Overspend is judged as a **multiple of expected**, so it reads the same in every mode, and it is stated
in the mode's unit. Example: "This bead has used 3.4× the capacity similar beads use (5.1% of your
week)." Spare capacity never suppresses the signal. A runaway bead in a quiet week is flagged as surely
as one in a tight week.

- **Baselines.** A bead is compared with similar merged beads (`estimate.ts` medians and p90, grouped by
  issue type). It's an outlier above both 3× the median and the p90, with at least 10 similar beads to
  compare against. These are starting values, to be calibrated against history. Project measures
  already exist in `efficiency.js` (waste share, cost per landed bead) and get thresholds in
  `scripts/metrics/thresholds.json` from a measured baseline.
- **Beadweaver's own use** is measured, reported and given a share threshold like any spender:
  - the flat overhead of each session (tokens before bead-specific work begins: hook output such as
    `bd prime`, CLAUDE.md, the `/bead` brief);
  - handoff turns;
  - `/explain-cost` runs (already their own line);
  - the close-out agents, which must record the cost `claude -p` returns (`agentRunner.ts` discards it
    today) before they're switched on;
  - the probe, which spends nothing.
- **Timing:**
  - before launch: the expected cost shows in the sling preview;
  - while running: `stall.ts`'s runaway alert becomes relative to expected, with `spendAlertUsd` kept
    as an optional hard ceiling, for API and extra-usage spend;
  - at handoff: the Bill shows cost against expected, and an outlier gets an "Explain the cost"
    suggestion;
  - weekly: the statement, plus metrics breaches where they already appear.
- **Noise:** one signal per bead per kind, one a week for project measures. Not enough history shows as
  a gap, never as a pass.

## 7. Prerequisites, open questions, slices

**Prerequisites.** A bead's usage sums all of its sessions (the open last-session-only bead). Capacity
readings are separated by account (the open account-switch bead).

**Open questions.**
- Whether `apiKeySource` reaches a terminal session's transcript, or needs a SessionStart hook to
  record it.
- `used_credits`: its unit (dollars or cents), and whether it's month-to-date.
- How Bedrock and Vertex sessions identify themselves.
- Whether Team seats and pooled group budgets (`limitScope: 'group_pool'`) need their own statement.
- Which limit a bead's capacity is reported against when a per-model weekly window binds first.

**Slices.** Each one can be verified on its own.

1. **Prerequisites.**
2. **Billing-mode detection:** read the probe's full usage response, record each session's mode, flag
   mismatches.
3. **Plan-only Bill:** capacity per bead, with token cost relabeled as "at API rates".
4. **Plan-price setting and the weekly/monthly statement,** with the left-unused equivalence and the
   use nudge.
5. **Extra usage:** per-bead extra cost reconciled with `used_credits`, the monthly cap line, and the
   ask before crossing a limit.
6. **Overspend relative to expected:** preview, Bill, runaway alert.
7. **Beadweaver's own use and project thresholds.**
8. **API mode.**
9. **A user-point-of-view demo:** a plan-only week ending with nothing left unused, then the same
   cockpit after a limit is crossed into extra usage.

Slices 3 to 5 depend on 2; slice 5 also depends on the `used_credits` open question. Slice 8 depends on
2 and waits for a user.

Sources: [Anthropic, Extra usage for paid Claude plans](https://support.claude.com/en/articles/12429409-extra-usage-for-paid-claude-plans);
SDK types in `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` (`SDKControlGetUsageResponse`,
`SDKRateLimitInfo`, `SDKSystemMessage.apiKeySource`).
