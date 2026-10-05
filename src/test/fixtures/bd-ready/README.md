Captured `bd` output for the readiness pin test (src/test/suite/dispatch/model/readiness.test.ts,
docs/design/dispatch-views.md §4.3). bd 1.2.2, a throwaway store with prefix `fx`:

- `list.json`  = `bd list --json` (what the dispatch snapshot reads; closed beads are absent)
- `ready.json` = `bd ready --json --exclude-type=epic,decision` (what the launcher reads)

Store: aaaa free; bbbb open blocker of cccc; cccc blocks kkkk; dddd closed (blocked eeee);
ffff deferred (blocks qqqq); gggg in_progress; hhhh no criteria; jjjj `draft`; pppp `related`
edge to aaaa only; mmmm an epic. `owner` was scrubbed to fixture@example.com. To recapture, rebuild
the store with those shapes and rerun the two commands; the test's expected set is derived, so a
recapture that changes bd's behaviour fails the test rather than being absorbed.
