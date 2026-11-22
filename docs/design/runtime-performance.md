# Runtime performance trace

*(built, bw-dkuz)* The cockpit can feel slow and a CPU profile cannot say why: time spent waiting on
`bd` shows there as idle. [src/metrics/trace.ts](../../src/metrics/trace.ts) is an opt-in wall-clock
tracer that writes Chrome Trace Event JSON. It is separate from [delivery-metrics.md](delivery-metrics.md),
which measures delivery, not the extension's own runtime.

## What is traced

| Category | Where | Span |
|---|---|---|
| `trigger` | `beadsWatch.ts` `deliver` | instant: a `.beads/*` file event, with the file |
| `refresh` | `DispatchStore.refresh(trigger)` | async span; `trigger` names what started it (`issues changed`, `sessions changed`, `claude sessions changed`, `session activity changed`, `direct call`) |
| `bd` | `execBd` in `bdBackend.ts`, the one seam every `bd` call goes through | async span `bd <verb>` with `args`, `cwd`, `shell` |
| `git` | `run` in `mergeGit.ts` | async span `git <verb>` with `args`, `cwd` |
| `verify` | `exec` in `verifyWorkspace.ts` | async span with `args`, `cwd` |
| `state` | `DispatchStore` | complete events `deriveDispatch` and `derivePlanning` |
| `view` | `PaintChannel.setHtml` ([src/metrics/paintTrace.ts](../../src/metrics/paintTrace.ts)), used by every panel that sets `webview.html` (bead, ask form, close-out, decision, dispatch, issues list, planner, planning, setup, dispatch strip) | complete event `build <panel>`: the HTML generation |
| `paint` | `PaintChannel.setHtml` / `post` | async span `paint <panel>` from send to painted (below), with `panel`, `kind` (`html`/`post`), `messageType`, `paintId` |

*(built, bw-tqzp)* Not yet traced: `reconciler.ts`, `graph.ts` and `timeline.ts`.

### Paint spans

With tracing on, the host stamps each posted message with a `bwPaintId` (`<panel>#<n>`, unique per
process) and injects a small script into each page it sets. The script waits two animation frames after
a message carrying an id (or after the page's `load`) and answers `{type: 'bwPaintAck', id}`; the host
closes the span with that id and no other, so the duration is a round trip on the **host's** clock (the
webview's clock is never read). An ack that never comes (the page was replaced before it loaded, or the panel
closed) ends the span with `unfinished: true` and a `why`, rather than dropping it. With tracing off the
host stamps and injects nothing, and the page script only acks a message that carries an id, so the webview
sends no acks. The ack is also posted to the page's own handler, which ignores unknown message types.

### OpenTelemetry core *(built, bw-rsyh)*

