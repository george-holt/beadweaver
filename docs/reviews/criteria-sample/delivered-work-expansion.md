# Delivered work against the original and the rewritten criteria, expansion (bw-cwtp.3)

Companion to [report-expansion.md](report-expansion.md): for each of the 45 closed beads, whether the merged work meets each original and each rewritten criterion, with a `path:line` at the merged commit (squash merge; `@sha` is that commit). Checked by reading code, docs and the bead's recorded handoff; test suites were not re-run. Rewritten criteria are the v1 rewrites; the report shows the corrected v2 where the independent check contradicted one. Where a citation is marked `~` it comes from a diff hunk header, not an opened line.

## bw-1wr.15 (merged 4b5004fa): met, one visible gap the bead disclosed

- O1 / R1 met. `whyBarOf` builds one segment per term and `score` is their sum, `src/dispatch/model/whyBar.ts:39-49` @4b5004fa; test `src/test/suite/dispatch/model/whyBar.test.ts:17-23` (terms listed, widths sum to score).
- O2 / R2 met. `unjudged`, `stale`, `humanSet`, `moved` come from `WhyMarks` (`whyBar.ts:44-47`); tests `whyBar.test.ts:25-61` cover hatched/unjudged, human-set on vs inherited, stale vs not, moved vs not. Caveat: the "moved" mark is correct in the model but never set in the product (see below).
- O3 / R3 met. The queue node in `src/views/dispatchTreeModel.ts` carries `item.whyBar` and the tooltip adds `whyBarLines(item.whyBar)`; the column in `src/views/dispatchPanelModel.ts` carries the same `item.whyBar`; test `whyBar.test.ts:65-73` asserts equal segments across node and column.
- O4 / R4 met. `docs/design/dispatch-views.md:315` @4b5004fa describes the why-bar (the grep hits).
- O5 / R5 n/a (suite not re-run). Handoff reports no failures; the webview rendering (`webview/dispatch/components.tsx` WhyBarView, `dispatch.css`) was only typechecked, not screenshot-verified (handoff).
- Title promise ("why-bar and judgment trust marks ... 'Planner moved this' mark when rank changed since last view"): mostly kept. Bar, hatching, unjudged/stale/human-set marks are live. The "Planner moved this" mark has no producer: the host never persists `rankSeen`, so it never appears (`dispatch-views.md` says "not built"; handoff says the same). The description named that mark as a deliverable and no criterion covered it.
- user would notice: yes (minor). "Planner moved this" never shows; every other mark works. Disclosed, follow-up deferred.
- Symptom: criteria 1-4 are all model-level tests; nothing asserts the webview draws the bar, so a rendering bug would pass all five.

## bw-aadc (merged 9474667e): code met, but the committed demo artifacts now record a FAILED run

- O1 / R1 partly. `scripts/demo/run-unattended-demo.js:136-150` builds `recording.mp4` with libx264 from native-size frames (`buildMp4`, `:48-55`); `src/test/demo/unattendedVerification.demo.ts` captures at `FRAME_EVERY_MS = 1000` (`:23`). `docs/demos/unattended-verification/recording.mp4` exists in the commit. But it records a run in which all three beads stayed `dispatch-running` (`run.log` in the commit; `walkthrough.md` "Result: FAIL"), so it does not play the three-bead run through to Ready to merge. The README Limits section says "This recorded run did not reach PASS". Resolution was not verified by ffprobe in anything I saw.
- O2 / R2 met for behaviour, not met for R2's "a test". `findFfmpeg` checks PATH then `%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe` (`run-unattended-demo.js:34-47`); with neither it prints "ffmpeg not found ... falling back to recording.gif" and writes the GIF (`:146-149`). Handoff says the fallback was exercised by a manual harness run with ffmpeg hidden; no test file is in the commit.
- O3 / R3 met. Demo writes `__RECORDING_LINK__` (`unattendedVerification.demo.ts:353`), the runner replaces it with whichever file was produced (`run-unattended-demo.js:152-155`); committed `walkthrough.md:8` links `recording.mp4`.
- O4 / R4 met on the bead's own account: commit message says the human watched the committed mp4 in chat and accepted it. The close reason was not in my data.
- Title promise (video at window resolution, not low-res GIFs): kept for the unattended runner, the only runner in scope.
- user would notice: yes. The committed `walkthrough.md` now says FAIL with three beads still `dispatch-running` and 0 human actions; the ask and three Ready-to-merge screenshots were deleted and `recording.gif` removed (commit stat). Anyone opening the unattended-verification demo sees a failed run where a PASS run used to be. The mp4 goal was met; the demo page it sits in got worse.
- Symptom: the description's premise that other runners are screenshot-only was false (handoff); no other runner changed.

## bw-gdjt (merged 9045414c): met in effect, evidence in close reason unconfirmed

- O1 / R1 partly. The cause is fixed: the per-file timeout was raised so the slow files stop being killed (`kit/test/run-all.js:30-38` @9045414c, default `1200000`). Handoff evidence: run 1 40/40 in 444.7s but exit 1 from a stale quarantine entry; run 2 39/40 (`test-claim-guard-cache.js` scenario 2, known flake bw-yzkc); run 3 40/40 exit 0. Runs were on the bead branch, not "unchanged main", and per-file durations are not in the handoff (close reason not in my data). The bead's premise (file takes ~14 minutes) was stale (~300s alone); the real failure was load-induced kills at exactly 600s in 8 of 17 logged runs (comment `run-all.js:33-35`).
- O2 / R2 met. Limit and reason sit beside the constant, `run-all.js:30-38`, and in `docs/testing.md` (per-file timeout paragraph, edited in this commit).
- Scope addition (human-approved per commit message): `test/quarantine.json` drops the stale `test-bd-merge.js` entry that made every green kit run exit 1; `scripts/quarantine.test.js` relaxed to match.
- Title promise (run-all.js stops killing test-bead-workspace.js): kept, by raising the limit rather than speeding the file.
- user would notice: no. Residual: a genuine hang now takes up to 20 minutes to stop; the slow files were not sped up.

## bw-yzwf.5 (merged 05c36cee): met

- O1 / R1 met. `DispatchActions.resolveLabelConflict` removes every dispatch label except the kept one and reads back (`src/dispatch/actions.ts:416-448` @05c36cee); test in `src/test/suite/dispatch/actions.test.ts` ("keeping dispatch-failed over dispatch-submitted ...") asserts writes `['remove dispatch-submitted']` and labels `['dispatch-failed']`.
- O2 / R2 met. `actions.ts:420-427` returns `already-resolved` with "... the conflict is already resolved" and writes nothing; test asserts both.
- O3 / R3 met. `actions.ts:428-431` returns `cancelled` before any write; test asserts writes empty.
- O4 / R4 met. Row hint now reads "Resolve Label Conflict… keeps the one you choose and removes the rest" (`src/views/needsYouModel.ts:44`); `package.json:896-899` makes `beadweaver.resolveLabelConflict` the row's inline entry (plus a context entry at `:901`); tests in `src/test/suite/views/needsYouModel.test.ts` assert the hint and that the inline entries for the row's `contextValue` are exactly `['beadweaver.resolveLabelConflict']`, read from `package.json`.
- Title promise (resolve a label conflict from Needs You): kept. Command wired at `src/views/dispatchCommands.ts:539-547`, quick pick with a meaning per label at `:555-561`.
- user would notice: no. Minor drift: `docs/design/dispatch-views.md:706` still says the row comes "with Open Bead", though the inline Open Bead was replaced; the bead's footprint listed that page and it was not edited.

## bw-tkvx (merged ddcbbb0f): partly; pool and TIMEOUT work are in, two criteria met only by reinterpretation

- O1 / R1 partly. Bounded and overridable: `kit/test/run-all.js:29` @ddcbbb0f (`BW_KIT_CONCURRENCY`; `1` gives serial, comment `:28`). The default is `max(2, min(8, cpus))`, not 4, because bw-zary had already set it; the Linux lane keeps 4 (`scripts/linux/run-steps.js` `KIT_CONCURRENCY`). R1's check, "a runner test at 4 and at 1 that shows how many files ran at once", does not exist in the commit.
- O2 / R2 partly. `docs/testing.md:185` records two full runs, 568.5s and 446.7s, both 40/40 (files had grown from 26 to 40), against the 1974.1s baseline. Runs were on the branch after its own refactor, not on unchanged main.
- O3 / R3 met. `run-all.js:177` prints `TIMEOUT  <f>  <s>s  (killed at the <N>s per-file limit)`; tests `kit/test/test-run-all-log.js:55-56` and `scripts/linux/run-steps.test.js:76-86`; limit and reason at `run-all.js:30-33`.
- O4 / R4 partly. `scripts/linux/run-steps.js:15,45` calls `runAll.runFiles` and its own pool copy is gone; `run-steps.test.js` updated, handoff reports 8/8. But "npm run test:linux's kit step still passes" is not met: the kit step reports 35/40 (five files fail in the image: no bd store or `.git`), identical on main's commit. Recorded in `docs/testing.md`; no follow-up bead filed (handoff).
- O5 / R5 n/a. `test-bead-abandon.js` passed 10/10 in both runs, so no concurrency-only failure appeared (`docs/testing.md` near line 185).
- Title promise (kit suite ~33 min, run 4 at a time): kept. Suite fell to 447-569s and the Linux lane shares the one pool.
- user would notice: no. Suite is much faster. The Linux lane's kit step is still red as before, and its five failures (`test-corpus`, `test-store-guard`, `test-rule-ids`, plus two already known) have no bead.

