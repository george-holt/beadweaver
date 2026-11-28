# Why bd calls piled up on 2026-11-27 (bw-qvwf)

Observed by reproduction with the bd call trace on. No fix is built here; the follow-up is named at the end.

## What was run

`scripts/diagnostics/bd-hang/run-repro.js` starts a throwaway embedded demo workspace seeded with the cost scenario's 18 beads, opens the downloaded test VS Code on it with `BEADWEAVER_TRACE` set, and drives it. A watcher (`hang-watch.js`) counts `bd.exe` processes that belong to that run (descendants of a process whose command line names the run's profile) and have lived longer than a limit. It captures the oldest at once, and at the cap it freezes the VS Code host, finishes the captures and kills whole trees. Results are in `docs/spikes/bd-hang-bw-qvwf/`.

The incident code is bw-stxq.9's *uncommitted* working tree (the bead said it was on branch `bead/bw-stxq.9`; the branch holds none of `run-cost-demo.js`, `cost.demo.ts`, `cost-scenario.js` or the `demoCapacity.ts` changes). Runs 2 to 6 used a scratch checkout of bw-stxq.9's HEAD (8c1e42d7) with that working tree's diff applied, plus this bead's tracing.

| run | code | drive | result |
|---|---|---|---|
| 1 (`run1-no-hang-baseline`) | this branch | reopen demo-plan's panel for 420 s | 174 bd calls in 7 min, none unended, 0 hung |
| 2 (`run2-incident-code`) | bw-stxq.9 working tree | the cost demo (`cost.demo.ts`) with its capacity readings | 830 calls in 3 min, 264 unended when killed; 162 hung at once when stopped (cap was 20: the watcher was blocked in a capture) |
| 3 | same, readings left out | cost demo | invalid: the demo failed in its first test, 9 calls; says nothing |
| 4 | same as 2 | plain reopen-demo-plan drive | hung too: 879 calls, 62 hung at stop |
| 5 | same as 2 | cost demo | 460 calls, 17 hung at a cap of 15, 0 left behind |
| 6 (`run6-incident-code-drain`) | same as 2 | cost demo | 549 calls, 16 hung at a cap of 15, 0 left behind; all drained (below) |

## What the first hung call waited on

Run 2's oldest hung call was `bd comments demo-plan --json` (pid 84776, alive 20 s when captured; `run2-incident-code/captures/`). It held `.beads.gate.lock` and `.beads/embeddeddolt.gate.lock` open and did **not** hold anything under `.beads/embeddeddolt`. All 21 of its threads were idle waits (17 `UserRequest`, 4 `EventPairLow`). `.beads/embeddeddolt/demo/.dolt/noms/LOCK` was byte-range locked by another process (a read of it failed with "another process has locked a portion of the file"); `.beads/embeddeddolt/.lock` was free. Run 6's oldest (`bd dep list demo-plan`) and a later one (`bd list --all`) show the same.

So a hung bd is waiting for its turn on the store's `noms/LOCK`, held by another bd. This matches bw-qvwf's earlier finding that bd takes turns.

