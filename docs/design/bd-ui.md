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
| Issues tree view in the sidebar *(built)* | `bw-1vx.3` | 1vx.2 |
| Issues list in an editor tab *(built)* | `bw-1vx.8` | 1vx.3 |
| List: status dot, age, search, Active/status filter, agent badge *(built)* | `bw-1vx.9` | 1vx.8 |
| List: user-defined groups | `bw-1vx.10` | 1vx.9 |
| Ready-work view (`bd ready`) | `bw-1vx.4` | 1vx.2 |
| Issue detail panel | `bw-1vx.5` | 1vx.2 |
| Create / update / close issues *(built)* | `bw-1vx.6` | 1vx.2 |
| Demo of the user-visible result (epic rule) *(built: [docs/demos/beads-ui](../demos/beads-ui/walkthrough.md), `npm run demo:beads-ui`)* | `bw-1vx.7` | 1vx.3–1vx.6 |
| Set Parent…, Add Dependency…, Remove Dependency… on an issue *(built)* | `bw-yzwf.6` | 1vx.6 |
| Delete a bead (Delete Bead...): refused outright, no confirm offered, on a live Claude session or a recorded worktree; otherwise a confirm naming dependents/children and that it cannot be undone, then `IssueBackend.delete` (never `--cascade`) *(built)* | `bw-yzwf.7` | 1vx.6 |
| Edit Description…/Edit Acceptance Criteria…/Edit Design…/Edit Notes…: each opens the field as its own editor-tab document (a `beadweaver-bead:` `FileSystemProvider`); Ctrl+S saves through `IssueActions.updateText`, refusing a stale save (offers Compare/Overwrite) and asking the same live-session confirm every other write does *(built)* | `bw-yzwf.3` | 1vx.6 |
| Rename Bead…, Set Bead Type…, Set Assignee… *(built)* | `bw-yzwf.2` | 1vx.6 |
| Create Issue: optional Parent and Labels steps; New Child Bead… on epics pre-fills and skips the Parent step; the new bead's Description opens as an editor tab right after create; a workspace whose `.claude/kit/config.json` sets `idFormat: "bw"` gets a conformant id the same way any other extension-created bead does (bw-dvjz) *(built)* | `bw-yzwf.8` | 1vx.6, yzwf.3 |
| Read and reach: the bead panel also shows design, created/updated, comments and both dependency directions; every surface reaches every field action *(built)* | `bw-yzwf.9` | yzwf.2–yzwf.7 |

The bead store is authoritative for status and scope; this table is a map,
not a status report. Check `bd show <id>` before relying on it.

Why every webview rolls its own zoom (bw-xdgy): VS Code's `editor.mouseWheelZoom` setting does not
apply inside webviews, and `window.zoomLevel` scales the whole editor, not one panel — so
[src/views/zoom.ts](../../src/views/zoom.ts) holds one shared `installZoom` (Ctrl+wheel in 10%
steps, Ctrl+0 resets, CSS `zoom` on the page root, clamped 50-200%), injected into the bead panel,
Issues, Inbox and Drafts pages and imported by the Preact Dispatch page.

Set Parent…, Add Dependency…, Remove Dependency… (bw-yzwf.6): three Issues-tree/palette commands
over `IssueBackend.setParent`/`addDependency`/`removeDependency` — see
[architecture.md](architecture.md) for the bd quirks they work around (`--parent=`, the
show-vs-list dependency shape, bd's verbatim cycle refusal). The Issues-tree picker offers "No
parent" to clear, epics first among the rest; Add Dependency… picks a type (`bd dep add`'s list,
minus `parent-child`, which goes through Set Parent… instead) then the target bead; Remove
Dependency… picks from the issue's current non-parent dependencies. A bead being made its own
parent or dependency is refused in `IssueActions`, before bd ever sees it.

