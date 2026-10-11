---
description: Rank blocked beads by leverage — which blocker, if cleared, frees the most other work
allowed-tools: Bash(bd blocked:*), Bash(bd ready:*), Bash(bd show:*), Bash(node .claude/kit/scripts/ready-beads.js:*)
---

`bd ready` only shows what's already unblocked. This command instead looks at
what's *still* blocked and ranks the blockers themselves by how much work
they're holding up — so you can see whether the highest-priority open bead is
also the one worth clearing first, or whether something further upstream is
quietly gating more.

## Leverage analysis

!`bd blocked --json | node .claude/kit/scripts/ready-beads.js`

## What to do with this

1. Take the top 3-5 roots by cascade from the table above (the ones with
   cascade > 1 are the ones worth checking first — a root with cascade 1 is
   no more leveraged than working the blocked bead directly).
2. Run `bd show` on those root ids to get their priority, status, and title —
   e.g. `bd show <id1> <id2> <id3>`. A root that's already `in_progress` is
   different news than one that's untouched.
3. Cross-reference against `bd ready --exclude-type=epic,decision` if you want
   to know whether any of these roots are themselves ready to claim right now
   versus blocked further upstream.
4. Present a short ranked list: root bead, its priority/status, what it frees
   immediately vs. in cascade, and a one-line recommendation. Don't just dump
   the raw table back — the point of this command is the synthesis, not the
   numbers alone.
5. If a root is blocked by something *not* in this session's `bd blocked`
   output (e.g. an epic or decision bead `bd blocked` excludes), say so rather
   than treating "not blocked" as "workable now."
6. If the person wants a **parallel batch**, not just a single next bead,
   compare the candidates' file footprints (from their descriptions, or the
   per-bead footprint `/plan-epic` records) before suggesting they run side
   by side, and flag pairs touching the same files as worth sequencing. This
   is advisory: overlap is a merge-time scheduling fact, not a reason to add a
   `blocks` edge. A bead that names no files is *unspecified*, not known-safe —
   say so rather than presenting it as clear.
