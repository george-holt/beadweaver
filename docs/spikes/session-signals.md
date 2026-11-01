# Session existence, activity and health (bw-djvs)

Design spike, found while working bw-yyqq. Nothing here changes behaviour; the decision goes to the human first and
implementation goes in follow-up beads. Every code claim is cited `path:line` as of this branch (base `8f340d88`); the
bead description's own line numbers have drifted and are corrected in "Corrections to the bead" below.

## 1. How the code derives each layer today

**Existence** (is there an agent process I can reach?)
- `liveSessions` = our terminals not ended, unioned with Claude Code session files whose pid is alive and that
  attribute to an open bead: `src/dispatch/store.ts:189-190`. Attribution order is `claude_session_id`, then
  `dispatch_session`, then `git_worktree_path == cwd` (`src/dispatch/claudeSessions.ts:115-118`); liveness is
  `isAlive(pid)` on each `sessions/<pid>.json` (`claudeSessions.ts:74`).
- `terminalSessions` = our terminals not ended (`src/dispatch/sessions.ts:247-249`). It is the *same filter* as our half of
  `liveSessions` (`sessions.ts:242-244`), so the two differ only by the file-attributed sessions.
- A terminal "ends" when its shell command finishes (needs shell integration; without it only closing is seen,
  `sessions.ts:47`, `:259-265`) or when the terminal closes (`sessions.ts:267-275`).

**Activity** (busy / waiting / idle)
- Comes only from the session file's `status` (`busy | shell | idle | waiting`, `claudeSessions.ts:12-14`): `working` =
  busy, `waiting` = waiting (`claudeSessions.ts:121-125`). `shell` and `idle` are not carried anywhere; they read as "neither".
- Surfaces as `working` (in-session/retrying only, `dispatch.ts:1187`), `sessionBusy` (any state, `:1188`) and
  `sessionWaiting` (in-session only, `:1165`). **No badge reads any of it.**
- Our own terminals with no session file give no activity at all (the file is the only source).

**Health** (stalled / over-spend / no-commit)
- `StallMonitor.check` (`src/dispatch/stall.ts:152-212`) only looks at beads labelled `dispatch-running` and not held
  (`stall.ts:168`). Stalled = nothing newer than `max(bead.updatedAt, newest worktree mtime)` for N minutes
  (`stall.ts:53-56`, `:172-176`). Over-spend and no-commit read the transcript (`stall.ts:178-196`, `:80-96`).
- The model only applies them in `in-session` (`dispatch.ts:1113-1114`).

**The badge**
- `sessionPresenceOf(item)` (`dispatch.ts:378-402`) switches on the bead's **state**, not on any process fact, for every state
  except the `live.has(id)`-derived `endedNoHandoff` and `sessionDead`. It feeds `SESSION_BADGE_LABEL` (`live | ended |
  no session | unknown`, `src/views/dispatchTreeModel.ts:89-94`, used `:149`, `:397`) and the Active Beads pill
  `SESSION_PILL_LABEL` (`:100-105`, used `:210`).

## 2. Independent list: what can be true of an agent session

Process lifecycle x where it runs. (Work phase is the third axis; section 4 maps it.)

| # | Situation | Process | Where |
|---|-----------|---------|-------|
| S1 | Not started yet / launching | none yet | our terminal |
| S2 | Busy (a turn is running) | alive | our terminal |
| S3 | Waiting at the prompt for the human | alive | our terminal |
| S4 | Idle after finishing a turn (e.g. after its handoff, nothing asked) | alive | our terminal |
| S5 | Hung (alive, producing nothing, mid-turn) | alive | our terminal |
| S6 | Exited cleanly (`/exit`, or the work ended it) | gone | our terminal still open |
| S7 | Crashed / killed | gone | our terminal still open |
| S8 | Terminal closed by the human | gone | no terminal |
| S9 | Alive, started by the human elsewhere (VS Code Claude window, other terminal) | alive | elsewhere |
| S10 | Two processes for one bead | 2 alive | any |
| S11 | Alive after the bead landed / closed | alive | any |
| S12 | Never existed (manual claim by hand; not dispatched) | none | n/a |
| S13 | Session file attributed to the wrong bead | alive | any |

