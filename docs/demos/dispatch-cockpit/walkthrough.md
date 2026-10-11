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

![Input Needed prompt with an answer typed; Needs you tree behind it](screenshots/03-answer-prompt.png)

**What you can do:** a bead whose session filed a `needs-input` handoff (`demo-eng4`) appears
under Needs you, and the badge and status bar count it ("4 need you"). Run Input Needed…, pick the
bead and type your answer; the prompt shows what the session asked. The answer is written to the
bead and read back. (The capture cancels the prompt so the demo store is not changed.)

---

## Step 4 — Read the bead graph and find an unblock path

![Dispatch panel graph tab](screenshots/04-dispatch-panel-graph.png)

**What you can do:** open the Dispatch panel to see the full dependency graph for your bead
store. The graph shows which beads are blocked, what is blocking them, and the shortest path to
unblocking a set of downstream beads. Pick the unblock path to focus sessions on the highest-
leverage blockers first.

---

## Step 5 — Plan a batch, sling two beads, and see both running

![Slot planner: a batch of two, held beads, ranked candidates, Sling 2](screenshots/05-slot-planner-batch.png)

![Two sessions in flight: the planner shows both slots in session and 0 free of 2](screenshots/05-two-sessions-in-flight.png)

**What you can do:** the Slot Planner, its own editor tab (**Slot Planner** under Views, or
**Beadweaver: Open Slot Planner**), shows "2 free of 2"
(the capture sets `beadweaver.lite.maxSessions` to 2), the two top-ranked beads as the batch,
the held beads hatched below, and the ranked candidates with Add/Remove. **Sling 2** starts both
in parallel, one background session each. Afterwards the planner reads "0 free of 2" with both
beads shown in session, and the sidebar status bar counts 2/2 sessions.

The sessions in this recording are the scripted stand-in (`scripts/demo/fake-session.js`), not
Claude: no quota is spent and the run is repeatable. They work for 90 seconds, commit one file in
the bead's worktree and file a handoff, as a real session would.

---

## Step 6 — A bead is ready to merge; you merge it; it closes

![Needs you tree: Ready to merge entry](screenshots/06-needs-you-awaiting-merge.png)

![Dispatch panel: the awaiting-merge bead with Merge, Open diff and Send back](screenshots/06-awaiting-merge-detail.png)

![A slung bead, finished and verified, waiting for a merge](screenshots/06-slung-bead-ready-to-merge.png)

![After Merge: the merge toast "merged to main in <sha>" and the bead leaves the held list](screenshots/06-merged-and-closed.png)

**What you can do:** when a session finishes and verifies, its bead appears under Needs you as
"Ready to merge" and in the Dispatch panel as "Awaiting merge", with Merge, Merge…, Open diff and
Send back… right there. Click **Merge**: the merge queue merges the branch into `main` and closes
the bead (the capture reads the store afterwards: status `closed`, reason "Merged to main in <sha>
by the merge queue"). The *merge watcher*, which closes a verified bead whose branch was merged
outside the UI, is not shown here.

---

## Step 7 — A gated or ineligible bead is refused, with its reason shown

![Needs you tree: Gated (2) and the beads without acceptance criteria](screenshots/07-queue-gated-refused.png)

![Dispatch panel: gated and draft beads held with their state](screenshots/07-dispatch-panel-refused.png)

**What you can do:** a bead with the `draft` label, a configured gate label
(`needs-design`, `needs-decision`), or no acceptance criteria is ineligible and cannot be
slung. Instead of silently skipping it, Needs you lists it under Gated (and counts the beads
without criteria), and the Dispatch panel shows it in its Gated / Draft sections, so you know
exactly what to fix before it can run. Approve a draft from the Drafts panel.

---

## Step 8 — Change an epic's priority and watch the queue re-rank

![Queue after toggle to priority-first ranking](screenshots/08-queue-after-rerank.png)

![Epics after ranking mode toggle](screenshots/08-epics-after-toggle.png)

**What you can do:** right-click an epic in the Epics tree and choose Set Epic Priority to
bump it up or down. The queue re-ranks immediately: in epic-first mode the entire epic's beads
rise or fall together; in priority-first mode each bead's own priority decides its slot
independent of epic order. Toggle between modes with the ranking button in the Queue view title
bar.
