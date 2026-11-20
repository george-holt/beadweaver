# Delivered work against the original and the rewritten criteria (bw-cwtp.2)

Companion to [report.md](report.md): for each of the 15 closed beads, whether the merged work meets each original and each rewritten criterion, with a `path:line` at the merged commit (squash merge; `@sha` is that commit). Checked by reading code and bead evidence; test suites were not re-run. "ac_evidence" is the evidence the dispatched agent recorded on the bead.

Criterion numbers follow the tables in the report. Where a rewritten criterion is judged "as original", the same citation holds.

## bw-fmrd (merged 267bcd0a): both met, intent kept, no user-noticeable miss

- O1 / R1 met, with caveats. The dated entry is `docs/decisions.md:357-365` @267bcd0a, not `docs/decisions/process.md` (that file did not exist at that commit). The entry answers Q1 (terms) and Q6 (lifecycle); Q2 to Q7 are answered in `docs/design/clean-install.md:280-339` and `scripts/clean-install/runners/sdk.js:15-61` with session ids, versions and costs. Unrun parts are marked with reasons: `sdk.js:30` (literal curl|bash, write-outside, bd close shapes), `:38` (the "no leak" half), `:23` (slash command never driven end to end), `:48-52` (lifecycle not measured, concurrent take-over).
- O2 / R2 met. `docs/decisions.md:359-361`: reject; the terms question is the primary reason.
- O3 / R3 met. Rejection reasons `docs/decisions.md:360-361`, revisit conditions `:364`.
- O4 / R4 met. `git show --stat 267bcd0a` lists no `src/` or `package.json` path.
- Note: the spike answered its question (reject on terms grounds; subscription login works technically). The slash-command question is moot once the terms question rules the idea out, which criterion 2 allows.

## bw-auda.5 (merged d12be5d8): fails both on criterion 1 (partly), no user-noticeable miss

- O1 partly. Logged: unit/all `src/test/suite/index.ts:73-110`, integration `scripts/mocha-run-log-reporter.js` and `scripts/run-integration.js:74`, scripts `scripts/run-script-tests.js:27-37`, kit `kit/test/run-all.js:15-41,73`, clean-install `scripts/clean-install/run.js:316-336`, extest through `scripts/demo/run-extest.js:111-115`. Not logged: `scripts/demo/run-dispatch-graph-v4-demo.js:77-93` and `run-dispatch-layout-demo.js:75` call `extest()` directly and never append a run. `demo:capture` and `demo:verify-show-bead` were not shown with a real run. Real runs exist in `test-results/runs.jsonl` for unit, all, integration, script, kit, clean-install and e2e.
- R1 partly. Fields recorded at `scripts/test-log.js:53-67`. "The demo runners" is broader than what was wired: `git grep appendRun d12be5d8 -- scripts/demo` hits only `run-extest.js`, so the test-electron demos and `check:window` log nothing either. For e2e, a failing-test title is only `<label>: extest setup-and-run exited N` (`run-extest.js:114`).
- O2 / R2 met. `scripts/test-log.js:26-30` (shared log via `--git-common-dir`); test at `scripts/test-log.test.js:118`.
- O3 / R3 met. `scripts/test-summary.js:47-130`; tests `scripts/test-summary.test.js:43-101`.
- O4 / R4 met. `docs/testing.md:435` ("## Test reporter") and `:450-484`.
- Reading: the original's "the extest demo runners" was taken to mean whatever goes through `run-extest.js`; two extest runners bypass it. Developer-facing only: `test:summary` under-counts the e2e tier.
- Note: the summarizer also prints the most frequently failing tests (`scripts/test-summary.js:63-74`), beyond the criteria.

## bw-hs8.15 (merged 1f2a1a71): fails both, user would notice, bug bead bw-xrpg