Read at each merged commit; test suites not re-run. Line ranges marked ~ are taken from the diff hunk headers, not a numbered read. O = original criterion, R = rewritten criterion.

## bw-smgf (merged 30378826): met, no user-noticeable miss

- O1 / R1 met. `src/backend/bdBackend.ts:~480-487` @30378826 strips every `dispatch-*` label except `dispatch-cleanup-pending` after the `claude_session_id` unset in `close()`. Tests: `src/test/suite/backend/bdBackend.test.ts:~558-582` (strips `dispatch-running`, keeps `dispatch-cleanup-pending` and `team-x`; no label call when nothing is stale). The label list is read from the close result (`result.labels`). Against a real `bd`, a close echo without `labels` would silently strip nothing; only the mocked runner covers that path.
- O2 / R2 met, on handoff evidence only (a data write, nothing in the commit). The user ran `close-litter-pass.js --execute` after approving. Before 98 stale labels and 12 stale session ids, after 0 and 0, confirmed by the agent's own dry run. The counts are in the commit message and handoff. Both before/after tallies are named.
- O3 / R3 met on handoff evidence: `npm test` 1669 passing, 0 failing (count stated).
- Title promise (dispatcher closes strip stale labels, backlog cleaned) kept.
- user would notice: no

## bw-nqdy (merged c5924eb1): met, no user-noticeable miss

- O1 / R1 met. Six entries in `docs/decisions.md` @c5924eb1: One gate, two runners (:264), Backend choice is explicit (:279), On Gas City, follow Gas City's model (:290), On Lite, match Gas City (:305), Tool and workpiece (:356), Beadweaver owns the guardrails (:372). Each has Rule, Why, Rejected, Kind, Applies to and Revisit if, and a "Flagged for human review" line. The four contract entries sit under "## Contract" (:19) and the other two under "## One-way door" (:324). The Lite entry carries "Added at the user's request (2026-10-14)" (:307).
- O2 / R2 met. bw-rzuv amended at `decisions.md:66` (dated refinement note). bw-ftxd at `:133` ("Superseded in part 2026-10-14"). bw-rcxh.3 at `:354` ("Direction changed 2026-10-14"). bw-puhq at `:253` and bw-gesb.3 at `:462` carry the "Under test 2026-10-14: bw-dtsm ... Not decided" note. The superseded text is marked but kept, as amended-in-place intends. bw-akka (`:114`) was also amended, beyond the criterion.
- O3 / R3 met. `docs/design/architecture.md:34-38` and `docs/design/product.md:25-29` @c5924eb1 now say the user chooses the backend and a reachable city only suggests a switch. The only remaining "reachable" hits in those files are unrelated.
- O4 / R4 met. `bd show bw-hs8.6` today shows the explicit rule (setting, detection only suggests, per-bead backend, "held behind bw-dtsm" note) and a DEPENDS ON edge to bw-dtsm. `bw-hs8.4` shows a `bw-dtsm` mention. That is the live store, not the commit, so it is checked now rather than at merge. The handoff says the store edits were made.
- O5 / R5 met. The squash exists with a handoff; the handoff says the work was submitted.
- Title promise (decisions recorded, flagged for review) kept.
- user would notice: no

## bw-cwcq (merged 29740bc4): met, no user-noticeable miss

- O1 / R1 met. `kit/hooks/bd-create-guard.js:~34-66` (`resolvedDir`, `bdInvocations`) resolves the leading `cd` or `-C/--directory` and reads that dir's kit config at `main()` (`readKitConfig(dir)`). Test `kit/test/test-bead-id.js:~196-215` (scratch cd, quoted cd, not-yet-created rig, `-C`, `--directory=`).
- O2 / R2 met. Bash commands go through the shared parser, so a `bd create` inside quotes or a heredoc body is not a segment (`bd-create-guard.js:~47-52`). Test `test-bead-id.js:~229-241` (echo, commit message, `cat > f <<EOF`, `node x <<EOF`).
- O3 / R3 met. Test `test-bead-id.js:~243-258`: bare, after `&&`, `bash -c`, `$()`, `if/then`, `bash <<EOF`, quoted `&&` in a title are all still denied. "Red then green" is only in the handoff (4 failed on the old guard); R3 does not require it.
- O4 / R4 met. `kit/test/corpus/guards.jsonl:17-18` @29740bc4 lose `knownFailing:"bw-cwcq"` and that is the only corpus change, so no must-deny entry changed.
- O5 / R5 met. Handoff evidence: an independent-check subagent ran `node kit/test/test-corpus.js --must-deny` from a fresh shell, 15/15, all 11 must-deny entries still deny, CONFIRMED 3 / CONTRADICTED 0.
- Caveats, not criteria: only the leading `cd` moves the cwd, so `mkdir x && cd x && bd create` is judged in the session cwd. PowerShell keeps the old regex path. Both are documented in the handoff.
- Title promise kept.
- user would notice: no

## bw-jmqz.3 (merged 142bbe01): mostly met, small deviation on the Bill panel

- O1 met. `src/test/suite/dispatch/bill.test.ts:19-89` @142bbe01: suite `billOf`, 10 tests. Full metadata (:20), missing `dispatch_usage` (:41), missing `handoff_at` (:56), zero interactions (:66, :71). Implementation `src/dispatch/bill.ts:84-91`.
- R1 met. Same tests, one per named case; wall-clock is undefined unless both timestamps parse (`bill.ts:32-36`).
- O2 met. `src/test/suite/views/beadPanelHtml.test.ts:156-198`: 4 tests with "beadPanel" in the title, including full metadata and `dispatch_usage` absent. `billSection` is in `src/views/beadPanelHtml.ts:~130-148`, wired into the panel at `:~182`.
- R2 partly. Wall-clock, retries, tokens and dollars are shown only when recorded. "Human interactions" is always shown, as 0, even when nothing was recorded (`beadPanelHtml.ts:~140`; test `:183` pins "only human interactions, as 0"). It also renders a Bill section on every bead, including ones that were never dispatched. The rewrite says "nothing for the missing ones", and the title says "each shown only when recorded".
- Title promise mostly kept. The Bill is built and shown, and the metadata keys are hidden from the generic table so nothing is duplicated (`beadPanelHtml.ts:~148`).
- user would notice: minor yes. A hand-created or never-dispatched bead shows a Bill table reading "Human interactions 0". A user who expects the section to be absent would see that.

## bw-jfdv (merged fade0836): code met, the human review criterion is not recorded as done

- O1 / R1 met. `scripts/demo/shared/terminal-chaos.test.js` (6 tests per handoff) checks the dry run. `terminal-chaos.js:50-73` stages 4 pane folders plus a repo with 6 `bead/sa-*` branches; `:113-119` `dryRun` writes `dry-run.json`; one pane is a `question` state (`:35`, `:78-80`).
- O2 / R2 met. `terminal-chaos.js:36` `RECORD_OUTPUTS` = recording.mp4, recording-meta.json, slide.png, and `:229` fails the record if any is missing. The committed take has `docs/demos/bw-jfdv/recording.mp4` (1.2 MB), `recording-meta.json` (3840x2088, 30fps) and `slide.png`. Slide text checked in the image: Issue tracker, CI, Source control, and "built for a team of humans; best practice priced for a large one" (`:37-40`).
- O3 / R3 partly. The take exists and the frame (`frame-15s.png`) shows four claude terminals plus a git pane with six branches, the login-redirect one stopped at a question, and no console window or personal path. The criterion's own verdict, "a human judges it usable", is not recorded: the handoff only lists items "for review". The title bar reads "[Extension Development Host] claude - scratch - Visual Studio Code", visible in frame, so the "no error / no console" test passes but "usable as section 1" is open.
- Deviation from the description: the git pane is a fifth editor-grid pane, not the bottom panel (stated in the handoff). The slide is a separate PNG, not part of the recording. Both are consistent with the criteria.
- Title promise (record section 1: four terminals, branch list, slide) kept.
- user would notice: minor yes. The dev-host title bar is on screen in every frame and needs cropping, and nobody has signed the take off as usable.

## Summary

Beads where a user would notice a miss: bw-jmqz.3 (a Bill section that always shows "Human interactions 0"), bw-jfdv (dev-host title bar in frame, no recorded sign-off). bw-smgf, bw-nqdy and bw-cwcq: no.

## bw-uczr.7 (merged 9317d5a1): meets all three; no user-noticeable miss (small gap against the description)

- O1 / R1 met. `src/views/focusModel.ts:68-130` (waits and unlocks walks, epic leaf nodes at `:84,97`, cap and `more` at `:48,57-60`); tests `src/test/suite/views/focusModel.test.ts:54` (demo-rel14, 2 hops, epic node), `:75` (9 unlockers, 7 shown, `more` = 2), `:94`, `:101`, `:117`. `webview/dispatch/focus.tsx:66-70` renders "+N more".
- O2 / R2 met at the model level. `focusModel.ts:191-227` (`moveFocusHighlight`, `pushFocusTrail`, `popFocusTrail`), tests `focusModel.test.ts:125-190`. The DOM wiring (`focus.tsx:114-133`) is not under test: the criterion's "focus keys" suite tests the pure functions, not the key handler.
- O3 / R3 met. Screenshots [`focus-dark.png`](images/dep-views-focus-dark.png) and `focus-light.png` added; `scripts/demo/capture-dep-views.ts` `--bead` now drives this view; the handoff says the human judged it at review. The [review] verdict itself is not in the repo, only in the handoff.
- Title promise kept: Focus replaces the placeholder in the centre toggle (`webview/dispatch/index.tsx` diff, `FocusPane`), centre/waits/unlocks, click to refocus, trail back (`focus.tsx:106-131`).
- Gap: the description says "at 1, 2 or 3 hops". `buildFocusView` supports all three (`focusModel.ts:45-53,142`, tested) but the page is fixed at the default 2 (`src/views/dispatchPanelModel.ts` `focus: buildFocusView(model, selectedId)`); no control to pick 1 or 3. The handoff flags it. Not in any criterion.
- user would notice: no (a user would not see a missing hop selector unless looking for one).

