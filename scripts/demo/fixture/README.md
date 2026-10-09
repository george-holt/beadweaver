# bw-demo

A trivial, disposable demo app used only as a manual test workspace for
[Beadweaver](https://github.com/george-holt/beadweaver): a cockpit for
dispatching [Beads](https://github.com/steveyegge/beads) work. It exists so
manual testing and demos don't depend on an unrelated external project.

There is nothing to build or ship here. `greet.py` is the entire app:

```bash
python greet.py World
# Hello, World!
```

## Beads

This repo has its own `bd` (Dolt) database, seeded with sample beads spanning
open, in_progress, blocked and closed states, an epic with children, and a
pair of beads with overlapping file footprints (`greet.py`) — enough to
exercise Beadweaver's views (queue, inbox, graph) against real bead state.

See beadweaver's [docs/testing.md](../beadweaver/docs/testing.md) for how to
open this workspace with the extension loaded against it.
