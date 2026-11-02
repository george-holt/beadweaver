# bw-zwmx: a post-merge break is found and reverted without the human

Made by `npm run demo:revert` ([scripts/demo/run-revert-demo.js](../../../scripts/demo/run-revert-demo.js)). It runs the real
bisect, revert, merge queue and return-to-agent code (bw-zwmx.1-4) in a scratch git repo with a local bare origin; only the
issue store (the in-memory fake the integration tests use) and the "slow suite" (a 20-line script that prints `not ok - <title>`)
are stand-ins. The screenshots are the real bead panel rendered to a page and shot headless -- not a VS Code window, so colours
are approximate; the content and layout are the renderer's.

## Run 1: onPostMergeFailure: revert (the default)

Three beads merge through the cheap gate. One of them ("Shorten the greeting") makes the greeting drop the name, which only the slow suite checks.

1. ![01-merged-through-the-cheap-gate](screenshots/01-merged-through-the-cheap-gate.png)
   revert: bw-shorten merged through the cheap gate (it is closed, with its merged_commit). Nothing the cheap gate runs exercises the greeting.

2. ![02-interval-run-red-and-bisected](screenshots/02-interval-run-red-and-bisected.png)
   The interval run went red; Beadweaver filed this red-main bead and the bisect filled in culprit_commit and culprit_bead (bw-shorten) -- nobody searched.

3. ![03-revert-bead-queued](screenshots/03-revert-bead-queued.png)
   onPostMergeFailure: revert (the default) made fx-0002 on its own: a bead branch holding git revert of the culprit commit, a system-written handoff, dispatch-merging. No approval step.

4. ![04-revert-landed-on-main](screenshots/04-revert-landed-on-main.png)
   The queue landed the revert as an ordinary squash commit. Later work (the README footer) is kept; only the culprit change is gone.

5. ![05-culprit-returned-to-its-agent](screenshots/05-culprit-returned-to-its-agent.png)
   bw-shorten is back: reopened and ready for its agent, with the failing test, the bisect result and the revert commit as its reason (failure_reason and notes). The human found nothing.

6. ![06-red-main-closed-citing-the-revert](screenshots/06-red-main-closed-citing-the-revert.png)
   The red-main bead closed itself, citing the revert; the next interval run on the new main is green.

## Run 2: onPostMergeFailure: fixForward

Same break, same bisect; this time nothing is reverted and the red-main bead is linked to its culprit instead.

1. ![07-merged-through-the-cheap-gate](screenshots/07-merged-through-the-cheap-gate.png)
   fixForward: bw-shorten merged through the cheap gate (it is closed, with its merged_commit). Nothing the cheap gate runs exercises the greeting.

2. ![08-fix-forward-linked-to-its-culprit](screenshots/08-fix-forward-linked-to-its-culprit.png)
   fixForward: the red-main bead is the fix bead. It is linked caused-by bw-shorten (still merged, nothing reverted), carries the bisect result in its notes, and is ready to dispatch.

3. ![09-fix-forward-main-untouched](screenshots/09-fix-forward-main-untouched.png)
   fixForward: main still has the culprit; no revert bead exists.

## What to judge

- The slow-suite break is found by the interval run, and the culprit bead and commit are named by the bisect, with no human search.
- The revert lands through the ordinary queue gate; the culprit comes back to its agent with the reason.
- Under fixForward the red-main bead is linked `caused-by` its culprit and nothing is reverted.

## Run output

```
interval run on the starting main: {"kind":"green","sha":"5cb6db6f4ca62cc832044c0e81a83c1e48d3832b"}
bw-docs merged through the cheap gate (merged)
bw-shorten merged through the cheap gate (merged)
bw-footer merged through the cheap gate (merged)
interval run after the merges: {"kind":"red","sha":"89bbdd1e173647ee94de03c5cd7b377ea71a34b9","titles":["greeting keeps the name"]}
red-main bead fx-0001: culprit_bead=bw-shorten, culprit_commit=642e8bb77e
revert bead fx-0002 made, branch bead/fx-0002
fx-0002 merged through the queue
culprit returned to its agent, red-main bead closed
interval run after the revert: {"kind":"green","sha":"806ba3987662bdd5b44dd77cff39f05ca83ef4b1"}
---
interval run on the starting main: {"kind":"green","sha":"5efbcfb2ae8cfa64c112ed1bd8f268eb8248df80"}
bw-docs merged through the cheap gate (merged)
bw-shorten merged through the cheap gate (merged)
bw-footer merged through the cheap gate (merged)
interval run after the merges: {"kind":"red","sha":"728244e479b8016e7c1be7ba5e3402a9069219a6","titles":["greeting keeps the name"]}
red-main bead fx-0001: culprit_bead=bw-shorten, culprit_commit=7f235fbc9a
```