## bw-ctkn.4 (merged efd8b4a8): meets all three; no miss. The squash holds only a test fix

- Note: `git show --stat efd8b4a8` lists only `src/test/suite/dispatch/permissionBroker.test.ts` (a flaky-test fix from the merge queue's refinery run). The feature itself (woff, package.json icon, status text) landed earlier in `c4343e22`, same bead id, and is present at efd8b4a8.
- O1 / R1 met. `src/views/dispatchStatus.ts:42` (`$(beadweaver-mark) ${s.text}`); test `src/test/suite/views/dispatchStatus.test.ts:87-111` (`assert.match(captured!.text, /^\$\(beadweaver-mark\)/)` at `:105`).
- O2 / R2 met. `package.json:68-76` (`beadweaver-mark`, fontPath `resources/logo/beadweaver-mark.woff`, fontCharacter `\F101`); `resources/logo/beadweaver-mark.woff` exists (1304 bytes at efd8b4a8); test `dispatchStatus.test.ts:108-110` checks existence and the character.
- O3 / R3 met by inspection, not rerun. `.vscodeignore` has `!resources/**` ("Static assets referenced by package.json"), so the woff is packaged; `vsce` exit status was not rerun.
- Title promise kept: the icon is on the Dispatch status item. Not animated, per the description.
- user would notice: no.

## bw-vzhd.4 (merged 73769779): meets all four; no user-noticeable miss (one small framing inexactness)

- O1 / R1 met (not rerun). `video/src/lib/footage.test.ts` exists, 132 lines; handoff states it passes.
- O2 / R2 met. `footage.test.ts:22-25` (10x over 60 s = 6 s), `:28-46` (monotonic, continuous), `:50-53` (3840x2100 gives x 53.5, w 3733, h 2100), `:60-65` (clamp), `:71-74` (scale 3), `:76-82` (translate), `:84-95` (identity outside, scale 3 at hold). The translate is asserted for `computeZoomTransform`, not at the hold frame; the hold-frame test checks only scale (`:93`).
- O3 / R3 met. Rule is rejection, documented in `video/src/lib/footage.ts:89-98`, asserted at `footage.test.ts:105-113`.
- O4 / R4 met by code, not rerun. `video/src/components/Footage.tsx:80-101` (HEAD check behind `delayRender`, `PlaceholderSlate` when the file is not ok, no throw); registered in `video/src/Root.tsx` (FootagePreview). Typecheck exit and the `remotion still` runs rest on the handoff.
- Title promise kept: 16:9 crop (`Footage.tsx:103-106`), speed ranges (`:25-59`), zooms (`:105,112`), config via `video/src/shots/schema.ts` and `shot-sample.ts`, start offset (`:12,74`).
- Minor: the zoom transform normalises the rect against the full source width (`footage.ts:108-116`), while the frame shows the 3733 px crop. A zoom lands about 1.4 percent off-centre and the effective scale is about 2.9. Matches the bead's own spec numbers (scale 3 of 3840) and is small.
- user would notice: no.

## bw-vwgq.1 (merged f6580649): meets the substance; criterion 2's unit-test half and criterion 4's all-pass are partly met. No user-noticeable miss

- O1 / R1 met. `src/test/integration/mergeQueue.test.ts:130-170` (dirty main, behind origin: outcome `merged`, warning matches, `merged_commit` equals origin's tip, status closed). Code: `src/dispatch/mergeQueue.ts:269` (stamps `merged_commit` straight after the push), `src/dispatch/mergeGit.ts:108-120,168` (`freshMainRef`, `isOnMain` on a fetched origin). The refused fast-forward warning already existed (`mergeQueue.ts:17,278`) and is now reachable because the check no longer throws first. Red-then-green was not rerun.
- O2 / R2 partly. Integration half met: `mergeQueue.test.ts:172-207` (already-landed branch, local main behind, self-heals to Merged), via `mergeGit.ts:243-245` (`findCommitsByMessage` on a fresh ref). The unit-test half is not met: the squash does not touch `src/test/suite/dispatch/actions.test.ts` (not in `--stat`). `confirmAlreadyMerged` (`src/dispatch/actions.ts:690`) shares `findCommitsByMessage`, so it benefits, but no new test asserts it.
- O3 / R3 met. `src/test/integration/verifyWorkspace.test.ts:375-396` (ahead.ts visible, `changedFiles` is only the bead's own file); `src/dispatch/verifyWorkspace.ts:397-409` (fetch, rebase onto FETCH_HEAD), `:459` (`base` uses `rebasedOnto`).
- O4 / R4 partly. Handoff: unit 2258 passing; integration 237 passing and 1 failing (`chain: fail -> retry ...`), shown to fail on pristine main too and filed as bw-fzbt. So "pass" is not literally true, but the failure is not from this change. Counts are stated, as asked.
- O5 / R5 met. `docs/design/conventions.md:1078-1080` (step 1), `:1093-1099` (step 3), `:1126` and following (recovery), all name origin as the reference for the landing check, self-heal and verify's base.
- Title promise kept: a bead whose push landed is no longer marked Failed when local main lags.
- Side effects: it raised sessionEndChain timeouts 30 s to 60 s and the mergeBatch suite timeout (`stat` shows `mergeBatch.test.ts` and `sessionEndChain.test.ts` changed) to absorb the added fetch.
- user would notice: no.

## bw-jzjz.1 (merged 2b5c4ce4): meets all three at the model level; R3's "in the dispatch list" is not true at this commit. No user-noticeable miss, nothing to see yet

- O1 / R1 met. `src/dispatch/sessionActivity.ts:58-91` (`parseActivity`: the partial line is skipped at `:65-68`, text-only sets `lastOutputAt` only); tests `src/test/suite/sessionActivity.test.ts:23,36,41`.
- O2 / R2 met. `sessionActivity.ts:139-215` (`SessionActivityWatcher`, `COALESCE_MS = 1500` at `:126`, drops changes while a read is pending at `:195-204`, `sync` unwatches ids no longer passed at `:155-166`); tests `sessionActivity.test.ts:101,118`. A bead leaving the live states is handled in `liveTranscriptPaths` (`:93-112`, running/retrying only) via the store sync (`src/dispatch/store.ts` diff, `sessionActivity?.sync(...)` on every refresh). Real fs wiring in `src/extension.ts` (`fs.watchFile` at 1000 ms).
- O3 met. `src/dispatch/model/dispatch.ts:728,748-749` (fields set only for `in-session`/`retrying` with a snapshot entry); tests `sessionActivity.test.ts:167,173`.
- R3 partly. The data is on the dispatch model item, but no view reads `latestAction` or `lastOutputAt` at this commit (`git grep` finds them only in `dispatch.ts` and `sessionActivity.ts`). Display arrived later in bw-jzjz.2 (`1120730b`). The original ("carries the activity fields") is met; the rewrite's "shows ... in the dispatch list" overstates what this bead delivered.
- Title promise: "latest action and last-output time for live dispatched beads" is kept as data. A user sees nothing until bw-jzjz.2.
- user would notice: no.

## bw-bgxc (merged 62dff4c7): all met, no user-noticeable miss

- O1 met. `scripts/metrics/session-alert.js:33-38` prints one line per breach with its age ("N minutes ago"); `:42-60` returns nothing for a missing file, bad JSON or no breaches; `:72-75` exits 0. Tests: `scripts/metrics/session-alert.test.js:21-160` (12 tests, CLI cases at `:129-158` assert `status === 0`). `test:scripts` picks up every `*.test.js` (`scripts/run-script-tests.js:16-25`).
- R1 met, one caveat. Same code and tests. The hook's stdout reaches Claude as session context; the script does not itself guarantee the user sees it in the terminal. The close reason claims only that breaches are printed.
- O2 met. `.claude/settings.json:89-93` at the commit adds one command to the SessionStart hooks array after bd-session-recover; the diff is that 5-line addition only (`git show --stat`: 5 lines in settings.json).
- R2 met. Same diff.
- user would notice: no

## bw-mjak (merged 52cb7439): premise differed from the bead, outcome fine; R3 literally not met, no user-noticeable miss

- O1 met. The commit message states the cause: stale assertions in `scripts/demo/verify-bead-graph.ts`, not a sandbox quirk and not a regression, with the traced earlier beads (bw-reme.5, bw-reme.6, bw-reme.2). Neither of the two causes the criterion offered, but it names a cause with evidence. The handoff says the BW_DEMO_SCREEN=3 warning was ruled out by two clean runs.
- R1 met. Same.
- O2 met (per the handoff: 15/15 passing twice in a row; not rerun here). Fixes: `.ledger .state-bar .seg` (`verify-bead-graph.ts:149`), `.epic-list` selectors (`:175`, `:443`, `:465-469`), three grid tracks (`:488-492`).
- R2 met. Same; the four named tests are the ones edited.
- O3 not applicable / partly. Not sandbox-specific and not an app regression, so the "no assertion changes" branch of the criterion did not fit. The fix changed test assertions, but each follows an intended UI change that another test already pins (the commit cites the 'two columns ... with a splitter track' test in `src/test/suite/views/dispatchWebview.test.ts`).
- R3 not met literally. It requires `git diff main` to show no assertion changes in `verify-bead-graph.ts`; the diff changes the tracks-count assertion from 2 to 3 (`:491-492`) and the selectors. Justified: the tests were stale, not hiding a bug. The criterion presumed the cause.
- Note: the commit also rewrote 17 demo screenshot PNGs, churn unrelated to the fix.
- user would notice: no

## bw-eazq.3 (merged c27edd95): all met, no user-noticeable miss

- O1 met. `src/test/suite/views/panelLifecycle.test.ts:68-116` has one test per verb. The four row verbs are checked against `BEAD_MENU` and the `webview/context` entries in package.json (`:68-100`); Create Issue and Toggle Ranking Mode post a message that `src/views/dispatchPanel.ts:169-174` routes to the same `beadweaver.*` commands (`:106-116`), plus a page-source check (`:118-127`). The row commands take the context's `id` (`issueIdOf`, `src/views/issueCommands.ts:19-25`), so they act on the clicked bead. Most tests are structural (manifest and menu content), not driven clicks. "Seen red first" is claimed in the commit message and cannot be seen in the squash.
- R1 met. Same; each action runs the same command as the sidebar. Close and Delete are on every bead row; Undefer only on deferred rows; New Child only on epic rows (`src/views/beadContext.ts` BEAD_MENU `6_manage` entries).
- O2 met. `src/views/actionCatalogue.ts:80-90` lists all six with `surfaces: ['sidebar','panel']`; the six `gap: bw-eazq.3` entries are gone from `PARITY_ALLOW_LIST` (`:106-117` now lists only eazq.2 and eazq.5 gaps); `actionCatalogue.test.ts` known-gaps list shrunk to match.
- R2 met. Same.
- user would notice: no. Create Issue and Toggle Ranking Mode are header buttons in the panel. The four row verbs are right-click only, which is how the panel's other verbs already work.

## bw-ypkh.4 (merged 005cc7f1): all met, one weakness, no user-noticeable miss

- O1 met. `scripts/check-css-tokens.js:96-135` flags font-size, border-radius and gap literals outside `:root` and exits 1 listing `file:line`; the CSS under `webview/dispatch/` was cleaned (8 files, 31 lines changed). The before-run failure output is from the bead's evidence, not reproducible from the squash.
- R1 met, with a caveat: "outside the token definitions" is qualified by a 30-entry blanket allow-list (`check-css-tokens.js:25-56`), matched by value in any file, including 4px, 5px, 6px radii and 4px-24px gaps. Most remaining literals are therefore permitted, so the check catches only values on neither list.
- O2 met. `scripts/check-css-tokens.test.js` (11 tests, `:34-126`), including a real-CSS-clean test (`:126`). `test:scripts` globs it up. The script is not itself in any other npm script or CI step (`git grep check-css-tokens` at the commit finds only the script and its test).
- R2 met. Same.
- O3 met. `check-css-tokens.js:58-62` throws on an allow-list entry with no reason; the test at `check-css-tokens.test.js:105-110` asserts it.
- R3 met. Same.
- user would notice: no (developer-facing lint).

## bw-eptd.8 (merged 165fbbf8): all met, intent kept, no user-noticeable miss

- O1 met. `src/test/integration/mergeQueue.test.ts:326-349` (AC1): `sent-back` outcome naming `shared.txt`, one message to the session, labels `['dispatch-running']`, a `conflict` event with the files, main untouched. The test runs through `sendMergeFix` from `src/dispatch/retry.ts` (`:289-310`). The command `npm run test:integration -- --grep "merge queue"` works only by accident: `scripts/run-integration.js:91` reads `BW_TEST_GREP`, not argv, so the whole suite runs; the new suite's title does contain "merge queue" (`:325`).
- R1 met. Same.
- O2 met. `mergeQueue.test.ts:351-375` (AC2): after the simulated session fix and a new handoff, nothing lands while Running, `verifyFinishedSession` moves the bead to `['dispatch-needs-merge']`, and main and origin are unchanged. The session's actions are simulated in the test (git commands and a manual `handoff_at` write), not run by a real agent.
- R2 met. Same.
- O3 met. `mergeQueue.test.ts:377-447` (AC3): a post-rebase test failure takes the same path; after the retries are spent the bead is `dispatch-waiting`, `waiting_reason` `conflict` (`:445`) and `failure_reason` matches "1 of 1 merge fixes (beadweaver.lite.mergeFixRetries)" (`:447`). The failure reason text names the budget and, per the test setup, the failing test.
- R3 met. Same.
- O4 met. `src/dispatch/conflictResolution.ts` does not exist at the commit; `src/test/suite/extension.test.ts:62-66` asserts the old settings are undefined and the file is absent; `package.json:461-465` defines `mergeFixRetries`; the D3 entry is in `docs/decisions.md` ("Integration failures go to the bead's own session first...", D3). Compile and test results not rerun.
- R4 met. Same.
- Title kept: the queue sends the conflict to the bead's own session and returns the changed diff to Ready to merge for the user to approve.
- user would notice: no

## bw-ftbk (merged e7f80448): mostly met; AC4 deliberately not done by hand
Original and rewritten criteria are the same in substance (R1..R4 = O1..O4). Paths at e7f80448; the close reason itself is not in the repo, so cause claims are judged from the squash message and the code.

- O1 / R1 partly. Cause named in the commit message: R3 only sees beads already labelled dispatch-cleanup-pending, and four close paths skip the label (`src/dispatch/actions.ts:810,852` confirmAlreadyMerged/confirmMergedUnverified, `src/dispatch/mergeWatcher.ts:67,83` two recovery closes), plus raw `bd close` outside the app (`src/dispatch/reconcile.ts:137` R3b). A cause per each of the 9 worktrees is not in the repo; it lives only in ac_evidence. The general cause is right and evidenced; "per worktree" is not checkable here.
- O2 / R2 met. Fix: `src/dispatch/reconcile.ts:137` markCleanupPendingRule, `src/dispatch/mergeQueue.ts:273` markUnlabeledCleanupPending, `src/dispatch/conventions.ts:190` markCleanupPending. Tests: `src/test/suite/dispatch/reconciler.test.ts:448` (R3b suite, label then cleanup), `src/test/suite/dispatch/mergeQueue.test.ts:497`, `actions.test.ts:1012-1023`. Kit retire path: `kit/test/test-bead-workspace-retire.js:86`.
- O3 / R3 met. `.codex/config.toml` tolerated as a plain ` M` edit: `kit/hooks/lib/git-workspace.js:419`, `src/dispatch/mergeGit.ts:57`, removal now `--force`; test `kit/test/test-bead-workspace-retire.js:86`.
- O4 / R4 not met as written. The 9 leftovers and bw-vkgh.2 were not removed by this bead; the user answered "Let the new rule self-clean", so R3b plus R3 remove them after merge (decision recorded in the handoff only). Before/after `git worktree list` was not quoted because nothing was removed. bw-reme.10 cannot be proven merged (separate commits) and stays until a human removes it (`docs/design/conventions.md` R3b note). Intent kept: the user chose this path.
- Title promise (stop worktrees of closed beads being left behind) kept for every path the bead found. Residual: bw-reme.10-style beads whose commits landed individually.
- user would notice: no (one leftover, bw-reme.10, may remain on disk).

## bw-eepf (merged 8861be07): met
- O1 / R1 met. Synchronous dirty flag set on any input/change: `src/views/beadForm.ts:161` markEditing, inputs wired just below; host asks first, `src/views/beadPanel.ts:123` render({background}) posts `canRender` (`:163`), page refuses when dirty. Test `src/test/suite/views/beadFormRace.test.ts:188` (concurrent write mid-edit, field keeps local text) with a 30ms-delay bridge; handoff says red before, green after (3 of 4 failing).
- O2 / R2 met. Add and remove dependency row both call markEditing (`src/views/beadForm.ts` add-dep handler and `[data-remove-dep]` handlers); tests `beadFormRace.test.ts:200` and `:215`.
- Title promise kept. Not done (stated in handoff): an edit typed while a Save is in flight is still replaced by the post-save render; outside the criteria.
- user would notice: no.

## bw-zuwr (merged 417e7276): met
- O1 / R1 met. Identical read dropped before any redraw: `src/views/beadPanel.ts` render(): `if (opts.background && this.hasRenderedOnce && this.contentOf(state) === this.shownContent) return;` with `shownContent` set in `show()`. Test `src/test/suite/views/beadPanel.test.ts:154`.
- O2 / R2 met. Changed bead (`beadPanel.test.ts:166`) and a changed comment (`:179`) still redraw.
- O3 / R3 met. ResizeObserver saves heights into `vscode.setState` keyed by bead id and restores on load: `src/views/beadForm.ts:196-210`; tests `src/test/suite/views/beadFormResize.test.ts:71,82,89`.
- O4 / R4 met, with a stated refinement. Dirty-form handling kept; `beadPanel.test.ts:193` shows an unchanged read no longer raises the "changed elsewhere" banner while a changed one still does (previously the banner showed with nothing changed). Existing beadPanel tests were kept (one edited, `beadFormRace.test.ts` fake API gained get/setState).
- Title promise kept (no redraw on unrelated events, resized textareas survive). Minor: heights set in a create panel do not carry to the edit panel after Create.
- user would notice: no.

## bw-sfar.1 (merged 74d53da5): met on the tool; promised consumers not wired yet
- O1 / R1 met. Schema validation and element-rect-to-recording-pixel mapping incl. webview iframe offset: `scripts/demo/shared/cursor/clicks.js:34,60`; tests `clicks.test.js:11-65` (iframe offset at dpr 2 at `:50`).
- O2 / R2 met. Time-to-frame `overlay.js:33,39`, pointer glide `:57`, rings `:72`; tests `overlay.test.js:20-90` incl. real encode `:111`.
- O3 / R3 met (review criterion, judged from the committed still). [`03-merge-click.png`](images/bw-sfar-1-merge-click.png) shows the gold ring and pointer on the Merge button; fixture rects in `scripts/demo/shared/cursor/fixture/clicks.json:6-8`; `composited.mp4` and `overlay.webm` are in the commit. Fixture is a 5 s still, not a live take (README says so).
- Title promise partly kept: one clicks.json format and one renderer exist (`overlay.js`), and `src/test/demo/clickLog.ts` writes the log, but no scenario calls ClickLog and the Remotion promo does not yet consume the overlay (handoff and `docs/demos/bw-sfar.1/README.md` last paragraph; consumers are bw-vzhd.24, bw-dbjw.5/.6). Page-origin assumption in clickLog (viewport at recording top-left) unverified live.
- user would notice: no, not until a film is made; then it would first show whether clickLog measures correctly.

## bw-fzuj (merged 31bcfc4e): criteria 1-4 met; criterion 5 (listening) not shown
- O1 / R1 met, with a caveat. Stress is misaki's native the bracket-then-parenthesis stress marks (+1, +2, -1, -2) and the `/phonemes/` form passed through untouched (`scripts/demo/run-narrate.js` speechParts `:155`; docs in `docs/testing.md:1400-1407`, `docs/demos/narration-directing.md`). Tests `scripts/demo/run-narrate.test.js:72` (what reaches render.py) and the real render `:172` (stress changes phonemes and clip). Caveat: the stress mark on "is it right" is a no-op because misaki already stresses it, so that line uses rate/gain instead (handoff; `docs/demos/flagship-dale/script.md:223`); "chosen syllable" is via phoneme override.
- O2 / R2 met. `{rate 0.8: ...}` -> its own part with `speed`: `run-narrate.js:126,155`, `render.py:49,100`; test `run-narrate.test.js:78`.
- O3 / R3 met. `{gain -6: ...}` -> `gain_db`, applied to the span's own samples (`render.py:58-61`), so an edit keeps it on the same words; test `run-narrate.test.js:90`; real render `:172`.
- O4 / R4 met. `docs/testing.md:1396-1424` has an example for stress, rate (`:1408`) and volume (`:1410`); plus the cheat sheet `docs/demos/narration-directing.md`.
- O5 / R5 not shown. The user chose four Dale spots; they are directed (`docs/demos/flagship-dale/script.md:115,190,223,263`) and re-rendered with before/after clips in `docs/demos/bw-fzuj/narration/`, but the handoff ends "Next: the human listens and judges AC5". No recorded judgement. Directed lines run 0.4-0.9 s longer and the assembled Dale film (bw-dbjw.8) was not re-assembled with the new clips.
- Title promise kept: a narrator can direct stress, timing and volume from script.md. Side fixes: UTF-8 input bug in render.py (garbled em dash and phonemes since bw-dsnw), ~0.75 s padding trimmed at joins, assemble.js caption marks stripped.
- Symptom: the film built before this change has older clips; Dale beats 05/09/11/12 now run 0.8-2.9 s longer, so the film's timing is stale until re-assembled. Four unrelated script tests failing on the branch were pre-existing in untouched files.
- user would notice: no for the tooling; the listen check (criterion 5) is still owed.

Squash commits read at the merged sha; `path:line` is at that commit. Test suites were not re-run; "met" for a test criterion means the test exists and asserts the claim. O = original criterion, R = v1 rewrite.

## bw-hjrn.9 (merged 66510d93): mostly met; the "Needs You row" is placed elsewhere

- O1 / R1 partly. Status bar: `src/views/needsYouModel.ts:427-446` (text adds `$(warning) running low`, `warning` flag, row words in tooltip), tested at `src/test/suite/views/needsYouModel.test.ts:240-320` (will-run-out, reaches-reserve, in-reserve, both periods at once at :260, no reading at :272). The row in words with times is `src/views/capacityWarning.ts:32-62`. But the "Needs You capacity row" is not in the Needs You list or tree: it is the Dispatch panel's ledger row (`webview/dispatch/components.tsx:140`, `dispatchPanelModel.ts:739,754`, tested `dispatchPanelModel.test.ts:812-845`). The handoff admits this placement call. The status-bar tooltip and the row carry the words, so the user is warned, just not in the place the bead named.
- O2 / R2 met. `src/views/dispatchPanelModel.ts:651` adds `reserve` to each meter; drawn at `webview/dispatch/capacityMeter.tsx:34`, hatched in `capacityMeter.css:103-105`; tested at `dispatchPanelModel.test.ts:848-850` (window from 85%, week from 90%).
- O3 / R3 met by footprint. The diffstat touches no launcher, eligibility or wait-queue file; the reserve is carried as display-only state (`dispatch.ts`, `preferences.ts`). Existing suites not re-run.
- O4 / R4 partly. `npm run demo:capacity-warning` exists (`package.json:1310`, `scripts/demo/run-capacity-warning-demo.js:1-45`) and captures four runs into `docs/demos/bw-hjrn.9/` (screens plus `warning.txt`). No recorded human judgement of "reads like a low-fuel light". The copy is calm with a next step (`capacityWarning.ts:56` "Nothing is stopped ... sling less"). `warning.txt` truncates the status-bar text ("0 need you · "), which the handoff explains as an extest limit.
- O5 / R5 met. `webview/dispatch/strip.tsx:90` renders `CapacityWarningRow` under the meters; `src/views/dispatchStripModel.ts` carries the same value; tested `dispatchStripModel.test.ts:82-110` (same words as the panel, none when not low).
- Title promise: kept. A user sees when the window or week will run out, in the status bar, panel and sidebar strip.
- user would notice: no. The warning shows in three places. Only someone who looks for it in the Needs You tree would find it missing.

## bw-zdzd.2 (merged 729b5d8a): met

- O1 / R1 met. `scripts/demo/explainer/seed.js:39-44` reuses Dale's seed (epic opening "Customer value:", three drafts, one [review], two sessions, policy acknowledged: profile via `dale.writeDaleProfile` at :61). `seed.test.js:53-73` asserts the epic and Customer-value text, three draft children, exactly one [review], and nothing ready except drafts; `:75-84` asserts maxSessions 2 and the policy flag. "bd ready empty" is read as "no non-draft bead ready", as in Dale's earlier bead; plain `bd ready` still lists the three drafts, so the literal wording is not met but the intent is.
- O2 / R2 met. `seed.js:26-42` seeds `dispatch_usage` on the merge bead; `seed.test.js:86-99` renders the decision screen's own `billSection` and asserts non-zero Cost and Tokens, and that the dollars equal the seed.
- O3 / R3 met by construction. Three files added (`seed.js`, `seed.test.js`, a `package.json` script line at :1368); no product code changed. Full `npm test` not re-run.
- Title promise: kept. The Bill is non-zero on the seeded bead. The handoff notes the seeded usage also shows in the bead panel as a "bill so far" before Sling.
- user would notice: no.

## bw-xncg.1 (merged 00f7e860): met

- O1 / R1 met. `kit/hooks/lib/handoff.js:268-290` (`labelChange` replaces every dispatch-* label with dispatch-verifying; `labelArgs`; read-back `labelErrors`). `scripts/dispatch/handoff.js:111` applies it in the handoff's own `bd update`, then reads the labels back. Tests: `kit/test/test-handoff.js:118-123` plus scenarios from :140 running the dispatched script against a fake bd for dispatch-running and dispatch-waiting; `src/test/suite/dispatch/handoffParity.test.ts:236-262`.
- O2 / R2 met. A held bead, or one on dispatch-merging, -parked, -queued or -cleanup-pending, keeps its labels while the handoff keys are written (`handoff.js:268-274`). Tested at `test-handoff.js:126-131` and `handoffParity.test.ts:240-257` (one write; labels kept).
- O3 / R3 met. `kit/hooks/bd-submit.js` writes `labelArgs(bead.labels)` in its single update and checks `labelErrors`. Parity is tested in `handoffParity.test.ts:176-262`; the bd-submit side is pinned by a source check (:231) because that tier cannot run a process, with `kit/test/test-submit.js` running it end to end. The suite is titled `handoffParity:` so the bead's grep matches.
- O4 / R4 met. `docs/decisions.md:397-406` has "A handoff enters Verifying at once"; `docs/design/conventions.md:927` states the handoff moves the label.
- O5 / R5 not re-verified. Only the handoff's claim; the change adds tests and edits kit and dispatch scripts.
- Title promise: kept. The label moves on every handoff outcome (not only done), which is a deliberate choice recorded in the handoff.
- user would notice: no. A side effect the handoff flags: a bead idling after handoff no longer counts against maxSessions.

## bw-tmyy (merged 6a4c934f): partly (event gap only, by the user's choice)

- O1 / R1 partly. The commit does not make the session show as Waiting on you or in Needs You. That already existed from bw-dxyw (`session-stopped`, `docs/design/dispatch-views.md:618`), which the bead did not know about. The handoff records that the user chose "Do the event gap only", and that the reconciler does not set dispatch-waiting for idle sessions. The criterion's "or otherwise surfaced in Needs You" holds via bw-dxyw, not via this work. The test "failing first" is the event test below.
- O2 / R2 met. `src/dispatch/sessionEvents.ts:142-145` adds `needs-input` to the `went-quiet` waits when the session has sat idle for the whole grace (`stopped`, `:24`, passed at `src/dispatch/store.ts:197`). Tested at `src/test/suite/dispatch/sessionEvents.test.ts:102-118` (idle alone, and alongside a label wait, recorded once). `scripts/metrics/flow.js:245` counts any non-empty `waits` as `waiting_human`, so the idle time is no longer "deprioritized".
- O3 / R3 met. `docs/design/conventions.md:2195-2197` ("Event log") and `docs/design/dispatch-views.md:618` describe it. `npm test` counts are not in this repo's evidence; the handoff does not state counts.
- Title promise: kept in the part the user chose. The idle session is in Needs You (from bw-dxyw) and the metrics now count it as waiting on the user.
- user would notice: no. The bead is not set to Waiting on you in the label sense.

## bw-ruga (merged 05fc1c93): mostly met; behaviour is per-config

- O1 / R1 met. `kit/hooks/bd-create-guard.js:83-86` denies a task with no or empty `--acceptance`, rule `missing-acceptance`, naming the flag; tested `kit/test/test-bead-id.js:165`.
- O2 / R2 met for the configured case, not for this repo. With `requireAcceptance: ["task","feature","bug"]`, epic and decision are allowed and a `--parent` child task is denied (`test-bead-id.js:176`). This repo sets `requireAcceptance: true` (`.claude/kit/config.json:3`), so here epics are also refused, which is the earlier bw-jqjb rule; the handoff records that the user chose a configurable policy over reversing it.
- O3 / R3 partly. Key `false` or `[]` allows a task without criteria (`test-bead-id.js:185`; `kit/hooks/lib/kit-config.js:105-114`). Key absent under `idFormat: bw` stays strict (`kit-config.js:22,107`), so "absent allows" holds only for repos without idFormat bw; no test covers that other-repo case except `test-bead-id.js:192`.
- O4 / R4 met. `kit/hooks/bd-claim.js:139-147` refuses a claim with an empty field and gives the `bd update <id> --acceptance` hint, with the "copy that text" variant when the description has the heading; tested in `kit/test/test-claim-acceptance.js:66-76` onward (claim proceeds with the field set; epics are skipped).
- O5 / R5 partly. The new tests only add to `test-bead-id.js` (45 insertions, no deletions), and `kit/POLICY.md:46,91` describes both checks. The handoff says only narrowed kit tests were run, not `test:kit`, so "existing suite passes unmodified, with counts" is unproven here.
- O6 / R6 not evidenced. No live-session check appears in the handoff. In this repo the config is `true`, so a task without `--acceptance` is denied in practice.
- Title promise: kept. Beads without the field are refused at create and at claim.
- user would notice: no.

user would notice a miss: none

Citations are `path:line` at the merged (squash) commit. Test suites were not re-run. O = original criterion, R = rewritten criterion.

## bw-utte (merged 2e5b6830): met, no miss

- O1 met. `src/test/suite/dispatch/sessions.test.ts:245-252` sends "this doesn't seem like the right solution here. what are our options?" through `SessionRegistry.message` and asserts the terminal got it verbatim. It was not red first; the recorded reason (no path transforms the text since bw-eptd.7) is in the handoff and commit message, which the criterion allows ("or a recorded reason").
- R1 met. Same test. The "written failing first" branch is not satisfied, but the "or the recorded reason" branch is.
- O2 met. `.claude/commands/bw-dispatch.md:62-65` ("A question back is not a go-ahead"), pinned by `src/test/suite/dispatch/dispatchCommandFile.test.ts:50-56`. The agent recorded it red first.
- R2 met. Same lines.
- O3 met. `src/test/suite/dispatch/retry.test.ts:308-353` scans every `inert()` call site in `src/` against a per-file allow list of dispatcher-text arguments, plus a self-test of the scan. The handoff shows the first version was too strict and was relaxed for launcher.ts. Test run recorded as exit 0.
- R3 met. The recorded code-path trace and the scan test cover "nothing the user types is stripped".
- user would notice: no. It is verification plus one doc rule. Title promise (a question-back is not a go-ahead) is kept as an instruction in the dispatch command; whether live agents obey it is behavioural and not testable here.

## bw-trds.8 (merged 75501d7a): met, no miss

- O1 met. `scripts/spike/dep-routes/crossings/run.js:1-16` bundles and runs `crossings.ts`, which prints per-fixture and total counts per variant (`crossings.ts:490-531`) and sets a non-zero exit only on a rule failure (`:574,580`). The README table (`README.md:46-72`) has the "on shared" and "near arrowhead/junction" columns for a, b, c. The exit-0 run is the agent's evidence, not re-run.
- R1 met. Same.
- O2 partly. The pages (`pages/index.html`, `pages/<fixture>.html`) and screenshots (`closeups-*.png`) show a, b, c side by side at 4x. The human judgement itself is for the user; the agent supplied a recommendation, not a human verdict.
- R2 met. Every variant on the same 7 fixtures (the dep-route gallery's, `README.md:9-11`); arrowhead and junction-dot cases are in the close-ups; the README (`:71-93`) shows one variant (b) can be picked.
- O3 met. `README.md:71` "## Verdict: (b)...", `:95` "**Recommendation.**", `:106` "this session files no follow-up bead."
- R3 met. Same; no follow-up bead per the handoff.
- user would notice: no. Spike delivered as specified. Note: the router can cut one crossing from both lines; the spike counts it once (handoff).

## bw-expb (merged 0eb86714): mostly met, criterion 2 partly, no user-noticeable miss

- O1 met. Tests at `src/test/suite/views/decisionHtml.test.ts:380-405` (empty section is one muted line, filled keeps heading and content, one 13px h2 rule) and `src/test/suite/dispatch/actions.test.ts:831-839` (merge, reject, accept-and-defer refusals contain no `dispatch-`). Code: `src/views/decisionHtml.ts:138` (`emptySection`), `:175,201,254,392`; `src/views/html.ts:50-54` moves h1/h2/.muted/.badge/table into the shared style; `src/dispatch/actions.ts:473,572,613,741` reword refusals. One `dispatch-*` mention remains in a user message, `actions.ts:879` (Resolve Label Conflict), left on purpose and named in the handoff; the criterion only says "refusal messages".
- R1 met. All three assertions are in those tests.
- O2 partly. `npm run demo:evidence-cards` ran and wrote [`01-decision-screen.png`](images/bw-expb-decision-screen.png), but its fixture has every section filled (handoff), so the capture is not "a bead with empty sections". The agent left the first-criterion-visible judgement to the user in VS Code. The layout claim rests on `decisionHtml.test.ts:~389-392` (empty lines sit above the first criterion in the HTML), not on a capture at 1250 px.
- R2 not met by its own wording ("No if ... the capture does not show empty sections").
- O3 / R3 met. Full `npm test`: 4144 passing per the agent's evidence.
- user would notice: no. The collapse and the wording change are in the code. Residual: nobody has looked at an empty-section bead at 1250 px, and three muted lines (Customer value, Demo, Checks) still sit above the first criterion. The title's "Dispatch stylesheet" was done via the shared TOKEN_STYLE.

## bw-mxvu (merged e6d3499c): met, one scope item dropped, minor user-noticeable gap

- O1 / R1 met. `src/dispatch/conventions.ts:112-125` (`isSystemLabel`, `userLabels`; dispatch-*, pool:*, draft, hold, human-only). `src/views/issueActions.ts:108-124` `setLabels` removes only user labels and refuses adding a system label. Tests: `conventions.test.ts`, `issueActions.test.ts`. The editor is the bead form's Labels field, not a separate label editor.
- O2 / R2 met. `src/views/beadPanelHtml.ts:295-299` (header chips) and `src/views/issuesListHtml.ts:26,39` (Labels column chips). Tests `beadPanelHtml.test.ts`, `issuesList.test.ts`.
- O3 / R3 met. `src/views/issuesListModel.ts:44-56` `rowVisible` requires every chosen label; toolbar pick with counts at `issuesListHtml.ts:206`, chips with a Clear button; test in `issuesListModel.test.ts`. Several labels combine with AND (flagged in the handoff).
- O4 / R4 met. Form Labels field with existing-label buttons (`src/views/beadForm.ts:85-87`) saving through `setLabels` to `addLabel`/`removeLabel`; the panel re-reads after save (handoff cites `bdBackend.ts:257-264`, not opened here). Tests `beadForm.test.ts`, `issueActions.test.ts`.
- O5 / R5 met. `beadweaver.browseLabels` (`src/extension.ts:279-291,1642`, `package.json`), `src/views/labelsModel.ts:15-28` (count per label), opens `IssuesListPanel.show(..., [label])`. It picks a single label.
- O6 / R6 met. `docs/design/bd-ui.md:87-106` ("Labels in the cockpit (bw-mxvu)") covers the rule, display, filter and search, edit, browse and what is not built.
- Title and description: "search" met (`bd-ui.md:103`, free-text search matches label names). Description scope 1 also asked for compact labels on sidebar rows; the sidebar tree is explicitly unchanged (`bd-ui.md:99`), deferred in the handoff, and the criteria omit it.
- user would notice: minor. Labels do not appear in the sidebar rows the description promised. Everything in the criteria works.

## bw-rchw (merged 6ee813a8): criteria met against an older run.js, but the new test was red against the run.js it merged with; no user-noticeable miss

- O1 / R1 not met at the merged commit. `kit/test/test-run-resolver.js:55-99` builds a main checkout with an uncommitted stub in `main/.claude/kit/hooks` and a worktree stub, and expects run.js to run main's working-copy file. But run.js at that commit (`kit/hooks/run.js:5-20,101-118`, changed one commit earlier by bw-axzc.1, d12fb08f) runs main's committed `.claude/kit` tree extracted from `refs/heads/main|master:.claude/kit`, and exits 0 with "main has no committed .claude/kit" when there is none. The fixture commits only README.md, so the stub would not run and the main-copy, stdin, deny and exit tests would fail. The agent mutation-tested against the pre-axzc.1 run.js. Later commit 5d20e6bb "Kit tier red in every shadow run: test-run-resolver.js, test-shell.js, test-store-guard.js fail on a clean checkout (bw-cnsw)" rewrote the test to commit the stubs on main and install run.js. So the delivered test was red in the kit suite until bw-cnsw. (Inferred from reading both files; not run.)
- O2 / R2 partly. The three fail-open exits are asserted (`test-run-resolver.js:108-132`: exit 1 plus `not a kit hook name`; exit 0 plus `not inside a git repository`; exit 0 plus `does not exist, kit hook not run`). The first two still hold against the new run.js. The third would fail, since the new run.js stops first at "main has no committed .claude/kit" (`run.js:101-105`). The new run.js also has a fourth fail-open (`:106-110`) and a timeout path (`:116-117`) that are untested.
- O3 / R3 met. `test-run-resolver.js:134-150` checks every hook name in `kit/settings.fragment.json` has `kit/hooks/<name>.js`; independent of run.js behaviour and still valid.
- O4 / R4 met as recorded in the handoff (four mutation rounds, file restored), but against the older run.js, so it does not show the tests green against the merged resolver.
- user would notice: no (developer-only kit tier). Symptom: the kit suite is red on a clean checkout of the merged commit in test-run-resolver.js, the very coverage the bead promised; fixed by bw-cnsw (5d20e6bb). The title's promise (run.js loaded by a test) held only after that follow-up.

## bw-tzap.3 (merged a383c0b2): met, no user-noticeable miss

- O1 / R1 met. `scripts/demo/check-dispatch-contrast.ts:154` (per-theme test), `:187-192` (12 measurements asserted, fails below `MIN_RATIO`); `scripts/demo/contrast.js:7` (MIN_RATIO 3); `package.json` `demo:dispatch-contrast` (run-extest, complex scenario). Output committed in `docs/demos/bw-tzap/contrast/after.json` (12 rows, Graph, Dependencies/Epics, Dependencies/Beads, both themes, 4.40 to 6.00).
- O2 / R2 met. `docs/demos/bw-tzap/contrast/before.json` (unchanged CSS, 1.08 to 1.56) beside `after.json`; the handoff lists both.
- O3 / R3 met by ac_evidence (npm test 3846 passing, one token-mapping test updated in `src/test/suite/views/dispatchWebview.test.ts`); not rerun.
- O4 / R4 met on the delivered side: before/after PNGs for 3 views x 2 themes are in the commit. Lit edges are `--fg` (`webview/dispatch/depGraph.css`, `.dep-edge.lit`), critical stays orange 3px (`depGraph.css:275`), so emphasis stays above a resting edge. Whether they are "easy to trace" is a human judgment not recorded as made.
- Title promise kept: `--edge` is foreground-derived (`webview/dispatch/dispatch.css:20`, `strip.css:17`); group borders `.dep-box`, `.dep-bead-group` use it (`depGraph.css`). Lit and critical contrast not measured (stated in handoff). Minimap stroke also brightens (noted).
- user would notice: no

## bw-mysd.1 (merged 4dea6d90): met, one test weaker than its wording, no user-noticeable miss

- O1 / R1 met. `src/views/decisionPanel.ts:199-202` returns without assigning `webview.html` when background content equals `shownContent`; test `src/test/suite/views/decisionPanel.test.ts:612`.
- O2 / R2 met. `decisionPanel.ts:203-206` posts `{type:'changed'}` when `hasInput(this.pageState)`; banner `src/views/pageState.ts:53`, script `:93`; test at `decisionPanel.test.ts:621`.
- O3 / R3 partly. A refused Merge re-renders via `render()` (`decisionPanel.ts:225/233/327`) which passes `this.pageState` to `renderDecisionPanel` (`:216`) and the page restores in `pageState.ts:77-85`. The test (`decisionPanel.test.ts:644`) only asserts the redraw embeds state and the script uses setState/getState; the in-page restore is not driven (handoff says so). Delivered behaviour is plausible, test evidence is indirect.
- O4 / R4 met. `src/extension.ts:1073` supplies a `snapshot` reader; `decisionPanel.ts:172` uses it for background renders; test `decisionPanel.test.ts:656`.
- O5 / R5 met by ac_evidence (3857 passing); not rerun.
- Title promise kept: note, reason, rating, checkboxes, open details and scroll are saved and restored (`pageState.ts:60-97`); spec "Why" added in `docs/design/dispatch-views.md`. Not exercised in a real VS Code (handoff).
- user would notice: no

## bw-dfsv.3 (merged 4b98db21): met with one gap in test reach, no known user-noticeable miss

- O1 / R1 partly. Test `src/test/suite/settings/stealthNoWrites.test.ts:68` covers Select Repository, rank-mode change and enabling snapshot reads against a temp repo (byte-identical tree, no `.vscode/` or `.claude/`). Full activation and a real dispatch launch are not in it (handoff says so); the launch command is asserted separately in `launcher.test.ts`. Code paths: `src/views/selectRepository.ts` (Stealth save to `~/.beadweaver/projects/<name>.json`), `src/views/dispatchCommands.ts` (rank mode via `writeProjectValue`), `src/extension.ts` (snapshot export config read from outside store). "git status --porcelain" is approximated by a tree snapshot.
- O2 / R2 met. Launch uses `dispatchCommandName` -> `/beadweaver-kit:bw-dispatch` (`src/dispatch/launcher.ts`, `src/dispatch/conventions.ts` PLUGIN_NAME); `installCommandsOffered` false in Stealth (`src/extension.ts:402`, `:2063`); plugin delivered via existing `--plugin-dir` (`src/dispatch/permissions.ts:131`); test `stealthNoWrites.test.ts:114-130`.
- O3 / R3 met. `stealthNoWrites.test.ts:132-146` (Shared still writes `repository.path` to workspace settings, Install Commands still offered).
- O4 / R4 met by ac_evidence (4235 passing; two script-tier failures identical on main); not rerun.
- Title and description promise kept: walkthrough text corrected (`media/walkthrough/repository.md`, `package.json` step description), snapshot export reads the outside store (`src/backend/snapshotFile.ts`, `readExportConfig` beadsDir arg).
- user would notice: no

## bw-xysq (merged 641184c3): mostly met, some figures unverified, no user-noticeable miss

- O1 / R1 met. `docs/metrics/inefficiency-review-2026-10-31.md` has findings 1 to 26 (`### 1` at :94 through `### 26` at :542) under Task execution :90, Engineering system :222, Beadweaver workflow :392, Other :493, each with what happened, cost, coverage and what remains per the handoff.
- O2 / R2 met. Opens with "How the review was done" :15 (Sources :17, Definitions :44, Limits :56); Priorities :560 lists exactly eight; Corrections :578 first entry is the stale disk breach.
- O3 partly, R3 met. The review page quotes no transcript. But the same commit adds `docs/design/resources.md` (untracked file copied in) whose Why section quotes four human turns (:~436, "is this still running?" etc.); the review's own Corrections section flags it and it was left. R3 is scoped to "the review", so met.
- O4 / R4 partly. The page labels each figure's source and marks items not re-derivable (789 unswept folders, 3 Dolt servers, 41 commits behind, nine Red main bugs, reconciler blindness) as taken from the bead description or resources.md; they are not reproducible from the files. Several description figures were corrected (Hold 86 s not 9 s; 5 not 6 beads at Ready to merge; 9 not 23 permission stops).
- O5 / R5 met. `docs/design/resources.md:427` (first paragraph of "Why (the evidence)" at :423) links `../metrics/inefficiency-review-2026-10-31.md`.
- O6 / R6 met as to length: 5,689 words by `wc -w` on the page. Quality of prose is a [review] judgment, not recorded as made by a human; terms are defined in Definitions :44.
- Title promise kept: 26 findings by category with evidence, cost and bead coverage.
- user would notice: no (doc only; the quoted-turns paragraph in resources.md is a known residue)

## bw-unfy.3 (merged 5646a313): met, but the wiring part of the title was already done by bw-vvke; no user-noticeable miss

- O1 / R1 met. `src/test/suite/dispatch/mergeQueue.test.ts:2102` (size 3, three beads, gate once, each own merged_commit). Wiring itself is not from this commit: `src/extension.ts:1511-1515` and `src/dispatch/preferences.ts:143` (`beadweaver.lite.mergeBatchSize`, `package.json:506`) predate it.
- O2 / R2 met. Existing test `mergeQueue.test.ts:2077` (size 1 never calls the batch) unchanged; commit only adds tests.
- O3 / R3 met by an existing test, not new: `mergeQueue.test.ts:2149` (red batch bisects, bad bead waits, rest merge). The criterion names `mergeBatch.test.ts`; the queue-driven test lives in `mergeQueue.test.ts`.
- O4 / R4 met. `src/dispatch/mergeBatch.ts:260,277` `landedTreeMatches` compares `treeOf(tip)` with `landedTree()` and parks every bead with "the batch was not verified as landed" instead of closing; `src/dispatch/mergeGit.ts` (`treeOf`, `landedTree`); tests `mergeQueue.test.ts:2122` (match closes) and `:2133` (mismatch parks); contract `src/test/contracts/batchGit.contract.ts`.
- O5 / R5 met by ac_evidence (4247 passing); not rerun.
- Title promise: the batch queue behind mergeBatchSize (1 = off) works, via earlier bw-vvke plus this bead's landed-tree guard; the description said "project settings" but the setting stays a VS Code setting. The bw-afwj wording is decided in `docs/design/conventions.md` (kept "rerun skipped (batch merge)"). The agent asked the user and narrowed scope after finding the premise contradicted.
- user would notice: no

Read by diff and file contents at each merged commit; test suites not re-run. Original (O) and rewritten (R) criteria are numbered as in rewrite-2.md. Where R equals O in substance the same citation holds.

## bw-kkqa.3 (merged 2ce822cb): met, user would not notice a miss

- O1 / R1 met. `kit/commands/plan-epic.md:50-64` asks for the three judgments (value `:54`, flywheel `:55`, size, "don't know" leaves the key unset `:60`); `:255` writes `rank_value`, `rank_flywheel`, `rank_size`, `judged_at` at epic create via `bd create --metadata`; `:263` writes `judged_children` with `bd update`; `:246` shows them in the Step 7 plan; `:4` adds `Bash(bd update:*)` to allowed-tools. One create command writes all keys (not one command per key); the intent is kept. R1's "writes each answer on the epic when it is created" holds, and `judged_children` is written after the children exist.
- O2 / R2 met. `git diff 2ce822cb:kit/commands/plan-epic.md 2ce822cb:.claude/commands/plan-epic.md` is empty (checked); `.claude/kit/commands/plan-epic.md` was also updated.
- O3 / R3 partly. The handoff says the kit tier was not run (a session rule); only `kit/test/test-forbidden-actions-guard.js` (313 pass) was run, and the handoff says no kit test mentions plan-epic. "No new failures compared with main" was not shown. No test can fail from a markdown command edit, so low risk.
- Side effect, not asked for: the installer refreshed drifted kit files in the same commit (`.claude/kit/POLICY.md`, `VERSION`, `commands/bead.md`, `hooks/forbidden-actions-guard.js`, `hooks/lib/kit-config.js`, `test/test-forbidden-actions-guard.js`). The handoff discloses it.
- user would notice: no.

## bw-zxzt (merged 85113497): met, user would not notice a miss

- O1 / R1 met. `src/dispatch/model/dispatch.ts:557-562` (`visibleGroupOf`: parked goes to Working only when `!i.mergedUnverified`, so it falls to `activeNodeOf`, which puts it in needsYou). The status-bar count is `activeBeadsNeedsYouCount` = `activeBeadsNeedsYouRows(...).length` (`src/views/needsYouModel.ts:403-404`), so it follows the rows. R1 names a test that reads the rows and the status-bar count: the invariant test reads the rows (`viewModelInvariants.test.ts:163`, now without the `parked` exclusion) but no test reads the status-bar number. The count is derived, so this is a thin gap.
- O2 / R2 met. The known-false pin is deleted (diff hunk removing the `known false (bw-zxzt)` test) and the invariant `a merged-unverified bead is in the Needs-you group and the Needs-you rows` at `viewModelInvariants.test.ts:163` now includes parked beads. A second `parked` exclusion in the `group 'you'` test is also dropped.
- O3 / R3 partly. Handoff: 4404 passing, 2 failing (stealthLeaks and stealthNoWrites, needing the gitignored plugin/ build output), and the same 2 fail on a clean origin/main worktree (4405 passing). So no failure that main does not have. Consistent with the criterion.
- user would notice: no.

## bw-pjwd.9 (merged 91c1d46f): met, user would not notice a miss

- O1 / R1 met (review criterion; judged by reading the artifacts, I did not open the images). Screenshots `docs/demos/bw-pjwd/screenshots/01..05`, a recording `sling.gif` (a GIF, not a video; the README discloses this), and `docs/demos/bw-pjwd/README.md`. The README shows the wait after Merge... (`README.md:13-17`, table `:63-72`) and after Sling, perceived and actual (`:19-33`, `:74-82`), and names the slow view `issuesList` (`:88`). `package.json:1440` defines `demo:latency`. Perceived equals actual in every sample (the slowed view has no optimistic content, `README.md:84-86`), so the perceived-vs-actual gap is not demonstrated, only reported side by side.
- O2 / R2 met. `README.md:37-58` has the latency summary (matches `report/latency.txt`) and `:88-95` the breaches with `issuesList` named slowest (`:52`, `:88`). The status-bar screenshot (`:97-101`) shows the metric-alerts item; that item shows a breach, not the view name, and the slowest view is named in the metrics output, so "status-bar breach naming the slowed view" holds only through the README text.
- O3 / R3 partly. The handoff gives no `npm test` result for this bead. The change is additive (demo files plus an `issuesDelayMs` option on `src/test/suite/metrics/stateRig.ts`), so low risk, but the evidence is absent.
- Note: the Merge... numbers honestly breach the 100 ms budget (`README.md:84-86`, 246 ms cold); the README says so. The handoff says no `docs/demos/README.md` index entry was added (not a criterion, but the demo is not linked from the demos index).
- user would notice: no.

## bw-aqmr (merged 10bf75b2): met, user would not notice a miss

- O1 / R1 met. `src/backend/stealth.ts:139` `dispatchCommandName` returns `beadweaver-kit:bw-dispatch` in Shared (Stealth keeps the stealth variant); `src/dispatch/launcher.ts` default command is the plugin one. Tests: `src/test/suite/settings/stealthNoWrites.test.ts` (new `bw-aqmr` test asserts the name equals manifest name + `:bw-dispatch`) and `src/test/integration/handoffShipping.test.ts` (launch string `claude PERMS --session-id sid "/beadweaver-kit:bw-dispatch bw-a ..."`). "Failing first" cannot be seen in a squash; the handoff does not say it, though the old assertions were flipped.
- O2 / R2 met. `handoffShipping.test.ts` new suite `a Shared launch runs the plugin command (bw-aqmr)`: a worktree with no `.claude` launches the plugin command, is not refused as `command-shadowed`, and the command file exists under `plugin/commands/`. `src/extension.ts` `commandProblems` now calls `findPluginCommandProblems` (`src/dispatch/commandShadow.ts`), which checks the built plugin, not the workspace.
- O3 / R3 met. `src/dispatch/installCommands.ts` `SHIPPED_COMMANDS = []`, and no empty `.claude/commands` is made; test `installCommands.test.ts` (`Install Commands in Shared (bw-aqmr)`) asserts nothing written and no `.claude` dir. `installCommandsOffered` now returns false (`stealth.ts`).
- O4 / R4 met. `docs/decisions.md:558` (Refined 2026-11-07 entry with the stale-branch reason, bw-fegj); `docs/design/command-names.md:30` ("Nothing is installed any more (bw-aqmr)"), `stealth.md`, `clean-install.md` updated. The handoff says the human approved the diff.
- O5 / R5 n/a at merge (tagged [after-merge]); the live Shared dispatch demo is the user's to run, per the handoff. Not shown in the merged work.
- O6 / R6 met. Commit message: `npm test: 4832 passing, exit 0`.
- Premise check: the repo's own `.claude/commands/bw-dispatch.md` is kept because the plugin build reads it; a copy already committed in a repo becomes inert (decision entry says so).
- user would notice: no (unless the after-merge demo fails; not yet evidenced).

## bw-cnsw (merged 5d20e6bb): met, user would not notice a miss

- O1 / R1 met. The three failures each fixed for their own cause: `kit/test/test-run-resolver.js` (fixture now commits its stubs on main and installs `run.js` at `<git-common-dir>/beadweaver/run.js`; ends at `RUN_JS` setup), `scripts/kit/vendor-unbash.js` (`normalizeModuleComments` so `--check` no longer calls an identical bundle stale; fixes test-shell), `kit/test/test-store-guard.js` (`CD_FORM_REPO = path.resolve(__dirname, '..', '..')` replaces the hardcoded `~/...`). The handoff states the full `npm run test:kit` was not run in the session, but see O2.
- O2 / R2 met. `test-results/runs.jsonl` (main checkout), entry at 2026-11-18T21:17:14Z: tier kit, scope shadow, commit `5d20e6bb`, beads `["bw-cnsw"]`, passed 60, failed 0, `failingTests: []`. This is the first shadow run after the merge and all three files pass. The earlier shadow runs (02:29, 06:37) show the same three failing.
- O3 / R3 met. No skip, quarantine or loosened assertion in the diff: the resolver fixture still ignores the worktree's uncommitted stub (the test is as strict), the vendor check only normalizes the module-label prefix (`vendor-unbash.js` regex drops only the part in front of `node_modules/`), and the store-guard cases still assert a denial. One loosening risk: the `settings.fragment.json` check regex changed to match the new `--git-common-dir` command form, which stays an exact-form match, so it is not weaker in effect.
- Note: the regex in `normalizeModuleComments` (`^// (?:[A-Za-z]:)?[^\n]*?node_modules/`) could mask a real bundle drift only in the path prefix, not the code.
- user would notice: no. The kit tier is green in the shadow run.

## Summary

All five delivered what the title promised. No miss a user would notice. Evidence gaps only: bw-kkqa.3 (kit tier not run, no test reads the template), bw-zxzt (no test reads the status-bar count itself), bw-pjwd.9 (no `npm test` evidence in the handoff, recording is a GIF), bw-aqmr (live Shared demo still the user's).

