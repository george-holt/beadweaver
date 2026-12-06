# Close-out review

*(not built; epic bw-msxj)* Before something closes, the user sees, per acceptance criterion
(AC), the evidence for it, laid out so it can be judged at a glance. For an epic that is the
close-out review in the epic's description (`bd show bw-msxj`): a panel over a deterministic
evidence bundle (bw-msxj.1), case-for and case-against reasoners (bw-msxj.7), and a close only on
an explicit user yes (bw-msxj.11). This page holds the bead-sized counterpart below; the epic
review's own sections land with its beads.

## The epic panel (tracer, built: bw-msxj.2)

**Close-out Review…** (`beadweaver.closeoutReview`) is offered on every epic row of both surfaces,
any time, gated on bead type like Start Epic (`beadEpic` / `;epic=1;`, `BEAD_MENU` in
`src/views/beadContext.ts`). It opens `src/views/closeoutPanel.ts` (one tab per epic, re-gathered
when re-shown), which renders the bundle with the pure `src/views/closeoutHtml.ts`: one card per
criterion with a closed-count status and its children as a table (status, close reason, merged
commit, verification sentences, ac_evidence, demo media paths), deferred follow-ups under the
criterion they came from, then unmapped children, open follow-ups and `(not built)` markers. The
extension gathers the bundle from one raw `bd list --all --json`, because the backend's `Issue`
carries no close reason. The page's only script is the evidence-path wiring below (nonce-tagged)
and nothing loads; inline media, the reasoners' case for and against and the close verb come with
bw-msxj.8, .7 and .11. Demo: `npm run demo:closeout` (its output is no longer tracked; the old run is in `.beads/bw-media/bw-msxj.2/` on the machine that made it).

## Evidence path actions (built: bw-fwnf)