## 3. Code list: which facts distinguish which situation

| # | Distinguished? | By what (cite) | Gap |
|---|---------------|----------------|-----|
| S1 | Partly | 30 s grace after `dispatch_started_at` for a `dispatch-running` bead with no live session (`dispatch.ts:1411-1421`, used `:1436`) | After the grace a slow launch is `session-lost`. Not a badge fact: it reads as `in-session` -> `live`. |
| S2 | Only with a session file | `status == busy` -> `working` (`claudeSessions.ts:121`) | Our terminal with no session file is indistinguishable from S3/S4/S5. |
| S3 | Only with a session file | `status == waiting` -> `waiting` (`claudeSessions.ts:123`); R8 relabels to `dispatch-waiting` (`reconcile.ts:391-392`) | Only for beads labelled running; a waiting session on a verifying/awaiting-merge bead is never flagged. |
| S4 | No | `idle` and `shell` are parsed (`claudeSessions.ts:14`) and then dropped (`:121-125`) | **Gap A**: idle-after-handoff looks the same as busy-but-quiet. |
| S5 | No | Nothing reads liveness of the *turn*. Stall (`stall.ts:172-176`) and no-commit (`:86-92`) are proxies for "no output", not for "hung" | **Gap B**: hung vs idle vs thinking are one signal. |
| S6 | Only if shell integration | `commandEnded` (`sessions.ts:259-265`); else the terminal stays "live" | **Gap C**: without shell integration a cleanly exited session in an open terminal reads live. The session file *does* disappear (pid dead, `claudeSessions.ts:74`), but the terminal half of `liveSessions` (`store.ts:190`) still holds it. Unverified without shell integration (cannot reproduce here). |
| S7 | Same as S6 | As S6 | As S6; plus no distinction clean-exit vs crash (`SessionExit` is passed to listeners, `sessions.ts:280`, but not into the model). |
| S8 | Yes | `forget` (`sessions.ts:267-275`) | none |
| S9 | Live yes, reachable no | In `liveSessions` via file attribution (`store.ts:190`) but not in `terminalSessions`; `terminal` is false (`dispatch.ts:1185`) | **Gap D**: badge says `live`; Show session has no terminal to focus. `sessionShown` (`:1186`) covers only the `dispatch_session`-owned case (`claudeSessions.ts:108-111`). |
| S10 | No | `Set` semantics collapse duplicates (`claudeSessions.ts:102-127`); attribution is a first-match `find` | **Gap E**. |
| S11 | No | `open` excludes closed beads from attribution (`claudeSessions.ts:106`); cleanup-pending closed beads carry no presence | **Gap F**: nothing says "this session outlived its bead". |
| S12 | Yes | `manualClaim` -> `none` (`dispatch.ts:398`, `:1126`) | none |
| S13 | No | Attribution has three fallbacks, the last by cwd (`claudeSessions.ts:118`); a main-checkout session whose cwd is a worktree path attributes to that bead | **Gap G**. |

### The central gap (Gap H): presence follows the work phase, not the process

`sessionPresenceOf` returns `ended` for `session-lost`, `needs-input`, `failed`, `awaiting-merge` (`dispatch.ts:387-391`) and
`verifying` (`:392-394`) regardless of `liveSessions`. Since bw-eptd.2 a dispatched session stays alive after its handoff until the bead lands
(`dispatch.ts:229-233`, `SESSION_STATES`). Consequence, pinned by `invariants.test.ts:215-217`: a live session reads `ended` in exactly
`awaiting-merge`, `failed`, `needs-input`, `verifying`. The comment at `dispatch.ts:393` ("The agent's own session has already exited")
is the pre-bw-eptd.2 premise. The "ended" in `session-lost` is right for the wrong reason (state implies no process), and
is the only one of the five that the facts actually support.

