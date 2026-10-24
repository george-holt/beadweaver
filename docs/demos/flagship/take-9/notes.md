# Take 9 notes

Recorded human-driven ("I drive, you record"), via `scripts/demo/run-flagship-record.js` +
`scripts/demo/record-window.js`, copied into this worktree from `bead/bw-ujmx` (commit
`bfc16e2`, "Flagship take 8…") since that bead has not merged to `main` yet and this worktree
branched from `main` before those scripts existed. The human confirmed at the start of the
session that `trip-split` already existed with a real planning-chat-driven bead store ("I'm
looking at trip-split right now and it has beads in it"), so `run-flagship-record.js`'s own
`createTripSplit()` step (which wipes and recreates the project) was **not** run — the human
chose "use existing trip-split as-is" explicitly when asked, to avoid destroying that state.
`record-window.js` was run standalone against the already-open, already-positioned trip-split
window instead.

## Pre-existing state at the start of this take

The epic `trip-ewa` ("Trip Split v1") already had 22 open beads (not the ~6 the script's "keep it
simple" answer calls for) and **zero drafts** — `Beadweaver: Open Drafts` showed "Drafts (0): No
drafts. Beads planned with /bw-plan-epic-draft wait here until approved." This is the exact
failure this bead's own description warns about from take-8: the planning chat evidently created
the beads directly (e.g. `bd create`) rather than through `/bw-plan-epic-draft`, so they landed
open, not draft, and there was nothing to approve on camera. The human confirmed they had
"approved them in text" (in the chat, not through the Drafts/Approve UI) and explicitly said
showing the empty Drafts screen "is not important at all" and to avoid the resulting split-screen
editor layout, so **this beat was deliberately skipped**, not missed.

## What this take actually covers

Only section 3's first beat: **Sling Epic**, right-clicking the `trip-ewa` epic card in the
Dispatch rail and choosing "Beadweaver: Sling Epic…". It does **not** cover section 0 (empty
sidebar) or section 2's Drafts -> Approve beat — both were out of scope for this particular
recording per the human's live direction above. The recording opens on the already-populated
Dispatch view (3 Ready / 19 Blocked / 0 Sessions), performs the Sling Epic beat, and ends on the
settled result (1 System working / 2 Ready / 19 Blocked / Sessions 1/30), i.e. "Sling Epic
starting the foundation bead only" — the one part of acceptance criterion 2 this take actually
demonstrates.

## Redo

The epic was slung twice in this session:

1. First attempt started **two** beads at once (`trip-ewa.1` and `trip-ewa.2`), and — left
   running for a few minutes while driving the rest of the session — cascaded further on its own
   into 1 Needs you (trip-ewa.1, `dispatch-failed`: a real premise contradiction, see below), 1
   System working, 5 Queued, 1 Ready, 14 Blocked. The human asked to redo the recording (separately,
   for a UI reason: "I removed some annoying things from the left side bar").
2. Since the redo could not undo the already-dispatched real agent sessions through the screen
   capture alone, the human directed resetting bead state directly rather than hunting for a UI
   "stop" verb for each of the 7 touched beads ("why not just edit the bead state?"):
   `bd -C ~\source\trip-split update trip-ewa.1 trip-ewa.2 trip-ewa.3 trip-ewa.4
   trip-ewa.5 trip-ewa.6 trip-ewa.7 --status open --set-labels "" --unset-metadata <dispatch_* and
   handoff/verify keys>`, confirmed clean via `bd list --json` (no beads left in a non-open/closed
   state). This was done on `trip-split`'s own bd store via `bd -C <dir>`, not through Beadweaver's
   UI, and not through the extension's "Stop" verb — `trip-ewa.1`'s session had already finished
   (handoff written, see below) and `trip-ewa.2`'s live session, if still running at that moment,
   was not separately terminated, only its bead state reset; this is a throwaway demo project, not
   production work.
3. The second Sling Epic (the one in the committed recording) started only `trip-ewa.1`, matching
   "the foundation bead only" far more closely. Left running past the ~70s mark it also begins
   queuing further work on its own (same cascade behavior as the first attempt) — the window to
   capture the clean single-bead state before the dispatcher auto-advances is roughly 60-90
   seconds, which is why the committed clip ends where it does.

### A real finding surfaced along the way (not part of this bead's scope)

`trip-ewa.1`'s first dispatched session (before the reset) legitimately hit a premise
contradiction and handed off `blocked`: the bead's description cites `docs/requirements.md` for
split-mode invariants (FR-3.2, FR-4), but that file does not exist anywhere in trip-split's
history on any branch. This is exactly the kind of thing the extension is meant to catch, and the
agent correctly refused to guess rather than fabricate the spec. Left as-is for whoever next slings
`trip-ewa.1` for real in `trip-split` (outside this bead's scope).

## Recording duration (technical correction, not scripted)

`record-window.js` was started before the actual Sling Epic action and left running through
unrelated back-and-forth (window-finding troubleshooting, the redo decision, confirming the
reset) — the raw capture was 2142s (~36 minutes), almost all idle/static screen. The committed
`recording.mp4` is trimmed with `ffmpeg -ss 28 -to 72` to the 44-second window that actually shows
the before state, the right-click, the context menu, the "Beadweaver: Sling Epic…" click, and the
settled single-bead-running result — re-encoded (libx264/yuv420p) since the cut lands mid-GOP. The
untrimmed original was not kept. A future take driven end-to-end without mid-recording
troubleshooting would not need this step.

## Tooling note

VS Code's single-instance IPC merges a new `code <folder>` window into the already-running
`Code.exe` process when one is already open (same thing `run-flagship-record.js`'s own
`moveWindowByTitle` comment warns about), so with both the beadweaver and trip-split windows
hosted by one process, PowerShell's `Get-Process … | Select MainWindowTitle` can only ever report
one window per process and kept resolving to the beadweaver window regardless of focus. Switched
to Win32 `EnumWindows`/`GetWindowText` to enumerate every top-level window by title instead of
relying on `Get-Process`'s single "main window" heuristic.

## Difference from docs/demos/flagship/script.md

Section 0 (empty sidebar) and section 2's Drafts -> Approve beat are not in this take at all —
see "What this take actually covers" above. This take only demonstrates section 3's Sling Epic
beat, which is this bead's (bw-qwcj) narrowest required beat; the other two beats described in
this bead's acceptance criterion 2 were explicitly descoped by the human live in this session, not
recorded and then rejected.
