# Decision records

The single source of what counts as a decision, and how to write one. `POLICY.md`'s completion
test and every planning and working command point here. Decisions happen a few times per
**epic**, not per bead.

## The test

A **central decision** is a choice that meets all three:

1. it **binds future work** (later beads must respect it) **in a way that is not obvious to a
   capable agent reading only the code or the spec** — such an agent could plausibly act against
   the binding without even realizing a binding exists, not merely without knowing why;
2. it has a **reason not recoverable from the code or the spec**;
3. a **capable agent would plausibly undo it** without being told the reason.

If any of the three fails, it is not a decision record.

Binding future behavior — including customer-facing behavior — is not sufficient by itself:
almost every code change does that. Criterion 1 is about whether the binding itself is visible
to the next reader, not about how far its consequences reach. If the code or spec a future agent
would actually read already makes the constraint plain (a type, a guard, a name, a doc section
that states it), criterion 1 fails even though the choice is consequential.

## Prefer a mechanism over a decision record

Before writing a decision-log entry, consider whether a code-level mechanism — a guard, an
assertion, a type constraint, a lint rule, a loud failure, or a name/comment at the point of use
— can make the constraint self-evident instead. Such a mechanism satisfies criterion 1 above
by construction: it puts the binding in the code or spec a future agent would read, so the
binding is no longer invisible. Write the decision log only when no such mechanism is reasonably
achievable, and say in the entry why not.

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
## <Title> (<date>, <bead>)

**Rule.** One sentence.
**Why.** The reason that is not in the code or spec.
**Rejected.** The alternatives, and why not.
**Kind.** contract | one-way door | outside constraint
**Applies to.** The component(s).
**Revisit if.** The condition that would reopen it.
```

## Who writes

Deciding and writing are separate: **the user decides, agent drafts, Merge approves.** Agent may
always draft an entry; deciding stays with the user; and an entry counts as approved only once
merged, so agent never treats its own unmerged entry as settled.

- `/plan-epic` writes the epic's decisions; the epic's close reconciles them.
- An entry a bead's acceptance criteria or description **name** is already decided: agent writes or
  amends it without asking, and names it in the handoff (or close reason) for review at Merge.
- A candidate decision the bead did **not** name is the user's to make, in a child bead and a
  standalone one alike: agent asks first and, once answered, writes the entry itself and names it
  the same way.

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
| Adopt --plugin-dir for command delivery (bw-ymxw) | move to spec "Why" (not a decision) | fails the sharpened criterion 1: docs/design/clean-install.md already states clean install as the goal, and installCommands.ts calling --plugin-dir makes the delivery mechanism self-evident to the next reader — the binding is consequential but not hidden, so binding future customer-facing behavior alone doesn't make it a decision |
