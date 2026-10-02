# Decisions — product and architecture

Dated entries about what Beadweaver is for and how it is shaped. Newest at the
bottom. Index: [index.md](index.md). Standing summary:
[../decisions.md](../decisions.md).

## Audience, jobs and MVP (2026-10-01, bw-c5g)

Decided by the user in a Q&A on 2026-10-01, recorded here because it existed
only in conversation and Beads memories until now.

- **Audience: Beads users broadly.** Options offered were "just me", "Beads
  users broadly" and "my team / company". Chosen: broadly. Consequence: the
  extension should behave well for strangers — onboarding when `bd` is
  missing or no `.beads/` workspace exists, clear errors, docs.
- **Jobs: all four are in scope long-term.** (1) a human-friendly UI for
  `bd` — browse, filter, create, edit, close; (2) supervising AI agents —
  who has claimed what, progress, stale claims, steering; (3) planning
  views — dependencies, epics, ready work, board/graph; (4) code ↔ issue
  linking — branches, worktrees, commits, files.
- **MVP: job (1).** Chosen over leading with agent supervision (more
  differentiated) because (1) is the foundation every other job builds on.
  This is the `bw-1vx` epic.
- **Distribution target: VS Code Marketplace and Open VSX** (so Cursor,
  Windsurf and VSCodium users get it), MIT license — but publishing is on
  hold; see [process.md](process.md#repo-stays-private-nothing-is-published-without-an-explicit-ask-2026-10-01-bw-c5g).

Revisit if: the MVP ships and real users ask for a different job first.

## Gas Town and Gas City shape the backend interface now (2026-10-01, bw-c5g)

Options offered: "nice-to-have later", "shapes architecture now", "eventual
main goal". The user chose **shapes architecture now**.

Consequence: views never call `bd` directly. They talk to a backend/provider
interface, and the `bd` CLI adapter (`bw-1vx.2`) is its first
implementation. Gas Town and Gas City backends are *not* built now
(`bw-n4c`, `bw-hs8`, P3). Before the interface is designed,
the research spike `bw-7hi` should establish what Gas Town and Gas
City actually expose, so the interface rests on facts rather than guesses.

This is **intent**, not yet an invariant: nothing enforces it until the
interface exists in code. When it does, record here what enforces it.

## bd adapter: .beads/ check first, shell on Windows (2026-10-02, bw-1vx.2)

Two facts found against the real `bd` 1.2.2 shaped the adapter. Outside a
workspace `bd list --json` exits 0 with `[]`, so no-workspace is detected by
the `.beads/` directory before spawning. And on Windows `bd` resolves to an npm
`bd.cmd` shim: `execFile('bd')` fails with ENOENT, so the runner uses a shell
there and issue ids are validated against `[A-Za-z0-9._-]` to keep that safe.

Update to the entry above: the backend interface now exists in code
(`IssueBackend`, [src/backend/types.ts](../../src/backend/types.ts)). Nothing
yet *enforces* that views avoid `bd` -- no views exist; the rule is still
convention until the first view lands. The interface is deliberately limited to
`list`/`show`/`ready`, per the "designed from evidence" rule; `bw-7hi` has not
run.

## Issues tree view: refresh by watching `.beads/**`, ignoring our own reads (2026-10-02, bw-1vx.3)

The Issues tree ([src/views/issuesTree.ts](../../src/views/issuesTree.ts)) groups
`IssueBackend.list()` by status and refreshes on a manual command and on file
changes under `.beads/`. Answers the "how do views learn about outside changes"
open question in [architecture.md](../design/architecture.md) for this view.

Facts found against real `bd` 1.2.2 on Windows (a throwaway `bd init` workspace):

- **No single `.beads` file signals every write.** `bd create` and `bd update`
  touch `.beads/last-touched`; one `bd close` touched only `interactions.jsonl`
  and a second touched neither; `bd dep add` and `bd label add` touched neither.
  So the watcher covers `.beads/**`, minus `.beads/worktrees/` (bead workspaces).
- **Read commands touch `.beads/embeddeddolt/**`.** `bd list`/`bd ready` rewrite
  dolt `noms` files, so a naive watcher refreshes forever. The provider ignores
  file events while a read is in flight and for 1.5 s after it ends, and debounces
  real events by 300 ms.
- **Accepted cost:** an external write landing inside that 1.5 s window is missed
  until the next event or a manual refresh. Chosen over polling or diffing
  payloads; revisit if it bites.
- First workspace folder only; multi-root is still an open question.
