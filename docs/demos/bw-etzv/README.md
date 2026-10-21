# bw-etzv: Show Bead… offers epics

![Show Bead… listing an epic beside the work beads](08-show-bead-epic.png)

Produced by `npm run demo:beads-ui`, step 8 (`src/test/demo/beadsUi.demo.ts`), against a fresh `bw-demo` with one
epic (`demo-greet`, parent of `demo-shout`) added by the step. The Dispatch sidebar's search button opens Show Bead…;
the epic is the last row, marked by the word **Epic** in its description ("Epic · P1 · 1 open, 0 done") and,
as a second cue only, the layers icon the Epics tree uses. Picking it focuses the graph on the epic and reveals it in
the Epics tree, as Focus Epic does.

Steps 1, 2 and 5-7 of that demo fail independently of this bead (`package.json` no longer defines the
`beadweaver.issues` or `beadweaver.queue` view, so their `.focus` commands are not found; step 6-7 then lack the issue
step 5 should have created), so this screenshot is kept here rather than regenerating
`docs/demos/beads-ui/`.