Both review screens, the epic panel above and the bead decision screen (Merge / Stuck, below),
give a path that is itself the evidence two buttons: **Reveal in File Explorer** (VS Code's
`revealFileInOS`, which opens the containing folder with the file or folder selected) and **Copy
full path** (the absolute path, via `vscode.env.clipboard`). That covers criterion and demo media
(including media that could not be shown), the epic panel's child demo paths and the `(not
built)` spec pages.

**A path in the agent's own text is a quiet link, with no buttons (bw-xjhp.5, reverses part of
bw-fwnf).** In summary, handoff, `ac_evidence` evidence and points, review notes and after-merge
notes, `linkPaths` (`src/views/decisionHtml.ts`, shared with `closeoutHtml.ts`) turns a path that
exists into a plain link. A file link opens the file; a folder (which has nothing to open)
becomes a `.folder-link` that posts `revealPath`, so it reveals in File Explorer. Why: a handoff
naming a dozen paths was mostly buttons. Summary and Handoff render as one paragraph per line in
the page's reading font, a short leading label ending in a colon (`Result:`, `What was built:`)
set apart as a label; text stays escaped.

- **Where a path resolves (bw-axzc.2).** Bead data holds repo-relative paths. **Merged evidence is
  read from the `main` ref, never from the main checkout's working tree**, which may have any branch
  out: `src/dispatch/mainFiles.ts` (`gitMainFiles`: `git cat-file` / `show` / `ls-tree` against
  `main`) serves the close-out bundle's merged children's demo media and `(not built)` spec pages
  (`gatherEvidence`'s `mainFiles` option) and the decision screen's evidence for a bead with
  `merged_commit` (`evidenceSource`, `decisionPanel.ts`). An unmerged bead keeps its own worktree.
  The epic panel tries main first, then the checkout (`repoRoot`, for what is not committed yet).
  Reveal / Copy full path / open on a file that exists only on main act on a **temp copy** of main's
  version (`MainFiles.materialize`, under the OS temp folder, removed when the extension
  deactivates; a decision-screen webview lists it in `localResourceRoots`), never a path that does
  not exist; the copy is a snapshot, so an edit to it does not reach main.
- **The page is trusted with nothing.** It posts `revealPath` / `copyPath` with the path it shows;
  the panel re-resolves that path against the root of its last render
  (`src/views/evidencePaths.ts`: `resolveEvidencePath`, `handleEvidencePathMessage`, shared by both
  panels together with `openFile`). Absolute paths, `..` escapes and the root itself are refused.
- **A missing file says so.** Media that could not be shown still carries its buttons, and a path
  deleted since the render is re-checked on the click, so the user gets a warning such as
  `Not revealed: docs/demos/bw-x/gone.png is not a file or folder inside <root>; it may have been
  moved or deleted.` A copy confirms with `Copied <absolute path>`.
- **Not covered:** the bead panel (`beadPanelHtml.ts`) shows handoff evidence as plain text with
  no evidence root of its own. It is the bead editor, not a review screen.

## Gatherers (bw-msxj.6)

*(built, not yet wired to a verb or the panel)* For each criterion the script bundle leaves with
no evidence — none of its children has a verification sentence, a `met` `ac_evidence` entry or
demo media, or it has no child at all — one Sonnet agent (`claude-sonnet-5-5`) looks for what
the scripts cannot see and its findings are merged into that criterion as
`gathered: {source, status, items[{text, ref?}], error?}`
(`src/closeout/gatherAgents.ts`). `source` names the agent (`agent:gatherer:<model>`), so a
reader can always tell script evidence from agent evidence. A runner failure, a thrown spawn or
a reply that is not the asked-for JSON marks the criterion `gather failed` with no items: it
never reads as evidence, the bundle stays valid (`validateGatheredBundle`), and the other gaps
still run. Nothing the scripts found is changed.

The runner (`src/closeout/agentRunner.ts`) is one `claude -p --output-format json` call per
request on the user's installed `claude` (`resolveClaudeExecutable`), argv array, no shell,
read-only tools only, and `--setting-sources project,local --settings <file>` as a dispatched
session is isolated (`src/dispatch/isolation.ts`). Callers depend on the `AgentRunner`
interface only, so the tests stub it and the reasoners (bw-msxj.7) reuse it.

## Reasoners (bw-msxj.7)

*(built, not yet wired to a verb or the panel)* Two Opus agents (`claude-opus-5-5`) read the same
bundle: `caseFor` argues for closing, `caseAgainst` against, each citing `path:line`, commit or bead
id per point (`src/closeout/reason.ts`). Independence is the signature: both take only
`(bundle, runner, options)`, so neither can be handed the other's output; they run concurrently.
`synthesize` alone takes both cases and answers per criterion `{n, verdict: met | not met | unclear,
reasoning, evidence[]}`. The reply is held to the bundle afterwards: `met` with no cited item, or for
a criterion with no evidence in the bundle (no script evidence, nothing gathered), becomes
`unclear` and says why; a missing or unrecognised row is `unclear`; a failed agent never reads as a
verdict (a failed synthesizer is `unclear` for every criterion, `synthError` records why).

## Report store (bw-msxj.4)

*(built, not yet wired to the panel or a verb)* A close-out report is persisted, not held in the
panel, so a fresh session can resume it (`src/closeout/reportStore.ts`):

- **Files.** `docs/closeouts/<epic-id>/<stamp>.md` is the report; its images are
  `docs/closeouts/<epic-id>/<stamp>/<image>` (png, gif, jpg, svg, webp; a plain file name), which
  the markdown references as `<stamp>/<image>`. `<stamp>` is the UTC save time,
  `YYYY-MM-DDTHHMMSSZ` (`2026-10-31T061648Z`): no colons, so it is a valid Windows file name.
- **Pointer.** The epic's metadata key `closeout_report` holds the repo-relative path of the newest
  `.md`. `saveReport` writes the files first and the key second, then reads the report back through
  the key and throws if it differs, so the key never names a missing file. `readReport` refuses a
  value that is not `docs/closeouts/<epic-id>/<stamp>.md`, so a hand-edited key cannot read outside
  that folder.
- **Re-run.** Every save is a new stamp; the earlier report and its images stay, and the key moves.
  Two saves in the same second take the next free second rather than overwrite.
- **Seam.** The key is read and written through `ReportMeta` (`get` / `set`), which the extension
  backs with the backend's `setMetadata`; the store itself spawns nothing and imports no `vscode`.

Why this shape, and the alternatives rejected: the decision entry in
[docs/decisions.md](../decisions.md) ("A close-out report is a dated file in the repo").

## Merge-flow variant

**Question (bw-msxj.13):** should closing a *bead* get the same "show the evidence directly in the
view" treatment, inside the Merge flow it already goes through, the decision screen
(`src/views/decisionPanel.ts`, `src/views/decisionHtml.ts`, bw-jmqz)?

**Recommendation: build, as presentation only.** Make the decision screen's per-criterion
evidence readable and visual: per criterion a status, a bulleted list of points, the command
that backs it with its exit code, and the pictures, diagrams, tables or charts that make the case
inline next to it. **No automated analysis for beads** — no reasoner, no verdict, no agent call at
Merge. That part of the epic review stays epic-only. Follow-up: **bw-msxj.14**.

The user's steer (2026-10-25, at rework of this bead): "focus more on getting more evidence into
the display and showing it in a way that is easy to read … a bulleted list … pictures, diagrams,
tables, charts, etc. when they help make the case. For the beads I care much less about automated
analysis."

**Media that is no longer kept (bw-vbsy.2).** Demo media is kept only on the machine that made it and
pruned by age (bw-vbsy.1), so an old bead names files that are gone. Every screen that shows media
(decision form, close-out review, bead panel) renders such a reference as its path plus the words
"media no longer kept" (`src/views/mediaGone.ts`): no `<img>`, no error, nothing logged per file, and
the rest of the evidence unchanged. Before this the decision form said "not shown: missing, or outside
the branch" with path actions, the close-out review showed the path as a code span with open actions,
and the bead panel showed the pointer text only; none threw. Where no existence check is wired the
screen claims nothing is gone.

### What the screen shows today

- **Acceptance criteria** is one table row per criterion: number, criterion text, `met`/`not met`,
  and the session's `evidence` as a single escaped paragraph with file paths turned into links
  (`decisionHtml.ts:250-262`, `linkPaths` at `decisionHtml.ts:47`). A long evidence string — test
  names, counts, commands, citations run together — reads as a wall of text in a narrow cell.
- **The backing command is dropped.** The handoff carries `check {command, exit}` on every met
  criterion that names a command (contract 4, `scripts/dispatch/handoff.js:25-26`), but the view
  model's `AcEvidence` has no `check` field (`src/views/beadPanelModel.ts:6-12,58-61`), so the
  screen never shows it.
- **Pictures sit apart from the claim they support.** Demo media under `docs/demos/<id>/` render
  in one Demo section at the top (`decisionHtml.ts:122-134`, `decisionPanel.ts:139-152`), not
  under the criterion they evidence; a `[review]` criterion's `review` pointer is a link, not the
  image.
- **Numbers verify already has are text.** Verify's rerun records each command's exit, duration
  and passing/failing counts (`CheckResult.runs`, `src/dispatch/verify.ts:532-561`); the Checks
  section prints them as a one-line summary (`decisionHtml.ts:143-162`).
- Verify's `acceptance` check confirms only that every criterion has a `met` entry
  (`verify.ts:482-508`); judging the evidence is the user's job at this screen. That is why its
  legibility is the thing to fix.

### What to build (bw-msxj.14)

1. **One card per criterion, not a table row.** Header: `#n`, the criterion text, a status word
   (met / not met / for your review). Body: the evidence as a bulleted list.
