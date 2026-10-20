# bw-henm AC3 evidence

[review] "A dispatched session on a bw-demo bead that is set up to block produces a handoff
whose first two lines tell a human what to decide and why it matters to users."

## Steps run (scripts/demo/run-bw-henm-ac3-demo.js, `npm run demo:bw-henm-ac3`)

1. Built a fresh, isolated bw-demo workspace (createDemoWorkspace, never `~/source/bw-demo`).
2. Added one bead, `demo-fix-shout`, whose premise is contradicted by the fixture's real greet.py: it asks to
   fix a *crash* in an existing `--shout` flag, but greet.py has no flag parsing at all.
3. Actually ran `python greet.py --shout ''` against the fixture to find the real contradiction, rather than
   asserting it: it does not crash as the bead assumed -- `--shout` is silently swallowed as the positional
   name argument and printed back verbatim (bd-show-after-handoff.txt and the ac_evidence attempt below carry
   the real exit code and output).
4. Wrote a blocked handoff, in the writing order bw-bmtp.1 built in (bottom line + recommendation first,
   then customer impact, then options, then technical detail last -- see the `handoff` field below), and
   submitted it through the real, shipped `scripts/dispatch/handoff.js` against this real bd workspace.

## Judge here

The handoff field's first two lines (quoted from handoff-script-output.txt / bd-show-after-handoff.txt):

> Bottom line: this cannot be done as described, because --shout does not exist yet; recommend building it
> fresh instead of hunting for a crash that isn't there.
> For users: nothing changes either way until this is decided -- greet.py still only prints a plain greeting.

Human judgment: do these two lines tell a reader what to decide and why it matters to users, before any
file name or exit code appears? (Technical detail -- greet.py, exit code, argv parsing -- is last, per the
rule.) See bd-show-after-handoff.txt for the full stored metadata (summary, handoff, decision, ac_evidence)
and handoff-script-output.txt for the real `scripts/dispatch/handoff.js` run that wrote it.
