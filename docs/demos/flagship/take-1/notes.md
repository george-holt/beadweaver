# Flagship demo, take 1

Recorded by `npm run demo:flagship` on 2026-10-16 against a freshly seeded `bw-demo` (complex scenario), per docs/demos/flagship/script.md.

## Pre-flight: states read before the camera started

- `demo-shout`: dispatch-needs-merge, verify metadata: "{\"passed\":true,\"label\":\"dispatch-needs-merge\",\"checks\":[{\"name\":\"handoff\",\"ok\":true,\"detail\":\"outcome done: Scripted session committed scripted/demo-shout.md.\"},{\"name\":\"acceptance\",\"ok\":true,\"detail\":\"4 criteria, all with evidence; awaiting review: 4\"},{\"name\":\"rebase\",\"ok\":true,\"detail\":\"rebased onto current main without conflicts\"},{\"name\":\"rerun\",\"ok\":true,\"detail\":\"`python -m pytest -q` exit 0 (2 passing)\",\"runs\":[{\"command\":\"python -m pytest -q\",\"exitCode\":0,\"passing\":2}]},{\"name\":\"test-integrity\",\"ok\":true,\"detail\":\"no deleted tests, no new skip/only markers, every tests_touched entry has a reason\"}],\"awaiting_review\":[4],\"logPath\":\"~/AppData/Local/Temp/bw-demo-b102cab4/bw-demo/.git/beadweaver/verify-logs/demo-shout/2026-10-16T23-15-48-246Z.log\",\"at\":\"2026-10-16T23:15:48.431Z\"}"
- `demo-lang`: dispatch-needs-input, question: "Which languages should demo-lang support, and should the choice be a flag or an environment variable?"

## Where this take differs from the script

- The script's pre-flight step 1 says `setup-demo-state.js` seeds both the complex epics and "the basic beads demo-shout, demo-bye, demo-lang"; it does not -- `--scenario complex` is a self-contained structure fixture (scripts/seed-bw-demo-complex.js's own header says so) and never creates them. This run layers the basic scenario's beads on top of the complex seed itself, with the same `bd create` calls `seedBasic` makes, instead of calling the (unmodified) shared script.
- The script's pre-flight step 3/4 say the Customer value line and the [review] criterion are added "by hand" (the human recorder clicking *Edit Description*/*Edit Acceptance Criteria*); this scripted run sets the same end state with `bd update` directly instead of driving those editor commands.
- The script's pre-flight step 5 pre-runs demo-shout and demo-lang "at least thirty minutes before recording" so agent timing is not on camera; this scripted run does the same Sling and confirms the same two states (never staged with labels), just without the thirty-minute gap, since there is no human waiting on a real agent here -- the session behind both is the scripted stand-in (`scripts/demo/fake-claude.js`), not a real Claude Code session.
- The script's "Answer" verb (pre-flight open question): the command is `beadweaver.answerQuestion`, titled **Beadweaver: Input Needed…** in the command palette, not "Answer" -- this run uses that command.
- Section 1 (the second staged window) and section 4 (the closing hold, narrated live) are not in this take: the bead description scopes the scripted runner to sections 0, 2 and 3 only.
