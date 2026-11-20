# Criteria expansion: 60 more beads, original vs rewritten criteria (bw-cwtp.3)

Part of epic bw-cwtp, run because [the 20-bead sample](report.md) concluded significant (bw-cwtp.2). Same method and yardstick: [docs/design/criteria-language.md](../../design/criteria-language.md) (five-question rubric, the one-line rewrite format). Delivered-work verdicts with `path:line` citations for the 45 closed beads: [delivered-work-expansion.md](delivered-work-expansion.md). None of these 60 beads is in the first sample or shares an epic family with one.

## Conclusion

**Significant: yes, again. In 45 closed beads, one has delivered work that fails a rewritten criterion in a way a user would notice (bw-jmqz.3, bug bead bw-xpga), and a second leaves a visibly worse demo behind (bw-aadc, bug bead bw-qbrt). The epic's first test ("any closed bead whose delivered work fails its rewritten criteria in a way a user would notice") is met. The second test (3 or more where the two graders cannot agree what the original criteria meant) is not met in substance: graders stated a different promise in 8 beads, but 7 of the 10 differing criteria are one omission (grader A dropped "shown failing first" where grader B kept it), not two different readings. The next bead, [bw-jwwj](#bead-filed), evaluates every remaining bead.**

In plain words:

- The criteria are hard to read, more so than the first sample: grader A says 113 of 222 criteria fail "can someone outside the code say what to verify" (51%), grader B 55 (25%). Grader A and B both say 109 to 113 of 222 name no user-visible thing. The work was almost always right anyway.
- 40 of the 45 closed beads have no gap a user would notice. Five have: bw-jmqz.3 and bw-aadc (filed), and three that the description or title promised and no criterion covered: bw-1wr.15 (the "Planner moved this" mark never appears), bw-mxvu (no labels on sidebar rows), bw-jfdv (the recorded demo shows the Extension Development Host title bar, and the human review of it is not recorded). All three were disclosed by their own agents and deferred, so they are listed under "Found, not filed".
- Title promise kept (question 5): grader A says no for 22 of 60 beads, grader B for 21, both for 14. The commonest reason is that every criterion checks a model or a file and none checks the screen the title names.

## Method

