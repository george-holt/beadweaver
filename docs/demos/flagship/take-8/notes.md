# Flagship demo, take 8

Recorded 2026-10-16, human-driven ("I drive, you record"): `scripts/demo/run-flagship-record.js`
recreated `~\source\trip-split` empty (pre-flight 1-2) and positioned its VS Code
window on the 1920x1080 monitor; `scripts/demo/record-window.js` captured that rect with ffmpeg
gdigrab at 15 fps. 7:10, 6452 frames. Not method A: no runner typed the turns, the human did.

**Scope of this take:** the planning chat through to the planned beads shown in the Dispatch
panel (section 2 up to, not including, Drafts). Section 0, Drafts -> Approve and Sling Epic are
bw-qwcj; take B is bw-gyht; section 1 is bw-jfdv. Speeding up the waits is bw-whtk.

## What the recording shows

Times are into recording.mp4.

| Time | Beat |
|---|---|
| 0:00-0:40 | Me turn 1 typed into the Claude Code **chat panel** (not the integrated terminal). |
| 0:40-1:00 | Agent proposes a default architecture and a 5-slice breakdown, then asks. |
| 1:00-2:00 | Two multi-tab question forms: Access / Splits / Currency / Platform, then Settle view / Editing / Itemized / Stack. Answers chosen on camera. |
| 2:10-2:30 | Agent writes `docs/requirements.md` (FR-1 Trips, FR-2 Members, FR-3 Expenses, ..., Out of scope for v1, Delivery slices). |
| 2:30-3:00 | Agent runs `bd create` itself: epic `trip-ewa` "Trip Split v1" and 7 slice beads, with dependencies. |
| 3:00-3:40 | Agent summary (build order, what was left out, open questions with defaults); `requirements.md` opened in preview. |
| 3:40-6:00 | Me turn 2: "I reviewed the requirements and they seem fine. Can you break things down into smaller parts though? 'Ledger engine' is probably too big." Agent splits the ledger engine and the basic working version into child beads (`trip-ewa.1.x`, `trip-ewa.2.x`). |
| 6:10-7:10 | Beadweaver sidebar, then the Dispatch panel: bar reads 3 Ready / 19 Blocked; graph by column (Ready / In flight / Next / Later); hover cards on blocked beads; sidebar suggests "Sling #1 trip-ewa.1.1". |

## Where this take differs from the script

- **No drafts.** The agent created the beads with raw `bd create` rather than
  `/bw-plan-epic-draft`, so they landed open, not `draft`: the Drafts -> Approve beat ("Agents
  propose; a human approves") cannot be cut from this take. bw-qwcj invokes the command explicitly.
- **Chat panel, not terminal `claude`.** The terminal is required only for a runner that types
  the turns; a human take can use the panel. Its question forms read well on camera.
- **Not demo-sized.** The script's Me turn 2 is "keep it simple, this is really a demo app";
  here the answers took the broad options (equal, exact, shares/percentages and itemized splits;
  Next.js + Supabase) and turn 2 asked for *smaller* beads. Result: ~22 beads, not the script's
  epic + 5. The graph is dense.
- **Planning files.** `docs/requirements.md`, not `docs/design.md`; the cuts went into its "Out
  of scope for v1" section, not a `docs/decisions.md` written by the chat. No Customer value line
  was asked for.
- **Me turn 1 wording** ends "What should the features be? Ask me questions and help me build
  functional requirements." (wording drift; not a reason to retake).
- **Stops at the Dispatch view.** No Approve, no Sling Epic.

## Subtitles

recording.srt carries the section 2 narration only where its claim is on screen. Left out, because
this take does not show them: the Drafts paragraph ("They land as drafts..."), "I read them and
approve them", "One bead is ready, four are waiting on it" (here 3 ready, 19 blocked) and "Let us
start" (no sling). Cue 3's "decision log" is not literally on screen (see Planning files).

## Waits

`freezedetect=n=0.003:d=3` flags ~330 s of the 430 s as near-static (Claude's spinner does not
break a freeze; slow typing and reading also register): roughly 0:00-0:59, 1:21-3:11, 3:36-6:12,
6:47-end. Input for bw-whtk.

## Side effect to clean up

A `bd` query this session ran against trip-split's main checkout made the claim guard create a
worktree there: `trip-split/.beads/worktrees/bw-ujmx` on branch `bead/bw-ujmx`. Harmless to the
video; the next `run-flagship-record.js` deletes trip-split anyway.
