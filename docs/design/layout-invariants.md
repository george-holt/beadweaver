# Standing layout invariants

The rules a layout change must keep. Each row names the test that holds the rule; the test
`layoutInvariants.test.ts` (bw-veex) fails when a row's test is gone, renamed or no longer in the
file, so a layout change cannot delete one silently. A bead that changes a layout re-runs these
and cites them in its handoff.

**Why this page exists.** In bw-tzap.4 a conflict-resolution rebase deleted main's test "every box
at one x, each below the last" as superseded by the new band rule. Nobody asked it to, the test
encoded exactly the rule (bw-zmze: epic boxes sit one per row) that then broke, and the user found
it on screen. A deleted layout test is a deleted rule.

**Changing a rule on purpose.** Edit the row and the test in the same commit, say so in the
handoff's `tests_touched` (verify's test-integrity check flags any removed test without an entry),
and ask the user first when a rebase is what removed it.

Table format (read by the test): `| id | rule | bead | `test file` | `exact test title` |`.

| id | rule | bead | file | test |
|---|---|---|---|---|
| L1 | Graph view: epic boxes share one x, each below the last, each its own content width | bw-zmze | `src/test/suite/views/dependencyLayout.test.ts` | `layoutEpicParts (Graph view): every box at one x, each below the last, each its own width` |
| L2 | Graph view: epics joined by a line still stack, one per row | bw-zmze | `src/test/suite/views/dependencyLayout.test.ts` | `layoutEpicParts (Graph view): epics joined by a line still stack, one per row` |
| L3 | Dependencies view: every epic box is on a row of its own, inside a band too | bw-zmze, bw-tzap.4 | `src/test/suite/views/dependencyLayout.test.ts` | `dependency groups stack: every epic box is on a row of its own, inside a band too` |
| L4 | Dependencies view: dependency groups stack, none shares a band | bw-tzap.4 | `src/test/suite/views/dependencyLayout.test.ts` | `dependency groups stack: no two dependency groups share a band, on three groups and ten ungrouped beads` |
| L5 | Every dependency runs left to right, blocker before dependent (Dependencies view) | bw-uczr | `src/test/suite/views/dependencyLayout.test.ts` | `layoutBeads: every dependency still runs left to right, blocker before dependent` |
| L6 | Every dependency runs left to right, in a band too | bw-tzap.4 | `src/test/suite/views/dependencyLayout.test.ts` | `dependency groups stack: every dependency runs left to right, on this fixture and the complex one` |
| L7 | Unlinked beads sit below the linked ones in an epic box, never beside them | bw-bctf | `src/test/suite/views/dependencyLayout.test.ts` | `layoutEpicParts: every unlinked bead is below every linked bead, the first at the box left content edge` |
| L8 | An epic with no open beads takes no box and no height | bw-qekw | `src/test/suite/views/dependencyLayout.test.ts` | `layoutEpicParts: childless epics get no box, and the canvas is exactly as tall as without them` |
| L9 | Beads are laid out at the Graph view card size | bw-uczr | `src/test/suite/views/dependencyLayout.test.ts` | `layoutBeads: lays every bead out at the Graph view card size (CARD_W x CARD_H)` |
| L10 | Graph view: beads with no dependency sit as many across as fit the pane at 1x, however wide the box's dependency rows | bw-uktu | `src/test/suite/views/graphViewLayout.test.ts` | `a long dependency chain in the same box no longer makes the grid wider than the pane` |
