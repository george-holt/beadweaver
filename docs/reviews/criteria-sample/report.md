# Criteria sample: 20 past beads, original vs rewritten criteria (bw-cwtp.2)

Part of epic bw-cwtp. Yardstick: [docs/design/criteria-language.md](../../design/criteria-language.md) (five-question rubric, the one-line rewrite format). Delivered-work verdicts with `path:line` citations for the 15 closed beads: [delivered-work.md](delivered-work.md).

## Conclusion

**Significant: yes. 2 of the 15 closed beads have delivered work that fails its rewritten criteria in a way a user would notice (bw-uvke.10, bw-hs8.15; bug beads bw-tras and bw-xrpg), and 0 of the 20 beads have two graders who could not agree what the original criteria meant. The epic's threshold is met by the first test alone ("any closed bead whose delivered work fails its rewritten criteria in a way a user would notice"); the second test (3 or more of 20) is not.**

What that means in plain words:

- The criteria are hard to read (grader A: 41 of 67 fail "can someone outside the code say what to verify", grader B: 21 of 67), but the two graders always restated each criterion as the same promise. Most of the cost is the reader's time, not a different reading.
- Two of 15 closed beads shipped something a user would notice missing. One of them (bw-uvke.10) is exactly the failure the epic suspected: the criterion said "the bead panel", the title said "shown at Merge", the agent built what the criterion said, and the Merge screen shows no AI review. The other (bw-hs8.15) was not an unclear-wording miss: its second criterion was written clearly and was not met, and the work was handed off anyway.
- Seven of the 15 are clean under both wordings. Six more have gaps no user would see (listed below).

## Method

