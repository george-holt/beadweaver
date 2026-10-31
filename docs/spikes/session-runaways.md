# Spike: how sessions run away or waste effort, and how we would know sooner (bw-aftb.1)

Run 2026-10-31. Read-only everywhere except this file and the follow-up beads it names. Feeds
bw-aftb.8, whose health-line trust report is judged against the **kinds in the table below** --
keep the kind names stable.

## Short answer

Ten kinds of runaway or wasted session, found by reading every bead-worktree transcript on this
machine, the bead event logs, the bead metadata and the failure-cost report. Three findings matter
more than the rest:

1. **The expensive, loud runaways are already covered.** Both costly incidents of the first three
   weeks (bw-dasy, about $232; bw-gkqm.3, about $54) predate the detectors that would catch them.
   The poll-loop kind has not recurred since the no-progress guard (bw-mfqw, 2026-10-17); the
   $15 / 60-minute alerts (bw-jbnb.8, merged 2026-10-25) fire at the point the table says. Across
   the 129 sessions started after that merge the most expensive was $41. A hard stop or a new
   spend rule is not justified by this data.
2. **The unnoticed failures are quiet, not expensive.** 105 gaps of 6 hours or more
   (2,629 hours in total) sat inside sessions; 51 of them began after a plain-text turn with no
   `AskUserQuestion`, so nothing marked the bead as waiting on a person. bw-tmyy, filed on
   2026-10-25 from a different source, describes exactly this; this spike independently
   confirms its size and links it as the recommended detector.
3. **Spend is under-recorded.** Transcripts attribute about $3,387 across 549 beads; the beads'
   `dispatch_usage` records $1,638 over 323. On the 48 beads that ran more than one session the
   record is short by about $319 because each session overwrites the last
   (`src/dispatch/sessionEndChain.ts:240-257`). Filed as bw-zasd.

## The kinds

"Clean bead" below means: outcome `done`, and no `failure_reason`, `review_rejection`, retry or
merge-fix on it -- the nearest thing to ground truth for "this session was fine". A signal that
fires mostly on clean beads is a false alarm. Warning time is measured against what exists today
(the stall timer, `stallMinutes` 30, only while VS Code is open and the worktree stops changing,
`package.json:577-581`; the $15 over-spend and 60-minute no-commit entries from bw-jbnb.8; the
no-progress guard) and is stated per example. Where it could not be measured it says so.

