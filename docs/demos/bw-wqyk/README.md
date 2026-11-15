# Demo: the ui-review server can review the whole Gates page (bw-wqyk, epic bw-dete)

## The problem

Claude Desktop reviewed the Gates page through the ui-review server and hit eight gaps: captures stopped at the fold so the Merge, Landed and Closed stages could not be seen; `act` could not operate the scope drop-down or a key; snapshots did not say where focus was; the capture after a click showed the screen from before it; a missing build or a stale one surfaced as a bare error or nothing; and a window reload hung the server.

## What this run shows

This README was written by `npm run demo:ui-review-gates`, which starts the real `scripts/ui-review/mcp-server.js` and drives it as Claude Desktop would. Nobody made a screenshot: every image below is what a tool call returned. `transcript.jsonl` holds every request and response. Each step names the bead of the epic it demonstrates and the check the script made.

## 1. Claude asks which screens it can see, and which checkout answers

Demonstrates: bw-eyyu (party names), bw-bknu (the checkout the server says it serves)

Call: `list_screens()`

What a reviewer reads from it:

```text
serving the checkout Z:\beadweaver\.beads\worktrees\bw-wqyk, which is a bead worktree under .beads/worktrees, not the main checkout: what is reviewed is that bead branch's build. Run `npm run ui-review:install` from the main checkout to serve it instead.
```

Checked by the script:

- list_screens says which checkout the server serves

## 2. Claude reads every fixture story and the tool descriptions

Demonstrates: bw-eyyu

Call: `list_fixtures()`

What a reviewer reads from it:

```text
fixtures: defaults, three-layers, merge-locked, area-rule, invalid-settings, long-names
```

Checked by the script:

- no tool description (tools/list) uses the word "human"
- no fixture story (list_fixtures) uses the word "human"

The script read every tool description (`tools/list`) and every fixture story (`list_fixtures`) and found neither uses "human"; the parties are "the user" and "the agent". The transcript holds the full text.

## 3. Claude shows the long-names fixture as the whole page, down to the Closed stage

Demonstrates: bw-ygby (below the fold), bw-vddq (which build the window runs)

Call: `show(screen: "gates", fixture: "long-names", theme: "dark", full_page: true)`

![Claude shows the long-names fixture as the whole page, down to the Closed stage: 03-long-names-full-page-1.png](captures/03-long-names-full-page-1.png)

![Claude shows the long-names fixture as the whole page, down to the Closed stage: 03-long-names-full-page-2.png](captures/03-long-names-full-page-2.png)

![Claude shows the long-names fixture as the whole page, down to the Closed stage: 03-long-names-full-page-3.png](captures/03-long-names-full-page-3.png)

![Claude shows the long-names fixture as the whole page, down to the Closed stage: 03-long-names-full-page-4.png](captures/03-long-names-full-page-4.png)

![Claude shows the long-names fixture as the whole page, down to the Closed stage: 03-long-names-full-page-5.png](captures/03-long-names-full-page-5.png)

![Claude shows the long-names fixture as the whole page, down to the Closed stage: 03-long-names-full-page-window.png](captures/03-long-names-full-page-window.png)

What a reviewer reads from it:

```text
shown
full page: 5 tiles covering 0-3993px of 3993px, in order from the top: 0px, 800px, 1600px, 2400px, 3193px
screen: gates (beadweaver.showGates); fixture: long-names; theme: dark
story: Layout stress. Eight areas with very long names and a Merge gate with one rule per area plus several checks. Names must wrap or truncate inside the page without horizontal scrolling or overlapping the layer chips, and the scope picker must stay usable with this many areas.
spec: docs/design/gates.md

full page: 5 tiles covering 0-3993px of 3993px, in order from the top: 0px, 800px, 1600px, 2400px, 3193px
serving the checkout Z:\beadweaver\.beads\worktrees\bw-wqyk, which is a bead worktree under .beads/worktrees, not the main checkout: what is reviewed is that bead branch's build. Run `npm run ui-review:install` from the main checkout to serve it instead.
build: dist/ and out/ compiled 2026-11-15T23:10:14.280Z, checkout commit 1ea9740c, from Z:\beadweaver\.beads\worktrees\bw-wqyk

stage headings in the snapshot:
heading "Plan"
heading "Launch"
heading "Session"
heading "Verify"
heading "Ready to merge"
heading "Merge"
heading "Landed"
heading "Closed"
```

