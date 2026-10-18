# Bug attribution review (bw-fukq)

A random sample of attribution rows from docs/metrics/backfill/bug-attribution.jsonl (148 rows total), 5 from each confidence level, for a human to judge before `check-attribution.js --apply` writes any `caused_by` metadata to the live store. See scripts/metrics/backfill/attribution.js for the method: a bead id the bug's own text names, excluding any bead the text explicitly denies ("not caused by bw-x"), preferring one with causal language ("regression", "broke", "introduced in/by", "caused by", "root cause", "landed in") nearby, preferring a single candidate over picking among several. No reference at all is reported as a gap (confidence "none"), not guessed.

| bug | bug title | caused_by | cause title | confidence | found after landing | reason |
|---|---|---|---|---|---|---|
| bw-btfj | Decision screen is unreachable: no command, menu or Needs You row opens it; Merge... still shows the bead panel | bw-jmqz.5 | The decision screen at Merge and at Stuck: customer value, media, checks, bill, criteria; Merge, Reject with reason, Accept and defer; recovery verbs on a failed bead | high | true | single candidate, causal language nearby |
| bw-wnss | Webview right-click menus test a context key VS Code never sets (webview, not webviewId) | bw-jxcp | Context menus on beads in Beadweaver webview panels | high | true | single candidate, causal language nearby |
| bw-ugmk | test-bd-merge.js scenario 8 (bw-fxl regression) failed once in a full kit/test/run-all.js pass | bw-fxl | bd-merge.js fails on first run when it auto-commits .beads/interactions.jsonl after rebasing | high | true | single candidate, causal language nearby |
| bw-ggse | verifyFinishedSession chain test fails after bw-krsy: retry doesn't stamp a fresh handoff_at, so the resumed-session fixture reads as stale | bw-krsy | A re-slung bead is verified against the previous attempt's handoff | high | true | single candidate, causal language nearby |
| bw-jvwf | A 'Merged, unverified' dispatched bead has no supported way to close | bw-vsnu | Manual /bead claims render as an unexplained 'Yours' card with verbs that refuse | medium | false | single candidate, no causal language |
| bw-quyd | mergeGit.test.ts afterEach fails on Windows: rmSync EPERM on temp repo | bw-mewp | Graph view: state colours and footprint conflicts | medium | true | single candidate, no causal language |
| bw-vdcy | bd-merge.js rebases onto local main, not origin/main: silent divergence when other sessions push meanwhile | bw-tvqe.3 | Decision-log guard: required fields and Kind, read-only archive, size warning | medium | true | single candidate, no causal language |
| bw-arcu | scripts/demo/window-settings.test.js fails on Linux (backslash path expectation) | bw-qhru.7 | Local Linux test lane in Docker, sized, then scheduled if slow | medium | false | single candidate, no causal language |
| bw-hkcn | Dispatched sessions do not see project commands that are installed but not committed (bw-demo: /bw-dispatch unknown) | bw-qjxw.1 | Permission broker: dispatched sessions in manual mode with a bundled MCP prompt server over a per-session named pipe | medium | false | single candidate, no causal language |
| bw-xwcv | esbuild.js's copyCodicons() silently breaks npm run compile in every bead worktree | bw-tvqe.6 | Compress beadweaver's 131 decision entries under the new criteria | low | true | multiple candidates [bw-tvqe.9, bw-tvqe.6], no causal language; chose the first that had already landed |
| bw-jdag | Go to bead picker hides the bead id of queued beads behind a truncated label | bw-dath | Merge queue squashes onto stale local main (never fetches origin): every land after main falls behind is rejected | low | false | multiple candidates [bw-dath, bw-hete, bw-hs8.7], none landed before this bug and none with causal language; chose the first mentioned |
| bw-ezvg | Retry cleanup never fires when git already deregistered the worktree but its folder is left behind | bw-dwhr | Merge…: review the handoff in the bead panel, not a generated markdown document | low | true | multiple candidates [bw-dwhr, bw-cuzr, bw-mjxz, bw-zfkb.6, bw-hjrn.3, bw-vczt.10, bw-vafr], no causal language; chose the first that had already landed |
| bw-x97 | bd-repo-guard denies Write to a new file whose parent directory doesn't exist yet | bw-rcxh | Agent kit: move the author's bead workflow from ~/.claude into a per-repo install | low | false | multiple candidates [bw-rcxh, bw-rcxh.1], none landed before this bug and none with causal language; chose the first mentioned |
| bw-tsjs | A dispatch-running bead with no live terminal and a finished handoff (outcome done) has no route to verify and Merge | bw-gjbv | Run the terminal-persistence spike on Windows and record the result | low | false | multiple candidates [bw-gjbv, bw-rdcs.15], none landed before this bug and none with causal language; chose the first mentioned |
| bw-anju | [bug] BdBackend.list silently truncates at bd's default limit of 50 | - | - | none | - | no bead referenced in the bug text |
| bw-eekz | Dispatch webview errors are silent: report them to the extension, detect a duplicated page, and fail tests on either | - | - | none | - | no bead referenced in the bug text |
| bw-uxwc | Dispatch launch fails in PowerShell: --setting-sources project,local unquoted splits into two args | - | - | none | - | no bead referenced in the bug text |
| bw-auda.1 | demo:dispatch-layout cannot fail: failed checks are only logged | - | - | none | - | no bead referenced in the bug text |
| bw-dwhu | merge-gate matches the merge wrapper's name as a substring, so the kit's merge test file cannot be run | - | - | none | - | no bead referenced in the bug text |

## Judging a row

- **Agree**: the cause title plausibly explains the bug title (read both descriptions in `bd show <id>` if the titles alone are not enough).
- **Wrong cause**: the bug is real but this is not the right bead -- note what the right one would be, if known.
- **Should be a gap**: confidence is too generous for what the text actually supports; this should have come out `none`.
- **Gap is wrong**: a `none` row where the text (or notes/history) in fact makes the cause clear.

Once judged, `node scripts/metrics/backfill/check-attribution.js --apply` writes every row's (non-null) `caused_by` to that bug's `caused_by` metadata and reads each write back.