Edit Description…/Edit Acceptance Criteria…/Edit Design…/Edit Notes… (bw-yzwf.3, from the Issues
tree or the palette): `src/views/beadFieldDocs.ts`'s `BeadFieldDocs`, a `FileSystemProvider` under
`beadweaver-bead:`, one document per (bead, field) so opening the same field twice reuses the same
editor tab. `readFile` records the stored value it returned as that document's save baseline;
`writeFile` (Ctrl+S) compares a fresh read against that baseline, and if the stored value changed
since the document was opened — another session, another agent — the save is refused and offered
Compare (a diff of stored vs. edited) or Overwrite. The write itself runs through
`IssueActions.updateText`, so a bead a live Claude session still owns asks the same confirm every
other write does. See
[decisions.md](../decisions.md#description-acceptance-criteria-design-and-notes-open-as-editor-tab-documents-2026-10-12-bw-yzwf3)
for why this is an editor tab and not a form in the bead panel.

Rename Bead…, Set Bead Type…, Set Assignee… (bw-yzwf.2, from the Issues tree or the palette):
Rename goes through `IssueActions.updateText`'s existing `title` field (`IssueActions.rename`),
refusing a blank or whitespace-only title before bd ever sees it. Set Bead Type… quick-picks from
the same type list Create Issue offers, over `IssueBackend.setIssueType` (`bd update --type`). Set
Assignee… offers Unassign, "you" (`git config user.name`, when readable), every assignee already in
use across the store, or a typed name, over `IssueBackend.setAssignee` (`bd update --assignee=`,
cleared with an empty value) — unlike the free-text fields, the value travels on bd's command line
(no stdin/file route for `--assignee`), so, as with labels and metadata keys, it is restricted to
characters safe there rather than accepted verbatim (confirmed: embedding an assignee value with a
space or shell metacharacter in that argument is unsafe through the Windows shell runner, so it is
refused rather than risked). All three go through the same live-session confirm every other write does.

Create Issue, extended (bw-yzwf.8): `collectCreateIssueInput` gained two optional steps after
Description — Parent (the Set Parent… picker's own "No parent" + epics-first ordering) and Labels
(`canPickMany` over every label in the store, plus a free-text entry) — either cancellable on its
own, same as every earlier step. New Child Bead… (epic rows of the Issues tree only, gated by the
`.epic` suffix `issuesTree.ts` adds to an epic's `contextValue`) pre-fills the clicked epic as the
parent and skips the Parent step entirely, rather than offering a redundant picker. Parent, labels
and acceptance criteria all travel in the same `--graph` plan file `bd create` already used for
title/description (`bdBackend.ts`'s `create`): `parent_id` (an *existing* issue id — the plan's own
`parent`/`parent_key` fields name a *plan-local* node instead, so they would not do here),
`labels`, and `acceptance_criteria`, per the field-name table `bd create --help`'s long form prints
under "Graph plan schema". After a successful create (Create Issue or New Child Bead…), the new
bead's Description field opens as its own editor tab (`BeadFieldDocs`, bw-yzwf.3) so the body is
written there rather than in a one-line input box.

Read and reach (bw-yzwf.9): the bead panel (`beadPanelHtml.ts`) now also shows Design (alongside
Description/Acceptance criteria/Notes, every one of the four rendered even when empty), created/
updated timestamps, Comments (`IssueBackend.comments`, fetched by `beadPanel.ts` alongside `show`)
and, beyond the existing Dependencies ("blocked by"), the up direction from `IssueBackend.dependents`
split into Children (`parent-child` edges) and Dependents (everything else — what this bead itself
blocks). The page still posts nothing (bw-wmkt): each of the four long-text sections carries
`data-vscode-context` with `webviewSection: 'beadField'` and its `field` (`beadContext.ts`'s
`fieldContextAttr`), so right-clicking Description offers only Edit Description…, never another
field's command — package.json's `webview/context` gates each `Edit <field>…` entry on
`field == '<name>'`. **Edit Bead…** (`beadweaver.editBead`, `beadMenuActions.ts`'s `hubItemsFor`/
`runEditBeadHub`) is a quick-pick hub of every field action — rename, type, priority, status,
assignee, labels, the four text fields, parent, dependencies, Add Comment… (new:
`IssueActions.addComment` over the existing `IssueBackend.addComment`) and Close Issue… (Reopen
Issue… instead, new: `IssueActions.reopen`/`IssueBackend.reopen` over `bd reopen`, on a closed
bead) or Delete Bead… — reachable everywhere a bead appears: the Issues tree, Needs You, Sessions,
Queue/Epics trees and the Issues list (`view/item/context`, the same `when` Copy Bead ID uses),
every Beadweaver webview's right-click menu (`BEAD_MENU`'s new `5_edit` group) and an `editor/title`
button on the bead panel's own tab (`activeWebviewPanelId == 'beadweaver.bead'`).