Checked by the script:

- show with full_page returned ordered tiles covering the scroll height
- the snapshot reaches the Closed stage
- show says which build the window runs
- more than one tile plus the window image (6 images)

The images are ordered tiles from the top of the page, then one smaller image of the whole window. The last tile is the Closed stage.

## 4. Gates, "area-rule", scope "The whole project"

Demonstrates: bw-nuym (the baseline for the scope picker)

Call: `show(screen: "gates", fixture: "area-rule", theme: "dark")`

![Gates, "area-rule", scope "The whole project": 04-area-rule-project.png](captures/04-area-rule-project.png)

![Gates, "area-rule", scope "The whole project": 04-area-rule-project-window.png](captures/04-area-rule-project-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

# focus
outside the webview (focus is in the workbench, not the webview); the webview's own active element is no element (the document body)
```

## 5. Claude chooses the kit-hooks area in the scope picker

Demonstrates: bw-nuym (select sets a native drop-down and fires change)

Call: `act(action: "select", selector: "#scope", text: "kit-hooks")`

![Claude chooses the kit-hooks area in the scope picker: 05-scope-kit-hooks.png](captures/05-scope-kit-hooks.png)

![Claude chooses the kit-hooks area in the scope picker: 05-scope-kit-hooks-window.png](captures/05-scope-kit-hooks-window.png)

What a reviewer reads from it:

```text
did select (selected kit-hooks)
settled after 1032 ms (a new document loaded)
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

did select (selected kit-hooks)
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
combobox "Show the policy for " = kit-hooks
option "kit-hooks"
Show the policy for
kit-hooks
A new decision entry must carry Rule, Why, Rejected, Kind, Applies to and Revisit if
AI review, review after
AI review
```

Checked by the script:

- choosing kit-hooks changed the page (the Merge policy for that area)

## 6. Claude chooses the docs area

Demonstrates: bw-nuym

Call: `act(action: "select", selector: "#scope", text: "docs")`

![Claude chooses the docs area: 06-scope-docs.png](captures/06-scope-docs.png)

![Claude chooses the docs area: 06-scope-docs-window.png](captures/06-scope-docs-window.png)

What a reviewer reads from it:

```text
did select (selected docs)
settled after 1128 ms (a new document loaded)
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
combobox "Show the policy for " = docs
option "kit-hooks"
Show the policy for
kit-hooks
A new decision entry must carry Rule, Why, Rejected, Kind, Applies to and Revisit if
```

Checked by the script:

- choosing docs changed the page again (the kit-hooks rule no longer applies)

## 7. Claude presses Tab (1)

Demonstrates: bw-nuym (trusted keys), bw-qenn (focus in the snapshot)

Call: `act(action: "key", key: "Tab")`

![Claude presses Tab (1): 07-tab-1.png](captures/07-tab-1.png)

![Claude presses Tab (1): 07-tab-1-window.png](captures/07-tab-1-window.png)

What a reviewer reads from it:

```text
did key (pressed Tab)
settled after 1273 ms
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

# focus
combobox "Show the policy for" <select>
```

Checked by the script:

- the snapshot has a "# focus" line

## 8. Claude presses Tab (2)

Demonstrates: bw-nuym (trusted keys), bw-qenn (focus in the snapshot)

Call: `act(action: "key", key: "Tab")`

![Claude presses Tab (2): 08-tab-2.png](captures/08-tab-2.png)

![Claude presses Tab (2): 08-tab-2-window.png](captures/08-tab-2-window.png)

What a reviewer reads from it:

```text
did key (pressed Tab)
settled after 1213 ms
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

# focus
button "Edit areas…" <button>
```

Checked by the script:

- the snapshot has a "# focus" line

## 9. Claude presses Tab (3)

Demonstrates: bw-nuym (trusted keys), bw-qenn (focus in the snapshot)

Call: `act(action: "key", key: "Tab")`

![Claude presses Tab (3): 09-tab-3.png](captures/09-tab-3.png)

![Claude presses Tab (3): 09-tab-3-window.png](captures/09-tab-3-window.png)

What a reviewer reads from it:

```text
did key (pressed Tab)
settled after 1207 ms
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

# focus
button "Edit this gate…" <button>
```

Checked by the script:

- the snapshot has a "# focus" line

## 10. Claude presses Tab (4)

Demonstrates: bw-nuym (trusted keys), bw-qenn (focus in the snapshot)

Call: `act(action: "key", key: "Tab")`

![Claude presses Tab (4): 10-tab-4.png](captures/10-tab-4.png)

![Claude presses Tab (4): 10-tab-4-window.png](captures/10-tab-4-window.png)

What a reviewer reads from it:

```text
did key (pressed Tab)
settled after 1212 ms
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md

# focus
button "Edit this gate…" <button>
```

Checked by the script:

- the snapshot has a "# focus" line
- Tab moved focus: "combobox \"Show the policy for\" <select>" → "button \"Edit areas…\" <button>" → "button \"Edit this gate…\" <button>" → "button \"Edit this gate…\" <button>"

## 11. Gates, "three-layers", before the click

Demonstrates: bw-pdqq (the page before)

Call: `show(screen: "gates", fixture: "three-layers", theme: "dark")`

![Gates, "three-layers", before the click: 11-three-layers.png](captures/11-three-layers.png)

![Gates, "three-layers", before the click: 11-three-layers-window.png](captures/11-three-layers-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: three-layers; theme: dark
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to review after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads review after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

## 12. Claude clicks "Edit this gate…"; the capture shows the editor straight away

Demonstrates: bw-pdqq

Call: `act(action: "click", text: "Edit this gate…")`

![Claude clicks "Edit this gate…"; the capture shows the editor straight away: 12-edit-this-gate.png](captures/12-edit-this-gate.png)

![Claude clicks "Edit this gate…"; the capture shows the editor straight away: 12-edit-this-gate-window.png](captures/12-edit-this-gate-window.png)

What a reviewer reads from it:

```text
did click (clicked button)
settled after 1047 ms (a new document loaded)
screen: gates (beadweaver.showGates); fixture: three-layers; theme: dark
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to review after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads review after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md

settled after 1047 ms (a new document loaded)

editor text in the snapshot:
Each entry says who checks, how strictly, and for which beads. A bead matching an entry is checked as it says; entries for the same check collapse to the strictest.
Who checks
Mode
SaveBack to the gates
```

Checked by the script:

- act waited for the webview to settle (no "not settled" warning)
- the capture already shows the editor (Save) and no longer the list ("Edit this gate…")

## 13. The preflight, from a checkout with no build output

Demonstrates: bw-bknu

Call: `assertBuilt(<empty folder>)`

What a reviewer reads from it:

```text
the UI-review server's build output is missing in <empty folder>: dist/extension.js, out/test/demo/cdp.js, out/test/demo/index.js. Build it, then call again: run `npm run compile` and `npm run compile:tests` in that folder.
```

Checked by the script:

- the message names the missing files and both npm commands to run

This is the message the server returns on the first `show` when a checkout has not been compiled, instead of a bare "Cannot find module".

## 14. Claude asks to reload the window; the server refuses it

Demonstrates: bw-bskj

Call: `act(action: "command", command: "workbench.action.reloadWindow")`

What a reviewer reads from it:

```text
workbench.action.reloadWindow is refused: it restarts the extension host, which closes the review pipe and leaves every later call timing out. Use reset to reload the current fixture instead
```

Checked by the script:

- the reload was refused with a message pointing to reset

## 15. The next call is answered

Demonstrates: bw-bskj

Call: `reset()`

![The next call is answered: 15-after-refused-reload.png](captures/15-after-refused-reload.png)

![The next call is answered: 15-after-refused-reload-window.png](captures/15-after-refused-reload-window.png)

What a reviewer reads from it:

```text
reset
screen: gates (beadweaver.showGates); fixture: three-layers; theme: dark
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to review after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads review after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

Checked by the script:

- reset returned the screen after the refused reload

Before the fix a reload hung every later call until the server restarted.

## 16. Claude checks the console for errors

Demonstrates: all of the above

Call: `console()`

What a reviewer reads from it:

```text
[workbench] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
```

A clean capture with an error here would mean the review is not finished.
