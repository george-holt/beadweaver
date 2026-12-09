# Status bar *(built, bw-gtxu)*

Beadweaver has **one** status bar item, and it is **off by default**.

## The item

- **Setting:** `beadweaver.statusBar.show` (boolean, default `false`). One setting turns the one item on; a change
  applies without a reload. It replaces `showDispatchItem` and `showMetricsItem`, which are gone.
- **Where it lives:** [`src/views/statusBarHub.ts`](../../src/views/statusBarHub.ts) creates the item, and is the only
  file that does. The dispatch, metric-alert and Backup paused readouts are *segments* the hub joins with ` · ` under
  one `$(beadweaver-mark)`: `dispatchStatus.ts` sets `dispatch`, `metricsStatus.ts` sets `metrics`, `extension.ts` sets
  `backup`. A segment that has nothing to say is absent; an item with no segments hides itself even when the setting is on.
- **Segments**
  - `dispatch`: `$(bell) n need the user (n asking)`, then, when they apply, the tool version, `$(warning) n behind main`
    and `n push pending`. `showToolVersion` and `showMainBehind` still hide those two segments' text and tooltip lines.
  - `metrics`: `$(warning) n metric alerts`, plus the file's age in words once it is stale.
  - `backup`: `$(cloud-upload) Backup paused`.
- **No highlight, ever.** The item never sets `backgroundColor` or `color`; the hub has no code path that does, and a
  test fails if one appears. Urgency is in a segment's words and its tooltip only (colour was never the only signal; it
  is now no signal at all).
- **Selecting the item** (`beadweaver.statusBar.actions`) opens a quick pick of the actions of the segments showing:
  *Open Active Beads* (dispatch), *Run metrics report* and *Snooze metric alerts for Nh* (metrics, the snooze only when
  it can be remembered), *Choose a backup destination* (backup). The metric commands also stay in the command palette.

## Why it is off by default

Nothing Beadweaver shows needs to be on screen at all times (agreed with the user, 2026-12-08):

- The count of beads that need the user is the **Active Beads badge**.
- The urgent conditions are **persistent alerts** (bw-cbxp: capacity running out, Backup paused; bw-ycay: a failing
  target branch), which stay until dismissed.
- What is left (metric alerts, tool version, local main behind, push pending) is a builder's readout, so a user who wants
  it asks for it.

## Capacity is not on the item

- **Running out** is bw-cbxp's persistent alert (`capacityWarning`, unchanged).
- **Going unused** (the window is projected to leave capacity unspent while ready beads wait) is one sentence,
  `capacityUnusedNote` in `needsYouModel.ts`, shown in the **Active Beads badge tooltip** after the need count. The badge
  is present while anything needs the user or that note applies; with a count of 0 VS Code draws no number, so the note
  rides a badge that may carry none. This supersedes bw-wpmy (the going-unused warning background no longer exists).
- The item's text and tooltip carry no Window/Week figures; the sidebar strip and the Dispatch panel have the meters.

## Related

- bw-bbpe (how long local main has been behind) changes the text of the `dispatch` segment's main-behind part, not the item.
- [dispatch-views.md](dispatch-views.md) (badge, notifications, the strip) and
  [delivery-metrics.md](delivery-metrics.md#status-bar-bw-mqwq) (the metrics segment, snooze).
