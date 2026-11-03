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

Not yet traced: `reconciler.ts`, `graph.ts`, `timeline.ts` and the webview paint (bw-tqzp, the next bead).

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

## Why

- **Wall clock, not CPU.** The question is where a refresh waits, and waiting on a child process is
  invisible to a CPU profile.
- **No `vscode` import in the tracer.** The sink is injected, so the tracer is unit-testable and the
  same code can run in the integration tier.
- **A trace path that cannot be written leaves tracing off** rather than breaking activation.
