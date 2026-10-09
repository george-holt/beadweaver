Captured `bd` output for the child-of-a-blocked-epic readiness pin (bw-mmvr;
src/test/suite/dispatch/model/readiness.test.ts, docs/design/dispatch-views.md §4.3).
bd 1.3.1 (c1c4b642a), the complex bw-demo seed (scripts/seed-bw-demo-complex.js), read-only:

- `list.json`  = `bd list --all --json` (what the dispatch snapshot reads)
- `ready.json` = `bd ready --json --exclude-type=epic,decision` (what the launcher reads)

Shape that matters: epic demo-doc (open) has a `blocks` edge on open epic demo-eng, and its
children (demo-doc1 ...) have only a parent-child edge. bd ready omits those children. `created_by` was
scrubbed to "fixture". To recapture, reseed bw-demo and rerun the two commands.
