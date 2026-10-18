# bw-xuhh walkthrough: pending sling

Recorded against an isolated demo workspace (`npm run demo:pending-sling`, which seeds a throwaway
copy of the `complex` bw-demo scenario and drives a real Extension Development Host window through
`scripts/demo/pending-sling-walkthrough.ts`). The scripted session (`fake-session.js`) stands in for
`claude`, so no quota is spent and the timing is deterministic. Regenerate with
`npm run demo:pending-sling`; screenshots land in `screenshots/`.

Before this bead: clicking Sling showed nothing for several seconds while the launcher re-read `bd
ready`/`bd list`, created the bead's worktree and wrote its labels — long enough that a user would
click Sling again, which then landed as a confusing "Not slung" warning right after a launch that
had in fact succeeded.

## Step 1 — Ready: `demo-bug1` before Sling

![demo-bug1 selected in the Beads list, Ready, with its Sling button](screenshots/01-ready-before-sling.png)

The P0 bug `demo-bug1` is eligible now (`✓ deps`, `✓ label`, `✓ criteria`); its detail panel offers
**Sling** as the primary action.

## Step 2 — Instant pending, before the host ever answers (AC1)

![The card and row immediately show the dashed pending border, a spinner and phase text](screenshots/02-pending-slinging-instant.png)

This screenshot is taken the instant after the click, with no delay added by the demo script
itself. The webview marks the row and the card pending (dashed border, a `codicon-sync` spinner,
`aria-busy`) synchronously, before the host has answered at all — the word-plus-shape pending
state the design calls for, never colour alone. On this run the click landed on this
installation's first-ever sling, so by the time the screenshot was taken the launcher had already
reached the once-per-installation dispatch-policy disclosure (bw-cgns) and the pending text already
reads the specific phase, "Waiting for your confirmation", rather than the generic "Slinging…" a
later sling starts with; either way the row and card were pending from the very first frame.

## Step 3 — Still waiting on the human, a beat later (AC4)

![The pending card still reads "Waiting for your confirmation"; a modal names what Beadweaver may do](screenshots/03-pending-with-phase-text.png)

A little over a second later, nothing has changed yet: the native modal is still up, and the
pending text still names exactly what it is waiting on, "Waiting for your confirmation" — not a
generic spinner. In a real installation this phase shows exactly once; every later sling instead
moves straight through "Checking the store" → "Creating worktree" → "Repairing dependencies" →
"Starting session".

## Step 4 — Resolved: In session, no flicker back to Ready (AC5)

![demo-bug1 now shows "In session" with Stop / View output / Open details](screenshots/04-in-session-after-launch.png)

Once the policy disclosure is confirmed and the launch actually runs, `demo-bug1` settles as **In
session** — the pending mark cleared only once the freshly posted model showed this new state, not
on a timer and not on the command's own answer, so the card never showed Ready again for a frame
in between.

## Not pictured: the no-op guard, failure and the other entry points

- **A second click/S-press while pending** is dropped both by the page (AC3) and, in case any
  other caller reaches the command directly, by an in-flight `Set` in the command layer
  (`src/views/dispatchCommands.ts`) — `BW_TEST_GREP='registerDispatchCommands: pending sling'
  npm test`.
- **A refusal** clears the pending mark right away and shows the reason inline plus the existing
  warning toast (AC6) — `BW_TEST_GREP='DispatchActions' npm test` covers `sling`'s refusal paths;
  the command-layer test above covers the toast/`slingDone` wiring.
- **S on a hovered card, the sidebar strip's Sling #1, and Planner's Sling N / Sling Epic** share
  the same `src/views/pendingSling.ts` logic and the same host-side phase/outcome relay
  (`src/dispatch/slingProgress.ts`); Planner and Sling Epic additionally run under
  `vscode.window.withProgress` (AC8) and show "Slinging *k* of *N*" while a batch is in flight.