**It is a queue that grows faster than it drains, not a deadlock.** In run 6 the host was frozen at the cap (nothing new started) and the captures took about 80 s; by the end of that every one of the 16 hung calls had finished on its own (the only bd alive was bd's own `dolt push`). In runs 2 and 4 calls that ended took up to 100 s. Not reproduced: the incident's processes stayed alive and idle for 9 hours. The incident also ended in memory exhaustion at about 13:44 (1,627 processes), which these capped runs never reached; whether a queue that large wedges for good is not known.

Missing from every capture: goroutine stacks. bd is a Go binary, and no `dlv`, `go` or `cdb` is installed; Windows thread states show only that every thread waits. The one full dump taken (run 2, 291 MB) was kept outside the repo and cannot be read here. Procdump failed in runs 1, 5 and 6 because the target had already finished when it was reached.

## Which code re-issued the calls

The trace gives each bd call the frames that issued it (`issuedBy`), the enclosing span (`parent`, `parentName`) and the OS pid (a `bd spawned` instant under the call). `trace-report.js` maps frames back to `src/` through the sourcemap. For run 2:

- 299 `bd comments demo-plan` and 299 `bd dep list demo-plan --direction=up` calls came from `Promise.all` in `BeadPanel.render` (`src/views/beadPanel.ts:182`), the `backend.comments` and `backend.dependents` reads. They are the 601 matched pairs of the incident.
- 198 `bd list --all` calls came from `WhyHost.capacityCost` (`src/views/whyHost.ts:56`, called at `src/views/beadPanel.ts:198`), which reads every bead for each render of a plan-capacity bead's Bill. The incident's 345 `list --all` match.
- Each render was started by `onChange` (`src/views/beadPanel.ts:139`), which fires on every store change, and `refresh` was started by the beads file watcher (`src/dispatch/beadsWatch.ts`, trigger "issues changed").

## Why the calls re-issue, and why the starts per minute accelerate

A plain bd **read** changes a file the extension watches. `read-touches-files.js` runs reads on an idle embedded store: each batch of `list --all`, `comments` or `dep list` changes `embeddeddolt/demo/.dolt/noms/journal.idx`, and the extension watches `.beads/embeddeddolt/**`. The traces show it: about three file events per bd call (run 1: 524 events, 174 calls; run 2: 1,277 events, 830 calls; `noms/journal.idx`, `noms/manifest` and `noms/vvvv…` in equal numbers). So every read causes a refresh, and an open bead panel's render causes more reads.

What turns that loop from harmless into runaway is the render's size. Run 1 (no capacity readings) had the same panel open, the same loop and the same 18 beads, and settled: 14 refreshes, 56 `comments` calls in 7 minutes. With bw-stxq.9's capacity readings a render also runs `list --all` (`capacityCost`), and runs 2, 4, 5 and 6 produced 90 to 168 refreshes and 157 to 307 `comments` calls in 2 to 4 minutes (about 300 bd starts in the first minute, compared with about 25 in run 1). Run 4 shows the readings, not the cost demo's own drive, are what matters: it used the plain reopen drive and still hung.

Once calls are queued on `noms/LOCK` each takes longer (mean 4 to 22 s per ended call in minute 0 across runs 2 to 6, up to 100 s; run 1's calls took well under 2 s), so more renders overlap, each starting its own four to five calls; the starts per minute and the count of waiting processes rise together. That is the acceleration; it is supported by the traces, not separately isolated by an experiment.

Not established: the exact gain per render (how many file events one call makes under load, and how the refresh debounce coalesces them), and why run 1 settles while runs 2 to 6 do not beyond the render's extra `list --all` and its longer run time. A run with the readings and without `capacityCost`'s extra read would isolate it; none was made.

## Corrections to the bead text

- `run-cost-demo.js` is not on `bead/bw-stxq.9`; it and its test, scenario and the `demoCapacity.ts` changes are uncommitted in that bead's worktree.
- The two log lines the bead quotes ("could not read the bead store: Cannot read properties of undefined (reading 'ok')" at start, "reconcile: first pass over 18 beads" a minute later) also appear in run 1, which did not hang. They do not mark the hang.
- `bd send-metrics`, bd's own detached telemetry child, can live 20 s or more; the watcher ignores it (the first trial run mistook one for a hung call).

## Follow-up (not built here)

Break the loop, in order of reach: (1) stop `BeadPanel.render` and `refresh` reacting to files that bd's own reads change (`journal.idx`, `manifest`, `nbs_manifest_*` under `.beads/embeddeddolt/**` in `beadsWatch.ts`), or ignore events that arrive while the extension has a bd call in flight; (2) read once per render (`capacityCost` should use the list the render already holds, `everyBead`, instead of a second `list --all`); (3) keep bw-myye's deadline as the safety net. Create it as its own bead with these runs as the reproduction (`run-repro.js --cost`, which needs bw-stxq.9's code in the checkout).
