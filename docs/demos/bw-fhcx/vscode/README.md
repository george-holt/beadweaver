# bw-fhcx: the commit message, on the real Ready to merge page

Captured by `npm run demo:commit-message`: the real `DecisionPanel` in a downloaded VS Code (Dark Modern), opened on an invented bead
("Add a --units option to wx forecast", `docs/demos/bw-fhcx/sample.js`). The bead is passed to the panel in memory; nothing is written to any bead store, repo or `~/.claude`.
Each shot is the window's own pixels, taken after the page's DOM was read back and asserted.

## 1. Stealth off

The summary is editable text, the "Put the summary and criteria in the commit message" box is ticked, and the notice says the bead ids go in with it. The criteria below are read-only.

![Stealth off](screenshots/01-stealth-off.png)

## 2. Stealth on

The same page in a Stealth repo: the box already shows the summary as it will be written, with "(bw-wxfc)" gone, and the notice says every bead id and any mention of Beadweaver is removed. The criteria cards still show the bead's own evidence; the removal happens when the commit is written.

![Stealth on](screenshots/02-stealth-on.png)

## 3. The user edits the summary and unticks the box

The summary was retyped in the box and the commit box unticked. Merge is about to be pressed.

![The user edits the summary and unticks the box](screenshots/03-edited-and-unticked.png)

## 4. What the real Merge button saved

Pressing Merge on the real panel saved `summary = "Edited by the user at Ready to merge."`, then `commit_body = none`, then queued the merge. With `commit_body = none` the merge queue writes the subject line alone.

![What the real Merge button saved](screenshots/03-edited-and-unticked.png)
