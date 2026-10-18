# Delivery metrics

Epic bw-zttx: the developer running Beadweaver cannot tell where delivery is slow or breaking,
and nothing warns when the process regresses. Dogfood first; a product view for other users is a
later epic. This page gathers the epic's agreed definitions and their Why, per child bead, as
each one lands.

*(partly built)* Sections below are filled in by the child bead named in their heading as it
merges; an unfilled section means that bead has not landed yet.

## Honesty layer (bw-mjrs)

Every delivery metric prints through a shared frame
([scripts/metrics/frame.js](../../scripts/metrics/frame.js)) so a number is never read without the
context that makes it trustworthy:

- **A row carries its value, sample size (`n`), window, a one-line definition and its data
  gaps.** The definition and gaps sit directly beside the value because a developer deciding
  whether to trust a number should not have to go find out what it means or what it misses.
- **A metric with a speed/quality counterpart renders directly beside it** (a row's `pairKey`
  names the other row). Speed numbers read differently next to the quality they cost, and vice
  versa — lead time beside change failure rate, for example, once bw-ypgw wires DORA through the
  frame.
- **n < 5 renders a raw count, not a percentage.** "50%" from one bead out of two reads as a rate;
  "1/2" reads as what it is. Below five samples the frame prints the count form instead of
  computing a rate at all.
- **A completed ISO week is frozen once and never recomputed.** `frame.freezeWeek()` writes
  completed weeks to `~/.beadweaver/metrics/delivery-weekly.jsonl` (or `BEADWEAVER_HOME`'s) under a
  `definition_version`; a later call for the same week+metric — even with a changed definition or a
  different value — is a no-op. A past week's number cannot drift silently because a formula
  changed; a definition change shows up going forward, not retroactively.
- **Storage is local working files plus a git checkpoint** (human decision, 2026-10-18, epic
  bw-zttx): the frozen snapshot lives under `~/.beadweaver` like the rest of this epic's local
  state, and `npm run metrics -- --checkpoint` copies whatever is frozen there into
  `docs/metrics/delivery-weeks.jsonl`, appending only what that file is missing and never rewriting
  a line already committed — so if a frozen number is ever found wrong and the snapshot is edited
  by hand, the fix shows up as an ordinary git diff against history, not an invisible rewrite.

The existing AI-agent rows (`npm run metrics`, epic bw-vayz) and the guard-friction rows (epic
bw-vzgs) are the frame's first consumers: `land rate` (quality) and `h to closed` (speed) carry
through `scripts/metrics/report.js`'s `aiFrameRows()` unchanged from what the report already
prints — the frame's n < 5 rule is new infrastructure for metrics built on it going forward, not a
retroactive change to a report that predates it.

## Deploy log (bw-rnja)

*(not yet landed on this branch)*

## Flow metrics (bw-knbh)

*(not yet landed on this branch)*

## DORA four (bw-ypgw)

*(not yet landed on this branch)*

## Experience rating (bw-gmcr)

*(not yet landed on this branch)*

## Thresholds and breaches (bw-bfgh)

*(not yet landed on this branch)*