`trace.ts` keeps `traceAsync`, `traceSync`, `traceInstant`, `beginAsync` and `configureTrace` with their
signatures, and is now a thin wrapper over OpenTelemetry spans configured in
[src/metrics/tracing.ts](../../src/metrics/tracing.ts). An AsyncLocalStorage context manager carries the
active span across `await`, so a span started inside another is its child (same `traceId`, the outer
`spanId` as parent) and two independent calls are separate roots with distinct `traceId`s. The Chrome Trace
file is written by a span processor, in the format above. Tests may also record finished spans in memory
(`startTracing({ memory: true })`, `memorySpans()`). With tracing off no provider or context manager is
registered, so every span is the API's no-op and the helpers call straight through. OpenTelemetry imports
stay inside `src/metrics/` ([decision](../decisions.md#opentelemetry-is-the-tracing-api-exporters-stay-local-otel-imports-stay-inside-srcmetrics-2026-11-08-bw-drwg)).
The trace file's events carry no trace ids yet; later beads of epic bw-drwg attach them to latency samples.

Async spans (`ph: b/e`) each carry a unique `id`, so two `bd` calls running at once render as two
overlapping bars, not as nesting. Synchronous spans are complete events on one thread.

## Capture and open a trace

1. Name an output file: set `beadweaver.trace.path` (machine scope) or the `BEADWEAVER_TRACE`
   environment variable, which wins. Both are read at activation, so reload the window after
   changing the setting. Empty means off: no file is written and the helpers read no clock and do no I/O.
2. Use the cockpit (or trigger a refresh by touching a bead). The file is a JSON array left
   unterminated while tracing, so a crashed host still leaves a loadable file.
3. Open it at <https://ui.perfetto.dev> (Open trace file; it loads locally, nothing is uploaded),
   or `chrome://tracing`, or speedscope.

To capture one from a scratch workspace without VS Code:
`BW_TRACE_KEEP=<file> BW_TEST_GREP='Trace: a real refresh' npm run test:integration`
([src/test/contracts/trace.real.test.ts](../../src/test/contracts/trace.real.test.ts)) refreshes a store over a
real throwaway `bd` workspace and keeps the trace. Never point a capture at `bw-demo` or a live store.

To trace on real-sized data, F5 **Run Extension on bw-snapshot with tracing** ([.vscode/launch.json](../../.vscode/launch.json),
bw-txfs) opens the dev host on the one-time store copy `bw-snapshot` ([testing.md](../testing.md), bw-yjxt) with
`BEADWEAVER_TRACE` set to `~\source\bw-snapshot-trace.json` and other extensions disabled. The file is
overwritten at every activation, so copy it elsewhere to keep a run. Do not dispatch from that window.

## First answer: what the Windows `shell:true` costs per `bd` call

`execBd` runs `bd` with `shell: true` on Windows because `bd` there is an npm `.cmd` shim
(`bd.cmd` runs `cmd.exe`, which starts `node bd.js`, which starts `bd.exe`). Measured on Windows 11,
`bd version`, 15 runs after a warm-up, median wall time per call (min–max):

| How it is started | Median | Min–max |
|---|---|---|
| `shell:true` + `bd` (what the extension does) | **163.5 ms** | 154.9–538.3 |
| `node bd.js`, `shell:false` (skips `cmd.exe`) | 148.4 ms | 139.4–494.9 |
| `bd.exe`, `shell:false` (skips `cmd.exe` and the node shim) | **108.4 ms** | 105.7–119.7 |

So the shell and shim add about **55 ms per call** (about a third of `bd version`): about 15 ms for
`cmd.exe` and about 40 ms for the node shim. As a control, `node -v` costs 42.5 ms with `shell:true`
and 29.8 ms without, so `cmd.exe` alone is about 13 ms. With `shell:false`, plain `bd` fails at once
(1.8 ms, ENOENT): the shim cannot be run without a shell, only `bd.exe` can.

Limits of this number: it is an isolated microbenchmark of a trivial command, not a refresh trace.
It says what a call costs before `bd` does any work; a refresh of N calls pays about N × 55 ms of it,
and calls that overlap pay it in parallel. Whether to call `bd.exe` directly is a separate decision.

## One annotated trace: where a refresh's time goes

Captured on Windows 11 from `Trace: a real refresh over real bd` (a throwaway `git init` + `bd init`
workspace with one bead, not `bw-demo`), then the issues page built from the same read. Times are
`ts` / `dur` in the trace, in ms from when tracing was configured:

```
   0.1  b  refresh            trigger "test: file watch"          ─┐
   0.7  b  bd list            (shell:true, Windows)                │ subprocess: 1748.9 ms
1749.6  e  bd list                                                 ─┘
1750.5  X  deriveDispatch     dur 3.06 ms                          ─┐ state: 4.3 ms
1753.9  X  derivePlanning     dur 1.20 ms                          ─┘
1755.7  e  refresh                                         refresh total 1755.5 ms
2642.9  X  build issuesList   dur 0.57 ms                          view build: 0.6 ms
2643.9  b  paint issuesList → 2644.3 e  (unfinished: no webview in this tier)
```

(The second `bd list`, 1755–2642 ms, is the test's own re-read for the page, not part of the refresh.)

From it: of the 1755.5 ms refresh, **99.6 % (1748.9 ms) is waiting on the `bd` subprocess**, **0.25 %
(4.3 ms) is state derivation** and the view build is **0.6 ms** (one bead; it grows with the page, not
with `bd`). So on this machine a slow cockpit is a slow `bd`, not slow state code or HTML; the first
`bd list` here also pays a cold embedded-store start, so a warm refresh will be shorter, but the order
of the split holds. **The send-to-painted figure is not in this trace**: the integration tier has no
webview, so its paint span ends `unfinished`. Read a real one by tracing a window (`beadweaver.trace.path`),
refreshing the cockpit (a real Dispatch webview acking is covered by `dispatchPaint.test.ts`) and opening the file in Perfetto: each panel's `paint <panel>` bar sits after its
`refresh` and `build <panel>`.

## Admission: starts, verify runs and reruns share one budget *(built, bw-szyr.2)*

`src/dispatch/admission.ts` answers "may one more piece of heavy work start now". Three kinds of work draw from
it: a **session start** (the wait queue, `waitQueue.ts`), a **verify run** and a **merge rerun** (the merge
queue's re-verify, `mergeQueue.ts` `reverify`). It admits from measured headroom and from what is already in
flight, with no fixed rhythm ([decision](../decisions.md#accuracy-over-precision-the-cockpit-may-lag-but-never-lies-and-never-blocks-2026-11-22-bw-szyr)).

| Threshold | Value | Read from |
|---|---|---|
| Event-loop lag | p99 over **200 ms** denies | `EventLoopRecorder.recentLagMs()`, a short window of the host's own event-loop delay (the same monitor that writes `metrics/event-loop/`) |
| `bd` latency | median of the last **5** calls over **2 000 ms** denies; fewer than 5 recorded gives no verdict | `metrics/bdLatency.ts`, fed by `execBd` for every spawn |
| Recheck | every **2 s** while something waits | the wait queue's timer; a merge re-verify polls the same interval |
| Reading cache | **1 s** | one reading serves every asker in a tick |
| Merge wait cap | **10 min** | a re-verify that waited this long goes ahead, so a host that never recovers cannot stall every merge |

In flight: a start is denied while a verify or rerun runs or another start is in progress; a verify or rerun is denied
while a start is in progress. The wait queue starts **at most one bead per pass** and only when admitted; the next
start comes from the recheck, which asks again. A denied pass writes nothing to the store: the queued row reads
`headroom` from `Admission.isWaiting()` on the snapshot (`waitReason.ts`) and says "headroom (the cockpit is busy)".
No reading (the test host, no samples yet) admits.

## Why

- **Wall clock, not CPU.** The question is where a refresh waits, and waiting on a child process is
  invisible to a CPU profile.
- **No `vscode` import in the tracer.** The sink is injected, so the tracer is unit-testable and the
  same code can run in the integration tier.
- **A trace path that cannot be written leaves tracing off** rather than breaking activation.
