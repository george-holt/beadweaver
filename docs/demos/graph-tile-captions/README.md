# Graph tile captions (bw-pvzf)

Rendered with `BeadGraph` (`webview/dispatch/graph.tsx`) fed a fixture built from
`syntheticIssues()`/`deriveDispatch`/`buildGraphView` (`src/test/suite/dispatch/model/fixture.ts`,
`src/views/dispatchGraphModel.ts`), standalone in a browser harness (not VS Code) so the before and
after states could be captured side by side. Styling uses a representative dark-theme fallback for
the `--vscode-*` variables the stylesheet reads; exact VS Code theme colours may differ slightly.

- `before-e1.jpg` / `after-e1.jpg` — epic `bw-e1` (Alpha): ready, draft, gated (label and no
  criteria), failed+stale, needs-input, session-lost, awaiting-merge, outside (not dispatched),
  in-session, yours+stale.
- `before-e2-outside.jpg` / `after-e2-outside.jpg` — epic `bw-e2` (Beta): a blocked tile with a
  badge, and a cross-epic blocker tile (`bw-r2`, dashed border) pulled in from Alpha.

Before: every tile carries a bold uppercase caption row (state ± rank), crowding out the title,
which clips mid-line on several tiles (`bw-fail`, `bw-gate`, `bw-r2` outside tile). After: ready,
waiting, in-session and outside (not-dispatched) tiles show title + id only — the tier and border
already convey state. The remaining states that need a human (needs-input, session-lost, failed,
awaiting-merge, yours, gated, draft, deferred, stale) get a small corner chip instead of a row, and
the title has room to wrap onto whole lines.