1. **Sample** (deterministic, `sample.js` in the session scratchpad, not committed): from the store's 1,762 beads, closed non-epic beads with a recorded merged commit and 2 to 6 criteria (551 of them) and open non-epic beads with 2 to 6 criteria (149). 15 closed and 5 open were picked at evenly spaced positions by creation date, never two from the same epic family. Closed beads span 2026-10-11 to 2026-11-07, open beads 2026-10-17 to 2026-11-07. The store holds no merged commit for earlier closed beads, so none from before 2026-10-11 could have their delivered work checked; that is a limit of this sample.
2. **Two blind graders** (separate agents, different models, neither saw the other's output) scored every original criterion against questions 1 to 4 of the rubric and each bead against question 5, and wrote one sentence stating what each criterion promises. Their sentences were compared by reading them side by side.
3. **Rewrite**: a third agent rewrote each bead's criteria in the rewrite format from the title and description only (the handoff was only for naming real tests).
4. **Independent check of the rewrites**: a separate read-only agent judged whether each rewrite promises the same as the original. 17 confirmed, 3 contradicted. bw-wbkk #3 and bw-jztx.10 #1 were corrected (v2, shown in the tables). bw-uvke.10 #2 was kept as rewritten, see its row.
5. **Delivered work**: three agents each read five merged commits and judged every original and every rewritten criterion with a `path:line`. The three beads in step 4 were judged against the v1 rewrite; see the notes under bw-jztx.10 and bw-wbkk.

## Results

| Bead | Status | Criteria met, original | Criteria met, rewritten | Intent kept | User would notice | Bug bead |
|---|---|---|---|---|---|---|
| bw-fmrd | closed | yes | yes | yes | no | |
| bw-auda.5 | closed | partly (1) | partly (1) | mostly | no (developers only) | |
| bw-hs8.15 | closed | partly (1), not met (2) | not met (1, 2) | partly | **yes** | **bw-xrpg** |
| bw-zafh | closed | partly (1), 2-4 n/a | same | partly | no | |
| bw-ajwn.3 | closed | yes, in tests only | yes, in tests only | partly | no (fixed later by bw-ajwn.9) | |
| bw-hcrk | closed | yes | yes | yes | no | |
| bw-jbnb.2 | closed | yes | yes | yes | no | |
| bw-gkqm.8 | closed | yes | yes | yes | no | |
| bw-zttx.1 | closed | yes | yes | yes | no | |
| bw-wbkk | closed | partly (4) | partly (4) | yes | no | |
| bw-vrtg | closed | yes | yes | yes | no | |
| bw-jztx.10 | closed | yes | v1: partly (1); v2: see note | yes | no | |
| bw-jvfv | closed | yes ([review] left to reviewer) | yes | yes | no | |
| bw-uvke.10 | closed | yes | **not met (2)** | **no** | **yes** | **bw-tras** |
| bw-dfys.3 | closed | partly (1) | partly (1) | yes | no | |
| bw-vzgs.7, bw-heyd, bw-thax.6, bw-stxq.5, bw-ywkp | open | no work to check | | | | |

**Met the original but fails the rewrite** (the epic's signal for "unclear wording let a miss through"): bw-uvke.10 (real) and bw-jztx.10 (an artefact of the v1 rewrite, which listed operations the test never had; corrected in v2).

**Where the two graders disagreed.** On 29 of 67 criteria they disagreed on at least one rubric answer (question 1: 24, question 2: 7, question 3: 1, question 4: 2), mostly whether a named test file or command makes a criterion "need code to be understood". They never disagreed on what a criterion promises. Either grader noted a competing reading on criteria in nine beads (bw-fmrd, bw-hs8.15, bw-gkqm.8, bw-wbkk, bw-vrtg, bw-jvfv, bw-heyd, bw-thax.6, bw-stxq.5) but the other grader's stated meaning matched the main reading in each. Both graders marked the title promise unkept (question 5) for bw-auda.5, bw-vrtg and bw-uvke.10; one marked it for bw-hs8.15 (A) and bw-ajwn.3 (B).

**Bug beads filed** (both from closed beads whose delivered work fails the rewritten criteria in a way a user would notice):

- **bw-tras**: the Merge screen never shows the AI review's findings or cost (from bw-uvke.10).
- **bw-xrpg**: on a Gas City bead, Deny sends nothing and says the session stopped waiting, Connect goes to the Lite launcher, and verb routing has no test (from bw-hs8.15).

**Found, not filed** (a gap, but not a failure of the rewritten criteria a user would notice): bw-auda.5, two extest demo runners never write to the run log (developer-facing); bw-ajwn.3, verify check steps were never recorded in production until bw-ajwn.9; bw-zafh, a bead stuck in Verifying still has no age route into Needs you and no follow-up bead exists; bw-dfys.3, `.claude/commands/bw-dispatch.md:35` still says shell reads ask; bw-wbkk, the docs link checker exits 1 with 42 broken links, the same 42 as main; bw-jbnb.2, `kill -9 $(pgrep node)` is not denied (process-kill-guard.js:183) and POLICY.md does not list it; bw-jvfv, `src/views/slingPreviewHtml.ts:21` still has `border: 0` and no focus ring, and in the High Contrast screenshot the acceptance-criteria row draws as a solid white bar with unreadable text; bw-zafh's recorded `merged_commit` is bw-unfy.1's squash, not its own work.

**Limits.** Graders and checkers are model agents, not people; the five-bead open set was only graded and rewritten. The rewrite of bw-uvke.10 #2 changes the surface from "bead panel" to "Merge… panel"; the independent check flagged that as a different promise from the original wording, and it is, because the original contradicted its own title and description. Delivered-work checks read code at the merged commit and bead evidence; they did not re-run test suites. Rewritten criteria are recorded here only; no bead was edited. For bw-jbnb.2 #1 the table shortens the rewrite's list of ten example commands to "the seven by-name commands and the three by-id commands listed in the original"; the full list is the original's.

## Side by side: original and rewritten criteria, grader scores

Scores read `q1/q2/q3/q4` for rubric questions 1 to 4 (yes, NO, or - when it does not apply); q3 applies to `[review]` criteria only. "Independent check" is the rewrite-fidelity pass.

### bw-fmrd: Spike: run dispatched sessions through the Claude Agent SDK in the extension host (no terminal)

Closed, created 2026-10-11, merged 267bcd0a.

| # | Original | Rewritten |
|---|---|---|
| 1 | A dated entry in docs/decisions/process.md answers questions 1-7, each with the run or source behind it (command, version, counts) or marked unverified with the reason. | The decision log has a dated entry that answers all seven spike questions (terms and login, running in the extension host, permission prompts, isolation, the slash command, lifecycle and take-over, usage data), each backed by the run or source behind it (command, version, counts) or marked unverified with the reason. Checked by: the entry in `docs/decisions/process.md`, read against questions 1-7. |
| 2 | A recommendation: adopt as sessionMode 'sdk', adopt later, or reject. If question 1 rules it out, record that and stop there. | The entry ends in one recommendation: adopt as a third session mode, adopt later, or reject; if the terms question rules the idea out, the entry says so and stops there. Checked by: the recommendation paragraph of that entry. |
| 3 | If adopting: a follow-up epic planned with /plan-epic (or a bead to plan it), linked from the entry. If rejecting: why, and a note on what would make it worth revisiting. | If adopting, a follow-up epic planned with /plan-epic (or a bead to plan it) is linked from the entry; if rejecting, the entry says why and what would make it worth revisiting. Checked by: the link or the rejection note in the entry. |
| 4 | No change to src/ or to the default session mode. | Nothing changes in the extension's code or in how sessions run by default. Checked by: `git diff main --stat -- src/` is empty and the default session mode setting is unchanged. |

Scores: #1 A NO/NO/-/yes, B yes/NO/-/NO (disagree q1, q4); #2 A yes/NO/-/NO, B same; #3 A yes/NO/-/NO, B same; #4 A NO/NO/-/NO, B NO/yes/-/NO (disagree q2). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-auda.5: Record every test run: tier, commit, bead, counts, failing tests, duration -- and summarize where tests find issues

Closed, created 2026-10-13, merged d12be5d8.

| # | Original | Rewritten |
|---|---|---|
| 1 | The unit/all reporter, test:integration, test:scripts, test:kit, the clean-install harness and the extest demo runners each append one line per run (each shown with a real run). | Every test tier the user can run (the extension-host suite, integration, scripts, kit, the clean-install harness and the demo runners) adds one line per run to the test log, recording tier, commit, bead, pass/fail/skip counts, failing test titles and duration. Checked by: one real run of each runner and the line it appended. |
| 2 | Runs from different bead worktrees land in the same log. | Runs started from different bead worktrees land in the same log. Checked by: a run from two worktrees and both lines in the one log file. |
| 3 | The summarizer prints per-tier run count, failure rate and median duration, plus flaky candidates. | The summarizer prints, per tier, run count, failure rate and median duration, plus flaky candidates (failed then passed on the same commit). Checked by: a summarizer run over the log, output shown. |
| 4 | Documented in docs/testing.md under 'Test reporter'. | The testing guide explains the test log and the summarizer. Checked by: the 'Test reporter' section of `docs/testing.md`. |

Scores: #1 A NO/NO/-/yes, B yes/yes/-/yes (disagree q1, q2); #2 NO on q2 and q4 for both; #3 yes/yes/-/NO for both; #4 A NO/NO/-/NO, B yes/NO/-/NO (disagree q1). Title promise kept: A NO (fields and most-failing tests not required), B NO (same). Independent check: CONFIRMED.

### bw-hs8.15: Gas City backend: stop, nudge and answer on a city bead go to the city session

Closed, created 2026-10-16, merged 1f2a1a71.

| # | Original | Rewritten |
|---|---|---|
| 1 | Failing-first tests: for a gasCity bead each verb calls the matching city method; for a lite bead the existing path is used. | For a bead running in Gas City, the user's Stop, Nudge and Answer actions go to the city session, while for a Lite bead they use the existing local session. Checked by: tests written failing first, one per verb, for a city bead and a Lite bead. |
| 2 | A pending question from a city worker appears in Needs You and an answer from the cockpit reaches the session, shown against a real scratch city. | A question from a city worker shows in Needs you, and the user's answer from the cockpit reaches that session. Checked by: a run against a real scratch city, its output in the close reason. |

Scores: #1 A yes/NO/-/yes, B NO/NO/-/yes (disagree q1); #2 yes/yes/-/yes for both. Title promise kept: A NO (stop/nudge not shown in a real city, terminal verbs not hidden), B yes. Independent check: CONFIRMED.

### bw-zafh: submitted beads have no stale/age escape hatch into Needs you

Closed, created 2026-10-17, recorded merged commit e050a0b0 (another bead's squash, see delivered-work.md).

| # | Original | Rewritten |
|---|---|---|
| 1 | Before code, the bead's notes record which field carries the submit time for a dispatch-submitted bead (dispatch_sling, dispatch_started_at or another) and whether reconcile.ts's submitted-verify rule already surfaces a submit the verify pipeline never picked up. If it already does, the bead closes on that evidence and items 2-4 do not apply. | Before any code, the bead's notes say which field records when a bead was submitted and whether an existing reconciler rule already brings a submit the verify pipeline never picked up to the user's attention; if one does, the bead closes on that evidence and criteria 2-4 do not apply. Checked by: the bead's notes, with path:line citations. |
| 2 | Failing first, then passing: in src/test/suite/dispatch/model/dispatch.test.ts, a dispatch-submitted bead whose submit time is older than the threshold (beadweaver.dispatch.waitAlertMinutes, as queueStale uses) gets a staleness flag, lands in Needs you via attentionGroupOf, and carries a new NeedsYouKind (e.g. 'submit-stale'). | A submitted bead that has waited longer than the wait-alert setting appears in Needs you with its own 'submit stale' reason. Checked by: a test in `src/test/suite/dispatch/model/dispatch.test.ts`, shown failing first then passing. |
| 3 | A dispatch-submitted bead inside the threshold, or with no submit timestamp, keeps today's glance/system grouping (test). | A submitted bead still inside that time, or with no submit time, stays where it is today and does not appear in Needs you. Checked by: a test in the same file. |
| 4 | The new kind has its Needs You presentation and first-move entries in src/views/needsYouModel.ts (compile fails otherwise), and `npm test` exits 0. | The new reason has its own wording and first move on the Needs you screen, and the full suite passes. Checked by: the new entries in `src/views/needsYouModel.ts` (compile fails without them) and `npm test` exit 0. |

Scores: #1 NO/NO/-/yes for both; #2 NO/yes/-/yes for both; #3 A yes/yes/-/yes, B NO/NO/-/yes (disagree q1, q2); #4 A NO/NO/-/yes, B NO/yes/-/yes (disagree q2). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-ajwn.3: Observed system steps: verify checks, merge-queue steps, launch phases and rebase, with timings

Closed, created 2026-10-18, merged 80d009f5.

| # | Original | Rewritten |
|---|---|---|
| 1 | npm test -- --grep "mergeQueue": a fake landing emits re-verify, squash, push, close step events in order with durations; a conflict path adds a rebase step; a push race adds retry steps with attempt numbers. | A merge records its steps in order with how long each took: re-verify, squash, push, close; a conflict adds a rebase step, and a push race adds retry steps with their attempt numbers. Checked by: `npm test -- --grep "mergeQueue"`. |
| 2 | npm test -- --grep "verify": each check emits a started/ended step pair and CommandRun.durationMs is set. | Each verify check (handoff, acceptance, rebase, rerun, test-integrity) records a start and an end, and every command it runs records how long it took. Checked by: `npm test -- --grep "verify"`. |
| 3 | npm test -- --grep "launcher": the sling phases are persisted as step events. | The launch phases a sling already reports as progress are kept as recorded steps. Checked by: `npm test -- --grep "launcher"`. |

Scores: #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree q1); #2 NO/NO/-/yes for both; #3 A NO/NO/-/yes, B yes/NO/-/yes (disagree q1). Title promise kept: A yes, B NO (no durations on launch phases, no criterion says where the steps are seen). Independent check: CONFIRMED.

### bw-hcrk: promote silently no-ops: code --install-extension without --force skips a same-version (0.0.1) VSIX

Closed, created 2026-10-19, merged 7800b7b7.

| # | Original | Rewritten |
|---|---|---|
| 1 | AC1 (--force): promoteTo invokes the code CLI as `--install-extension <vsix> --force` (scripts/promote/lib.js:187). A promote.test.js test using codeStub asserts the recorded invocation contains both `--install-extension` and `--force`; written first and shown failing against the current lib.js. | Promoting a build always installs it, even when it has the same version number as the installed one. Checked by: a test in `scripts/promote/promote.test.js` asserting the install command carries `--install-extension` and `--force`, shown failing first. |
| 2 | AC2 (rollback too): rollback reinstalls with --force as well, a test asserts the rollback's install invocation carries --force (rollback reinstalls an older build at the same 0.0.1 version, the exact case that silently skips today). | Rolling back also replaces the installed build at the same version number. Checked by: a test asserting the rollback's install command carries `--force`. |
| 3 | AC3 (verify after install): after the install exits 0, promote confirms the installed extension is the build it just made (e.g. the built commit sha stamped into the packaged package.json / a marker file, read back from the installed extension dir) and throws, without writing tool.json or appending to the deploy log, when it does not match. Test: a codeStub that exits 0 but does not replace the installed bits makes promoteTo throw, and tool.json and the deploy log are unchanged. | After installing, promote confirms the installed extension is the build it just made and fails if it is not. Checked by: a test where a stub install exits 0 without replacing the installed files, and promote throws. |
| 4 | AC4 (no false record): on any install failure or mismatch, ~/.beadweaver/tool.json and the deploy log are left exactly as before (existing commit/previousCommit preserved). Covered by the AC3 test's read-back of both files. | When the install fails or the installed build does not match, promote records nothing: the tool version record and the deploy log stay exactly as they were. Checked by: the criterion 3 test reading `~/.beadweaver/tool.json` and the deploy log back. |
| 5 | AC5 (real promote): one real `node scripts/promote/promote.js` run on this machine replaces the installed bits: evidence in the close reason is the installed extension dir's mtime/sha marker before and after, matching the promoted commit, and the stale working-tree junk (recording.mp4, tmp_bwkunh.json, 'console.log(i.id') gone from ~/.vscode/extensions/george-holt.beadweaver-0.0.1. | One real promote on this machine replaces the installed extension with the promoted commit and removes the stale leftovers of the old hand-made install. Checked by: `node scripts/promote/promote.js`, with the installed folder's marker before and after and the absence of recording.mp4, tmp_bwkunh.json and 'console.log(i.id' in the close reason. |
| 6 | AC6: existing promote.test.js tests stay green (node --test scripts/promote/promote.test.js, counts in close reason). | The existing promote tests still pass. Checked by: `node --test scripts/promote/promote.test.js`, counts in the close reason. |

Scores: #1 NO/NO/-/yes both; #2 A NO, B yes on q1 (disagree), q2 NO, q4 yes; #3 NO/NO/-/yes both; #4 NO/NO/-/yes both; #5 A NO/yes/-/yes, B yes/yes/-/yes (disagree q1); #6 A NO, B yes on q1 (disagree), q2 NO, q4 yes. Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-jbnb.2: A kit guard denies killing processes by name (Code, claude, node)

Closed, created 2026-10-20, merged 8e334a2b.

| # | Original | Rewritten |
|---|---|---|
| 1 | node kit/test/test-process-kill-guard.js, failing first then green, for both the Bash and PowerShell tools: denies taskkill /IM Code.exe, taskkill //F //IM Code.exe, taskkill /IM claude.exe, Stop-Process -Name Code, Get-Process code \| Stop-Process, pkill code and killall node; allows taskkill /PID 1234, kill 39773 and Stop-Process -Id 1234. | An agent that tries to kill VS Code, Claude or Node by process name, from Bash or PowerShell, is refused, while killing by process id still works. Checked by: `node kit/test/test-process-kill-guard.js`, failing first then green, denying the seven by-name commands and allowing the three by-id commands listed in the original. |
| 2 | The deny message says to kill by PID instead and carries a rule id listed in kit/POLICY.md's rule table. Check: the same test, and grep -n process-kill kit/POLICY.md. | The refusal tells the agent to kill by process id instead and names a rule listed in the kit's policy. Checked by: the same test, and `grep -n process-kill kit/POLICY.md`. |
| 3 | kit/settings.fragment.json registers the guard: node scripts/kit/install.js <temp repo> then --check exits 0 with the hook entry present; node kit/test/run-all.js shows no new failures compared with main. | Installing the kit into a repo turns the guard on, and the kit's other tests are unaffected. Checked by: `node scripts/kit/install.js <temp repo>` then `--check` exits 0 with the hook entry present, and `node kit/test/run-all.js` shows no new failures compared with main. |

Scores: #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree q1); #2 the same split on q1; #3 NO/NO/-/yes both. Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-gkqm.8: Gutter-aware clearance: route every pair at EDGE_MARGIN=12 by relaxing clearance on the final approach

Closed, created 2026-10-21, merged a6df000b.

| # | Original | Rewritten |
|---|---|---|
| 1 | The two exhaustive tests (full grid, dense synthetic) route every forward pair: the connected() skip and its pinned counts are removed, and BW_TEST_GREP='rev-4' npm test exits 0, seen red first with the skip removed. | Every forward dependency line in the full test grid and the dense test layout is drawn; none is skipped as unreachable. Checked by: `BW_TEST_GREP='rev-4' npm test` exits 0 with the connected() skip and its pinned counts removed, seen red first. |
| 2 | Outside the final-approach zone, every route keeps >=12px from every non-own card; inside it, >= half the gutter width. A unit test pins both on a hand-computed fixture. | A dependency line keeps at least 12px from every other card in open space, and comes no closer than half the gutter width only on its last approach into, or first leg out of, its own card. Checked by: a unit test on a hand-computed layout. |
| 3 | No edge runs along a border of its own two cards: every route's first segment leaves the blocker's right edge heading right and its last segment arrives at the dependent's left edge heading right, each a straight run of at least 6px (RUN_PAD) before the first turn and after the last, and no flat run lies on any border line of either own card. A unit test pins this on a hand-computed fixture, and edgeMetrics gains an own-border check scored in scores.json that is 0 on all five edges:gallery fixtures. | No dependency line runs along the border of either of its own two cards: it leaves the blocker's right edge heading right and arrives at the dependent's left edge heading right, with a straight run of at least 6px at each end. Checked by: a unit test on a hand-computed layout, and an own-border score in scores.json that is 0 on all five `edges:gallery` layouts. |
| 4 | All five edges:gallery fixtures still score ambiguity 0, unjumped 0, min clearance per criterion 2, and crossing places at or below the bw-gkqm.2 baseline (today-scenario 8, cross-epic-fanout 22, deep-chain 0, fan-in-10 0, narrow-gutter 0): BW_TEST_GREP='edgeQuality' npm test exits 0. | The gallery layouts get no worse: no ambiguous lines, no unjumped crossings, clearance as in criterion 2, and crossings at or below the earlier baseline (today-scenario 8, cross-epic-fanout 22, deep-chain 0, fan-in-10 0, narrow-gutter 0). Checked by: `BW_TEST_GREP='edgeQuality' npm test` exits 0. |
| 5 | docs/design/dispatch-views.md records the relaxed-zone rule and the own-border rule and why (the sealed-pocket proof from bw-gkqm.3; the card-outline misreading from bw-gkqm.9's review), and docs/demos/bw-gkqm.8/ holds before/after gallery PNGs of cross-epic-fanout and deep-chain. | The dispatch views spec states both rules and why, and before/after pictures of the cross-epic-fanout and deep-chain layouts are on the branch. Checked by: `docs/design/dispatch-views.md` and the PNGs in `docs/demos/bw-gkqm.8/`. |

Scores: #1 NO/NO/-/yes both; #2 yes/yes/-/yes both (A noted the zone size is defined only in the description); #3 NO/yes/-/yes both; #4 NO/NO/-/yes both (B noted "min clearance per criterion 2" could be misread as a value of 2); #5 A NO/NO/-/NO, B yes/yes/-/NO (disagree q1, q2). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-zttx.1: Metrics per-bead table prints 0 where the data is missing

Closed, created 2026-10-24, merged 9b5e5755.

| # | Original | Rewritten |
|---|---|---|
| 1 | Failing first, then green: in scripts/metrics/report.test.js, a dispatched bead with no transcript window renders 'no data' in the per-bead table's releases, stalls, denials and human turns columns, not 0. | In the metrics report's per-bead table, a bead with no session data shows 'no data' for releases, stalls, denials and human turns, not 0. Checked by: a test in `scripts/metrics/report.test.js`, failing first then green. |
| 2 | Real zeros still render 0: a bead whose window records zero stalls/denials/turns shows 0. Same test file. | A bead whose data really records zero still shows 0. Checked by: a test in the same file. |
| 3 | Re-running node scripts/metrics/report.js on this repo shows no per-bead 0 where the matching weekly/by-path aggregate says 'no data'; a before/after excerpt goes in the close reason. | In this repo's own report, no per-bead 0 appears where the weekly or by-path total for that column says 'no data'. Checked by: `node scripts/metrics/report.js` before and after, excerpt in the close reason. |
| 4 | docs/design/delivery-metrics.md states the rule if it describes the per-bead table; npm run test:scripts shows no new failures compared with main, counts stated. | The delivery-metrics spec states the rule if it describes the per-bead table, and the script tests show no new failures. Checked by: `docs/design/delivery-metrics.md` and `npm run test:scripts` counts compared with main. |

Scores: #1 to #3 yes/yes/-/yes both; #4 A NO/NO/-/yes, B yes/NO/-/yes (disagree q1). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-wbkk: Say "Show Session", not "Talk": the user-facing name for revealing a bead's session

Closed, created 2026-10-26, merged 93fa7383.

| # | Original | Rewritten (#3 is v2) |
|---|---|---|
| 1 | docs/design/conventions.md:1592 says "Show Session", not "Talk"; no spec or user-facing text anywhere names the verb "Talk". | Nowhere the user reads (screens, menus, commands, notifications or the spec) is the verb for revealing a bead's session called 'Talk'; it is 'Show Session', including the conventions spec line that said Talk. Checked by: that line in `docs/design/conventions.md` and the grep in criterion 4. |
| 2 | Wherever the waiting-on-you verb set is listed (docs/design, docs/decisions.md, action catalogue, menus, notifications, decision screen), it reads Show Session, Verify now, Merge, Set aside, Hold. | Wherever the verbs for a bead waiting on the user are listed (spec, decision log, action catalogue, menus, notifications, decision screen), they read Show Session, Verify now, Merge, Set aside, Hold. Checked by: each listing, cited in the close reason. |
| 3 | If bw-eptd.7 or docs/decisions.md record the rename, a dated note says it was reversed by user decision 2026-10-25. | If the decision log or bead bw-eptd.7 records the earlier rename to Talk, a dated note says the user reversed it on 2026-10-25. Checked by: the note in `docs/decisions.md`, or a grep showing no such record. |
| 4 | Evidence in the close reason: the grep command and its empty result for "Talk" as a verb in src, docs/design and docs/decisions.md, plus the docs link checker passing. | A search for 'Talk' as a verb finds nothing in the code, the spec or the decision log, and the docs link check passes. Checked by: the grep over src, docs/design and docs/decisions.md with its empty result, and the link checker's output, in the close reason. |

Scores: #1 A NO/yes/-/NO, B yes/yes/-/NO (disagree q1); #2 yes/yes/-/NO both; #3 A NO/NO/-/NO, B yes/NO/-/NO (disagree q1); #4 A NO/NO/-/yes, B yes/NO/-/yes (disagree q1). Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED (#3 narrowed to the decision log only); corrected to v2 above. Note that criterion 1 ("nowhere") and criterion 4 ("grep returns nothing") conflict with criterion 3's required note, which itself names Talk.

### bw-vrtg: Closed rows in All Issues are offered Close Issue and never Reopen

Closed, created 2026-10-27, merged a45c1740.

| # | Original | Rewritten |
|---|---|---|
| 1 | npm test -- --grep "context value" asserts a closed row's context value offers Reopen and not Close, and an open row the reverse. | In All Issues, a closed bead's menu offers Reopen and not Close, and an open bead's menu offers Close and not Reopen. Checked by: `npm test -- --grep "context value"`. |
| 2 | npm test shows no new failures compared with main. | Nothing else breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores: #1 NO/yes/-/yes both; #2 yes/NO/-/yes both. Title promise kept: A NO, B NO (only the context value is tested, not the menu the user sees). Independent check: CONFIRMED.

### bw-jztx.10: Merge path histories: random operation sequences against a reference model (model-based testing)

Closed, created 2026-10-30, merged 95dfe24f.

| # | Original | Rewritten (#1 is v2) |
|---|---|---|
| 1 | npm run test:integration runs mergeSequences.test.ts: the seed sequences plus N generated ones, comparing state with the model after every step; the close reason gives N and wall time, and shows no temp repo is left. | The integration tests run a fixed list of seed histories of merge steps plus N generated ones per run against real git, compare the result with a reference model after every step, and leave no temp repo behind. Checked by: `npm run test:integration` running `mergeSequences.test.ts`, with N, wall time and the empty temp folder in the close reason. |
| 2 | A failing sequence is reduced to a shortest failing form and printed with its seed so it can be replayed; shown with a deliberately broken model rule in the close reason. | A failing history is cut down to its shortest failing form and printed with its seed, so it can be replayed. Checked by: a run with one model rule deliberately broken, output in the close reason. |
| 3 | Red evidence: the session temporarily breaks one merge-path rule in production code (e.g. close the bead before main moves) and shows a sequence failing; output in the close reason. | The tests catch a real merge bug: with one merge rule temporarily broken in the product (for example, closing the bead before main moves), a history fails. Checked by: that run's output in the close reason. |
| 4 | Bugs found are filed as their own beads; npm run test:integration shows no new failures compared with main. | Any bug found is filed as its own bead, and the integration tier shows no new failures. Checked by: the filed bead ids (or 'none found') and `npm run test:integration` compared with main. |

Scores: #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree q1); #2 yes/NO/-/yes both; #3 A NO, B yes on q1 (disagree), q2 NO, q4 yes; #4 yes/NO/-/yes both. Title promise kept: A yes, B yes. Independent check on v1: CONTRADICTED (#1 dropped the fixed seed list); corrected to v2 above.

### bw-jvfv: Shared webview buttons follow the theme: --vscode-button-border and a keyboard focus ring

Closed, created 2026-11-01, merged 8fdb5aab.

| # | Original | Rewritten |
|---|---|---|
| 1 | A test asserts TOKEN_STYLE's btn-primary/btn-secondary rules draw a border from --vscode-button-border and a :focus-visible outline from --vscode-focusBorder; it fails on main. | Buttons on the simple webviews (decision screen, bead panel, forms) draw the theme's button border and show a focus ring when reached by keyboard. Checked by: a test on the shared button styles for a border from `--vscode-button-border` and a `:focus-visible` outline from `--vscode-focusBorder`, failing on main. |
| 2 | Screenshots of one simple webview's buttons, unfocused and keyboard-focused, in Dark Modern, Light Modern and High Contrast Dark; [review] a human judges the border and focus ring visible in each. | [review] Are the button border and the keyboard focus ring visible in Dark Modern, Light Modern and High Contrast Dark? Yes if screenshots of one simple webview's buttons, unfocused and keyboard-focused, show both in all three themes. No if either is missing or hard to see in any of them. |
| 3 | npm test shows no new failures compared with main. | Nothing else breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores: #1 NO/NO/-/yes both; #2 A yes/yes/NO/yes, B yes/yes/-/yes (disagree q3: A held that an inline [review] with no yes/no definition fails; B did not treat it as a [review] shape); #3 yes/NO/-/yes both. Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-uvke.10: AI review as a validation type: an independent Claude review of the bead's diff during verify, shown at Merge, holding the bead when automatic

Closed, created 2026-11-03, merged dd5e1650.

| # | Original | Rewritten |
|---|---|---|
| 1 | npm test -- --grep "ai review": with scripts/demo/fake-claude.js returning one high finding, an automatic-mode bead is held with waiting_reason ai-review and ai_review metadata; with no findings it is queued. | When a bead merges automatically and the independent AI review of its diff reports a finding at or above the hold level, the bead stops at Waiting on you with reason 'ai-review' and the findings saved on it; with no findings it goes to the merge queue. Checked by: `npm test -- --grep "ai review"`, with the fake Claude returning one high finding and then none. |
| 2 | npm test -- --grep "ai review: panel": the bead panel lists the findings and the review's cost. | When the user opens Merge… for the bead, the panel lists the review's findings and its cost. Checked by: `npm test -- --grep "ai review: panel"`. |
| 3 | npm test shows no new failures compared with main. | Nothing else breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores: #1 NO/yes/-/yes both; #2 yes/yes/-/yes both; #3 yes/NO/-/yes both. Title promise kept: A NO, B NO (both: the title says shown at Merge, the criteria only check the bead panel). Independent check: CONTRADICTED on #2 (the surface moved from "bead panel" to "Merge… panel"). Kept as written on purpose: the original criterion contradicted the bead's own title and description, which is the finding.

### bw-dfys.3: Dispatch and /bead prompts state the rule: edit with Edit/Write whatever auto mode suggests, and the guard enforces it

Closed, created 2026-11-07, merged d7013971.

| # | Original | Rewritten |
|---|---|---|
| 1 | .claude/commands/bw-dispatch.md no longer says that heredocs, `sed -i`, `>` redirects or shell reads ask; it says that file edits go through Edit/Write only, that this overrides Claude Code's auto-mode suggestion to edit through Bash, and that the claim guard refuses shell edits and writes outside the worktree, naming both rule ids. Check: new assertions in src/test/suite/dispatch/dispatchCommandFile.test.ts for the new sentences and for the absence of the old "**Asks:** ... heredocs" line, shown failing before the text change. | A dispatched session's instructions tell the agent to edit files only with Edit/Write, say this overrides Claude Code's auto-mode suggestion to edit through the shell, and say the claim guard refuses shell edits and writes outside the worktree, naming `claim-guard/shell-edit` and `claim-guard/shell-write-outside`; the old line saying heredocs, `sed -i`, redirects and shell reads 'ask' is gone. Checked by: new assertions in `src/test/suite/dispatch/dispatchCommandFile.test.ts`, shown failing before the text change. |
| 2 | kit/commands/bead.md states the same rule and names the same two rule ids. Check: an assertion in a kit test that reads kit/commands/bead.md, run with `node <file>`, shown failing first. | The /bead command's instructions state the same rule and name the same two rule ids. Checked by: a kit test that reads `kit/commands/bead.md`, run with `node <file>`, shown failing first. |
| 3 | The `bw-handoff-contract` marker and `CONTRACT` in scripts/dispatch/handoff.js stay equal (handoffShipping and dispatchCommandFile tests); `npm test` shows no new failures compared with main. | The handoff contract in the session instructions still matches the handoff script, and nothing else breaks. Checked by: the handoffShipping and dispatchCommandFile tests, and `npm test` shows no new failures compared with main. |

Scores: all three NO/NO/-/yes for both graders. Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-vzgs.7: Review queue: label unclassified guard-denial clusters

Open, created 2026-10-17.

| # | Original | Rewritten |
|---|---|---|
| 1 | `node --test scripts/metrics/guards.test.js` covers listing clusters, recording a label, reclassification on the next run, and the labels path coming from BEADWEAVER_HOME. | A reviewer can list the unlabelled guard-denial clusters, each with a stable key, label one as catch, friction or false, and see it reclassified on the next run, with labels stored under the Beadweaver home folder. Checked by: `node --test scripts/metrics/guards.test.js` covering listing, labelling, reclassification and the labels path coming from BEADWEAVER_HOME. |
| 2 | docs/metrics/guard-friction.md documents the review commands (grep for --review and --label). | The guard-friction guide documents the review and label commands. Checked by: grep for `--review` and `--label` in `docs/metrics/guard-friction.md`. |

Scores: #1 A NO/NO/-/yes, B yes/NO/-/yes (disagree q1); #2 A NO/NO/-/yes, B yes/yes/-/yes (disagree q1, q2). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-heyd: bw-qtry closed but still carries dispatch-waiting, and was verified after it closed

Open, created 2026-10-24.

| # | Original | Rewritten |
|---|---|---|
| 1 | The writer that verified/relabelled bw-qtry after close is identified with a citation (event timestamps + code path), or shown fixed on current main. | The cause of a closed bead (bw-qtry) being verified and relabelled after it closed is named with evidence, or shown already fixed on current main. Checked by: the event timestamps and the code path cited in the bead's notes or close reason. |
| 2 | If still present: a test (failing first) shows a closed bead is never verified or given a non-cleanup dispatch-* label. | If the cause is still present, a closed bead is never verified and never carries a dispatch label other than cleanup-pending. Checked by: a test written failing first. |

Scores: #1 yes/NO/-/yes both; #2 yes/yes/-/yes both (B noted it could mean only a failing test is required, not a fix). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-thax.6: README prerequisites complete: node, git, Claude Code, a signed-in Claude account, and what the first run needs

Open, created 2026-10-27.

| # | Original | Rewritten |
|---|---|---|
| 1 | README.md's Prerequisites section lists each item above; grep -n "Claude Code\\\|git\\\|acceptance criteria\\\|verifyCommands" README.md shows them. | The README's prerequisites name node, git, Claude Code with a signed-in Claude account, that every bead needs acceptance criteria, and that verify commands must be set before the first merge, and link the clean-install guide. Checked by: `grep -n "Claude Code\\\|git\\\|acceptance criteria\\\|verifyCommands" README.md`. |
| 2 | [review] a human judges the first-run paragraph is enough for a stranger to reach a first sling. | [review] Could a stranger reach a first sling from the README's first-run paragraph alone? Yes if it names every prerequisite and step needed before the first sling. No if a stranger would have to look elsewhere or guess a step. |

Scores: #1 A NO/yes/-/yes, B yes/yes/-/yes (disagree q1; B noted "each item above" points at the description, and the grep does not cover node, the signed-in account or the guide link); #2 A yes/yes/NO/NO, B yes/yes/NO/yes (disagree q4; both noted "enough" is undefined and there is no Yes if/No if). Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-stxq.5: The queue asks before starting work that would cross into extra usage

Open, created 2026-10-31.

| # | Original | Rewritten |
|---|---|---|
| 1 | The gate asks once per period before starting a bead projected to cross a limit into extra usage, naming the estimated extra cost (`npm test`, suite capacityGate). | Before starting a bead projected to carry a plan user past a limit into paid extra usage, the queue asks the user once per period, naming the estimated extra cost. Checked by: `npm test`, suite capacityGate. |
| 2 | With no answer the bead stays queued and nothing starts (`npm test`, suite waitQueue). | Until the user answers, the bead stays queued and nothing starts. Checked by: `npm test`, suite waitQueue. |
| 3 | `npm test` shows no new failures compared with main. | Nothing else breaks. Checked by: `npm test` shows no new failures compared with main. |

Scores: #1 and #2 yes/yes/-/yes both (B noted "period" is undefined); #3 yes/NO/-/yes both. Title promise kept: A yes, B yes. Independent check: CONFIRMED.

### bw-ywkp: Tool-version gap check runs against the open workspace's repo instead of the Beadweaver checkout

Open, created 2026-11-07.

| # | Original | Rewritten |
|---|---|---|
| 1 | With a workspace open on a repo that doesn't contain tool.json's commit, the tool-version check runs no git command against that workspace and shows no gap (test written failing first). | With a workspace open on a repo that does not contain the recorded Beadweaver commit, the tool-version check runs no git command in that repo and shows no gap. Checked by: a test written failing first. |
| 2 | With tool.json naming a Beadweaver checkout, the gap is computed against that checkout's origin/main, whatever workspace is open (test). | When the tool record names the Beadweaver checkout that promote installed from, the gap is measured against that checkout's origin/main, whatever workspace is open. Checked by: a test. |
| 3 | With no usable checkout recorded or present, the check is silent: no error in the log, no status item (test). | With no usable checkout recorded or present, the check stays silent: no error in the log and no status item. Checked by: a test. |
| 4 | The docs/design page covering the tool-version gap states which repo it reads. | The spec page covering the tool-version gap says which repo it reads. Checked by: that page under `docs/design/`. |

Scores: #1 yes/yes/-/yes both; #2 A NO/yes/-/yes, B NO/NO/-/yes (disagree q2); #3 A NO, B yes on q1 (disagree), q2 yes, q4 yes; #4 A NO/NO/-/NO, B yes/NO/-/NO (disagree q1). Title promise kept: A yes, B yes. Independent check: CONFIRMED.