1. **Sample** (deterministic, `sample2.js` in the session scratchpad, not committed): from the store's 1,765 records, non-epic beads with 2 to 6 criteria, excluding the 20 beads of the first sample, their epic families and the bw-cwtp family. Closed beads needed a recorded merged commit (442 qualified) and open beads were all open ones (142). 45 closed and 15 open were picked at evenly spaced positions by creation date, never two from the same epic family. Closed beads span 2026-10-06 to 2026-11-09, open beads 2026-10-07 to 2026-11-07. As before, closed beads from before the merged commit was recorded cannot have their delivered work checked.
2. **Two blind graders** per set of 15 beads (grader A: Sonnet, grader B: Opus; neither saw the other's output) scored every original criterion on questions 1 to 4 and each bead on question 5, and wrote one sentence stating what each criterion promises. A separate Opus agent then compared the two sets of sentences criterion by criterion for a real difference in what must be true.
3. **Rewrite**: a third agent rewrote each bead's criteria in the rewrite format from the title and description only.
4. **Independent check of the rewrites**: a separate read-only Opus agent judged whether each rewrite promises the same as the original. 202 of 221 criteria confirmed, 19 contradicted; every contradicted one is shown as its corrected v2 in the tables below. The delivered-work checkers judged the v1 rewrite, not v2, which is why a verdict can cite wording the tables no longer show.
5. **Delivered work**: nine agents each read five merged commits and judged every original and every rewritten criterion with a `path:line`, plus whether a user would notice a miss.

## Results

| Measure | Result |
|---|---|
| Beads / criteria | 60 beads (45 closed, 15 open), 222 criteria |
| Fails Q1 (needs the code to be understood) | A 113, B 55 |
| Fails Q2 (names nothing a user sees or does) | A 113, B 109 |
| Fails Q3 (a `[review]` with no yes/no) | A 5, B 13 |
| Fails Q4 (no stated check) | A 57, B 45 |
| Graders differ on at least one of Q1 to Q4 | 122 of 222 criteria (Q1 74, Q2 40, Q3 10, Q4 24) |
| Graders state a different promise | 10 of 222 criteria, in 8 beads (bw-tkvx, bw-cwcq, bw-vwgq.1, bw-eazq.3, bw-xncg.1, bw-utte, bw-aqmr, bw-juzc) |
| Title promise unkept (Q5) | A 22 of 60, B 21 of 60, both 14 (bw-1wr.15, bw-jmqz.3, bw-ctkn.4, bw-bgxc, bw-ypkh.4, bw-sfar.1, bw-expb, bw-mysd.1, bw-dfsv.3, bw-unfy.3, bw-kkqa.3, bw-cgns.1, bw-aftb.7, bw-xrya.8) |
| Rewrite changed the promise (independent check) | 19 of 221 criteria contradicted, fixed in v2 |
| Closed beads with a user-noticeable gap | 5 of 45; 2 bug beads filed |

**Met the original but fails the rewrite** (unclear wording let something through): bw-jmqz.3 (the original said the Bill is built and shown; the rewrite says each figure shows only when recorded, and "User interactions" always shows, as 0). Two more are an artefact of a v1 rewrite that promised more than the original (bw-jzjz.1 R3 "in the dispatch list", bw-expb R2 "the demo capture shows empty sections"); the independent check corrected bw-jzjz.1 #3 and bw-expb #1 and #2 in v2.

**Where the graders differed.** Mostly on question 1, as in the first sample: whether a named test, file or command makes a criterion "need code to be understood". On what a criterion promises they differed in 10 of 222 cases, 7 of them a dropped "shown failing first" (bw-cwcq #3, bw-vwgq.1 #1, bw-eazq.3 #1, bw-xncg.1 #1, bw-utte #1, bw-aqmr #1, bw-juzc #1), 2 a numbering difference (bw-cwcq #4 and #5, where grader A split one criterion in two, so criteria are compared across the union of numbers), and 1 a recording place (bw-tkvx #2: grader B also requires `docs/testing.md`). Under a stricter reading that counts omitted small details the number would be higher, so it is a lower bound.

**Bug beads filed** (both from closed beads whose delivered work a user would notice):

- **bw-xpga**: the bead panel and decision screen always show "User interactions 0" in the Bill, even on beads with nothing recorded (from bw-jmqz.3, `src/views/beadPanelHtml.ts:235`, `src/views/decisionHtml.ts:296`).
- **bw-qbrt**: the unattended-verification demo folder records a FAILED run: bw-aadc deleted the PASS screenshots and committed a failing take (`docs/demos/unattended-verification/walkthrough.md:12` reads FAIL).

<a id="bead-filed"></a>**Next bead filed**: **bw-jwwj**, evaluate every remaining bead, because this set was also significant.

**Found, not filed** (disclosed by the beads' own agents, or no user sees it): bw-1wr.15, the "Planner moved this" mark has no producer (the host never persists `rankSeen`); bw-mxvu, labels are not on sidebar rows although the description promised it; bw-jfdv, the demo recording has the Extension Development Host title bar in frame and the human review of it is not recorded; bw-uczr.7, the Focus view has no control for 1, 2 or 3 hops; bw-jzjz.1, the session-activity fields are on the model only, display came later in bw-jzjz.2; bw-tkvx, two criteria met only by reinterpretation and the Linux lane kit step still reports 35/40; bw-rchw, the new kit test was red against the run.js it merged with until bw-cnsw rewrote it; bw-mjak, the criterion presumed the cause and the fix edited the test assertions; bw-ruga, epics are still refused in this repo because its config sets `requireAcceptance: true`; bw-ftbk, its manual cleanup criterion was replaced by a self-clean rule at the user's choice; bw-fzuj, the listening check has no recorded judgement; bw-tmyy, only the event gap was closed, by the user's choice; bw-hjrn.9, the low-fuel row sits in the panel ledger and status-bar tooltip, not the Needs You list; bw-sfar.1, the promised consumers are not wired yet; bw-vwgq.1, no unit test added in `actions.test.ts`; bw-xysq, `resources.md` still quotes human turns.

**Limits.** Graders and checkers are model agents, not people; the 15 open beads were only graded and rewritten, and bw-juzc, bw-hzqw and the other open beads have no delivered work to check. Delivered-work checks read code at the merged commit and bead evidence and did not re-run test suites; most line citations for bw-smgf to bw-jfdv come from diff hunk headers and are marked `~`. Grader A's batch 0 file was lost on the first run and the batch was graded again, so its scores come from a second run. Rewritten criteria are recorded here only; no bead was edited. In the tables bw-cwcq is shown with four rewritten criteria, matching grader B's numbering.

## Side by side: original and rewritten criteria, grader scores

Scores read `q1/q2/q3/q4` for rubric questions 1 to 4 (yes, NO, or - when it does not apply); q3 applies to `[review]` criteria only. A "(v2, corrected after the independent check)" tag marks a rewrite the independent check contradicted. Long reasons are cut with "...".

### bw-1wr.15: Why-bar and judgment trust marks

Closed, created 2026-10-06, merged 4b5004fa.

| # | Original | Rewritten |
|---|---|---|
| 1 | Why-bar segment widths sum to the score, one segment per term: model unit tests, npm test -- --grep 'why-bar'. | The why-bar model gives a bead one segment per score term, and the segment widths add up to the bead's score. Checked by: model unit tests, `npm test -- --grep 'why-bar'`. (v2, corrected after the independent check) |
| 2 | Unjudged, stale and human-set marks are present exactly when the model says so: model unit tests in the same suite. | The why-bar model carries the unjudged, stale and human-set marks exactly when the bead's judgment is unjudged, stale or set by a person, and not otherwise. Checked by: the same model unit tests. (v2, corrected after the independent check) |
| 3 | The Queue tooltip and the panel render from the same model values: a dispatchTreeModel / dispatchPanelModel test asserting equal segments. | For the same bead, the Queue tooltip and the bead panel show the same why-bar segments. Checked by: a test that builds both views for one bead and asserts the segments are equal. |
| 4 | docs/design/dispatch-views.md describes the why-bar: grep -n 'why-bar' docs/design/dispatch-views.md. | The dispatch views design page describes the why-bar. Checked by: `grep -n 'why-bar' docs/design/dispatch-views.md` finds the description. |
| 5 | npm test shows no new failures compared with main. | The existing test suite still passes: no test fails that passes on main. Checked by: `npm test`, compared with the result on main. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/yes/-/yes (disagree); #2 A NO/NO/-/yes, B NO/yes/-/yes (disagree); #3 A NO/NO/-/yes, B NO/yes/-/yes (disagree); #4 A yes/NO/-/yes, B yes/NO/-/yes; #5 A yes/NO/-/NO, B yes/NO/-/yes (disagree). Title promise kept: A NO (nothing checks that a user actually sees the why-bar, hatching or the "Planner moved this" mark in the panel; the title's marks are only modelled...), B NO (nothing checks the "Planner moved this" mark, the hatching of unjudged parts, or that the bar actually appears on the bead panel and in the Queue...). Independent check on v1: CONTRADICTED on #1 (original is a model-level promise (model unit tests); rewrite moves it to what the bead panel and Queue tooltip...); #2 (original says the marks are present exactly when the model says so (model level); rewrite moves it to the rendered...); corrected to v2 above.

### bw-aadc: Demo recordings are video (mp4 via ffmpeg) at window resolution, not low-res GIFs

Closed, created 2026-10-08, merged 9474667e.

| # | Original | Rewritten |
|---|---|---|
| 1 | After npm run demo:unattended, docs/demos/unattended-verification/recording.mp4 exists at the window's native resolution and plays the three-bead run at a watchable pace | After running the unattended demo, the demo folder holds a recording.mp4 at the VS Code window's full resolution that plays the three-bead run at a watchable pace. Checked by: running `npm run demo:unattended`, then reading the file's resolution with ffprobe and playing it. |
| 2 | The runner finds ffmpeg on PATH or at the WinGet Links location, and falls back to the GIF with a printed notice when it cannot | The demo run finds ffmpeg on the PATH or in the WinGet Links folder, and when it cannot it prints a notice and produces the GIF instead. Checked by: a test of the ffmpeg lookup and fallback, plus a run with ffmpeg hidden that shows the notice and a GIF. |
| 3 | walkthrough.md links the file that was produced | The demo's walkthrough page links to whichever recording file the run produced (mp4, or GIF on fallback). Checked by: opening walkthrough.md after each kind of run and following the link. |
| 4 | The human watches it and says it is satisfactory | The user watches the recording and says it is good enough. Checked by: the user's yes in the conversation, recorded in the close reason. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B yes/yes/-/NO; #2 A yes/yes/-/NO, B yes/yes/-/NO; #3 A yes/yes/-/NO, B yes/yes/-/NO; #4 A yes/yes/-/NO, B yes/yes/-/yes (disagree). Title promise kept: A yes, B yes.

### bw-gdjt: kit/test/run-all.js kills test-bead-workspace.js at its 10-minute timeout; the file takes ~14 minutes

Closed, created 2026-10-12, merged 9045414c.

| # | Original | Rewritten |
|---|---|---|
| 1 | A full node kit/test/run-all.js on an unchanged main reports every file passing, with the evidence (file durations) in the close reason. | Running the whole kit test suite on an unchanged main reports every test file as passing, including the slow bead-workspace file that used to be killed. Checked by: a full `node kit/test/run-all.js` run, with each file's duration copied into the close reason. |
| 2 | If the timeout is raised, the reason and the new bound are recorded where run-all.js sets it. | If the per-file time limit is raised, the new limit and the reason for it are written next to where the test runner sets it. Checked by: reading the comment beside the timeout setting in kit/test/run-all.js. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/yes, B yes/yes/-/yes (disagree); #2 A NO/NO/-/NO, B yes/NO/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-yzwf.5: Resolve a label conflict from Needs You

Closed, created 2026-10-12, merged 05c36cee.

| # | Original | Rewritten |
|---|---|---|
| 1 | BW_TEST_GREP='resolve label conflict' npm test: a bead with [dispatch-failed, dispatch-submitted], keeping dispatch-failed, calls only removeLabel(dispatch-submitted), and the read-back has exactly one dispatch-* label. | On a bead with two conflicting dispatch labels (failed and submitted), choosing "keep failed" in Resolve Label Conflict removes only the submitted label and leaves the bead with exactly one dispatch label. Checked by: `BW_TEST_GREP='resolve label conflict' npm test`. |
| 2 | Same suite: if the re-read shows at most one dispatch-* label, nothing is written and the message says the conflict is already resolved. | If the conflict has already gone when the user runs Resolve Label Conflict, nothing is changed and the message says it is already resolved. Checked by: the same test suite. |
| 3 | Same suite: cancelling the pick writes nothing. | If the user cancels the label choice, no label is changed. Checked by: the same test suite. |
| 4 | BW_TEST_GREP=needsYouNodes npm test: the label-conflict row's contextValue matches package.json's inline menu entry (asserted against package.json), and its hint names Resolve Label Conflict instead of 'open it and remove the wrong one'. | The Needs You "Label conflict" row shows the Resolve Label Conflict action inline, and its hint names that action instead of telling the user to "open it and remove the wrong one". Checked by: `BW_TEST_GREP=needsYouNodes npm test`, which compares the row against the menu entry declared in package.json and asserts the hint text. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/yes/-/yes (disagree); #2 A NO/NO/-/yes, B yes/yes/-/yes (disagree); #3 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #4 A NO/NO/-/yes, B NO/yes/-/yes (disagree). Title promise kept: A NO (no criterion says a user can see the Resolve Label Conflict action on the Needs You row and use it end to end in the UI; all checks are...), B yes.

### bw-tkvx: Kit suite takes ~33 min on Windows because run-all.js is serial: run files 4 at a time

Closed, created 2026-10-12, merged ddcbbb0f.

| # | Original | Rewritten |
|---|---|---|
| 1 | run-all.js runs kit test files with bounded concurrency: default 4, overridable by an env var; a value of 1 reproduces today's serial behaviour. | The kit test runner runs 4 test files at a time by default, the number can be changed with an environment variable, and setting it to 1 runs the files one after another as today. Checked by: a runner test at 4 and at 1 that shows how many files ran at once. |
| 2 | Two full runs of node kit/test/run-all.js on unchanged main on this host: 26/26 pass, wall times recorded in the close reason and in docs/testing.md next to bw-wexg's 1974.1s serial baseline. | Two full kit runs on an unchanged main on this Windows host both pass all 26 files, and their total times are written in the close reason and in the testing page next to the 1974.1 s serial baseline. Checked by: two `node kit/test/run-all.js` runs, then reading the testing page. |
| 3 | A file killed by the per-file timeout is reported as TIMEOUT with the limit, distinguishable from a test FAIL; the timeout value and its reason are stated where run-all.js sets it. | A test file stopped by the time limit is reported as TIMEOUT with the limit shown, not as a plain FAIL, and the limit and its reason are written where the runner sets it. Checked by: a runner test with a file that exceeds a short limit, and reading the comment at the setting. |
| 4 | scripts/linux/run-steps.js uses run-all.js's pool rather than its own copy; run-steps.test.js passes and npm run test:linux's kit step still passes. | The Linux test lane runs its kit tests through the same runner pool instead of its own copy, and the Linux lane's kit step still passes. Checked by: `node scripts/linux/run-steps.test.js` and the kit step of `npm run test:linux`. |
| 5 | Any failure that appears only under concurrency (including test-bead-abandon.js scenario 9) is captured with its raw output and filed as its own bead, not retried until green. | Any test failure that appears only when files run together is saved with its raw output and filed as its own bead, and is not simply re-run until it passes. Checked by: the new bead and its attached output for each such failure (including test-bead-abandon scenario 9), cited in the close reason. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/yes, B yes/yes/-/NO (disagree); #2 A yes/NO/-/yes, B yes/yes/-/yes (disagree); #3 A NO/NO/-/NO, B yes/yes/-/NO (disagree); #4 A NO/NO/-/yes, B NO/NO/-/yes; #5 A NO/NO/-/NO, B yes/yes/-/NO (disagree). Title promise kept: A yes, B NO (the title promises a faster suite (from ~33 min), but no criterion sets a time bound; #2 only records the wall times).

### bw-smgf: Dispatcher closes never strip stale dispatch-* labels either (bw-caxe follow-up)

Closed, created 2026-10-14, merged 30378826.

| # | Original | Rewritten |
|---|---|---|
| 1 | BdBackend.close() strips any stale dispatch-* label (except dispatch-cleanup-pending) once a close lands, mirroring kit/hooks/bd-close-cleanup.js; implemented with a test. | When Beadweaver closes a bead, the bead loses any leftover dispatch-* labels (except dispatch-cleanup-pending), the same as a close from a Claude session. Checked by: new backend tests in src/test/suite/backend/bdBackend.test.ts. |
| 2 | The existing backlog is backfilled, with explicit human approval for the bulk write: `scripts/dev/close-litter-pass.js --execute` has been run; the before/after counts for both the stale-label and stale-claude_session_id tallies are in the close reason. | Already-closed beads that still carry stale dispatch labels or a stale session id are cleaned up, after the user explicitly approves the bulk change, and the before and after counts of each are in the close reason. Checked by: running `node scripts/dev/close-litter-pass.js --execute` after the user's approval, with its before/after tallies. |
| 3 | `npm test` passes. | The existing test suite passes. Checked by: `npm test`, with the pass and fail counts in the close reason. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/NO (disagree); #2 A yes/NO/-/yes, B yes/yes/-/yes (disagree); #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A yes, B yes.

### bw-nqdy: Record the tool/workpiece and Gas City alignment decisions (flagged for human review)

Closed, created 2026-10-15, merged c5924eb1.

| # | Original | Rewritten |
|---|---|---|
| 1 | docs/decisions.md has the six entries (the original five, plus 'On Lite, match Gas City where it doesn't block our desired workflow', added at the user's request on 2026-10-14) in the kit format (Rule, Why, Rejected, Kind, Applies to, Revisit if), under their Kind, each marked as flagged for human review. | The decision log has six new entries (the five from the 2026-10-14 session plus "On Lite, match Gas City where it doesn't block our desired workflow"), each in the kit format (Rule, Why, Rejected, Kind, Applies to, Revisit if), filed under its Kind and marked as flagged for the user's review. Checked by: reading docs/decisions.md for the six entries, their fields and their section. (v2, corrected after the independent check) |
| 2 | The bw-ftxd, bw-rcxh.3 and bw-rzuv entries are amended in place, with superseded text marked and dated. bw-puhq and bw-gesb.3 carry a dated note that bw-dtsm is testing one canonical store. | Three older decisions (bw-ftxd, bw-rcxh.3, bw-rzuv) are amended where they stand with the replaced text marked and dated, and two more (bw-puhq, bw-gesb.3) carry a dated note that bw-dtsm is testing one canonical store. Checked by: reading those five entries in docs/decisions.md. |
| 3 | architecture.md and product.md no longer say the extension picks Gas City when a supervisor is reachable. | The architecture and product pages no longer say the extension chooses Gas City when a supervisor is reachable. Checked by: reading every match of "supervisor is reachable" in architecture.md and product.md; none states it as current behaviour. (v2, corrected after the independent check) |
| 4 | bw-hs8.6's description and acceptance criteria state the explicit rule; bw-hs8.4 and bw-hs8.5 depend on bw-dtsm. All are read back. | Bead bw-hs8.6 states the explicit backend-choice rule in its description and criteria, and beads bw-hs8.4 and bw-hs8.5 are blocked by bw-dtsm. Checked by: `bd show` on each of the three beads after the change. |
| 5 | Committed on the bead branch and submitted via bd-submit.js. | The work is committed on the bead branch and handed off as Ready to merge. Checked by: a clean `git status` on the branch and the successful output of `node .claude/kit/hooks/bd-submit.js`. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/NO, B yes/NO/-/NO; #2 A NO/NO/-/NO, B yes/NO/-/NO (disagree); #3 A yes/NO/-/NO, B yes/NO/-/NO; #4 A NO/NO/-/NO, B NO/NO/-/yes (disagree); #5 A yes/NO/-/NO, B yes/yes/-/NO (disagree). Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED on #1 (drops "under their Kind" (placement) and replaces the named field list with an unspecified "standard decision format"); #3 (the promise is "no longer say" it, but the check ("search finds nothing") is stricter and fails on a page that...); corrected to v2 above.

### bw-cwcq: Create guard ignores the store a command targets and reads quoted text as a create

Closed, created 2026-10-15, merged 29740bc4.

| # | Original | Rewritten |
|---|---|---|
| 1 | A create after a literal cd into a non-protected target (scratch rig, temp dir) is not held to this repo's id policy. | A `bd create` typed after a `cd` into a scratch rig or temp folder is not rejected for failing this repo's bead id rule. Checked by: a red-then-green case in kit/test/test-bead-id.js. |
| 2 | A create mentioned only inside quoted or heredoc text is not parsed as a create. | A command that only mentions `bd create` inside quoted or heredoc text is not treated as a create and is not rejected. Checked by: a red-then-green case in kit/test/test-bead-id.js. |
| 3 | A real id-less create in this repo is still denied. Red then green in kit/test/test-bead-id.js. | A real `bd create` with no id, run in this repo, is still rejected. Checked by: a case in kit/test/test-bead-id.js. |
| 4 | Epic bw-vzgs: Corpus slices for bw-cwcq pass and their ids are removed from the known-failing ledger (`node kit/test/test-corpus.js`), with no must-deny entry changed. | The recorded command samples for this bug now pass and are taken off the known-failing list, and no sample that must be denied has been edited. Checked by: `node kit/test/test-corpus.js` and a diff of the must-deny entries. |
| 5 | Independent pass (docs/verification.md section 3, class 3: hooks are trust base): an independent-check agent, from a fresh shell, runs `node kit/test/test-corpus.js --must-deny` against this branch and confirms every must-deny entry still denies. | A separate reviewer confirms that every command that must be denied is still denied on this branch. Checked by: an independent-check agent running `node kit/test/test-corpus.js --must-deny` from a fresh shell, with its report in the evidence. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/yes, B yes/yes/-/NO (disagree); #2 A yes/NO/-/yes, B yes/yes/-/NO (disagree); #3 A yes/NO/-/yes, B yes/yes/-/yes (disagree); #4 A NO/NO/-/yes, B NO/NO/-/yes; #5 A ?, B ?. Title promise kept: A yes, B yes.

### bw-jmqz.3: The bill per bead: wall-clock, retries, human interactions, tokens and dollars, each shown only when recorded

Closed, created 2026-10-16, merged 142bbe01.

| # | Original | Rewritten |
|---|---|---|
| 1 | `npm test -- --grep "billOf"` covers full metadata, missing dispatch_usage, missing handoff_at (no wall-clock), and zero human interactions. | A bead's bill is worked out correctly for a bead with all its data, one with no recorded tokens or dollars, one with no handoff time (so no wall-clock is shown), and one with zero human interactions. Checked by: `npm test -- --grep "billOf"` with a test for each of the four cases. |
| 2 | `npm test -- --grep "beadPanel"` renders the Bill section with only the fields present. | The bead panel's Bill section shows only the figures that were recorded for that bead (wall-clock, retries, human interactions, tokens, dollars) and nothing for the missing ones. Checked by: `npm test -- --grep "beadPanel"`. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree). Title promise kept: A NO (the title promises wall-clock, retries, human interactions, tokens and dollars each shown only when recorded; criteria only name four edge cases...), B NO (the title lists wall-clock, retries, human interactions, tokens and dollars, but no criterion says what values should appear; retries and dollars...).

### bw-jfdv: Flagship demo: record section 1 (four terminals, branch list, the slide)

Closed, created 2026-10-17, merged fade0836.

| # | Original | Rewritten |
|---|---|---|
| 1 | `node --test scripts/demo/shared/terminal-chaos.test.js` passes: a dry run of terminal-chaos.js creates four terminal sessions, one stopped at a question, and a scratch repo whose `git branch` lists six bead/... branches. | A dry run of the terminal-chaos demo sets up four terminal sessions with one stopped at a question, and a scratch repo whose `git branch` lists six bead/... branches. Checked by: `node --test scripts/demo/shared/terminal-chaos.test.js` passing. |
| 2 | `node scripts/demo/shared/terminal-chaos.js --out <dir> --record` writes recording.mp4, recording-meta.json and slide.png (issue tracker, CI, source control; "built for a team of humans; best practice priced for a large one") into <dir>. | Recording the terminal-chaos demo produces a video, its timing file and a slide image (issue tracker, CI, source control; "built for a team of humans; best practice priced for a large one") in the chosen folder. Checked by: running `node scripts/demo/shared/terminal-chaos.js --out <dir> --record` and listing recording.mp4, recording-meta.json and slide.png. |
| 3 | [review] `npm run demo:terminal-chaos -- --record` produces a take; a human judges it usable as section 1 of both films (no console window, error or personal content in frame). | [review] Is the recorded take usable as section 1 of both films? Yes if, after `npm run demo:terminal-chaos -- --record`, the user watches it and sees no console window, error or personal content in frame. No if any of those appears, or the user finds it unusable. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/yes/-/yes (disagree); #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #3 A yes/yes/-/NO, B yes/yes/yes/yes (disagree). Title promise kept: A yes, B yes.

### bw-uczr.7: Focus view: one bead with what it waits on and what it unlocks

Closed, created 2026-10-17, merged 9317d5a1.

| # | Original | Rewritten |
|---|---|---|
| 1 | BW_TEST_GREP="focusModel" npm test: demo-rel14 at 2 hops has exactly its blockers and dependents in each column, epic nodes for whole-epic waits, and "+N more" past 7 in a column. | For bead demo-rel14 at 2 hops, the focus model puts exactly its blockers in the waits columns and its dependents in the unlocks columns, gives an epic node for each whole-epic wait, and gives "+N more" once a column passes 7 beads. Checked by: `BW_TEST_GREP="focusModel" npm test`. (v2, corrected after the independent check) |
| 2 | BW_TEST_GREP="focus keys" npm test: arrow keys, Enter and Backspace. | In the Focus view the arrow keys move between neighbouring beads, Enter moves the focus to the chosen bead, and Backspace goes back along the trail. Checked by: `BW_TEST_GREP="focus keys" npm test`. |
| 3 | [review] npm run demo:dep-views -- --view focus --bead demo-rel14; a human judges whether the neighbourhood is clear. | [review] Is the Focus view of demo-rel14 clear about what the bead waits on and what it unlocks? Yes if, after `npm run demo:dep-views -- --view focus --bead demo-rel14`, the user can tell the waits and the unlocks apart at a glance. No if the neighbourhood is cluttered or the two sides are hard to tell apart. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A yes/yes/-/yes, B NO/yes/-/yes (disagree); #3 A yes/yes/yes-ish(NO)/yes, B yes/yes/NO/yes (disagree). Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED on #1 (original is a focusModel (model) promise; rewrite moves it to what the Focus view shows, while the check is the...); corrected to v2 above.

### bw-ctkn.4: Status-bar icon font: $(beadweaver-mark) on the Dispatch status item

Closed, created 2026-10-17, merged efd8b4a8.

| # | Original | Rewritten |
|---|---|---|
| 1 | `BW_TEST_GREP='status bar mark' npm test`: the status-bar item's text starts with `$(beadweaver-mark)`. | The Dispatch item in the VS Code status bar shows the Beadweaver mark icon before its text. Checked by: `BW_TEST_GREP='status bar mark' npm test`, asserting the item's text starts with `$(beadweaver-mark)`. |
| 2 | Same test: package.json contributes.icons['beadweaver-mark'] has a fontPath pointing at an existing .woff and a fontCharacter. | The extension declares the Beadweaver mark as an icon whose font file exists in the repo. Checked by: the same test, asserting package.json's `beadweaver-mark` icon has a character and a font path to an existing .woff. |
| 3 | `npx vsce package --out <scratch dir>` exits 0 and `npx vsce ls` lists resources/logo/beadweaver-mark.woff. | The extension still packages, and the icon font is included in the package. Checked by: `npx vsce package --out <scratch dir>` exiting 0 and `npx vsce ls` listing resources/logo/beadweaver-mark.woff. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #2 A NO/NO/-/yes, B NO/NO/-/yes; #3 A NO/NO/-/yes, B yes/yes/-/yes (disagree). Title promise kept: A NO (no criterion says the user sees the Beadweaver mark glyph render in the status bar; all check text and packaging.), B NO (the title promises the mark on the status item, but nothing checks that it renders as the right glyph in VS Code).

### bw-vzhd.4: Footage component: play a shot with 16:9 crop, speed-up ranges and zoom rectangles from config

Closed, created 2026-10-17, merged 73769779.

| # | Original | Rewritten |
|---|---|---|
| 1 | From video/, 'npm test -- footage' exits 0. | The footage tests in the video project pass. Checked by: `npm test -- footage` run from video/ exiting 0. |
| 2 | Tests assert: output->source time mapping is monotonic and continuous across speed-range boundaries; a 10x range over source 60s consumes 6s of output; a default crop of 3840x2100 yields a centered 3733x2100 region (16:9, rounded); crop offsets clamp inside the source; a zoom rect {x:1000,y:500,w:1280,h:720} maps to scale 3 and the right translate at its hold frames and identity outside it. | Footage plays at the right moment and framing: time never jumps or runs backwards at a speed change, 60 s of footage at 10x takes 6 s of video, the default crop of a 3840x2100 recording is a centred 3733x2100 16:9 region, crop offsets stay inside the recording, and a 1280x720 zoom at (1000,500) shows at scale 3 with the right shift while held and no zoom outside it. Checked by: unit tests in video/src/lib/footage.test.ts asserting each of these values. |
| 3 | A zoom rect with aspect other than 16:9 is rejected or letterboxed per a documented rule, asserted by a test. | A zoom rectangle that is not 16:9 is either rejected or letterboxed, following a rule written down in the code, and never shown stretched. Checked by: a unit test asserting that rule. |
| 4 | With the file missing, 'npx remotion still' of a Footage frame renders the placeholder slate (no throw); with the test video from the event-log bead present it renders the video frame. 'npm run typecheck' exits 0. | When the recording file is missing, a Footage frame shows the placeholder slate instead of failing, and when the test video is present it shows the video frame. The video project still typechecks. Checked by: `npx remotion still` on a Footage frame with and without the file, and `npm run typecheck` exiting 0. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/yes, B yes/NO/-/yes; #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A NO/NO/-/yes, B NO/yes/-/yes (disagree); #4 A NO/yes/-/yes, B yes/yes/-/yes (disagree). Title promise kept: A yes, B NO (the title promises playing a shot with crop, speed-ups and zooms from config, but the criteria test only the math; nothing checks that the...).

### bw-vwgq.1: After a push, the merge queue trusts origin, not local main: a landed bead is no longer marked Failed (absorbs bw-hxca)

Closed, created 2026-10-18, merged f6580649.

| # | Original | Rewritten |
|---|---|---|
| 1 | Integration test (src/test/integration/mergeQueue.test.ts, real git with a bare origin): landing a bead while the main checkout is dirty in a file the squash touches and behind origin ends Merged with merged_commit set to the pushed commit, and the refused local fast-forward is reported in the outcome; shown red on current main, then green. | A bead that lands while the local main checkout is behind origin and has uncommitted edits in a file the bead changes ends as Merged, not Failed, with its merged commit recorded as the pushed commit, and the refused local update is reported in the result. Checked by: the merge queue integration test using real git with a bare origin, failing on current main and passing after the fix. |
| 2 | Integration test: re-landing an already-landed branch while local main is behind origin self-heals to Merged (bw-hxca's case); and confirmAlreadyMerged finds the commit (unit test in src/test/suite/dispatch/actions.test.ts); red then green. | Retrying a bead whose work is already on origin, while local main is behind, ends as Merged instead of "adds nothing to main", and the check that looks for an already-merged commit finds it. Checked by: a merge queue integration test and a unit test in src/test/suite/dispatch/actions.test.ts, each failing before the fix and passing after. |
| 3 | Integration test (src/test/integration/verifyWorkspace.test.ts): with local main behind origin, verify's temporary checkout is rebased onto origin's tip (assert the base commit); red then green. | When local main is behind origin, verification tests the bead on top of origin's latest commit, not the stale local main. Checked by: the verifyWorkspace integration test asserting the base commit, failing before the fix and passing after. |
| 4 | npm test and npm run test:integration pass; counts stated in the handoff. | The unit and integration suites pass, with their counts given in the handoff. Checked by: `npm test` and `npm run test:integration`. |
| 5 | docs/design/conventions.md merge-queue section states that after a push origin is the reference for landing checks, self-heal and verify's base, updated in the same bead. | The conventions page's merge-queue section says that after a push, origin is the reference for landing checks, self-heal and verify's base. Checked by: reading that section in docs/design/conventions.md in this bead's diff. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A NO/yes/-/yes, B NO/yes/-/yes; #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #4 A yes/NO/-/yes, B yes/NO/-/yes; #5 A yes/NO/-/yes, B yes/NO/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-jzjz.1: Session activity tail: latest action and last-output time for live dispatched beads

Closed, created 2026-10-18, merged 2b5c4ce4.

| # | Original | Rewritten |
|---|---|---|
| 1 | npm test -- --grep "sessionActivity": from fixture transcript lines, returns the latest verb+target and last output time; a partial last line is ignored; text with no tool call sets lastOutputAt but no action. | From session transcript lines, the activity reader returns the latest action (a verb such as Editing or Running, plus its target) and the time of the last output; a half-written last line is ignored, and a text-only reply sets the time but no action. Checked by: `npm test -- --grep "sessionActivity"` using fixture transcript lines. (v2, corrected after the independent check) |
| 2 | npm test -- --grep "sessionActivity watcher": with injected fs and clock, a live bead is watched and a non-live one unwatched; a burst of updates yields at most one per 1.5s, carrying the latest. | A live dispatched bead's transcript is followed and a bead that is no longer live is not, and a burst of transcript changes produces at most one update every 1.5 seconds, carrying the newest. Checked by: `npm test -- --grep "sessionActivity watcher"` with a fake file system and clock. |
| 3 | npm test -- --grep "dispatch model": a live dispatched item carries the activity fields; a manual bead or one without a transcript has none. | A live dispatched bead's item in the dispatch model carries its latest action and last-output time, while a manual bead or one with no usable transcript carries neither. Checked by: `npm test -- --grep "dispatch model"`. (v2, corrected after the independent check) |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A NO (the title promises the latest action and last-output time shown for live beads; no criterion says a user sees them anywhere in the UI, only that...), B yes. Independent check on v1: CONTRADICTED on #1 (original is the transcript-reading function's return value from fixture lines; rewrite moves it to what "a live bead...); #3 (original promises the dispatch model item carries the fields; rewrite promises they are shown in the dispatch list,...); corrected to v2 above.

### bw-bgxc: Breaches at Claude session start

Closed, created 2026-10-18, merged 62dff4c7.

| # | Original | Rewritten |
|---|---|---|
| 1 | `npm run test:scripts` (session-alert.test.js): with breaches it prints each with its age; with none or a missing file it prints nothing; on any error it exits 0. | When a Claude session starts and breaches are active, the user sees each breach with how long it has been active; with no breaches or no breaches file, nothing is printed; and if anything goes wrong, the session still starts normally. Checked by: `npm run test:scripts` (session-alert.test.js), which covers the with-breaches, none, missing-file and error cases and expects exit code 0 on error. |
| 2 | .claude/settings.json registers the hook under SessionStart; `git diff main -- .claude/settings.json` shows only that addition (quoted in the close reason). | Claude sessions in this repo run the breach alert at start. Checked by: `git diff main -- .claude/settings.json` showing only the added SessionStart registration, quoted in the close reason. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A NO/NO/-/yes, B NO/NO/-/yes. Title promise kept: A NO (title promises breaches seen at session start, but no criterion checks the hook actually prints in a real session; only the script's unit test and...), B NO (both criteria test parts (the script's output, the registration); none shows a real Claude session start actually displaying the breaches.).

### bw-mjak: demo:verify-graph: 4 pre-existing failures (card/segment count, missing epic-list, 3-track grid)

Closed, created 2026-10-18, merged 52cb7439.

| # | Original | Rewritten |
|---|---|---|
| 1 | Root cause identified and stated in the close reason: whether the 4 failures are a sandbox/display quirk (e.g. the screen-helper's invalid BW_DEMO_SCREEN=3 warning, window placement, DPI/scale) or a real regression from a recent main commit -- determined by reproducing against a clean main worktree (same VS Code/ChromeDriver cache) and, if a commit is implicated, by bisecting it. | The reader of the close reason is told why the 4 demo:verify-graph failures happen: a quirk of the sandbox display (for example the invalid screen setting, window placement or scaling) or a real regression from a recent main commit. Checked by: the close reason stating the cause, with evidence from reproducing on a clean main worktree and, if a commit is blamed, from bisecting it. |
| 2 | `npm run demo:verify-graph` passes all tests, including the 4 named here (bw-reme.3's card/segment count, bw-msjk's `ul.epic-list`, bw-vczt.6's spotlight epic row, bw-pqcq's two-grid-column check) -- run at least twice in a row to rule out flakiness, same as the repro evidence in this bead's description. | `npm run demo:verify-graph` passes every test, including the four that failed (card and segment count, the epic list, the spotlight epic row, the two-column grid), and keeps passing when run again. Checked by: `npm run demo:verify-graph` run at least twice in a row, exit code 0 each time, output quoted. |
| 3 | If the fix is sandbox-specific (not a code bug), say so in the close reason with the concrete setting that was off (e.g. screen/display config) rather than changing test code to paper over it; if it is a real regression, the fix lands in the regressing area, not in verify-bead-graph.ts's assertions. | A sandbox-only cause is reported as such, naming the setting that was off, and the tests are not loosened to hide it; a real regression is fixed where it was introduced, not in the verify-graph assertions. Checked by: the close reason naming the setting or the regressing area, and `git diff main` showing no assertion changes in scripts/demo/verify-bead-graph.ts. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/yes, B yes/NO/-/yes; #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #3 A yes/NO/-/NO, B NO/NO/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-eazq.3: Dispatch panel: create, close, undefer, add a child to and delete issues; toggle ranking mode

Closed, created 2026-10-19, merged c27edd95.

| # | Original | Rewritten |
|---|---|---|
| 1 | A unit test per verb (createIssue, closeIssue, undeferIssue, newChildBead, deleteIssue, toggleRankingMode) asserts the panel offers it and routes it to the same command as the sidebar: BW_TEST_GREP='panelLifecycle' npm test exits 0, each seen red first. | In the Dispatch panel the user can create an issue, close, undefer, add a child to and delete an issue, and toggle ranking mode, and each does the same thing as the same action in the sidebar. Checked by: `BW_TEST_GREP='panelLifecycle' npm test` exiting 0, with one test per action that failed before the change. |
| 2 | Their "gap" entries are gone from the allow-list and the parity test passes: BW_TEST_GREP='actionCatalogue' npm test exits 0. | The six actions' "gap" entries are gone from the parity allow-list, and the parity check still passes with only the remaining listed exceptions. Checked by: `BW_TEST_GREP='actionCatalogue' npm test` exiting 0. (v2, corrected after the independent check) |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A NO/NO/-/yes, B NO/NO/-/yes. Title promise kept: A NO (title promises a user can create, close, undefer, add child, delete and toggle ranking in the panel; criteria only check offering/routing by unit...), B yes. Independent check on v1: CONTRADICTED on #2 ("the panel and sidebar offer the same actions" promises full parity, but the parity test passes against an...); corrected to v2 above.

### bw-ypkh.4: CSS token lint, then replace stray size, radius and gap literals

Closed, created 2026-10-19, merged 005cc7f1.

| # | Original | Rewritten |
|---|---|---|
| 1 | node scripts/check-css-tokens.js is shown failing on the pre-change CSS (output listing the literals), then exits 0 after the clean-up. | A check fails when webview CSS uses a literal font size, corner radius or gap outside the token definitions, and passes once the stray literals are replaced with tokens. Checked by: `node scripts/check-css-tokens.js` run before the change (fails, listing the literals) and after (exit 0), both outputs quoted. |
| 2 | Its own tests pass: npm run test:scripts exits 0 and includes check-css-tokens.test.js. | The check itself is tested and part of the standard script tests. Checked by: `npm run test:scripts` exiting 0 with check-css-tokens.test.js in the run. |
| 3 | Every allow-list entry carries a reason (asserted by check-css-tokens.test.js). | Every justified exception in the check's allow-list states a reason. Checked by: a test in check-css-tokens.test.js that fails if any allow-list entry lacks a reason. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A NO/NO/-/yes, B NO/NO/-/yes. Title promise kept: A NO (title promises stray literals replaced, but nothing checks the cleaned CSS is visually unchanged or that no literals remain beyond the lint exit 0...), B NO (nothing stops the literals being allow-listed instead of replaced (the title says "replace"), and nothing checks the UI looks the same afterwards.).

### bw-eptd.8: Merge conflicts and test failures after a rebase go to the bead's own session, then back to you

Closed, created 2026-10-19, merged 165fbbf8.

| # | Original | Rewritten |
|---|---|---|
| 1 | Integration test (npm run test:integration -- --grep "merge queue"): a pre-land rebase conflict sends one message naming the conflicting files to the bead's session, relabels dispatch-merging -> dispatch-running, records a conflict event, and leaves main untouched. | When a merge hits a rebase conflict before landing, the bead's own session is sent one message naming the conflicting files, the bead moves from Merging back to Running, a conflict event is recorded, and main is untouched. Checked by: the integration test run with `npm run test:integration -- --grep "merge queue"`. |
| 2 | Integration test: the session's fresh handoff after resolving goes through verify to dispatch-needs-merge, never straight to land. | After the session fixes the conflict, its new handoff is verified and the bead returns to Ready to merge for the user to approve again; it never lands straight from the fix. Checked by: the integration test (same run) asserting the path goes through verify to dispatch-needs-merge. |
| 3 | Integration test: a post-rebase test failure takes the same path; spending mergeFixRetries leaves dispatch-waiting with waiting_reason conflict and failure_reason naming the files or tests. | A test failure after the rebase takes the same path, and when the retry budget (mergeFixRetries) is spent the bead shows Waiting with reason conflict and a failure reason naming the files or tests. Checked by: the integration test (same run). |
| 4 | Manifest test: conflictResolution.ts and its settings are gone; D3 is in docs/decisions.md; npm run compile and npm test exit 0. | The old context-free conflict resolver and its settings are gone, the decision (D3) is recorded, and the build and tests pass. Checked by: a manifest test that the resolver and its settings are absent, `grep` finding D3 in docs/decisions.md, and `npm run compile` and `npm test` exiting 0. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A NO/yes/-/yes, B NO/yes/-/yes; #4 A NO/NO/-/yes, B NO/NO/-/yes. Title promise kept: A yes, B yes.

### bw-ftbk: Worktrees of closed beads are left behind: 12 found, ~0.8-1 GB each, some closed for a week

Closed, created 2026-10-20, merged e7f80448.

| # | Original | Rewritten |
|---|---|---|
| 1 | The close reason names the cause for each of the 9 safe leftovers (which path closed the bead without removing its worktree), with evidence. | The reader of the close reason can see why each of the 9 safe leftover worktrees was not removed, meaning which way the bead was closed without cleaning up. Checked by: the close reason naming the cause per worktree, with evidence. |
| 2 | A test reproducing that path (`npm test -- --grep "cleanup"` or the kit's own test file) shows the worktree removed and its fully merged branch deleted after the fix. | After the fix, closing a bead by that path removes its worktree and deletes its fully merged branch. Checked by: a test reproducing that path, run with `npm test -- --grep "cleanup"` or the kit's own test file. |
| 3 | A tool-config change such as .codex/config.toml no longer blocks cleanup, or is prevented: a test covers whichever fix is chosen. | A tool-config change such as .codex/config.toml no longer stops a closed bead's worktree being cleaned up, or is prevented from arising. Checked by: a test covering whichever fix is chosen. |
| 4 | With the human's OK, the 9 safe leftovers and bw-vkgh.2 are removed with `git worktree remove` (and `git worktree prune`), and `git worktree list` is quoted before and after. | With the user's OK, the 9 safe leftovers and bw-vkgh.2 are gone from the worktree list. Checked by: `git worktree remove` and `git worktree prune` run, with `git worktree list` output quoted before and after. |

Scores (q1/q2/q3/q4): #1 A yes/NO/-/NO, B yes/NO/-/yes (disagree); #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A NO/NO/-/yes, B NO/NO/-/yes; #4 A yes/yes/-/yes, B yes/yes/-/yes. Title promise kept: A yes, B NO (the title reports 12 leftovers; the criteria handle 10 and say nothing about the remaining 2.).

### bw-eepf: Bead form: unsaved edit can be silently clobbered by a background re-render

Closed, created 2026-10-20, merged 8861be07.

| # | Original | Rewritten |
|---|---|---|
| 1 | A field edit started in the bead form survives a background re-render that lands between the user's edit and the host registering editing:true (demonstrated by a test that triggers a concurrent `bd update` write while the field is mid-edit, before Save is clicked, and asserts the field still holds the local edit). | A user who starts editing a field in the bead form does not lose the edit when a background refresh lands before Save. Checked by: a test that makes a concurrent `bd update` write while a field is mid-edit and asserts the field still shows the user's text. |
| 2 | Adding or removing a dependency row marks the form as editing immediately (no field input/change required), verified the same way as criterion 1 but for a dependency-row add/remove. | A user who adds or removes a dependency row does not lose that change when a background refresh lands before Save, even though no field was typed in. Checked by: a test like the one above that adds and removes a dependency row and asserts the form is treated as being edited at once. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree). Title promise kept: A yes, B yes.

### bw-zuwr: Bead panel redraws on unrelated change events and resets resized textareas

Closed, created 2026-10-21, merged 417e7276.

| # | Original | Rewritten |
|---|---|---|
| 1 | A background change event (e.g. source.notify()) whose fresh read of the bead is identical to what the panel shows does not replace webview.html (covered by a test that fails before the fix). | When a background update arrives and the bead is unchanged, the open bead panel does not redraw. Checked by: a test that fires a background change event with an identical bead read and asserts the page is not replaced, failing before the fix. |
| 2 | A background change event where the bead did change still re-renders the panel, as today (existing behavior kept, covered by a test). | When a background update arrives and the bead did change, the panel still redraws with the new content. Checked by: a test of that case, passing before and after the change. |
| 3 | The form page persists user-resized textarea heights via vscode.setState and restores them when the page is reloaded with the same bead (covered by a test of the page script/HTML). | A textarea the user has resized keeps its height when the panel page is reloaded for the same bead. Checked by: a test of the page script that saves heights and restores them on load. |
| 4 | Unsaved-edits behavior (editing / canRender / updated banner) is unchanged; existing beadPanel tests pass. | Unsaved edits, the updated banner and the rule that a dirty form is not redrawn work as before. Checked by: the existing beadPanel tests passing (`npm test`). |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #4 A NO/NO/-/yes, B NO/NO/-/yes. Title promise kept: A yes, B yes.

### bw-sfar.1: Cursor overlay from a click log: one clicks.json format and one renderer for the Remotion promo and the ffmpeg films

Closed, created 2026-10-23, merged 74d53da5.

| # | Original | Rewritten |
|---|---|---|
| 1 | `node --test scripts/demo/shared/cursor/clicks.test.js` passes: it validates the clicks.json schema and maps an element rect plus a webview iframe offset to recording pixels. | A recorded click log in one format can be validated and its element positions turned into positions in the recorded video, including elements inside a webview. Checked by: `node --test scripts/demo/shared/cursor/clicks.test.js` passing. |
| 2 | `node --test scripts/demo/shared/cursor/overlay.test.js` passes: it covers the time-to-frame mapping and the pointer path between two clicks. | The cursor overlay places the pointer at the right frame for each time and glides it between two clicks. Checked by: `node --test scripts/demo/shared/cursor/overlay.test.js` passing. |
| 3 | [review] `node scripts/demo/shared/cursor/overlay.js --fixture <dir>` composites the overlay onto a fixture take; a human judges that the ring lands on the clicked control. | [review] Does the ring in the overlay land on the control that was clicked in the sample take? Yes if, after `node scripts/demo/shared/cursor/overlay.js --fixture <dir>` composites the overlay onto the fixture take, the ring appears on the clicked control at each click. No if the ring is off the control or missing at any click. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/NO/-/yes, B NO/NO/-/yes; #3 A NO/yes/NO/yes, B yes/yes/NO/yes (disagree). Title promise kept: A NO (title promises one click-log format and one renderer for both Remotion promo and ffmpeg films; criteria cover tests of the ffmpeg-style overlay...), B NO (the title promises one format and one renderer shared by the Remotion promo and the ffmpeg films; no criterion shows either consumer using it.).

### bw-fzuj: Narration: direct the virtual voice actor's stress, timing and volume from script.md

Closed, created 2026-10-23, merged 31bcfc4e.

| # | Original | Rewritten |
|---|---|---|
| 1 | Stress: a script.md narration line can raise or lower stress on a word or a chosen syllable, and the rendered clip differs from the unannotated one (a test over what reaches render.py, plus one real render). | A narrator can raise or lower the stress on a word or syllable from script.md, and the rendered clip sounds different from the plain one. Checked by: a test over what reaches the voice renderer, plus one real render compared with the unannotated line. |
| 2 | Timing: a script.md marker sets the speaking rate for one phrase without changing the rest of the beat; node --test scripts/demo/run-narrate.test.js covers it. | A narrator can set the speaking speed for one phrase from script.md without changing the rest of the beat. Checked by: `node --test scripts/demo/run-narrate.test.js` covering the speed marker. |
| 3 | Volume: a script.md marker makes one phrase louder or softer, and re-rendering an edited line keeps the adjustment on the same words (not a stale time range); covered by a test. | A narrator can make one phrase louder or softer from script.md, and re-rendering an edited line keeps the change on the same words rather than a fixed time range. Checked by: a test that edits a line and re-renders. |
| 4 | docs/testing.md "Demo narration" documents each control with an example. | The narration section of the testing guide explains each control with an example. Checked by: reading docs/testing.md "Demo narration", which has one example per stress, speed and volume. |
| 5 | [review] the human's chosen spots in the Dale narration, re-rendered with the new controls; a human judges whether the delivery now sounds as directed. | [review] Does the Dale narration, re-rendered at the user's chosen spots, sound as the user directed? Yes if the user listens to the re-rendered clips and confirms the stress, pacing and volume match what they asked for. No if any chosen spot still sounds as the default read. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A yes/yes/-/yes, B yes/yes/-/yes; #4 A yes/yes/-/yes, B yes/yes/-/NO (disagree); #5 A yes/yes/NO/NO, B NO/yes/NO/yes (disagree). Title promise kept: A yes, B yes.

### bw-hjrn.9: Low-fuel warning: see when the window or week will run out before it resets

Closed, created 2026-10-24, merged 66510d93.

| # | Original | Rewritten |
|---|---|---|
| 1 | The status bar state and the Needs You capacity row text for each outlook state, including both periods at once and no reading, are unit-tested (`npm test`, suites needsYouModel and dispatchPanelModel). | When the window or the week is on course to run out or is in its reserve, the status bar takes its warning state and Needs You shows one capacity row in words with times; the status bar state and row text are right for every outlook state, for both periods at once and for no reading. Checked by: unit tests in the needsYouModel and dispatchPanelModel suites (`npm test`). (v2, corrected after the independent check) |
| 2 | A meter model with a reserve carries the reserve zone for window and week (`npm test`, suite dispatchPanelModel). | The capacity meters show the reserve zone again for the window and the week. Checked by: a test that a meter with a reserve carries the zone, in the dispatchPanelModel suite (`npm test`). |
| 3 | Nothing in launch eligibility, the launcher or the wait queue changes: their existing suites pass unchanged (`npm test`). | The warning only warns: which beads can launch, the launcher and the wait queue behave as before. Checked by: their existing suites passing unchanged (`npm test`). |
| 4 | [review] `npm run demo:capacity-warning` (new) captures the warning from docs/demos/capacity-overrides/ readings into docs/demos/<this bead>/; a human judges whether it reads like a low-fuel light: early, calm, with what to do. | [review] Does the captured low-fuel warning read like a low-fuel light? Yes if, after `npm run demo:capacity-warning` captures it from the capacity-overrides readings into docs/demos/<this bead>/, it appears early, is calm and says what to do. No if it appears late, alarms, or leaves the user without a next step. |
| 5 | The low-fuel warning also shows in the sidebar's Dispatch strip, next to its capacity meters (bw-hjrn.16), with the same words as the panel, so a sidebar-only user sees it without opening the panel (`npm test`, suite dispatchStripModel). | A user who only looks at the sidebar sees the same low-fuel words in the Dispatch strip next to the capacity meters. Checked by: tests in the dispatchStripModel suite (`npm test`). |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B NO/yes/-/yes; #2 A NO/NO/-/yes, B NO/NO/-/yes; #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #4 A NO/yes/NO/NO, B yes/yes/NO/yes (disagree); #5 A NO/yes/-/yes, B yes/yes/-/yes (disagree). Title promise kept: A yes, B NO (no criterion states when the warning appears (a run-out projected before the reset) or that it says when the window or week will run out, which is...). Independent check on v1: CONTRADICTED on #1 (the sentence puts "no reading" inside the warning clause, so it reads as if the warning shows when there is no...); corrected to v2 above.

### bw-zdzd.2: Explainer film: seed its demo workspace -- Dale's epic and drafts, plus cost data so the decision screen's Bill is not zero

Closed, created 2026-10-25, merged 729b5d8a.

| # | Original | Rewritten |
|---|---|---|
| 1 | `node --test scripts/demo/explainer/seed.test.js` passes: the seeded workspace has one epic whose description opens 'Customer value:', exactly three draft-labelled children, exactly one criterion starting [review], `bd ready` empty, beadweaver.lite.maxSessions 2 and the dispatch policy acknowledged. | The explainer's demo workspace opens with Dale's epic and drafts: one epic whose description starts "Customer value:", three draft children, one [review] criterion, nothing ready, two sessions allowed and the dispatch policy acknowledged. Checked by: `node --test scripts/demo/explainer/seed.test.js` passing. |
| 2 | The same test builds the decision-screen model for the bead the film merges and asserts its Bill shows a non-zero token and dollar total. | The bead the film merges shows a Bill that is not zero, in both tokens and dollars, on the decision screen. Checked by: the same test building the decision-screen model and asserting non-zero totals. |
| 3 | `npm test` shows no new failures compared with main. | The repo's tests are no worse than main. Checked by: `npm test` showing no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/yes/-/yes (disagree); #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A yes, B yes.

### bw-xncg.1: The handoff moves the bead to Verifying in the same write

Closed, created 2026-10-25, merged 00f7e860.

| # | Original | Rewritten |
|---|---|---|
| 1 | A done handoff by scripts/dispatch/handoff.js on a dispatch-running or dispatch-waiting bead leaves exactly the label dispatch-verifying (no other dispatch-* label), read back in the same run. Checked by `npm run test:kit` (new kit/test/test-handoff.js scenarios, failing first then green). | The moment a dispatched session hands off from Running or Waiting, the bead reads Verifying and carries no other dispatch label. Checked by: new scenarios in kit/test/test-handoff.js run with `npm run test:kit`, failing first then passing, reading the label back in the same run. |
| 2 | A held bead, or one carrying dispatch-merging, dispatch-parked, dispatch-queued or dispatch-cleanup-pending, keeps its labels unchanged while the handoff keys and handoff_at are still written. Checked by `npm run test:kit`. | A held bead, or one the merge queue owns (Merging, Parked, Queued, Cleanup pending), keeps its labels at handoff while the handoff itself is still recorded. Checked by: `npm run test:kit`. |
| 3 | kit/hooks/bd-submit.js gives the same label result as handoff.js for the same bead and handoff: `BW_TEST_GREP="handoffParity" npm test`. | A manual /bead session's handoff gives the same label result as a dispatched one for the same bead. Checked by: `BW_TEST_GREP="handoffParity" npm test`. |
| 4 | The decision entry from bw-xncg is in docs/decisions.md: `grep -n "A handoff enters Verifying at once" docs/decisions.md` finds it; docs/design/conventions.md says the handoff moves the label. | The decision that a handoff enters Verifying at once is recorded, and the conventions page says the handoff moves the label. Checked by: `grep -n "A handoff enters Verifying at once" docs/decisions.md` finding it, and reading docs/design/conventions.md. |
| 5 | `npm test` and `npm run test:kit` show no new failures compared with main. | The repo's tests are no worse than main. Checked by: `npm test` and `npm run test:kit` showing no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #3 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #4 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #5 A NO/NO/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A yes, B NO (the title's "in the same write" (one atomic update) is not checked; criterion 1 only reads the label back in the same run, which two separate...).

### bw-tmyy: A dispatched session idle at its prompt (Claude status idle) is never seen as waiting on the human

Closed, created 2026-10-25, merged 6a4c934f.

| # | Original | Rewritten |
|---|---|---|
| 1 | A live dispatched session whose Claude status is idle at its prompt (turn ended, no background task pending) is recognised as waiting on the human: the bead shows as Waiting on you, or is otherwise surfaced in Needs You, with a failing test first. | A dispatched session sitting idle at its prompt, with its turn ended and no background task pending, shows as Waiting on you or in Needs You, so the user is told it needs them. Checked by: a test that failed first, with a session in idle status. |
| 2 | The went-quiet event of such a session records the wait in waits, so scripts/metrics/flow.js counts it as 'parked, waiting on human', not 'deprioritized'; covered by a test. | The time such a session sits idle is counted as parked waiting on the user, not as deprioritized, in the flow metrics. Checked by: a test that the went-quiet event records the wait and scripts/metrics/flow.js counts it that way. |
| 3 | docs/design/conventions.md 'Event log' and the affected dispatch-views page describe the new signal; npm test shows no new failures compared with main, counts stated. | The new signal is described in the docs and nothing else broke. Checked by: reading docs/design/conventions.md "Event log" and the affected dispatch-views page, and `npm test` showing no new failures compared with main, with counts stated. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A yes, B yes.

### bw-ruga: Refuse beads with no acceptance_criteria field: at bd create (guard) and at claim

Closed, created 2026-10-26, merged 05fc1c93.

| # | Original | Rewritten |
|---|---|---|
| 1 | kit/test: `bd create --type task` with no --acceptance is denied by bd-create-guard with a message naming --acceptance; with --acceptance "..." it is allowed; with an empty --acceptance "" it is denied. | Creating a task with no acceptance criteria is refused with a message naming --acceptance; with criteria it goes through, and with an empty value it is refused. Checked by: the kit test of `bd create --type task` in the three cases. |
| 2 | kit/test: `bd create --type epic` and `--type decision` with no --acceptance are allowed; a --parent child task with no --acceptance is denied. | Creating an epic or decision without criteria is allowed, and a child task made with --parent and no criteria is refused. Checked by: the kit test of those three creates. |
| 3 | kit/test: with the config key off (or absent), a task create with no --acceptance is allowed, so other repos are untouched. | In a repo where the config key is off or absent, creating a task without criteria is still allowed. Checked by: a kit test with the key off. |
| 4 | kit/test: bd-claim.js on a task whose acceptance_criteria is empty refuses; when its description has an "Acceptance criteria" heading the message tells the human to copy it with `bd update <id> --acceptance`; on a bead with the field set, claim proceeds as before; on an epic it proceeds. | Claiming a task with empty acceptance criteria is refused, with a message that, when the description has an "Acceptance criteria" heading, says to copy it with `bd update <id> --acceptance`; a bead with the field set or an epic is claimed as before. Checked by: kit tests of bd-claim.js for each case. |
| 5 | The existing kit test suite passes unmodified (command and counts in the close reason), and kit/POLICY.md describes both checks. | The kit's existing tests still pass unmodified and the policy page describes both checks. Checked by: the kit test command with counts in the close reason, and reading kit/POLICY.md. |
| 6 | Manual check, cited in the close reason: in this repo, `bd create` of a task without --acceptance is denied in a live session, and /plan-epic's create command (with --acceptance) still goes through. | In a live session in this repo, creating a task without --acceptance is denied, and /plan-epic's create command with --acceptance still works. Checked by: a manual check cited in the close reason. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #3 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #4 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #5 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #6 A yes/yes/-/yes, B yes/yes/-/yes. Title promise kept: A yes, B yes.

### bw-utte: Verify bw-gevr is fixed under live sessions: a question-back is not a go-ahead

Closed, created 2026-10-26, merged 2e5b6830.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. Test (red first) that a human reply containing '?' reaches the session prompt unchanged, or a recorded reason why it cannot. | 1. A reply the user types to a waiting live session, including one containing a question mark, reaches the session exactly as typed, or the bead records why it cannot. Checked by: a test written failing first that sends a reply with '?' and compares what the session receives, or the recorded reason. |
| 2 | 2. bw-dispatch.md states that a reply which asks something or does not choose is not a go-ahead (grep, cite path:line). | 2. The dispatch instructions an agent reads say that a reply which asks something, or does not choose, is not a go-ahead. Checked by: a grep of `bw-dispatch.md` for that rule, with the line cited in the close reason. |
| 3 | 3. No human-typed text passes through inert(); npm test exits 0. | No text the user types passes through inert() (src/dispatch/retry.ts) on its way to a session, and the test suite is green. Checked by: a search of inert() callers listed in the close reason showing none carries user-typed text, and `npm test` exiting 0. (v2, corrected after the independent check) |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/yes/-/yes (disagree); #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A NO/NO/-/yes, B NO/NO/-/yes. Title promise kept: A NO (the title is about live sessions treating a question-back as not a go-ahead; no criterion checks real behaviour in a live session, only a unit...), B yes. Independent check on v1: CONTRADICTED on #3 (narrows the promise: inert() (src/dispatch/retry.ts:49-51) strips every character outside [A-Za-z0-9 .,:;_/()=+@#-],...); corrected to v2 above.

### bw-trds.8: Spike: crossings -- arc jumps, mask gaps or no marker, beside arrowheads and junction dots

Closed, created 2026-10-27, merged 75501d7a.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. node scripts/spike/dep-routes/crossings/run.js exits 0 and prints, per variant, crossings drawn on shared segments and within the jump radius of an arrowhead shaft or junction dot. | Running the crossings spike prints, for each variant, how many crossings land on shared segments and how many fall within the jump radius of an arrowhead shaft or junction dot. Checked by: `node scripts/spike/dep-routes/crossings/run.js` exiting 0 with those per-variant counts in its output. (v2, corrected after the independent check) |
| 2 | 2. [review] node scripts/spike/dep-routes/crossings/run.js produces side-by-side pages; a human judges which reads best next to arrowheads and junction dots. | 2. [review] Do the side-by-side pages the spike produces let a reader tell which crossing style reads best beside arrowheads and junction dots? Yes if the pages show every variant on the same fixtures next to the dep-route gallery and one variant can be picked as clearest. No if a variant is missing, or the pages do not show the arrowhead and junction-dot cases. |
| 3 | 3. The spike README states the verdict and a recommendation, and no follow-up bead is filed (git grep in the README). | 3. The spike's README gives a verdict and a recommendation, and no follow-up bead is filed. Checked by: reading the README for both, and `bd list` showing no new bead created by this session. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A yes/yes/yes?/NO, B yes/yes/NO/yes (disagree); #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED on #1 ("close to an arrowhead or junction dot" loses the defined threshold ("within the jump radius of an arrowhead shaft...); corrected to v2 above.

### bw-expb: Decision screen finish: empty sections collapse to one line, the Dispatch stylesheet, no raw labels in refusals

Closed, created 2026-10-27, merged 0eb86714.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. npm test -- --grep "decision screen" asserts an empty section renders one line and a filled one renders its content, and that refusal messages contain no dispatch-* label. | On the decision screen an empty section shows as one line, a filled section shows its content, and a refusal message never shows a raw dispatch-* label. Checked by: `npm test -- --grep "decision screen"`, whose tests assert each of the three. (v2, corrected after the independent check) |
| 2 | 2. npm run demo:evidence-cards (existing) captures the screen on a bead with empty sections; [review] a human judges the first criterion is visible without scrolling at 1250 px height. | [review] Is the first criterion visible without scrolling on the decision screen for a bead with empty sections, at 1250 px window height? Yes if the capture from `npm run demo:evidence-cards` shows the first criterion on screen without scrolling. No if it sits below the fold or the capture does not show empty sections. (v2, corrected after the independent check) |
| 3 | 3. npm test shows no new failures compared with main. | 3. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B NO/yes/-/yes; #2 A NO/yes/NO/NO, B yes/yes/NO/yes (disagree); #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (the title also promises the Dispatch stylesheet (13 px headings, shared styles); no criterion checks it.), B NO (the title promises the screen moves onto the Dispatch stylesheet, and no criterion checks that (12 px vs 13 px headings, shared stylesheet).). Independent check on v1: CONTRADICTED on #1 (adds "muted" to what the tests must assert; the original criterion only requires an empty section to render as one...); #2 (adds an alternative evidence surface "(or the user in VS Code)"; the original fixes the evidence as the `npm run...); corrected to v2 above.

### bw-mxvu: Labels in the cockpit: show, filter, search and edit a bead's labels

Closed, created 2026-10-30, merged e6d3499c.

| # | Original | Rewritten |
|---|---|---|
| 1 | - A rule (in code, with tests) classifies a label as user or system; system labels cannot be added/removed from the label editor | - The label editor lets the user add or remove only user labels; labels the dispatcher owns (such as dispatch-*, pool:*, draft, hold) cannot be added or removed there. Checked by: tests of the rule that classifies a label as user or system, and of the editor refusing a system label. |
| 2 | - A bead's user labels show in the bead detail view and in Issues list rows | - A bead's user labels show in the bead's detail view and in its row in the Issues list. Checked by: tests that render both for a bead with labels. |
| 3 | - The Issues list can be filtered to beads carrying a chosen label; filter clears back to the full list | - The user can filter the Issues list to beads carrying a chosen label, and clearing the filter brings back the full list. Checked by: a test that filters by a label, then clears it, and compares the rows. |
| 4 | - A user can add an existing or new label to a bead and remove one from the UI, and the change is read back from the store | - The user can add an existing or new label to a bead, and remove one, from the cockpit, and the change is saved in the bead store. Checked by: a test that adds and removes a label through the UI and reads it back from the store. |
| 5 | - A view or quick pick lists every user label with its bead count and opens the filtered list | - The user can see every user label with how many beads carry it, and choosing one opens the Issues list filtered to it. Checked by: a test of the label list counts and of choosing an entry opening the filtered list. |
| 6 | - Spec page in docs/design/ updated to describe label display, filter and edit | - The design spec describes how labels are shown, filtered and edited. Checked by: the updated page under `docs/design/` in the diff covering all three. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/NO, B NO/NO/-/NO; #2 A yes/yes/-/NO, B yes/yes/-/NO; #3 A yes/yes/-/NO, B yes/yes/-/NO; #4 A yes/yes/-/NO, B yes/yes/-/NO; #5 A yes/yes/-/NO, B yes/yes/-/NO; #6 A NO/NO/-/NO, B yes/NO/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-rchw: kit/hooks/run.js, the resolver every installed guard runs through, is loaded by no test

Closed, created 2026-10-30, merged 6ee813a8.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. A kit test runs run.js against a temp main checkout + worktree (CLAUDE_PROJECT_DIR = the worktree) with a stub hook, and asserts: the MAIN checkout's copy runs, not the worktree's; the stub's stdin arrives; its stdout deny JSON and exit code 2 come back unchanged; exit 0 passes through. | 1. When an installed guard runs from a worktree, the main checkout's copy of the guard is the one that runs, it receives what Claude sends it, and its deny message and exit code 2 (or exit 0) come back unchanged. Checked by: a kit test that runs the resolver against a temporary main checkout and worktree, each holding its own stub guard. |
| 2 | 2. The three fail-open exits are each asserted (exit code + stderr note). | 2. When the resolver is given a name that is not a hook, runs outside a git repo, or cannot find the hook file in the main checkout, it exits with its documented code and prints a note saying why. Checked by: one kit test for each of the three cases, asserting the exit code and the stderr note. |
| 3 | 3. A test asserts every hook name referenced by kit/settings.fragment.json has a kit/hooks/<name>.js, so a rename fails the kit suite instead of silently disabling the guard. | 3. Renaming or removing a guard that the kit's settings still call fails the kit tests instead of silently turning the guard off. Checked by: a kit test that every hook name in `kit/settings.fragment.json` has a matching hook file. |
| 4 | 4. Each test seen red against a broken run.js (e.g. exit always 0) before green. | 4. Each new test is shown to fail when the resolver is broken, for example when it always exits 0. Checked by: the close reason naming each deliberate break of `kit/hooks/run.js` and the tests that went red, with the file restored afterwards. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/NO/-/yes, B NO/NO/-/yes; #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #4 A NO/NO/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A yes, B yes.

### bw-tzap.3: Graph and Dependencies views: connection lines and group borders at 3:1 contrast

Closed, created 2026-10-30, merged a383c0b2.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. npm run demo:dispatch-contrast exits 0 and prints, for Light Modern and Dark Modern, the contrast ratio of a resting edge and of a group border against the canvas background in the Graph view and in the Dependencies view (beads and epics levels); every ratio is at least 3:1 (WCAG 1.4.11), and the script exits non-zero if any is not. | 1. In the Graph and Dependencies views, in Light Modern and Dark Modern, the connection lines and group borders contrast with the background at least 3 to 1, and the check fails if any does not. Checked by: `npm run demo:dispatch-contrast` exiting 0 and printing each ratio for both views (beads and epics levels) and both themes, and exiting non-zero when a ratio is below 3. |
| 2 | 2. The handoff records the same script's numbers on main (before) beside the after numbers. | 2. The handoff shows the contrast numbers before the change next to the numbers after it. Checked by: the handoff text holding the same script's output run on main and on the branch. |
| 3 | 3. npm test shows no new failures compared with main. | 3. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |
| 4 | 4. [review] npm run demo:dispatch-contrast writes before/after screenshots under docs/demos/bw-tzap/contrast/; a human judges that the connections are easy to trace in both themes. | [review] In the before and after screenshots, are the connections easy to trace in both themes? Yes if, in Light Modern and Dark Modern, the lines can be followed from bead to bead. No if lines are still faint or hard to follow. The screenshots are written to `docs/demos/bw-tzap/contrast/` by `npm run demo:dispatch-contrast`. (v2, corrected after the independent check) |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A yes/yes/-/NO, B yes/NO/-/yes (disagree); #3 A yes/NO/-/yes, B yes/NO/-/yes; #4 A yes/yes/NO/yes, B yes/yes/NO/yes. Title promise kept: A yes, B NO (the title says "connection lines" and the description names arrowheads and junction dots, but #1 measures only resting edges and group borders;...). Independent check on v1: CONTRADICTED on #4 (adds a review condition (lit, on-path and critical edges still stand out from resting ones) that the original...); corrected to v2 above.

### bw-mysd.1: Decision screen: a refresh never wipes what you typed or where you are

Closed, created 2026-10-30, merged 4dea6d90.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. A change event whose read draws the same page leaves webview.html unassigned: npm test -- --grep "decision screen keeps your place" | 1. When the bead store refreshes and the decision screen would look the same, the screen is not redrawn. Checked by: `npm test -- --grep "decision screen keeps your place"`, a test that sends a change with identical content and sees the page left alone. |
| 2 | 2. A change event while the page has reported touched input posts the banner and does not replace the page: same grep | 2. When the store changes while the user has typed something on the decision screen, the screen keeps what they typed and shows a "changed - Reload" banner instead of replacing the page. Checked by: the same grep, with a test that reports touched input and then sends a change. |
| 3 | 3. After a refused Merge, the re-render carries back the typed note, reason, rating and checkboxes: same grep | 3. After a Merge is refused, the redrawn screen still shows the note, reason, rating and checkboxes the user had entered. Checked by: the same grep, with a test that refuses a merge and reads the re-rendered state. |
| 4 | 4. A change event makes no backend show call beyond the snapshot read (the test counts calls): same grep | 4. A store refresh does not make the decision screen run a fresh bead lookup of its own beyond reading the shared snapshot. Checked by: the same grep, with a test that counts backend show calls after a change. |
| 5 | 5. npm test shows no new failures compared with main | 5. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #3 A yes/yes/-/yes, B yes/yes/-/yes; #4 A NO/NO/-/yes, B NO/NO/-/yes; #5 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (the title also promises that where you are (scroll, open Technical detail) survives; scroll and the open section are not in any criterion.), B NO (the title promises "where you are" too, and no criterion checks scroll position or an open Technical detail section survive a refresh with changed...).

### bw-dfsv.3: In Stealth the extension writes nothing into the repo: bw-dispatch via the plugin, settings in ~/.beadweaver, no Install Commands

Closed, created 2026-10-31, merged 4b98db21.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. npm test -- --grep "stealth no writes": in a temp Stealth repo, activation, Select Repository, a rank-mode change, enabling snapshot reads and a dispatch launch leave git status --porcelain empty and create no .vscode/ or .claude/ in the repo. | 1. In a Stealth repo, opening the extension, selecting a repository, changing the rank mode, turning on snapshot reads and launching a dispatch write nothing into the repo: no changed files and no new .vscode or .claude folder. Checked by: `npm test -- --grep "stealth no writes"` on a temporary Stealth repo, asserting an unchanged working tree. |
| 2 | 2. npm test -- --grep "bw-dispatch via plugin": a Stealth launch's arguments reference the plugin-delivered command, and Install Commands is not offered. | 2. In Stealth, a dispatched session starts bw-dispatch from the bundled plugin and the user is not offered Install Commands. Checked by: `npm test -- --grep "bw-dispatch via plugin"`, asserting the launch names the plugin command and the offer is absent. |
| 3 | 3. npm test -- --grep "shared mode unchanged": in a Shared repo the repository path still saves to workspace settings and Install Commands is still offered. | 3. In a Shared repo nothing changes: the repository path still saves to workspace settings and Install Commands is still offered. Checked by: `npm test -- --grep "shared mode unchanged"`. |
| 4 | 4. npm test shows no new failures compared with main. | 4. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #3 A yes/yes/-/yes, B yes/yes/-/yes; #4 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (the title says settings go in ~/.beadweaver; no criterion checks that the path and rank mode are actually stored there.), B NO (the title promises settings live in ~/.beadweaver, and no criterion checks the repository path and rank mode are actually stored and read back...).

### bw-xysq: Write the inefficiency review of 2026-10-28 to 10-31: 26 findings by category, each with evidence, cost and bead coverage

Closed, created 2026-10-31, merged 641184c3.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. docs/metrics/inefficiency-review-2026-10-31.md exists and covers all 26 numbered findings in the description, grouped into the four categories (task execution, engineering system, Beadweaver workflow, other). Each finding states what happened with a checkable citation (bead id, event count, file:line, or a figure from ~/.beadweaver/metrics/review-2026-10-31/), what it cost, which existing or recently merged bead covers it and that bead's status, and what remains if none does. | 1. A reader can open the written review and find all 26 findings, grouped into four categories (task execution, engineering system, Beadweaver workflow, other), each saying what happened with a citation, what it cost, which bead covers it and that bead's status, and what remains if none does. Checked by: counting 26 findings in `docs/metrics/inefficiency-review-2026-10-31.md` and checking each has those five parts. |
| 2 | 2. The page opens with method and limits (sources; transcript-based costs; idle time counted in wall clock; two nights in the window) and closes with a prioritised list of at most eight items and a corrections section that records the stale disk breach. | 2. The review opens with its method and limits (sources, transcript-based costs, idle time counted as wall clock, two nights in the window), and ends with a prioritised list of at most eight items and a corrections section that records the stale disk breach. Checked by: reading the first and last sections of the page for each of these. |
| 3 | 3. No transcript text is quoted. Human attention is reported as counts and bead ids only. | 3. The review quotes no session transcript, and reports the user's attention only as counts and bead ids. Checked by: reading the page, plus a search for quoted passages from the human turn files. |
| 4 | 4. Every figure stated is reproducible from the files or scripts under ~/.beadweaver/metrics/review-2026-10-31/ or from the bead store, and the page says which. | 4. Every figure in the review can be reproduced, and the page says from which files, script or bead-store query. Checked by: re-deriving a sample of figures from `~/.beadweaver/metrics/review-2026-10-31/` or the bead store and matching them to the page. |
| 5 | 5. The Why section of docs/design/resources.md links to the page as the source of its evidence. | 5. The Why section of the resources design page links to the review as the source of its evidence. Checked by: the link in `docs/design/resources.md` resolving to the new page. |
| 6 | 6. The prose meets the standard of docs/design/resources.md after its 2026-10-31 rewrite: terms defined before use, full sentences, each finding explained for a reader who did not watch the sessions. Length 4,000 to 6,000 words. | 6. [review] Can a reader who did not watch the sessions follow each finding? Yes if terms are defined before use, findings are in full sentences, the writing matches the standard of the resources page, and the page is 4,000 to 6,000 words. No if a term is used undefined, a finding needs outside context, or the length is outside the range. Checked by: a reviewer reading the page and a word count. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B NO/yes/-/NO (disagree); #2 A yes/yes/-/NO, B yes/yes/-/NO; #3 A yes/yes/-/NO, B yes/yes/-/NO; #4 A yes/yes/-/NO, B yes/NO/-/NO (disagree); #5 A yes/yes/-/NO, B yes/yes/-/NO; #6 A yes/yes/-/NO, B NO/yes/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-unfy.3: Wire the batch merge queue behind mergeBatchSize (1 = off)

Closed, created 2026-11-01, merged 5646a313.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. mergeQueue.test.ts: mergeBatchSize 3 with three dispatch-merging beads runs the gate commands once and lands all three, each with its own merged_commit. | 1. With the batch size set to 3 and three beads waiting to merge, the merge queue runs the checks once and lands all three beads, each recording its own merged commit. Checked by: the merge queue test with batch size 3 and three beads. |
| 2 | 2. With mergeBatchSize 1, the existing one-at-a-time mergeQueue tests pass unchanged. | 2. With the batch size at 1, the default, the queue merges one bead at a time as before. Checked by: the existing one-at-a-time merge queue tests passing unchanged. |
| 3 | 3. mergeBatch.test.ts (driven through the queue): a batch containing one failing bead lands the others and leaves that one dispatch-waiting. | 3. When one bead in a batch fails its checks, the other beads in the batch still land and the failing bead goes back to waiting. Checked by: the batch test driven through the queue with one failing bead. |
| 4 | 4. Unit test: after a batch lands, main's tip tree equals the chain tip tree the batch tested (bw-fpmn's landed-tree guarantee extended to batches); a mismatch parks the batch's beads instead of closing them. | 4. After a batch lands, what is on main is exactly what the batch was tested as, and if it differs the batch's beads are parked instead of closed. Checked by: a unit test comparing main's tip tree with the tested chain's tip tree, and a mismatch case that leaves the beads open. |
| 5 | 5. npm test shows no new failures compared with main. | 5. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #2 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #3 A NO/yes/-/yes, B NO/NO/-/yes (disagree); #4 A NO/NO/-/yes, B NO/NO/-/yes; #5 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (no criterion says the setting is read from project settings or that "rerun skipped" wording was decided; the default-off path is covered only via...), B NO (the title promises wiring behind a project setting; no criterion checks that setting mergeBatchSize in project settings switches the live queue...).

### bw-kkqa.3: /plan-epic asks for the epic's value, flywheel and size and writes them

Closed, created 2026-11-02, merged 2ce822cb.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. kit/commands/plan-epic.md asks for value, flywheel and size and names the bd command that writes each key: grep -n the key names in it. | The /plan-epic instructions ask for the epic's value, flywheel and size and name the bd command that writes each key on the epic. Checked by: `grep -n` for the three key names in `kit/commands/plan-epic.md`, showing the question and the bd command for each. (v2, corrected after the independent check) |
| 2 | 2. The installed copy matches the source: diff kit/commands/plan-epic.md .claude/commands/plan-epic.md prints nothing. | 2. The /plan-epic command the user actually runs is the same as the kit's source. Checked by: `diff kit/commands/plan-epic.md .claude/commands/plan-epic.md` printing nothing. |
| 3 | 3. Kit tests show no new failures compared with main (the kit's own test command per docs/testing.md). | 3. The change breaks no existing kit behaviour. Checked by: the kit's own test command from `docs/testing.md` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (the title says it writes them on the epic; no criterion checks a created epic carries the metadata, nor the Step 7 plan display.), B NO (the title promises the values are written on the epic; no criterion checks a run of /plan-epic actually writes them as metadata, shows them in the...). Independent check on v1: CONTRADICTED on #1 (moves the surface: the original promises that kit/commands/plan-epic.md asks and names the bd command per key...); corrected to v2 above.

### bw-zxzt: A parked merged-unverified bead is Needs you in the graph and ledger but Working in Active Beads

Closed, created 2026-11-04, merged 85113497.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. A parked bead carrying merged_unverified is in the Active Beads Needs you rows and not in Working, and the status bar need-you count includes it. | 1. A parked bead whose work merged without being verified shows under Needs you in Active Beads, not under Working, and is counted in the status bar's need-you number. Checked by: a test that builds such a bead and reads the Active Beads rows and the status-bar count. |
| 2 | 2. The known-false pin for this case in viewModelInvariants.test.ts is replaced by the passing invariant 'a merged-unverified bead is in the Needs-you group and the Needs-you rows'. | 2. The graph, the ledger and Active Beads agree: a merged-unverified bead is in the Needs-you group and in the Needs-you rows. Checked by: the known-false pin in `viewModelInvariants.test.ts` replaced by that invariant, passing. |
| 3 | 3. npm test shows no new failures compared with main. | 3. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B yes/yes/-/NO; #2 A NO/NO/-/yes, B NO/NO/-/yes; #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A yes, B yes.

### bw-pjwd.9: Demo: click Merge... or Sling and see how long until you could act, and which view kept you waiting

Closed, created 2026-11-04, merged 91c1d46f.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. [review] npm run demo:latency produces screenshots, a recording and a README walkthrough in docs/demos/bw-pjwd/; a human judges whether it shows the epic's customer problem solved: after clicking Merge... or Sling, the developer can see how long it was until they could act (perceived and actual) and which view kept them waiting. | 1. [review] Does the demo show that, after clicking Merge... or Sling, the developer can see how long it was until they could act and which view kept them waiting? Yes if the screenshots, recording and README walkthrough in `docs/demos/bw-pjwd/` (produced by `npm run demo:latency`) show both the wait, perceived and actual, and the slow view named. No if any of the three is missing, or the wait or the slow view cannot be seen. |
| 2 | 2. The README includes the demo run's latency summary (npm run metrics) and the breach, with the slowed view named as the slowest. | 2. The demo's README shows the latency summary from the demo run and the status-bar breach, with the deliberately slowed view named as the slowest. Checked by: reading the README against the output of `npm run metrics` from the demo run. |
| 3 | 3. npm test shows no new failures compared with main. | 3. The change breaks no existing behaviour. Checked by: `npm test` showing no failure that main does not already have. |

Scores (q1/q2/q3/q4): #1 A yes/yes/yes?/NO, B yes/yes/NO/yes (disagree); #2 A NO/yes/-/NO, B yes/yes/-/NO (disagree); #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A yes, B yes.

### bw-aqmr: Shared repos still launch the repo's committed /bw-dispatch; launch the plugin's copy and stop installing it into the repo

Closed, created 2026-11-08, merged 10bf75b2.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. Failing-first test: in a Shared repo dispatchCommandName returns 'beadweaver-kit:bw-dispatch' (the plugin manifest name + bw-dispatch); a launch's command line names it. | 1. In a Shared repo, a dispatched session starts the plugin's bw-dispatch command (beadweaver-kit:bw-dispatch), not the repo's own copy. Checked by: a test written failing first that checks the command name and that the launch's command line contains it. |
| 2 | 2. Failing-first test: a Shared dispatched session launched in a worktree with NO .claude/commands/bw-dispatch.md gets a command that resolves (the command exists in the built plugin under that name), and the launch is not refused as missing-command. | 2. A dispatched session in a Shared worktree that has no committed bw-dispatch command still starts, and the launch is not refused for a missing command. Checked by: a test written failing first that launches in such a worktree and finds the command in the built plugin under that name. |
| 3 | 3. Install Commands in Shared no longer writes .claude/commands/bw-dispatch.md (test). | 3. In a Shared repo, Install Commands no longer adds bw-dispatch to the repo's commands. Checked by: a test that runs Install Commands in Shared and finds no `.claude/commands/bw-dispatch.md`. |
| 4 | 4. Decision log amended with the 2026-11-07 decision and its reason (a stale bead branch lost the command); design docs updated. | 4. The decision log records the 2026-11-07 decision to drop the committed copy and why (a stale bead branch lost the command), and the design docs match. Checked by: the amended decision entry and updated design pages in the diff. |
| 5 | 5. [after-merge] Demo: dispatch a bead in a Shared test repo with no committed bw-dispatch.md and show it run to handoff. | 5. [after-merge] After merge, a bead dispatched in a Shared test repo with no committed bw-dispatch.md runs to handoff. Checked by: a demo of that run, recorded in the bead. |
| 6 | 6. npm test green. | 6. The test suite is green. Checked by: `npm test` exiting 0. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/NO/-/yes, B yes/yes/-/yes (disagree); #3 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #4 A yes/NO/-/NO, B yes/NO/-/NO; #5 A yes/yes/yes?/NO, B yes/yes/-/NO (disagree); #6 A yes/NO/-/NO, B yes/NO/-/yes (disagree). Title promise kept: A yes, B yes.

### bw-cnsw: Kit tier red in every shadow run: test-run-resolver.js, test-shell.js, test-store-guard.js fail on a clean checkout

Closed, created 2026-11-09, merged 5d20e6bb.

| # | Original | Rewritten |
|---|---|---|
| 1 | 1. npm run test:kit run in a clean checkout of current main (as runInCleanCheckout does, BW_NO_CACHE=1) passes test-run-resolver.js, test-shell.js and test-store-guard.js, or each remaining failure has its own open bead naming its cause. | 1. The kit test tier no longer fails in a clean checkout of main: the three tests that failed (run-resolver, shell, store-guard) now pass, or each one still failing has its own open bead naming the cause. Checked by: `npm run test:kit` with BW_NO_CACHE=1 in a clean checkout of current main, the way the shadow run does it, or the bead ids for the remaining failures. |
| 2 | 2. [after-merge] The next kit-tier shadow run after merge records those three as passing in test-results/runs.jsonl. | 2. [after-merge] After merge, are the three tests green in the kit-tier shadow run? Yes if the next shadow run recorded in `test-results/runs.jsonl` shows the run-resolver, shell and store-guard tests passing. No if any of the three is still failing or missing from that run. |
| 3 | 3. AC-fix-properly: the test is not quarantined, skipped or loosened to pass; a correction to a wrong test keeps it at least as strict as the rule it checks. | 3. The three tests were fixed, not hidden: none is skipped, quarantined or loosened, and a corrected test checks at least as much as before. Checked by: the diff showing no skip or relaxed assertion, and the close reason explaining why each corrected test is as strict as the rule it checks. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/yes/-/yes, B yes/NO/-/yes (disagree); #3 A yes/NO/-/NO, B yes/NO/-/NO. Title promise kept: A yes, B yes.

### bw-uhtd.5: Review plan..., Approve plan and Send back... on a plan

Open, created 2026-10-07.

| # | Original | Rewritten |
|---|---|---|
| 1 | On bw-demo Approve plan on a planned epic yields its children with conforming ids, criteria and edges that pass bd-create-guard and read back (real-bd test); the bead or epic ends with no planning label; Send back... returns it to planning with the note appended. | Approving a plan on a planned bead or epic in the demo workspace gives the user the child beads with proper ids, criteria and dependencies, the bead or epic no longer carries the planning label, and Send back... returns it to planning with the user's note added. Checked by: a real-bd test on bw-demo that approves a plan, reads the children, criteria and edges back (passing bd-create-guard), checks the planning label is gone, and sends one back with a note. (v2, corrected after the independent check) |
| 2 | Approve plan is offered only from a surface (the review document, or Peek) that shows, for each proposed child, its description, its acceptance criteria and its dependencies (blocks / blocked-by), with the epic's Customer value once at the top; no bare context-menu or command-palette Approve plan. Verified by a renderer test. (From bw-gurx.) | The user can approve a plan only from a screen (the review document or Peek) that shows each proposed child's description, acceptance criteria and dependencies, with the epic's Customer value once at the top; there is no Approve plan in a bare context menu or the command palette. Checked by: a renderer test of both screens, and a check that no menu or palette entry offers Approve plan. |
| 3 | [review] criteria are visibly marked wherever a plan is approved. Verified by a renderer test. (From bw-gurx.) | [review] On every screen where a plan is approved (the review document and Peek), the user can see which acceptance criteria are proposed by their visible mark. Checked by: a renderer test of both screens asserting the proposed criteria carry the mark. (v2, corrected after the independent check) |
| 4 | All bead content rendered on the review surface is escaped (CSP / no script without nonce holds). Verified by a test with markup in description and criteria. (From bw-gurx.) | Bead text containing markup shows as plain text on the review screen and never runs as a script. Checked by: a test that puts markup in a description and in criteria and asserts the rendered page escapes it and carries no script without the nonce. |
| 5 | [review] The human approves a real plan from the review surface in bw-demo and judges it readable enough to decide on. (From bw-gurx.) | [review] Does the user find the review screen readable enough to decide on a real plan? Yes if the user approves a real plan from that screen in bw-demo and says it gave enough to decide. No if the user needs another screen or the terminal to decide. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A yes/yes/-/yes, B yes/yes/NO/yes (disagree); #4 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #5 A yes/yes/-/NO, B yes/yes/NO/NO (disagree). Title promise kept: A NO (Approve and Send back are covered, but nothing checks that Review plan... opens the document or that Peek shows the same content. Decisions,...), B yes. Independent check on v1: CONTRADICTED on #1 (original says "the bead or epic ends with no planning label"; rewrite narrows it to the epic only, dropping the...); #3 (original is verified by a renderer test; rewrite turns it into a human-judged question and drops the renderer test); corrected to v2 above.

### bw-cgns.1: Extra credit: actively help the user resolve detected policy conflicts, not just warn

Open, created 2026-10-13.

| # | Original | Rewritten |
|---|---|---|
| 1 | At least one concrete resolution affordance implemented for a conflict category identified in bw-cgns (e.g. a suggested diff/patch, or a guided setup step), exercised against a real or realistic conflicting global policy. | When Beadweaver finds a conflict with the user's own global Claude or git policy, the user is offered at least one concrete way to resolve it, such as a suggested edit to review or a guided setup step, for at least one conflict category from bw-cgns. Checked by: a run against a real or realistic conflicting global policy showing the offered resolution, in the close reason. |
| 2 | Decision doc or design doc updated describing the resolution UX chosen and why. | The design or decision docs explain which resolution experience was chosen and why. Checked by: the updated section of the decision log or the design page, read against what was built. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B yes/yes/-/NO; #2 A yes/NO/-/NO, B yes/NO/-/NO. Title promise kept: A NO (The title says to actively help resolve conflicts. The criteria allow one narrow affordance and a doc, with no walkthrough, no recommended...), B NO (one affordance for one conflict category, with no required outcome (the conflict is actually reconciled), only partly keeps "actively help the...).

### bw-nzzt.5: Demo: one pane shows what is in flight, what waits on you and what starts next

Open, created 2026-10-18.

| # | Original | Rewritten |
|---|---|---|
| 1 | [review] npm run demo:capture-active-beads produces screenshots and a captioned README under docs/demos/<this bead id>/ showing Active Beads with a bead in each lifecycle node, a Blocked row naming its active blocker, Needs you with Answer and Check on it sub-groups, session pills, and All Issues with a No epic node and a status filter showing closed beads; a human judges that it solves the epic's Customer value problem (four overlapping panes split a bead's journey; standalone beads were invisible in Epics). | [review] Does the demo show that one pane answers what is in flight, what waits on the user and what starts next, and that standalone and closed beads can be found? Yes if the screenshots and captioned README under docs/demos/<this bead id>/ (from `npm run demo:capture-active-beads`) show Active Beads with a bead in each lifecycle node, a Blocked row naming its active blocker, Needs you with Answer and Check on it sub-groups, session pills, and All Issues with a No epic node and a status filter showing closed beads, and the user judges the epic's problem solved (four overlapping panes split a bead's journey; standalone beads were invisible in Epics). No if any is missing. (v2, corrected after the independent check) |
| 2 | npm run demo:capture-active-beads exits 0 in an isolated workspace per docs/testing.md (never bw-demo). | The demo runs to the end on its own, in a scratch workspace and never in the manual test workspace. Checked by: `npm run demo:capture-active-beads` exits 0 in an isolated workspace set up per docs/testing.md. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B yes/yes/NO/yes (disagree); #2 A yes/yes/-/yes, B yes/NO/-/yes (disagree). Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED on #1 (original requires the Blocked row to name its *active* blocker; rewrite says "its blocker", which a closed blocker...); corrected to v2 above.

### bw-jegk.1: Provider seam: extract an AgentProvider interface from the Claude-hardwired launcher

Open, created 2026-10-24.

| # | Original | Rewritten |
|---|---|---|
| 1 | launch, resume, connect, headless-run, session-discovery, executable-lookup and permission-flags sit behind one AgentProvider interface, with ClaudeCodeProvider the only implementation (grep shows no Claude command line left in launcher.ts, conflictResolution.ts, claudeSessions.ts or claudeExecutable.ts outside it). | Launching, resuming, connecting to, headless-running and discovering agent sessions, finding the agent executable and choosing its permission flags all go through one AgentProvider interface, with Claude Code its only provider. Checked by: a grep showing no Claude command line left in launcher.ts, conflictResolution.ts, claudeSessions.ts or claudeExecutable.ts outside ClaudeCodeProvider. (v2, corrected after the independent check) |
| 2 | No behaviour change: the existing launcher, conflictResolution, claudeSessions and claudeExecutable tests pass unmodified (npm test, counts in the close reason). | Nothing the user sees or does changes. Checked by: `npm test` with the existing launcher, conflict resolution, session and executable tests unmodified and passing, counts in the close reason. |
| 3 | A per-bead or per-repo provider setting exists, defaults to Claude Code, and a test asserts the chosen provider is the one launched. | The user can choose which agent provider a bead or repo uses; it defaults to Claude Code, and the chosen one is the one launched. Checked by: a test that sets the provider and asserts that provider is launched, and that an unset setting launches Claude Code. |
| 4 | The enforcement contract a provider must meet (claim, worktree confinement, no push of main, handoff) is documented under docs/design/, including how a provider without a hook system meets it. | The design docs say what any provider must enforce (claiming the bead, staying in its worktree, never pushing main, handing off) and how a provider without hooks meets it. Checked by: the new section under docs/design/, read against those four rules. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A yes/yes/-/yes, B yes/yes/-/yes; #4 A yes/NO/-/NO, B yes/NO/-/NO. Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED on #1 (original puts seven concerns behind the interface (launch, resume, connect, headless-run, session-discovery,...); corrected to v2 above.

### bw-hjrn.12: Use it or lose it: near a window reset with room to spare, suggest quick ready beads

Open, created 2026-10-24.

| # | Original | Rewritten |
|---|---|---|
| 1 | Pure selection: only ready beads, only ones that fit the time left, quickest first, at most three, none when the window is not going unused (`npm test`, suite capacitySuggest). | When the window is going unused, the suggestions are only ready beads that fit the time left, quickest first, at most three, and there are none when the window is not going unused. Checked by: `npm test`, suite capacitySuggest. |
| 2 | The going-unused status bar text and tooltip name the suggestions (`npm test`, suite needsYouModel). | The user sees the suggested beads named in the going-unused status bar text and its tooltip. Checked by: `npm test`, suite needsYouModel. |
| 3 | Nothing is slung without the user choosing a suggestion (`npm test`, suite capacitySuggest). | Beadweaver starts no bead on its own; a bead starts only after the user chooses a suggestion. Checked by: `npm test`, suite capacitySuggest. |
| 4 | `npm run compile` exits 0. | The extension still builds. Checked by: `npm run compile` exits 0. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/NO/-/yes (disagree); #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A yes/yes/-/yes, B yes/yes/-/yes; #4 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (The title promises suggestions near a reset, but nothing asks for a Sling action on each suggestion or for the bead's own estimate to be...), B yes.

### bw-juzc: Merge gate denies bd close forever once a bead's branch and worktree are deleted (stale git_branch metadata)

Open, created 2026-10-24.

| # | Original | Rewritten |
|---|---|---|
| 1 | A test: bead with git_branch set, branch ref deleted, worktree absent -> bd close is allowed by merge-gate (fails before the fix). | A bead whose branch and worktree were deliberately deleted can be closed. Checked by: a test with git_branch set, the branch ref deleted and the worktree absent, where merge-gate allows bd close; it fails before the fix. |
| 2 | A bead whose branch ref still exists with commits beyond main is still denied (existing test stays green). | A bead whose branch still exists with commits beyond main still cannot be closed by hand. Checked by: the existing merge-gate test for that case stays green. |
| 3 | bw-vzhd.15-style case documented in the gate's comment. | The gate's code comment explains the deleted-branch case, using bw-vzhd.15 as the example. Checked by: the comment in scripts/dispatch/merge-gate.js. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B yes/yes/-/yes (disagree); #2 A yes/yes/-/NO, B yes/yes/-/yes (disagree); #3 A NO/NO/-/NO, B NO/NO/-/NO. Title promise kept: A yes, B yes.

### bw-ctqj.2: Decisions for the conversation host, and the bw-fmrd policy amendment

Open, created 2026-10-26.

| # | Original | Rewritten |
|---|---|---|
| 1 | grep -n "bw-ctqj" docs/decisions.md shows three entries, each with Rule, Why, Rejected, Kind, Applies to and Revisit if. | The decision log has three new entries for the conversation host (one host at a time; never type long messages; the SDK for a product that does none of the four prohibited acts), each with Rule, Why, Rejected, Kind, Applies to and Revisit if. Checked by: `grep -n "bw-ctqj" docs/decisions.md` shows the three entries with all six parts. |
| 2 | grep -n "bw-fmrd" docs/decisions.md shows the heading marked amended with the date and bw-ctqj.2, and the entry's Why quotes code.claude.com/docs/en/legal-and-compliance as fetched. | The old bw-fmrd decision is marked amended with the date and bw-ctqj.2, and its Why quotes the current legal page as fetched. Checked by: `grep -n "bw-fmrd" docs/decisions.md` shows the amended heading, and the entry quotes code.claude.com/docs/en/legal-and-compliance. |
| 3 | [review] George reads the three entries and the amendment and judges they say what he decided on 2026-10-26, without added claims. | [review] Do the three entries and the amendment say what George decided on 2026-10-26? Yes if George reads them and finds nothing added or missing. No if any entry states a claim he did not decide or leaves one out. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #2 A NO/NO/-/yes, B yes/NO/-/yes (disagree); #3 A yes/yes/-/NO, B yes/yes/NO/NO (disagree). Title promise kept: A NO (The title also covers updating conventions.md "Resume and connect" with the host model, and the description asks to mark the February Why as...), B yes.

### bw-aftb.7: "Is everything OK?" line in the sidebar Dispatch strip, from today's detectors

Open, created 2026-10-27.

| # | Original | Rewritten |
|---|---|---|
| 1 | Fixtures for all-OK, a waiting bead, an over-spend bead and a stalled bead give the expected level and reason; npm test -- --grep "healthOf" passes. | The health line reads ok when all is well, and gives the right level and one-line reason for a bead waiting on the user, an over-spend bead and a stalled bead. Checked by: `npm test -- --grep "healthOf"` over fixtures for those four cases. |
| 2 | The strip text starts with the health phrase; npm test -- --grep "dispatch strip" passes. | The user sees the health phrase at the start of the sidebar Dispatch strip. Checked by: `npm test -- --grep "dispatch strip"`. |
| 3 | npm test shows no new failures compared with main. | Nothing that worked before breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B NO/NO/-/yes (disagree); #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (The title is a line in the sidebar. The criteria skip the colouring by the worst level and the click opening the Now tab filtered to Needs a look....), B NO (the title's "Is everything OK?" line is covered only for text; the colour by worst level, the click that opens Now filtered to Needs a look, and...).

### bw-jfzs: The 'N metric alerts' status item is dogfood-only and shows to every user

Open, created 2026-10-27.

| # | Original | Rewritten |
|---|---|---|
| 1 | npm test -- --grep "metrics status" asserts the item is hidden when the workspace's package.json has no metrics script and shown when it has one with breaches. | The user sees the "N metric alerts" status item only in a repo that has the metrics script, and never in one that does not. Checked by: `npm test -- --grep "metrics status"`, asserting it is hidden when package.json has no metrics script and shown when it has one and there are breaches. |
| 2 | npm test shows no new failures compared with main. | Nothing that worked before breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A yes, B yes.

### bw-xrya.8: Metrics panel: disk, failures, efficiency, tests and guards tabs

Open, created 2026-10-30.

| # | Original | Rewritten |
|---|---|---|
| 1 | `npm run test:scripts`: each mode's model on its fixture, every column with a definition; text output byte-identical before and after. | Each remaining metrics report (disk, failures, efficiency, tests, guards) can give its data as JSON with every column defined, and its plain text output is unchanged. Checked by: `npm run test:scripts`, each mode's model against its fixture, and the text output byte-identical before and after. |
| 2 | `npm test -- --grep "metrics panel"`: each tab renders from a fixture snapshot, and opening the panel does not start a failures/efficiency run. | The user sees a tab for each report in the metrics panel, and opening the panel does not start the slow failures or efficiency runs. Checked by: `npm test -- --grep "metrics panel"`, each tab rendered from a fixture snapshot and no run started on open. |
| 3 | `npm test` and `npm run test:scripts` show no new failures compared with main. | Nothing that worked before breaks. Checked by: `npm test` and `npm run test:scripts` show no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A NO/NO/-/yes, B NO/NO/-/yes; #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A NO (Slow tabs must refresh on demand per tab. Opening is covered but nothing checks that the per-tab on-demand refresh works.), B NO (the five tabs and the "not on open" rule are covered, but nothing requires the per-tab on-demand refresh that runs the slow reports).

### bw-zrhy.5: Demo: UI beads no longer land without proof

Open, created 2026-10-30.

| # | Original | Rewritten |
|---|---|---|
| 1 | [review] npm run demo:review plus npm run shot -- <demo-bead> sidebar-dispatch-strip produce a walkthrough and screenshots under docs/demos/<epic-id>/ showing both cases above; a human judges that the epic's customer problem is shown solved. | [review] Does the demo show the approver can now see what a UI bead did to the screen? Yes if the walkthrough and screenshots under docs/demos/<epic-id>/ (from `npm run demo:review` and `npm run shot -- <demo-bead> sidebar-dispatch-strip`) show a UI bead with before and after screenshots, and Merge on a UI bead without one raising the "No screenshot attached" confirm, and the user judges the problem solved. No if either case is missing or unclear. |
| 2 | npm test -- --grep "demo walkthrough" passes (links and files exist). | Every link and file the demo walkthrough names exists. Checked by: `npm test -- --grep "demo walkthrough"`. |
| 3 | npm test shows no new failures compared with main. | Nothing that worked before breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B NO/yes/NO/yes (disagree); #2 A yes/NO/-/yes, B yes/NO/-/yes; #3 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A yes, B NO (read alone, the criteria never name the two cases the title depends on (a UI bead with before/after screenshots; Merge on one without a screenshot...).

### bw-gcvt: Investigate why bw-dnqf's session got stuck: npm test never returned and the session ended mid-tool-call

Open, created 2026-11-04.

| # | Original | Rewritten |
|---|---|---|
| 1 | The cause of 'npm test' not returning after the suite finishes is identified, with evidence (process list or log), or shown not to reproduce. | The user is told why `npm test` did not return after the suite finished in bw-dnqf, or that it does not reproduce. Checked by: the stated cause with evidence (process list or log), or a recorded failed attempt to reproduce. |
| 2 | The cause of the session ending mid-tool-call (exit 137) is identified, with evidence from the dispatcher or launcher logs. | The user is told why the session ended mid-tool-call with exit 137. Checked by: the stated cause with evidence from the dispatcher or launcher logs. |
| 3 | A fix is made or a follow-up bead is filed for each cause found. | Each cause found ends with a fix or a follow-up bead, so none is left unowned. Checked by: for each cause, the fix commit or the follow-up bead id. |
| 4 | bw-jztx.15 is read and any overlap with this investigation is stated. | The user is told whether bw-jztx.15 overlaps this investigation. Checked by: a statement in the close reason after reading bw-jztx.15. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/NO, B yes/NO/-/yes (disagree); #2 A yes/yes/-/NO, B yes/NO/-/yes (disagree); #3 A yes/NO/-/NO, B yes/NO/-/NO; #4 A yes/NO/-/NO, B yes/NO/-/NO. Title promise kept: A NO (The title promises an investigation of why the session got stuck. The criteria cover npm test and the exit 137, but not the third symptom (the...), B yes.

### bw-jkpf: Removing a feature fails verification on test-integrity until the handoff is rewritten

Open, created 2026-11-05.

| # | Original | Rewritten |
|---|---|---|
| 1 | The symptom is reproduced by a test: a branch that deletes a test, handed off without a tests_touched entry for it, and the verify outcome. | The failure is reproduced: a branch that deletes a test and hands off without naming it fails verification on test-integrity. Checked by: a test that runs that branch through verify and asserts the outcome. |
| 2 | Whatever fix is chosen, a bead that removes a feature and its tests can pass test-integrity at its first handoff without the session having to guess which tests the check will flag. | A bead that removes a feature and its tests passes verification at its first handoff, without the session guessing which tests the check will flag. Checked by: a test of the chosen fix, handing off a feature removal for the first time and passing test-integrity. |

Scores (q1/q2/q3/q4): #1 A yes/yes/-/yes, B yes/yes/-/yes; #2 A yes/yes/-/NO, B NO/yes/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-hzqw: Setup page closes itself when Save choice succeeds

Open, created 2026-11-07.

| # | Original | Rewritten |
|---|---|---|
| 1 | After a Save choice where applyChoice returns ok:true, the setup panel is disposed (SetupPage.current is undefined), shown by a failing-then-passing extension-host test in setupChoice.test.ts. | After the user presses Save choice and it succeeds, the Set up Beadweaver page closes by itself. Checked by: a test in `setupChoice.test.ts` that fails first, then passes, asserting the setup panel is gone after a successful save. |
| 2 | On that success, the user sees applyChoice's message as a VS Code notification; when applyChoice returned a warning it is shown at warning level, and the test asserts the text shown. | After a successful save the user sees the result as a VS Code notification, at warning level when there is a warning and information level otherwise. Checked by: a test asserting the text and level shown. |
| 3 | When applyChoice returns ok:false, the panel stays open and its status line shows the error, covered by a test. | When saving fails, the page stays open and shows the error on its status line. Checked by: a test of a failed save asserting the panel is open and shows the error. |
| 4 | Beadweaver: Choose Setup reopens the page after it closed itself (SetupPage.show creates a fresh panel), covered by a test. | After the page has closed itself, the user can reopen it with Beadweaver: Choose Setup. Checked by: a test that runs the command after a close and finds a fresh page. |
| 5 | docs/design/stealth.md's setup-flow steps describe the page closing on a successful save. | The stealth design page's setup steps say the page closes on a successful save. Checked by: steps 3-4 of the setup flow in `docs/design/stealth.md`. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A yes/yes/-/yes, B yes/yes/-/yes; #4 A yes/yes/-/yes, B yes/yes/-/yes; #5 A yes/yes/-/NO, B yes/NO/-/NO (disagree). Title promise kept: A yes, B yes.

### bw-rwqr: Move to epic...: a bead-row verb (and the close-out page's Move) that reparents a bead to another epic and clears its stack rank

Open, created 2026-11-07.

| # | Original | Rewritten |
|---|---|---|
| 1 | A "Move to epic..." verb is offered on a bead row in the Dispatch panel and the sidebar trees through the action catalogue (src/views/actionCatalogue.ts), opens a picker of open epics excluding the bead's own, calls backend.setParent, reads the bead back and reports the new parent; `npm test -- --grep "Move to epic"` passes, including the catalogue parity test. | The user can choose "Move to epic..." on a bead row in the Dispatch panel and the sidebar, pick another open epic (never the bead's own), and is told the new parent once the move is read back. Checked by: `npm test -- --grep "Move to epic"`, including the action catalogue parity test. |
| 2 | The close-out page offers Move for an epic's open children and sends the existing `reparent` message; a test drives page message to host to setParent. | On the close-out page the user can move an epic's open children to another epic. Checked by: a test that drives the page's reparent message through the host to setParent. |
| 3 | A unit test with an issue whose id prefix names the old epic and whose parent field names the new one shows resolveEpic placing it under the new epic, and the Dispatch and Planning models agree. | A moved bead shows under its new epic in every view, even though its id still carries the old epic's prefix. Checked by: a unit test of an issue whose id prefix names the old epic and whose parent names the new one, placed under the new epic by both the Dispatch and Planning models. |
| 4 | A move clears the bead's `stack_rank` metadata, read back; unit test. | A moved bead starts unranked in its new epic, so an old rank does not carry over. Checked by: a unit test that moves a ranked bead and reads back that its stack_rank is cleared. |
| 5 | docs/design/conventions.md and docs/design/closeout.md describe the verb and state that a dotted id is a name, not parentage, citing gastownhall/beads#2476 and #7091. | The design docs describe the verb and say that a dotted id is only a name and not parentage, citing the two upstream issues. Checked by: `docs/design/conventions.md` and `docs/design/closeout.md`, which cite gastownhall/beads#2476 and #7091. |
| 6 | `npm test` shows no new failures compared with main. | Nothing that worked before breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores (q1/q2/q3/q4): #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree); #2 A yes/yes/-/yes, B yes/yes/-/yes; #3 A NO/NO/-/yes, B NO/NO/-/yes; #4 A yes/yes/-/yes, B yes/NO/-/yes (disagree); #5 A yes/NO/-/NO, B yes/NO/-/NO; #6 A yes/NO/-/yes, B yes/NO/-/yes. Title promise kept: A yes, B yes.
