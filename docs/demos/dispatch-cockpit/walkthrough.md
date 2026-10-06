# Demo: Dispatch Cockpit

Recorded on `bw-demo` seeded with `--scenario complex` (100 beads, 11 epics).
Regenerate screenshots: `npm run demo:setup && npm run demo:capture`.

---

## What you can do with the dispatch cockpit

Before Beadweaver: running multiple AI agents on a bead repository meant switching between
terminal windows, remembering which bead each session was on, manually checking whether a
session was blocked or done, and re-queuing work by hand.

After Beadweaver: one sidebar gives you the full picture — what is running, what needs your
attention, what is waiting to go next, and the unblock graph that shows why — and lets you act
on it from there.

---

## Step 1 — Open VS Code: status bar and badge

![Status bar and sidebar badge](screenshots/01-status-bar-and-badge.png)

**What you can do that you could not before:** at a glance, without opening a terminal, see
how many sessions are running (status bar) and how many beads need your attention (activity bar
badge). The extension activates on startup finished and reads your bead store automatically.

---

## Step 2 — Sling the top-ranked bead from the sidebar

![Queue tree with sling button on top bead](screenshots/02-queue-top-bead.png)

**What you can do:** the Queue tree ranks every eligible bead by epic priority and effective
bead priority. One click on the ▶ inline button on the top item opens a `bw-dispatch` Claude
Code session in a terminal, claims the bead, and moves it into Sessions. No `bd ready`,
no `bd update --claim`, no terminal management.

---

## Step 3 — Resolve a needs-you item: answer a session's question

![Needs-you tree with answer button; inbox panel](screenshots/03-needs-you-tree.png)

![Inbox panel with question and answer field](screenshots/03-inbox-panel.png)

**What you can do:** when a dispatched session files a `needs-input` handoff, the bead
moves from Sessions into the Needs-you tree and the inbox panel shows its question. Type your
answer and click Send; the session is relaunched with your answer injected. No manual bead
metadata editing.

---

## Step 4 — Read the bead graph and find an unblock path

![Dispatch panel graph tab](screenshots/04-dispatch-panel-graph.png)

**What you can do:** open the Dispatch panel to see the full dependency graph for your bead
store. The graph shows which beads are blocked, what is blocking them, and the shortest path to
unblocking a set of downstream beads. Pick the unblock path to focus sessions on the highest-
leverage blockers first.

---

## Step 5 — Plan a batch and sling two beads in parallel

![Dispatch panel queue with slot planner](screenshots/05-dispatch-panel-queue.png)

**What you can do:** the Dispatch panel's queue tab shows how many slots are free versus
occupied. Select two or more eligible beads and click Sling Batch to dispatch them in parallel.
The cap (configurable, default 2) prevents overloading the machine; the planner only offers
slots that are actually free.

---

## Step 6 — A bead verifies, you merge it, it auto-closes

![Sessions tree: running and awaiting-merge states](screenshots/06-sessions-tree.png)

![Inbox: awaiting-merge item with diff link](screenshots/06-inbox-awaiting-merge.png)

**What you can do:** when a session files a `done` handoff, the bead transitions to
`awaiting-merge` (the "dispatch-needs-merge" label). It surfaces in the Needs-you tree with a
diff link so you can review and merge. Once you merge the branch into main, the merge watcher
detects it within seconds and auto-closes the bead — no `bd close` needed.

---

## Step 7 — A gated or ineligible bead is refused, with its reason shown

![Queue tree: gated and refused beads with reasons](screenshots/07-queue-gated-refused.png)

![Dispatch panel: refused bead detail with gate name](screenshots/07-dispatch-panel-refused.png)

**What you can do:** a bead with the `draft` label, a configured gate label
(`needs-design`, `needs-decision`), or no acceptance criteria is ineligible and cannot be
slunged. Instead of silently skipping it, the queue shows it in a held section with the gate
name (`draft`, `label`, or `criteria`) so you know exactly what to fix before it can run.
Approve a draft with one click from the Drafts panel; clear a gate label inline.

---

## Step 8 — Change an epic's priority and watch the queue re-rank

![Epics tree before re-priority](screenshots/08-epics-before-repriority.png)

![Queue after toggle to priority-first ranking](screenshots/08-queue-after-rerank.png)

![Epics after ranking mode toggle](screenshots/08-epics-after-toggle.png)

**What you can do:** right-click an epic in the Epics tree and choose Set Epic Priority to
bump it up or down. The queue re-ranks immediately: in epic-first mode the entire epic's beads
rise or fall together; in priority-first mode each bead's own priority decides its slot
independent of epic order. Toggle between modes with the ranking button in the Queue view title
bar.