2. **Bullets from structure, not guesswork.** Add an optional `points: string[]` to an
   `ac_evidence` entry (handoff contract, `docs/design/conventions.md`; `handoff.js` accepts and
   reads it back). When present it renders as the list; when absent, the existing `evidence`
   string renders as it does now, so old handoffs still show. Splitting prose heuristically was
   considered and rejected: it mis-splits citations and command lines.
3. **The backing command as a line of its own:** `` `npm test` exit 0 `` from `check`, and for a
   command verify also reran, the rerun's own result beside it (exit, passing/failing counts) — a
   display join on the command string, not an analysis.
4. **Media inline, under the criterion.** An optional `media: string[]` of branch-relative paths
   (`.png`, `.gif`, `.mp4`, `.svg`) per entry, resolved with the existing
   `resolveEvidenceFile` guard (`decisionPanel.ts:65-79`) and served as webview URIs the way demo
   media already are. `[review]` pointers that name a media file render the file, not just a link.
   Demo media not claimed by any criterion stay in the Demo section.
5. **Tables and charts when the data is tabular.** Verify's runs render as a small table (command,
   exit, passing, failing, duration). Anything richer — a chart or diagram an agent wants to show —
   arrives as an image file in `media`, rendered like any other; the screen gets no charting
   library and no Mermaid runtime in this step.
6. The rev 4 design system governs the look (`docs/design/source/dispatch-views-rev4/`); the same
   card rendering serves the Failed/Stuck state, which shares this screen.

### Cost per merge

| part | cost |
|---|---|
| rendering cards, bullets, check line, verify-runs table | no agent calls; data already on the bead (`ac_evidence`, `verify`) |
| inline media | one `fs.statSync` per listed path (the existing guard); no new reads of the store |
| producing `points` / `media` | written by the session that already writes `ac_evidence`; a few more tokens in its handoff, no extra call |
| automated analysis (case for/against, verdict) | **none for beads — not built, by the user's steer above** |

### What it reuses

- the decision screen and its pure renderer (`decisionPanel.ts`, `decisionHtml.ts`), including the
  file-link and evidence-root logic (`evidenceRoot`, `resolveEvidenceFile`, bw-tqme);
- the demo-media lookup and webview-URI serving (`demoMediaOf`, `decisionPanel.ts:139-152`);
- the handoff contract and its validator (`handoff.js`, `beadPanelModel.ts` `readHandoff`);
- verify's recorded runs (`CheckResult.runs`), already on the bead as `verify` metadata.

The epic close-out panel (bw-msxj.2) can later render its per-AC evidence with the same card, so
the two screens read alike; nothing here waits on it.

### Not chosen

- **A per-bead reasoner or verdict at Merge.** It would cost at least one agent call on every
  merge, trivial ones included, and the user said that for beads they care much less about
  automated analysis.
- **Closing the parent epic from this screen.** Merge… only queues the merge
  (`decisionPanel.ts:207-211`); the queue closes the bead later and can still park it as Stuck
  (`src/dispatch/mergeQueue.ts:377-527,594-606`), and the epic close stays a typed user yes in its
  own review (bw-msxj.11).
