# Generic bd UI (lower priority)

[Spec index](index.md) · Epic: `bw-1vx` · Rationale:
[decisions/product.md](../decisions/archive/product.md#beadweaver-v2-technical-design-is-the-governing-spec-2026-10-03-bw-wurv)

*(partly built — rows marked)*

Working with Beads issues from VS Code without the CLI: job 1 of the pre-v2 framing, and the
pre-v2 MVP. Since v2 it is **lower priority**: the first release is [Lite v0](lite-v0.md). The
skeleton, adapter and Issues views below are the base Lite v0 builds on; the rest is backlog.

| feature | bead | depends on |
|---|---|---|
| Extension skeleton: TypeScript, build, tests, F5 debugging, CI *(built)* | `bw-1vx.1` | — |
| `bd` CLI adapter behind the backend interface ([architecture](architecture.md)) *(built)* | `bw-1vx.2` | 1vx.1 (and `bw-7hi` findings for the interface) |
| Issues tree view in the sidebar *(superseded by bw-nzzt.3: merged into the Epics tree, renamed All Issues, under a "No epic" node; the standalone Issues view is removed)* | `bw-1vx.3` | 1vx.2 |
| Issues list in an editor tab *(built)* | `bw-1vx.8` | 1vx.3 |
| List: status dot, age, search, Active/status filter, agent badge *(built)* | `bw-1vx.9` | 1vx.8 |
| List: user-defined groups | `bw-1vx.10` | 1vx.9 |
| Ready-work view (`bd ready`) | `bw-1vx.4` | 1vx.2 |
| Issue detail panel | `bw-1vx.5` | 1vx.2 |
| Create / update / close issues *(built)* | `bw-1vx.6` | 1vx.2 |
| Demo of the user-visible result (epic rule) *(built: [docs/demos/beads-ui](../demos/beads-ui/walkthrough.md), `npm run demo:beads-ui`)* | `bw-1vx.7` | 1vx.3–1vx.6 |
| Set Parent…, Add Dependency…, Remove Dependency… on an issue *(built)* | `bw-yzwf.6` | 1vx.6 |
| Delete a bead (Delete Bead...): refused outright, no confirm offered, on a live Claude session or a recorded worktree; otherwise a confirm naming dependents/children and that it cannot be undone, then `IssueBackend.delete` (never `--cascade`) *(built)* | `bw-yzwf.7` | 1vx.6 |
| Edit Description…/Edit Acceptance Criteria…/Edit Design…/Edit Notes…: each opened the field as its own editor-tab document *(superseded by bw-yzwf.11: one field each in the bead panel's form)* | `bw-yzwf.3` | 1vx.6 |
| Rename Bead…, Set Bead Type…, Set Assignee… *(superseded by bw-yzwf.11: one field each in the bead panel's form)* | `bw-yzwf.2` | 1vx.6 |
| Create Issue: optional Parent and Labels steps; New Child Bead… on epics pre-fills and skips the Parent step *(superseded by bw-yzwf.11: the bead panel's create form collects every field at once)* | `bw-yzwf.8` | 1vx.6, yzwf.3 |
| Read and reach: the bead panel also shows design, created/updated, comments and both dependency directions; every surface reaches every field action *(superseded by bw-yzwf.11: the Edit Bead… hub is gone, since the panel is now the form)* | `bw-yzwf.9` | yzwf.2–yzwf.7 |
| One form for every editable field at once (title, type, priority, status, assignee, description, acceptance criteria, design, notes, labels, parent, dependencies), in the bead panel itself, replacing the QuickPick/InputBox chains bw-yzwf.1–.9 built *(built)* | `bw-yzwf.11` | yzwf.1–yzwf.9 |
| Add a comment from the bead panel *(built)*; edit and delete a comment *(not built: bd has no such command)* | `bw-yzwf.12` | yzwf.11 |

The bead store is authoritative for status and scope; this table is a map,
not a status report. Check `bd show <id>` before relying on it.

Why every webview rolls its own zoom (bw-xdgy): VS Code's `editor.mouseWheelZoom` setting does not
apply inside webviews, and `window.zoomLevel` scales the whole editor, not one panel — so
[src/views/zoom.ts](../../src/views/zoom.ts) holds one shared `installZoom` (Ctrl+wheel in 10%
steps, Ctrl+0 resets, CSS `zoom` on the page root, clamped 50-200%), injected into the bead panel,
Issues and Inbox pages and imported by the Preact Dispatch page.

One form for every editable field (bw-yzwf.11, superseding bw-yzwf.2/.3/.6/.8/.9's own commands and
the Edit Bead… QuickPick hub they were reached through): **Edit Bead…**, Create Issue, New Child
Bead… and Delete Bead… (`beadweaver.editBead`/`createIssue`/`newChildBead`/`deleteIssue`,
`issueCommands.ts`) all open the same bead panel (`beadPanel.ts`/`beadPanelHtml.ts`), now a single
form (`beadForm.ts`) showing title, type, priority, status, assignee, description, acceptance
criteria, design, notes, labels, parent and dependencies at once — no field needs its own command
or picker. Delete Bead… opens the panel rather than deleting directly; the form's own Delete…
button carries the dependents/children warning and confirm in place of a modal. New Child Bead…
pre-fills and disables the Parent field. Saving posts one `save` message; the host
(`BeadPanel.handleSave`) never trusts it beyond "change these fields to these values" — it re-reads
the bead, builds a write plan (`beadFormModel.ts`'s `planBeadSave`) that only writes a field the
user actually touched, and only if the stored value still matches what the form was opened against
(otherwise that one field is reported back as a conflict, independently of every other field in the
same save), then applies each write through the same `IssueActions` methods every other surface
already used (so the live-session confirm and stale-value guard are the same guarantee as before,
now surfaced as an in-form banner via a confirm round-trip instead of a native modal or
Compare/Overwrite). Labels and dependencies are diffed against a fresh read directly, since those
writes are already idempotent diffs. A change event (the bead store's watcher, a poller) re-reads
the bead but never replaces a form holding unsaved edits: the host defers on its own `editing` flag,
and since that flag arrives a postMessage round-trip after the edit, a re-render over a shown form
first posts `canRender` and the page answers from its own synchronous dirty flag — set by any field
input and by adding or removing a dependency row — refusing with the "changed elsewhere" banner, or
agreeing and going `inert` until the new page lands so no edit can start in between (bw-eepf). Most
change events are not about this bead (pollers notify unconditionally), so a re-read that would draw
exactly the page already shown is dropped: no reload, no `canRender`, no banner (bw-zuwr). A real
redraw keeps textarea heights the user dragged: the page saves them in the webview's own state
(`vscode.setState`, beside the zoom level) and restores them on load for the same bead. It also
keeps scroll, open `<details>` and focus (with its caret) through `pageState.ts`'s script, in
*place-only* mode: typed values are not restored, because the form's fields are the store's data and
an old value would undo a real change (bw-mysd.5). The All Issues table applies the same
skip-identical rule as the bead panel (compared minus the nonce and, for All Issues, the clock: the
page redraws its own ages every 30s) and the full page-state script, so an identical read never
reloads them and a real change keeps scroll and the search box's focus and caret; All Issues' status
filter checkboxes carry `data-own-state` because the page restores them itself. Each
long-text field starts at its own height for its typical content (description 14em, acceptance
criteria 11em, design 8em, notes 6em) and, until the user drags it, grows or shrinks to fit its
text up to 60% of the panel, then scrolls; inputs and selects are at least 28px and labels at body
size (bw-yzwf.13). That growth writes the same inline height a drag does, so the page remembers
each height it set and saves only one that differs: a drag. A box inside a folded row is sized when
the row is opened. Save, Discard, Reload and Create replace the page directly. See
[decisions.md](../decisions.md#the-bead-panel-is-a-single-editable-form-and-posts-messages-2026-10-17-bw-yzwf11)
for the trust-boundary reversal this required, and the bead's own worth.

**The bead page's layout (bw-sjkr)** *(built)*, after the mockup in
[drafts/bead-page/mockup.html](../drafts/bead-page/mockup.html). Every editable field is still an input
at once; the page is in five parts.

1. **Bead card**: id with Copy, state badge, title, created/started/updated, type, priority, status,
   assignee, value, flywheel, size, Epic, labels as chips with suggestions, then Save, which is
   disabled until a field differs from what the page was drawn with, the names of the changed fields,
   Discard, Reload and Delete…. On a wide editor the card is a left column that stays in view; on a
   narrow one a bar with Save is fixed to the bottom while there are unsaved changes.
2. **Result**, only when the bead has a handoff, read-only. *Ready to merge* and *Stuck* show one
   summary line (criteria met, latest check, files changed), the agent's summary and a button that
   opens the Merge or decision screen; Merge, Reject and Accept and defer are only there. Between
   the summary and the end of the card they list the `[review]` criteria under "Awaiting the user’s
   review" and the after-merge steps under "After merge, the user will need to", so neither needs a
   screen or a row opened. *Merged*
   shows who and when, the commit, approved `[review]` criteria, deferred criteria with their
   follow-up beads, an override of failed checks with its reason, rating and note (each only when
   recorded), then folded rows for criteria, handoff, checks, files changed and run details.
   *Sent back* (a `review_rejection` newer than the handoff) shows the reason, who and when, and Show
   Session. Any other handed-back bead shows the summary, the same two lists and the first three rows.
3. **What is asked**: Description and Acceptance criteria open; Design and Notes one folded row each.
4. **Relations**: Depends on (kind in plain words, id, title, state) and Points here (children and
   dependents). The epic is the Epic field only, not also a dependency row.
5. **Record**: Comments, Activity (timeline and runs), Cost, Gates and Other metadata, one folded row
   each with a summary. Activity, Cost and Other metadata are absent when there is nothing to show.

**Finding a bead to link (bw-vpta)** *(built)*. The Epic field and the add-dependency row take part of
a title or of an id and list the matching beads with id, title and state, open ones first, eight at
most; the Epic field lists epics only. The keys are the arrows, Enter and Escape. Choosing one puts its
id in the field, and Save checks that id like any typed one, so a full id that is not listed still
works. Why the page asks the host for the beads when a field is focused instead of being drawn with
them: a page holding every bead's title would be redrawn, or flagged as changed elsewhere, whenever any
bead changed.

Times are shown in the user's local time zone in short form
([shortTime.ts](../../src/views/shortTime.ts)).

Why the Result rows are drawn by the Merge screen's own row renderers (`resultRowsOf`,
[decisionHtml.ts](../../src/views/decisionHtml.ts)): two renderers for the same evidence drifted, and
the bead page's flat handoff tables were the stale one. Why two pages and not one tabbed page: the
Merge screen is where the user decides, and a second place with those buttons would need the same
guards. The handoff that was sent back is not kept, so the page shows only the reason.

Labels in the cockpit (bw-mxvu) *(built)*. The store mixes the labels a person chose with labels the
dispatcher or kit owns, and changing the latter by hand changes dispatch behaviour. One rule in code,
`isSystemLabel` ([src/dispatch/conventions.ts](../../src/dispatch/conventions.ts)), separates them: a
**system label** is any `dispatch-*`, any `pool:*`, `hold` or `human-only`; every other label
is a **user label**. Every label surface shows and edits user labels only; system labels already on a
bead are never shown as labels (the dispatch state keeps its own badge in the panel header, and the
state words of bw-hfze elsewhere) and are never touched by a label edit. Why a rule and not a
confirm: the old editor let a person add or remove `dispatch-*` after a confirm, which is
exactly the hand-edit that desynchronises the dispatcher; the cockpit has verbs for those states
(Hold, Sling), so the label editor no longer offers them and `IssueActions.setLabels`
refuses to add one.
- **Display.** The bead panel's card shows the bead's user labels as chips; the Issues list has a
  Labels column of chips (sortable like the other columns). The sidebar tree is unchanged.
- **Filter and search.** The Issues list toolbar has a *Filter by label…* pick (each user label with
  its bead count); chosen labels show as removable chips beside a *Clear labels* button, and a bead
  must carry every chosen label (`rowVisible`, [issuesListModel.ts](../../src/views/issuesListModel.ts)).
  Clicking a chip in a row adds it to the filter. The free-text search also matches label names. The
  filter is kept in the webview's saved state with the sort and the other filters.
- **Edit.** The form's Labels field holds the bead's user labels (comma-separated) and offers every
  other existing user label as a button that adds it; typing a new name creates it. Save goes through
  the same planned write as every field, then `IssueActions.setLabels`, then `addLabel`/`removeLabel`,
  which `BdBackend` reads back and refuses to report as written unless bd's answer confirms it.
- **Browse.** *Beadweaver: Browse Labels* (`beadweaver.browseLabels`) is a quick pick of every user
  label with its bead count ([labelsModel.ts](../../src/views/labelsModel.ts)); the pick opens the
  Issues list filtered to that label (a list already open is told by a `setLabels` message).
- **Not built:** label colours, hierarchies, renaming a label across beads, and labels on the sidebar
  tree rows.

Comments are added from the panel and never edited or deleted (bw-yzwf.12). The Comments section
ends in an Add comment box; its button posts `addComment` with the draft, and the host
(`BeadPanel.handleAddComment`) re-reads the bead and writes through `IssueActions.addComment`, so a
blank draft is refused and a live Claude session asks the same in-form confirm as any other write.
The text travels to `bd comments add <id> -f -` on stdin, never through a shell. A comment is
append-only, so there is no stale value to conflict with. The draft has its own dirty flag in the
page, and either it or the fields' flag refuses a background re-render. When the fields hold unsaved
edits the host keeps the page after the comment lands: the draft is cleared and the comment shows on
the next Reload or Save. **Why no edit or delete:** bd 1.3.1's `bd comments` has only `add` (and
`bd batch` has no comment operation either). The only other route is raw `bd sql` against the
comments table, which skips bd's own checks and audit trail, and those comments also hold the
dispatcher's `bw-event` journal ([conventions](conventions.md)). So the panel says comments are
append-only rather than offering edit or delete. Revisit this if bd adds an edit or delete command
for comments.
