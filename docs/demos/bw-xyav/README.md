# Demo: a slow Sling, and the report says which bd call made it slow (bw-xyav)

Reproduce: `npm run demo:tracing` (generated 2026-11-16).

**The problem (epic bw-drwg):** a slow Sling or Merge... showed *that* it was slow (the latency breaches) but not *what* was slow,
so finding the call meant re-running with tracing on and hoping it happened again.

**What this run is.** The bench fixture (`src/test/bench/`, `stateRig.ts`: the real panels, strip and trees on a fake store, no
real `bd`), with one `bd update` delayed 800 ms. The absolute times say nothing about a real machine; what matters is that
the report names the call. Samples went to a scratch `BEADWEAVER_HOME`, not the real one.

## 1. The report names the slow part

`npm run metrics -- --latency` on the scratch home ([report/latency.txt](report/latency.txt)). The Sling line:

```
beadweaver.launchBead~ [bd-write] n=1 (1 proxy): perceived 905/905 actual 905/905 responsive -/- completed 862/862; 1 ok, 0 failed, 0 timeout, 0 reverted, 0 abandoned; slowest issuesList; slowest phase bd update 803ms
```

**Sling's slowest phase is `bd update`** (803 ms): the delayed call, named without turning tracing on first.
Each sample carries the calls under it (`phases`, longest first) and the `traceId` of the trace they came from
([samples.json](samples.json)).

<details><summary>The whole latency section</summary>

```
action latency: 2 sample(s), ms p50/p95, 1 proxy (~)
  definition: ms from the command handler being invoked; shown = first frame with the real result (perceived counts optimistic content, actual only confirmed), responsive = webview quiet 300 ms, completed = final outcome of a long-running action
  gap: ~ marks a proxy (a native tree row fetch, not a painted frame); a mark a sample never reached is left out, not counted as 0
  paired: perceived beside actual (a gap between them is optimism); completed has no budget
by class
  local-form n=1: perceived -/- actual -/- responsive -/- completed -/-
  bd-write~ n=1: perceived 905/905 actual 905/905 responsive -/- completed 862/862
by action
  beadweaver.answerAsk [local-form] n=1: perceived -/- actual -/- responsive -/- completed -/-; 0 ok, 1 failed, 0 timeout, 0 reverted, 0 abandoned; slowest no data; slowest phase -
  beadweaver.launchBead~ [bd-write] n=1 (1 proxy): perceived 905/905 actual 905/905 responsive -/- completed 862/862; 1 ok, 0 failed, 0 timeout, 0 reverted, 0 abandoned; slowest issuesList; slowest phase bd update 803ms
outcomes: 1 ok, 1 failed, 0 timeout, 0 reverted, 0 abandoned
slowest view (most often): issuesList (1 of 2)
failures by reason: command-failed 1
local form perceived p95 (ms) (latency samples): gap -- no local-form samples recorded yet (threshold <= 100)
local form actual p95 (ms) (latency samples): gap -- no local-form samples recorded yet (threshold <= 100)
responsive after shown p95 (ms) (latency samples): gap -- no sample has both a shown and a responsive mark (threshold <= 300)
bd write perceived p95 (ms) (latency samples): ok 905.3518000000004 (threshold <= 1000)
bd write actual p95 (ms) (latency samples): ok 905.3518000000004 (threshold <= 1000)
```

</details>

## 2. The same call in the trace

With the trace file on (`beadweaver.trace.path`), the run also wrote [trace.json](trace.json): Chrome Trace Event JSON. Open it
at <https://ui.perfetto.dev> (drag the file in): the `bd update` bar is 803 ms wide.
The file is an unterminated JSON array on purpose (a crashed host still leaves a loadable file); Perfetto accepts that.

## 3. The event loop

`npm run metrics -- --event-loop` on the scratch home ([report/event-loop.txt](report/event-loop.txt)) reports whether the host
itself stalled, as opposed to waiting on a call:

```
event-loop delay (last 24 h): 1 window(s), 82 observations, median p50 15.1 ms, worst p99 19.9 ms (2026-11-16T01:31:51.591Z), max 22.0 ms
```

## 4. A failure says why in one word

Answering an ask whose `bd update` bd refuses (exit 1) produced a failed sample with `reasonCode`
([failure-sample.json](failure-sample.json)):

```json
{
  "action": "beadweaver.answerAsk",
  "outcome": "failed",
  "reason": "bd exited with code 1",
  "reasonCode": "command-failed"
}
```

The latency report counts such failures by reason (`failures by reason: command-failed 1`).

## Real samples

Read from `~/.beadweaver/metrics/latency/` (541 sample(s) in all) on 2026-11-16, with the same `scripts/metrics/latency.js` the report uses.
A sample carries a phase breakdown only if it was recorded by a build with bw-thum in it.

- **Sling**: 38 sample(s) with phases, p95 actual shown 271416 ms; the call most often longest: `refresh` (13 of 38), median 10049 ms.
- **Merge...**: 68 sample(s) with phases, p95 actual shown 23930 ms; the call most often longest: `refresh` (32 of 68), median 1126 ms.