| kind | example bead ids | earliest signal | warning time | false-positive notes |
| --- | --- | --- | --- | --- |
| Polling: waiting by burning turns | bw-dasy, bw-rasj | The 10th identical zero-information call in a row (`ReadNotifications`, `echo idle`) | bw-dasy: 10th poll at 38.5 min (about $10); the $15 alert would fire at about 45 min, so this is only about 6 min earlier, but 1,429 polls ran to minute 127 and about $232. bw-rasj: 10th `echo idle` at about 8 min of a 33 min session that never reached $15 and committed once, so no spend or no-commit alert would ever have fired. Since the no-progress guard (2026-10-17) no session has 20 or more polls, and only one has 10 or more idle echoes (bw-zary on 10-18: 15 echoes, 1 poll) | Narrow fingerprint: safe. The loose version ("any identical non-read call 10 or more times") fires on 18 of 607 sessions and 11 of them (61%) are clean beads, because repeated test and launch commands are normal. Status: handled by the guard; no new detector |
| Edit-and-rerun loop with one commit or none | bw-gkqm.3, bw-eptd.3 | Live spend of $15 with at most one commit; 60 active minutes without a commit | bw-gkqm.3 session e2a2d0d4: $15 at 58 min, no-commit at 60 min, session ran 348 min and about $50 of its about $66 (estimate) came after minute 60. Today's alerts fire at that same moment, so the warning over today is 0 min; they merged after this session ran (10-19/20). bw-eptd.3 session 5a62b456: one commit, $15 at 147 min, no-commit at 67 active min, about $22 in all over a 1,105 min session of which 196 min were active, so the alerts would have fired 147 min in and the $7 spent after it is all that was left to save | $15 fires on 40 of 607 sessions and 16 (40%) are clean beads; $30 fires on 11 and 1 (9%) is clean; no-commit fires on 24 and 7 (29%) are clean, because one commit at the end is the instructed norm. The $30 re-warn is the better discriminator; leave defaults |
| Idle at a prompt (no one told) | bw-afmf, bw-ajwn.2, bw-ajwn.9, bw-caxe, bw-btfj | The turn ends in plain text with no tool call and no `AskUserQuestion` (immediate), or the session stays open after a successful handoff | Today: `went-quiet` events (`src/dispatch/sessionEvents.ts:139-151`) record 181 quiet spans since 10-21, median 0.84 h, 50 longer than 6 h, 12 longer than 24 h, and say nothing about who is waited on. The stall entry needs 30 min and VS Code open. Signal at turn end is about 30 min earlier at best and the only one that exists with VS Code closed. Gaps of 6 h or more: 105 (2,629 h): 51 after a plain-text turn, 37 after handoff or submit, 17 after `AskUserQuestion` (the one case that is flagged) | A final summary after a handoff is a legitimate stop: suppress when a handoff is written. 8.5% of sessions (47 of 555) stay open more than 60 min after handoff, and some of those are the human resuming after a review rejection. Recommended: bw-tmyy |
| Relaunch churn with invisible spend | bw-gkqm.3, bw-eptd.5, bw-vzgs.1, bw-yzwf.10 | The second launch of a bead (`dispatch_retry_count` 1; 111 beads) | Not a detection gap: bw-gkqm.3 spent $53.82 (bw-jbnb.8's figure) and its record reads $29.87. The live alert reads one session, so only 2 of 48 multi-session beads (bw-vzgs.1 at $19 over 3 sessions, bw-yzwf.10 at $18 over 2) cross $15 only in total | Not a false-alarm risk; it is a record error that makes every spend-based measure, including bw-aftb.8's, read low by about $319 on these beads. Recommended: bw-zasd |
| Rebase-conflict churn | bw-vbvr, bw-ucdc, bw-mjxz, bw-eptd.11 | `main` changes a file in the bead branch's diff while the session is still running (a dry-run merge would show it) | Today a conflict is found at the queue, after the handoff. The 20 conflicted beads with transcripts had a median longest session of 494 min and $219 of session spend, so the possible warning is hours. Not measured: when each conflict first became possible | 93 episodes on 78 beads and $326, median $1.58 per episode: cheap each, dominant in count. Many are docs-only and resolve cleanly, so an alarm would be noise. Prevention is bw-mdcf's decision (accept, split hot files or revisit shelved footprints) and the data to decide it is due on or after 2026-11-06; no bead filed here |
| Done claimed, queue rerun red | bw-wvfh, bw-rdcs.19, bw-gmcr, bw-vczt.12 | Only at handoff verify; nothing in the transcript predicts it | 0 min earlier than verify. Tested: of the 16 `done` beads with a rerun failure only 2 had run no `npm test` in any session, against 21% of the other 498; "no full suite run" does not predict it | Often a flaky timing test, not a false claim: bw-wvfh's rerun failed on a 1,187 ms `routeEdge` perf test. 45 episodes, $144. No detector; bw-sdkc (open) is to split retries by cause |
| Handoff rejected again and again | bw-vsnu, bw-rcxh.8, bw-ajwn.2 | The 3rd rejected `handoff.js` call in one session | 18 of 561 sessions with a handoff attempt reach 3 rejections; bw-rcxh.8 made 6 in 42 min and never succeeded. Cheap: no spend signal | 206 of 561 sessions saw at least one rejection, mostly a command error (wrong directory or path, a hook denial) fixed on the next call, so 1 or 2 rejections must not alarm. Not worth a detector |
| Test-run loop | bw-jztx.4, bw-ebra | The 10th `npm test` in one session | 57 sessions reach 10 runs; only $157 of $3,387 (5%) was spent after the 10th and 41 of the 57 are beads that never failed | Mostly legitimate. bw-jztx.4 ran 28 and bw-ebra 25 and both landed. Not a runaway; no detector |
| Context growth | bw-eptd.7, bw-vzhd.13 | Context size over 400,000 tokens | About 60% of estimated cost is spent at over 200,000 tokens of context and 22% at over 400,000. 273 of 611 sessions pass 200,000, 46 pass 400,000, 4 pass 800,000. The costliest sessions (bw-dasy, bw-gkqm.3, bw-eptd.7, bw-vzhd.13) all pass 700,000 but cross 200,000 within 3 to 15 min | Fires on 1 session in 13 at 400,000, and bw-eptd.7 (about $55, 13 h, 428 edits) landed. A cost driver, not a signal; no detector |
| False failure: the queue says failed, the work is on `main` | bw-ndws, bw-nagq, bw-uczr.10 | `failure_reason` "adds nothing to main" while the branch tip is an ancestor of `main` | Instant, since it is a check on a record | 12 of 63 recorded failure reasons (19%) are this: the human merged by hand and the queue then marked it failed. It does not cost a session; it inflates failure counts and would count as a false alarm in bw-aftb.8. Covered by bw-vwgq |

## Failures that were not noticed

Looked for, not only known incidents:

- **Idle at a prompt, 2,629 hours.** Most is a person away overnight, but 51 of 105 long gaps ended
  a prose turn that the dispatcher cannot tell from a working session. bw-tmyy's own count
  (10 windows, 26.7 h in 2026-W43) is the same finding from the metrics side.
- **Spend that no record holds.** $3,387 in transcripts against $1,638 recorded. The failure-cost
  report (`npm run metrics -- --failures`) works around it by reading transcripts first, and
  says so (200 of 201 beads from transcripts).
- **Failures with no recorded reason.** Of 338 failure episodes ($1,511) the report cannot class
  116 ($730, 48% of the spend); 114 of those predate bw-vwgq.2 (2026-10-18), which started
  recording the reason. They cannot be recovered, only counted. None of the later ones was
  checked here.
- **A session ended with spend and no handoff.** 4 sessions over $5 (estimated) never ran
  `handoff.js` (bw-ajwn.3, bw-nzzt.3, bw-tjvp, bw-zdzd.9), about $34 in total. Small; the
  dispatcher sees these (the `verify-lost-session` reconcile rule, 13 firings), so it is noticed,
  late.
- **Not found:** no bead is `in_progress` and stale (every one started on 2026-10-31); no
  second poll-loop incident after 2026-10-17; no session spent over $41 after 2026-10-25.

## Recommended follow-ups

Each is linked `discovered-from` this bead; `bd dep list bw-aftb.1 --direction=up` lists them.

- **bw-tmyy** (existing, P2): treat a session idle at its prompt as waiting on the human. The
  detector for the idle-at-a-prompt kind; this spike adds the size (above) and the
  suppress-after-handoff false-positive rule.
- **bw-zasd** (new, P3): `dispatch_usage` as the sum of a bead's sessions. A record fix that
  keeps every spend-based figure honest.

## Considered and not recommended

- **A hard stop on spend.** The sessions that cost most after 10-25 landed; the $30 re-warn
  fires on 11 sessions of which 1 is clean, which is as good as a rule gets, and stopping is the
  human's call (bw-jbnb.8).
- **A repeated-call detector beyond the existing guard.** 61% of loose firings are clean beads.
- **A test-loop or context-size alarm.** Both fire on beads that landed.
- **A conflict probe while the session runs.** Real warning time, but it is the prevention
  decision bw-mdcf owns; file it only if that decision is to prevent.
- **"No full `npm test` before handoff" as a signal for red reruns.** Tested above; no lift.

## Method and limits

- **Transcripts:** 612 sessions in 559 `C--Users-Georg-source-beadweaver--beads-worktrees-bw-*`
  folders under `~/.claude/projects`, 2026-10-06 to 2026-10-31, read only. Manual `/bead` sessions
  are included; sessions from other machines or other repos are not.
- **Cost** is estimated from tokens at list prices, counted once per message id, then scaled by
  0.71, the median ratio to the recorded `dispatch_usage` on 221 beads with exactly one session
  (10th to 90th percentile 0.40 to 0.97). Dollar figures are therefore good to roughly a
  quarter, and each says "about" or "estimate". Figures quoted from bead text (bw-dasy $232,
  bw-gkqm.3 $53.82) are the recorded ones.
- **Counting "no commit"** uses `git commit` in a Bash call, over active time (gaps over 10 min
  skipped), which approximates the live detector but is not the same code. The post-10-25
  replay used the beads' `dispatch_started_at` to pick sessions.
- **Event logs** (`bw-event` comments, 544 beads) begin about 2026-10-21; `state` events with a
  source (bw-aftb.2) began on 2026-10-31, too new to analyse. Earlier kinds rest on transcripts
  and metadata.
- **False-positive rates** are computed on the same population that defines "clean", over
  three weeks of one team's beads; they say which signals are noisy, not what the rate will be
  on another repo.
- **Not checked:** warning time for the conflict kind; whether any of the 114 reasonless
  failures were runaways; sub-agent token use (counted only if it appears in the main
  transcript).