- O1 partly. City-side tests exist for the new message path (`src/test/suite/dispatch/cityBridge.test.ts:440-476`; stop is the earlier `:366-400`). The verb routing is in `src/extension.ts:738-744` (resume through `routeByBackend`) and `:747`, and no test exercises it: nothing checks that a Lite bead's nudge or answer still reaches `launcher.resume`, nor that the Answer form (`extension.ts:366-392`) sends a Lite ask to the broker and a city ask to `answerCityAsk`. "Failing first" cannot be seen in the squash.
- R1 not met. The rewrite requires tests "one per verb, for a city bead and a Lite bead". City tests exist; no Lite-bead routing test for any verb, and no per-verb routing test (the generic routing test `cityBridge.test.ts:300-341` predates the bead).
- O2 / R2 not met. The wiring exists (`cityBridge.ts:342` poller, `extension.ts:772` 5 s poll, `:923` merged into Needs you, `cityBridge.ts:428` `answerCityAsk`), but the question and answer round trip was shown only against the fake supervisor (`cityBridge.test.ts:501-620`). The handoff itself says no live pending interaction was observed on a real scratch city; both wordings demand a real one.
- User-noticeable symptoms: Deny on a city ask returns false (`src/extension.ts:731-733`), so nothing is sent and Beadweaver says "the session is no longer waiting for that answer; nothing was sent." (`src/views/askPrompt.ts:354`) although the city is still waiting. Connect is still offered for city beads and goes to the Lite launcher (`extension.ts:745`).
- Note: routing of stop, nudge and answer to the city is wired for real, so the title is largely kept in code. The description's "hide or explain local-process verbs for city beads" was dropped and is in neither criteria set.
- Why this one is not "unclear wording": criterion 2 was clear and was not met.

## bw-zafh (recorded merge e050a0b0, not its own work): premise gone, no user-noticeable miss

