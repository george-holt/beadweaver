# MVP: the human-friendly bd UI

[Spec index](index.md) · Epic: `bw-1vx`

*(not built)*

The first release delivers job 1 from [product.md](product.md): working with
Beads issues from VS Code without the CLI.

| feature | bead | depends on |
|---|---|---|
| Extension skeleton: TypeScript, build, tests, F5 debugging, CI | `bw-1vx.1` | — |
| `bd` CLI adapter behind the backend interface ([architecture](architecture.md)) | `bw-1vx.2` | 1vx.1 (and `bw-7hi` findings for the interface) |
| Issues tree view in the sidebar *(built)* | `bw-1vx.3` | 1vx.2 |
| Issues list in an editor tab *(built)* | `bw-1vx.8` | 1vx.3 |
| List: status dot, age, search, Active/status filter, agent badge *(built)* | `bw-1vx.9` | 1vx.8 |
| List: user-defined groups | `bw-1vx.10` | 1vx.9 |
| Ready-work view (`bd ready`) | `bw-1vx.4` | 1vx.2 |
| Issue detail panel | `bw-1vx.5` | 1vx.2 |
| Create / update / close issues | `bw-1vx.6` | 1vx.2 |
| Demo of the user-visible result (epic rule) | `bw-1vx.7` | 1vx.3–1vx.6 |

The bead store is authoritative for status and scope; this table is a map,
not a status report. Check `bd show <id>` before relying on it.
