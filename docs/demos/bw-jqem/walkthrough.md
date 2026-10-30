# Demo: where delivery is slow or breaking, and a regression that reaches you unprompted (bw-jqem)

Reproduce: `npm run demo:metrics` (generated 2026-10-30T16:41:49.838Z).

**The problem (bw-zttx):** the developer running Beadweaver cannot tell where delivery is slow or
breaking, and nothing warns when the process regresses.

**Real data.** Every number below is computed from this repo's live bead store (`~/source/beadweaver`, read
only), its Claude transcripts and the real deploy log --
nothing is seeded. The report writes its breaches and frozen weeks into a scratch `BEADWEAVER_HOME`,
not the real `~/.beadweaver`, and VS Code opens on a throwaway bw-demo workspace pointed at that
scratch home (docs/testing.md). One consequence: the disk report's `~/.beadweaver` rows measure
the scratch home, not the real one; free space and leaked worktrees are measured on the real repo.

## 1. A regression reaches you without being asked for

Thresholds are checked in (`scripts/metrics/thresholds.json`, each with its reason). This run found:

- `disk.leaked_worktrees`: 1 (threshold <= 0)

**At Claude session start.** `.claude/settings.json` runs `scripts/metrics/session-alert.js` as a
SessionStart hook, so every Claude session in this repo opens with the active breaches and their age,
before anyone asks for a report. What a session starting now prints
([report/session-start.txt](report/session-start.txt)):

```
BREACH disk.leaked_worktrees: 1 (threshold <= 0) (just now)
```

![Session start output showing the breaches](screenshots/02-session-start-breach.png)

**In the status bar.** VS Code shows `N metric alerts` whenever the breaches file lists any (and its age
once it is a day old); hovering lists each breach, and clicking runs the report on the workspace's repo
(`npm run metrics -- "<repo>"`; the click used to run bare `npm run metrics`, which only printed usage --
fixed in this bead).

![Status bar: metric alerts item](screenshots/01-status-bar-metric-alerts.png)

Close-up of the item (bottom-left of the window above):

![Status bar item close-up](screenshots/01a-status-bar-closeup.png)

Its tooltip (not captured here: extest's pointer moves do not raise VS Code's status bar hover; the text is
`metricsStatusTooltip` in src/views/metricsStatus.ts) reads, for this run:

```
disk.leaked_worktrees: 1 (threshold <= 0)

Click to run npm run metrics.
```

## 2. Where delivery is slow or breaking

Every metric is printed with its definition and its gaps beside the value -- what it could not measure
is said, never silently counted as zero.

**Alerts first** ([report/alerts.txt](report/alerts.txt)): breaches, then gaps, then passes.

![Report: alerts](screenshots/03-report-alerts.png)

**How long merged changes waited before they ran, what failed and how fast it was restored**
([report/dora.txt](report/dora.txt)): deploy frequency, lead time for changes (merge to the deploy that
carried it), change failure rate and time to restore.

![Report: DORA metrics](screenshots/04-report-waited-failed-restored.png)

**Where beads queued** ([report/flow-latest.txt](report/flow-latest.txt) is the latest week, shown
below; [report/flow.txt](report/flow.txt) has every week): cycle time, claim to first commit,
throughput, rework, wait at Ready to merge, WIP, merged-not-deployed, flow efficiency and parked time by
reason.

![Report: flow metrics](screenshots/05-report-where-beads-queued.png)

**How the work felt** ([report/rating.txt](report/rating.txt)): the optional 1-5 rating and note given at
Merge, per week, with unrated merges counted as a gap.

![Report: experience rating](screenshots/06-report-how-the-work-felt.png)

**Disk** ([report/disk.txt](report/disk.txt)): free space and leaked worktrees, the other alerting family.

![Report: disk](screenshots/07-report-disk.png)

The full weekly agent table (landed, touches, stalls, land rate, hours to ready and closed, per week and
path) is in [report/weekly.txt](report/weekly.txt).