- O1 / R1 partly. The premise check is right: `src/dispatch/reconcile.ts:351-356` migrates the legacy `dispatch-submitted` label to `dispatch-running`, and `src/dispatch/model/dispatch.ts:276-285` reads a legacy label as "verifying"; no `'submitted'` state remains. But the record is in the bead's metadata, not its notes, it does not name the submit-time field, and it shows the state was retired, not that a never-picked-up submit is surfaced.
- O2 to O4 / R2 to R4 not applicable: the premise was contradicted, no code changed, and the human chose an evidence-only close.
- Residual gap (from the bead's own handoff): a bead stuck in Verifying has no age-based route into Needs you; no follow-up bead was found.
- Data anomaly: the recorded `merged_commit` e050a0b0 is bw-unfy.1's squash. bw-zafh itself added nothing to main. Exclude it from any "what was delivered" analysis.

## bw-ajwn.3 (merged 80d009f5): met in tests, intent partly missed, no user-noticeable miss

- O1 / R1 met. `src/test/suite/dispatch/mergeQueue.test.ts:558` (re-verify, squash, push, close in order), `:585` (conflict adds rebase), `:616` (push race retries with attempt numbers). Durations come from event timestamps on started and ended pairs (`:576-578`).
- O2 / R2 met in tests only. `src/test/suite/dispatch/verify.test.ts:567-625`. In production `src/dispatch/verifyWorkspace.ts:566` @80d009f5 calls `verifyBead` without `events`, and `mergeQueue.ts:313` calls `checkBead` without it, so no verify check step was recorded outside tests. Fixed later by bw-ajwn.9 (5d4c3b2e; `verifyWorkspace.ts:1087` on main).
- O3 / R3 met. `launcher.ts:198-232` (`launchWithPhaseEvents`); tests `launcher.test.ts:1425, 1451, 1476`.
- Reading: both criteria name a unit test, not the production wiring, so the missing argument passed both. No surface rendered the timeline yet (`docs/design/progress.md` @80d009f5), so no user could see the gap at merge time.
- Note: the conflict-resolution step added in `mergeQueue.ts` has no test; neither set required one.

## bw-hcrk (merged 7800b7b7): both met, intent kept

- O1 / R1 met. `scripts/promote/lib.js:295` runs `--install-extension ... --force`; test `scripts/promote/promote.test.js:278` asserts both flags (`:287-288`). Red-first is not re-observable; ac_evidence says it was done.
- O2 / R2 met. Rollback goes through `promoteTo` (`lib.js:314-319`) and shares `:295`; test `promote.test.js:376`.
- O3 / R3 met. `verifyInstalled` `lib.js:160`, called at `:299` before `writeToolJson` (`:305`); test `promote.test.js:296` (stub exits 0 without replacing files, promote throws).
- O4 / R4 met. Install failure throws at `lib.js:296-298` and mismatch at `:299`, both before the record is written; test `promote.test.js:296` compares tool.json and deploy log before and after.
- O5 / R5 met, not reproducible now. ac_evidence records the real run (marker stamp 52d5ce41 after, undefined before). The stale junk files were already absent before the run, so that sub-check did not discriminate.
- O6 / R6 met. ac_evidence: `node --test scripts/promote/promote.test.js` 19 of 19; verify rerun `npm test` exit 0 (2420 passing).
- Note: the fix also found a second cause (bare `code` on Windows resolving to Code.exe) and defaults to the absolute `code.cmd` (`lib.js:132`, test `promote.test.js:327`).

## bw-jbnb.2 (merged 8e334a2b): both met, intent kept

- O1 / R1 met. `kit/test/test-process-kill-guard.js:60-67` lists the seven denials, run for Bash and PowerShell (`:57`, `:101-107`); allowed list from `:109`. Running `judgeCommand` from `kit/hooks/process-kill-guard.js` @8e334a2b on all ten commands: seven denied, three by-PID allowed.
- O2 / R2 met. `denyReason` `kit/hooks/process-kill-guard.js:191-199` names kill by PID and the rule id; tests `:147-159`; `kit/POLICY.md:116` is the table row.
- O3 / R3 met. `kit/settings.fragment.json` registers the guard; ac_evidence records install `--check` exit 0 and `run-all` 37 of 38 with one known pre-existing flake (`test-bd-merge.js` scenario 8). Not re-run.
- Gap beyond the criteria: `kill -9 $(pgrep node)` is not denied, because the guard splits at `$(` (`process-kill-guard.js:183`), and `POLICY.md:107-109` does not list it as a known gap. An agent guard, not a product-user symptom.

## bw-gkqm.8 (merged a6df000b): both met, intent kept

- O1 / R1 met. `src/test/suite/views/dispatchEdges.test.ts:118-124` and `:135-155` route every forward pair with no `connected()` skip. ac_evidence: `BW_TEST_GREP='rev-4'` 78 passing, exit 0.
- O2 / R2 met. `dispatchEdges.test.ts:202-251` pins the 12px and half-gutter rules on a hand-built layout; metrics `src/views/edgeMetrics.ts:69-74`. Weakness: the exhaustive checker (`dispatchEdges.test.ts:47-63`) relaxes to 7px along an edge's whole route, so the outside-zone 12px rule is pinned only by the hand fixture and the gallery scores.
- O3 / R3 met. `dispatchEdges.test.ts:255-269`; `edgeMetrics.ts:102` (`ownBorderRuns`); `docs/demos/bw-gkqm.8/scores-after.json` own-border 0 on all five.
- O4 / R4 met. `dispatchEdges.test.ts:449-463`; crossings 8/6/0/0/0 against baseline 8/22/0/0/0.
- O5 / R5 met. `docs/design/dispatch-views.md:976-1000`; before/after PNGs in `docs/demos/bw-gkqm.8/`.
- A visible change the criteria did not forbid: the description said "No layout change", yet `CARD_STEP` went from 74 to 90 (`src/views/dispatchGraphModel.ts`), so every lane in the Dispatch graph is about 22% taller. The user approved this mid-bead (handoff: "Add to this bead"). Not a miss.

## bw-zttx.1 (merged 9b5e5755): both met, intent kept

- O1 / R1 met. `scripts/metrics/report.js:611-613` renders `no data` through `hasWins` (`:145`); test `scripts/metrics/report.test.js:211`.
- O2 / R2 met. `report.test.js:211-222` (a zero-valued window shows 0).
- O3 / R3 met. ac_evidence before/after: only bw-uhtd.2 changed; consistent with `report.js:195, 201-202` against `:612`.
- O4 / R4 met. `docs/design/delivery-metrics.md` does not describe the per-bead table (condition not triggered); `test:scripts` failures shown also failing on main.
- Note: the bead's premise ("every bead shows 0") was overstated; only one bead in this repo had no transcript window.

## bw-wbkk (merged 93fa7383): criterion 4 partly met in both wordings, no user-noticeable miss

- O1 / R1 met. `docs/design/conventions.md:1772` ("Show Session is."); `package.json:112`; `src/views/decisionHtml.ts:378`. A whole-tree grep for "Talk" (excluding `docs/demos`) finds only `docs/decisions.md:23`, the reversal note.
- O2 / R2 met. `conventions.md:83`; `dispatch-views.md:77-80`; `architecture.md:532`; `decisions.md:23`; `src/views/beadContext.ts:227`; `actionCatalogue.ts:34`; `needsYouModel.ts:56`; test `beadContext.test.ts:170`.
- O3 / R3 met. `docs/decisions.md:23` carries the dated note (2026-10-25, bw-wbkk).
- O4 / R4 partly. The grep part holds (src and docs/design empty; `decisions.md` only the required note). The docs link checker did not pass: ac_evidence says `node scripts/check-doc-links.js` exits 1 with 42 broken links, the same 42 as main, none added by this branch.
- Reading: the miss is the same in both wordings, so the rewrite neither caused nor hid it. Criterion 1 ("nowhere") and criterion 4 ("grep returns nothing") conflict with criterion 3's required note, which names Talk; the note is the only hit.
- The v1 rewrite of #3 was judged here; v2 (decision log or bw-eptd.7) is met by the same note at `docs/decisions.md:23`.

## bw-vrtg (merged a45c1740): both met, intent kept

- O1 / R1 met. `src/test/suite/views/beadContext.test.ts:787-803` (closed row offers `reopenIssue` and not `closeIssue`, an open row the reverse), evaluated against `package.json` menu conditions. Mechanism: `dispatchTrees.ts:26`, `package.json:1176` (Close on `;closed=0;`) and `:1180-1182` (Reopen on All Issues and `;closed=1;`). Also `src/views/issueCommands.ts:150-158` (the command works from the row).
- O2 / R2 met, not re-run. ac_evidence: `npm test` 4163 passing, 0 failing. The queue's own rerun log is gone.
- Note: Edit and Delete still show on closed rows by design.

## bw-jztx.10 (merged 95dfe24f): met the original; the v1 rewrite failed criterion 1 and was corrected

- O1 met. `src/test/integration/mergeSequences.test.ts:28` and `:263-267` (seeds plus N generated); `:175-223` (state compared after every step); `:243-251` (temp root asserted gone, sequence count and seconds logged). ac_evidence: 10 sequences, 90.5 s.
- O2 / R2 met. `mergeSequences.test.ts:255-261` (shrink, then fail with seed and replay line); fault knob `src/test/integration/mergeModel.ts:53`; shrinker test `:282`.
- O3 / R3 met on evidence only (cannot be shown from the commit): ac_evidence says breaking close-before-land gave 5 failures shrunk to "queue, merge".
- O4 / R4 met. ac_evidence: no model or queue disagreement, so no beads filed; `test:integration` 435 passing, exit 0.
- R1 (v1) partly. The v1 rewrite listed "start", "release" and "re-claim" as steps; the real operation list (`mergeModel.ts:15-28`) has no such steps (release exists only as "unqueue"). The independent check contradicted v1 for a different reason (it dropped the fixed seed list); v2, shown in the report, restores the seed list and drops the invented operation names. Read against v2, criterion 1 is met by the same evidence as O1; this reading was not re-run by a checker.
- Test-only bead; no product code changed.

## bw-jvfv (merged 8fdb5aab): both met, intent kept

- O1 / R1 met. `src/test/suite/views/buttonTheme.test.ts:20-36` asserts the border and focus-visible rules on `TOKEN_STYLE` (`src/views/html.ts:102-103`) and the bead panel `.btn` (`html.ts:56-57`).
- O2 / R2: the checkable part is met, the judgement is left to the reviewer. `docs/demos/bw-jvfv/screenshots/*.png` (6 files) and `docs/demos/bw-jvfv/walkthrough.md:9-43`. Light Modern's border is very faint; whether that counts as visible is the reviewer's call.
- O3 / R3 met, not re-run (verify rerun `npm test` exit 0, 4090 passing).
- Outside the criteria: `src/views/slingPreviewHtml.ts:21` has `border: 0` and no focus ring; in the High Contrast screenshot the acceptance-criteria row draws as a solid white bar with unreadable text. Neither is filed.

## bw-uvke.10 (merged dd5e1650): met the original, fails rewritten criterion 2, user would notice, bug bead bw-tras

- O1 / R1 met. `src/test/suite/aiReview.test.ts:87-100` (high finding holds the bead with `ai-review` and `ai_review` metadata) and `:102-111` (no findings goes to merging); hold level `mergeGate.ts:27`, `verify.ts:965-970`.
- O2 met. `aiReview.test.ts:142-161` renders the bead panel (`src/views/beadPanelHtml.ts:205-219, 337`).
- R2 not met. The Merge… screen is `src/views/decisionHtml.ts`; at dd5e1650 it has no `ai_review` reference (only `beadPanelHtml.ts:206` reads it), and the cost is not in the Bill section. The agent's handoff says so.
- O3 / R3 met, not re-run (verify rerun `npm test` exit 0, 4761 passing).
- Symptom: in human-before mode, the user opens Merge… and sees Customer value, Demo, Checks, Bill, Why, Acceptance criteria and Decide, with no AI review section, so a high-severity finding can be merged unseen unless the user opens the bead panel too.
- Reading: yes, unclear wording let this through. The original criterion said "the bead panel", the title said "shown at Merge", the agent built what the criterion said.
- Note: holding in automatic and sampled mode works and is tested; no integration test spawns the fake Claude as a real process.

## bw-dfys.3 (merged d7013971): criterion 1 partly met in both wordings, no user-noticeable miss

- O1 / R1 partly. `.claude/commands/bw-dispatch.md:37-42` adds "File edits go through Edit/Write only", the auto-mode override and both rule ids (`:40`), and heredocs, `sed -i` and `>` redirects left the Asks line. But `:35` still reads "**Asks:** `npx`, `cat`/`head`/`tail`/`grep` and other shell reads", so shell reads still "ask", which both wordings say is gone. The agent's test (`src/test/suite/dispatch/dispatchCommandFile.test.ts:72-81`) checked only that heredocs were gone.
- O2 / R2 met. `kit/commands/bead.md:51-57` (both rule ids at `:56`); `kit/test/test-command-edit-rule.js:22-31`; ac_evidence shows it failing first (exit 1), then passing.
- O3 / R3 met. `scripts/dispatch/handoff.js` untouched; marker `<!-- bw-handoff-contract: 7 -->` unchanged at `bw-dispatch.md:6`; verify rerun `npm test` exit 0, 4885 passing.
- Reading: the miss came from the agent's own narrower test, not from unclear wording. The stale line only steers agents toward Read and Grep, which the prompt wants anyway.
