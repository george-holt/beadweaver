# Extension-host blocked time per launch, `bd serve` off versus on (bw-bjfw)

Follows [bd-serve-batch-findings.md](bd-serve-batch-findings.md) (bw-bjsp), whose re-measure step this is. Run 2026-11-11,
`bd version 1.3.1`, Windows 11, the built `dist/` of branch `bead/bw-bjfw`.

## Method

`perf/run.js` (landed here from bw-augu's scratch harness, with `--serve on|off`) builds a server-mode scratch workspace,
imports a `bd export` of beadweaver's own store (252 ready beads; the live store is only read), opens it in a downloaded
VS Code with a throwaway profile and a scratch `BEADWEAVER_HOME`, and `perf/scenario.js` launches a bead through the
real UI path (sidebar search, card, right-click, Start Bead…) while Chromium traces the whole window, including the
extension host's CPU profile. The session a launch starts is `perf/linger.js` (no Claude quota). `perf/hostbusy.js` reads
each iteration's trace between the marks "clicked Start Bead" and "card shows in session" and reports extension-host
CPU that was not idle ("busy"); `perf/compare-serve.js` tabulates both runs and counts the `bd` subprocess spans in
`host-trace.json`.

```
node perf/run.js --runs 5 --via sidebar --serve off --out <dir-off>
node perf/run.js --runs 5 --via sidebar --serve on  --out <dir-on>
node perf/compare-serve.js <dir-off> <dir-on>
```

## Result: 5 launches per setting

| bd serve | runs measured | busy ms per launch | mean | median | mean window ms |
|---|---|---|---:|---:|---:|
| off (per-call CLI) | 5 of 5 | 5390, 5016, 8250, 11838, 16089 | 9317 | 8250 | 12707 |
| on | 5 of 5 | 7469, 2725, 6243, 7564, 5783 | 5957 | 6243 | 8930 |

`bd` subprocess spans over the whole run (5 launches plus startup), from `host-trace.json`:

| command | off | on |
|---|---:|---:|
| bd comments | 188 | 80 |
| bd list | 40 | 1 |
| bd update | 15 | 0 |
| bd ready | 5 | 0 |
| bd show | 5 | 0 |
| bd config / count / dolt | 2 / 6 / 6 | 2 / 6 / 6 |

## Reading

- Serve took every routed call off the CLI: `list`, `ready`, `show` and `update` spawns went from 65 to 1 (the 1
  is startup before serve was up), so the setting was in effect.
- Mean host busy time per launch fell from 9.3 s to 6.0 s (median 8.3 s to 6.2 s), and the launch window from 12.7 s
  to 8.9 s. **With 5 runs each and the off range (5.0–16.1 s) overlapping the on range (2.7–7.6 s) this is a direction,
  not a proven size**: busy time here includes everything the host does in the window (derivation, refreshes, webview
  messages), not only spawns, and runs are noisy.
- Not removed: `bd comments` reads (168 left per 5 launches of 188), which serve has no route for. They are now the largest
  remaining spawn source; a follow-up is to cache or batch comment reads, or ask bd for a comment-read route.
- Limits: one machine, a copy of the store (same size and shape, no Dolt history), a stand-in session, a sequential
  off-then-on order (no interleaving), five runs per setting.