Other corners of the same gap: `merging` and `queued`/`parked` fall to `none` (`dispatch.ts:399-400`) even though `merging` is in
`SESSION_STATES` (`:233`); `retrying` reads `live` when `endedNoHandoff` is false even with no process, because it ignores
`liveSessions` itself (`:383-386`) -- fixed only through the reconciler's offer (`:1118-1120`), which needs a 30 s-plus grace and an R1b offer
(`reconcile.ts:398-412`, `reconciler.ts:250-260`).

### The health gaps

- **Gap I (monitoring follows the label).** Health is judged only when the bead is labelled `dispatch-running` and not held
  (`stall.ts:168`) and in `in-session` (`dispatch.ts:1113-1114`). After the handoff the label becomes `dispatch-verifying`
  / `dispatch-needs-merge`; if the human then resumes work in the still-live session (the reason it is kept alive), no stall, no spend
  alert, no no-commit runs on it. A *waiting* bead (`dispatch-waiting` + live) also drops out because its label is not running.
- **Gap J (two "activity" proxies that disagree).** Stall = `updatedAt` or worktree mtime (`stall.ts:53-56`); no-commit = transcript
  mtime vs last commit (`stall.ts:86-92`). A session reading or thinking for longer than both windows writes the transcript but
  changes no file and makes no commit, so it is flagged both ways; `needsYouOf` shows `stalled` first
  (`dispatch.ts:1589-1592`, runaway after it). The stall proxy ignores the transcript, which is the better liveness signal
  (`stallAdapters.ts:99-110`). Note stall walks the whole worktree every tick (`stallAdapters.ts:32-80`), capped by `MAX_ENTRIES`.
- **`bw-phase` comments do not bump `updatedAt` (verified).** `bd show bw-djvs --json` at 16:5x on 2026-11-01 reports
  `updated_at: 2026-11-01T16:52:30Z` (the `running` label write) while two `bw-phase` comments exist after it (`scope` at 16:53:07, and
  `read-source` / `seams` posted later in this session). So phase and event comments, which are the best evidence a session is alive, count
  for nothing in `lastActivityMs` (`stall.ts:53-56`).

### Release hold (confirmed text-only)

`actions.ts:843` computes `live = sessionPresenceOf(item) === 'live'` and passes it to `releaseHold` (`reconcile.ts:557-565`). That function
checks the handoff first (`:558-560`, returns `verify`); `live` only picks between two `none` reasons (`:561-564`). So Gap H changes the
*wording* ("restored to the state it was held in" instead of "a live session: left running") for verifying / needs-input / failed /
awaiting-merge, never the action. Safe to change the presence rule without touching Release hold, except for that string.

## 4. Proposed meaning of each layer, and the badge

**Existence = a fact about the process, state-independent.** Two sub-facts, both observed:
`reachable` (in `terminalSessions`: Show session can focus it) and `elsewhere` (in `liveSessions` but not `terminalSessions`), or `none`
(neither). `unknown` stays for `runner-offline`. Presence never reads the work phase.

**Activity = what the live process is doing right now:** `busy | waiting | idle`, from the session file; `unknown` when there is no file
(our terminal without one). Shown as a pill word only where it changes what the human should do (`waiting`); otherwise a tooltip/detail.

**Health = whether the bead's work looks wrong:** over-spend, no-commit, stalled. Judged **only while the session is live and the bead is in a
work phase that expects progress** (see section 5), using one activity measure.

**Badge/pill (user-visible text), mapped onto every situation:**

