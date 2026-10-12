# Decision records

The single source of what counts as a decision, and how to write one. `POLICY.md`'s completion
test and every planning and working command point here. Decisions happen a few times per
**epic**, not per bead.

## The test

A **central decision** is a choice that meets all three:

1. it **binds future work** (later beads must respect it);
2. it has a **reason not recoverable from the code or the spec**;
3. a **capable agent would plausibly undo it** without being told the reason.

If any of the three fails, it is not a decision record.

## Kind

Every entry has exactly one Kind:

- **contract** — a boundary or interface between components: bead conventions, the backend
  interface, settings and command names, data formats.
- **one-way door** — hard to reverse: persisted data in others' stores, a public surface,
  installs in other repos, external commitments, security and trust boundaries.
- **outside constraint** — something imposed from outside the code: a user preference, a
  platform, product direction, policy.

A choice that fits none of the three is probably not a decision.

## Never a decision

These go to the bead's **close reason** or the commit message:

- a bug-fix approach;
- a single UI detail or tuning value;
- bead splits, cancellations and outcomes;
- one-off operations;
- environment and setup facts;
- accepting a caveat on one bead's acceptance criteria.

## Where else things go

- Rationale local to one component, and findings that are expensive to rediscover: that
  component's spec page, under "Why".
- How a bead did its work: its close reason.

## Amending

A reversal or refinement **amends the existing entry** (mark the old text superseded, with the
date). It never adds a new entry.

## Smell

A growing log is a coupling smell. A decision needed repeatedly across components suggests a
missing boundary; fix the boundary rather than recording more decisions.

## Entry format

About 15 lines:

```
### <Title> (<date>, <bead>)

**Rule.** One sentence.
**Why.** The reason that is not in the code or spec.
**Rejected.** The alternatives, and why not.
**Kind.** contract | one-way door | outside constraint
**Applies to.** The component(s).
**Revisit if.** The condition that would reopen it.
```

## Who writes

- `/plan-epic` writes the epic's decisions; the epic's close reconciles them.
- A **child bead** that meets a candidate decision **stops and asks** (dispatch: hand off
  `needs-input`) instead of writing one.
- A **standalone bead** (no epic) may write one, flagged for human review.

## Worked examples

From beadweaver's 28 most recent entries (2026-10-09..11), classified:

| Entry | Verdict | Why |
|---|---|---|
| Lifecycle ownership (bw-qygp.1) | keep | contract between dispatcher and sessions |
| User bead canonical (bw-puhq) | keep | contract: whose bead data wins |
| Dev on Windows, city in WSL (bw-gesb.3) | keep | outside constraint (platform) |
| Gas Town target (bw-vshv) | keep | outside constraint (product direction) |
| Editor-tab answers (bw-kahf + bw-wubr) | keep, as one entry | one decision made over two beads |
| Session permission mode (bw-dejk + bw-zfkb.1 + bw-tcpd) | keep, as one entry | one decision made over three beads |
| Over-cap queues (bw-hjrn.3) | move to spec "Why" | local to one component |
| Connect stays a terminal (bw-nekn) | move to spec "Why" | a finding, expensive to rediscover, not a binding choice |
| Bead splits and outcomes (bw-rcxh.4/.6/.7) | close reason only | bead bookkeeping |
| Allow-list pruning (bw-xsaz) | close reason only | one-off operation |