| Situation | Pill today (best case) | Proposed pill |
|-----------|-----------------------|---------------|
| S1 starting (within grace) | `session live` | `session starting` |
| S2 busy | `session live` | `session live` |
| S3 waiting | `session live` + Needs you | `session waiting` + Needs you (unchanged) |
| S4 idle after handoff | `session ended` (verifying/awaiting-merge) | `session live` (+ "idle" detail) |
| S5 hung | `session live` | `session live`; health flags it (stalled) |
| S6/S7 exited, terminal open | `session live` without shell integration (Gap C) | `session ended` (derive from file absence, not terminal) |
| S8 terminal closed | `session ended` / `none` by state | `session ended` |
| S9 elsewhere | `session live`, Show session has nothing to focus | `session live (elsewhere)`; Show session disabled with the reason |
| S10 two processes | `session live` | `session live (2)`; a health note |
| S11 outlived bead | none | `session still open` on the closed/cleanup row |
| S12 manual claim | no pill | unchanged |
| S13 mis-attributed | wrong bead shows live | unchanged (cannot be told apart); precedence order documented |
| verifying/awaiting-merge/failed/needs-input with live process | `session ended` (**wrong**, Gap H) | `session live` (+ activity) |
| same, process gone | `session ended` | `session ended` |
| session-lost | `session ended` | `session ended` |

User-visible consequence of the main change: a bead in Ready to merge or Needs you whose session is still open shows `session live`, matching
Show session, instead of `ended`. Beads in the same state with no process show `ended`, which they did before. No other rows change meaning.

## 5. Recommendations

1. **Presence follows the process, not the state.** `sessionPresenceOf` reads `liveSessions` (add `live` to its inputs) for every state that is in
   `SESSION_STATES`; `none` stays for states that cannot have one and for manual claims. This subsumes `endedNoHandoff`'s special case (bw-hgxk) and
   the `retrying` hole, and removes the one stale comment. Keep the invariant test, flipping its pinned false set to the narrow *and the broad*
   form.
2. **Attach health monitoring to the session, not the label.** Judge a bead when `liveSessions.has(id)` and the state is in a
   work-expecting set (`in-session`, `retrying`, and `verifying`/`awaiting-merge`/`failed`/`needs-input` only while the session is `busy`).
   Waiting and idle sessions are not stalled, they are waiting; raise no stall for them. Held beads stay exempt (`stall.ts:168`).
3. **One activity measure: the session transcript's mtime** (already read for spend and no-commit, `stallAdapters.ts:99-110`), combined with
   the session file's `busy`/`waiting`/`idle` status. Drop `updatedAt` and the worktree walk from the stall test: `updatedAt` is blind to the
   `bw-phase` comments (above) and the walk is the costly one (`stallAdapters.ts:32-80`). Then stalled = busy-looking process whose transcript is
   quiet for N minutes (hung); no-commit = transcript growing but no commit for M minutes (spinning). They stop overlapping: stalled needs quiet,
   no-commit needs growth, which `alertOf` already assumes (`stall.ts:88-91`).
4. **Keep over-spend where it is** (money, not liveness) but let it fire on any live session, not just `in-session`.
5. **Do not change Release hold's behaviour**; only its reason text moves with the presence fix (section 3).

Out of scope / left as residual: S10 and S13 cannot be settled from the files (no per-process identity beyond `pid`/`sessionId`); S6/S7 without shell
integration can be repaired by recommendation 1 only if `terminalSessions` stops counting a terminal whose session file is gone, which is a
separate decision.

## 6. Follow-up beads (to file after the human accepts)

1. Presence reads the process (recommendation 1), update `invariants.test.ts`, the Release hold reason string and `docs/design/dispatch-views.md`.
2. Health keyed to the session (recommendations 2 and 4).
3. One activity measure and the stalled/no-commit split (recommendation 3), including dropping the worktree walk.
4. Reachability: `elsewhere` pill and Show session's disabled reason (Gap D), and ending a terminal session on file absence (Gap C).

## Corrections to the bead

The description's line numbers have drifted; the claims hold:
- `sessionPresenceOf` is `dispatch.ts:378-402` (cited `:360-384`); the "already exited" comment is `:393` (cited `:375`).
- `liveSessions` is built at `store.ts:189-190` (cited `:181`).
- Release hold's presence read is `actions.ts:843` and the handoff check `reconcile.ts:557-565` (cited `actions.ts:829`, `reconcile.ts:424-431`).
- "Needs you shows stalled first" is `needsYouOf`, `dispatch.ts:1589-1592` (cited `:1459-1462`).
- "Unverified: do bw-phase comments bump `updatedAt`" is now verified: they do not.
