# Demo: the Gates page after the UI-review fixes (bw-dgja, epic bw-ezct)

## What this shows

The epic fixed what the UI review of the Gates page found. This run starts the real `scripts/ui-review/mcp-server.js` (as Claude Desktop does) and captures the page on all six fixtures (defaults, three-layers, merge-locked, area-rule, invalid-settings, long-names) in dark, light and high contrast. Every image is what a `show` call returned; `transcript.jsonl` holds every request and response. Regenerate with `node scripts/demo/run-bw-dgja-demo.js`.

All 18 captures are in [captures/](captures/): `<fixture>-<theme>.png` is the crop of the top of the page, `-window.png` the whole window, `.txt` the page snapshot the tool returned (the part of the page below the crop is read from there).

**Not everything has landed.** The review of the latest build filed four findings after this demo started; they are still open and each entry marked **STILL OPEN** shows the defect as it is today, not a fix: bw-hagt, bw-surw, bw-dxfu and bw-cegk. Two limits of the review server also apply (bw-ygby: content below the fold is read from the snapshot, not an image; bw-nuym: the Tab key the server sends is an untrusted script event and does not move focus, so a focus ring cannot be shown here).

| Child | Fixed? | Capture |
| --- | --- | --- |
| bw-kdec | yes (merged) | [three-layers-light.png](captures/three-layers-light.png) |
| bw-hagt | **still open** | [three-layers-light.png](captures/three-layers-light.png) |
| bw-yswa | yes (merged) | [area-rule-dark.png](captures/area-rule-dark.png) |
| bw-qzkv | yes (merged) | [invalid-settings-dark.png](captures/invalid-settings-dark.png) |
| bw-dxfu | **still open** | [invalid-settings-dark.png](captures/invalid-settings-dark.png) |
| bw-vvxf | yes (merged) | [merge-locked-dark.png](captures/merge-locked-dark.png) |
| bw-ksqs | yes (merged) | [long-names-dark.png](captures/long-names-dark.png) |
| bw-cjst | yes (merged) | [merge-locked-dark.png](captures/merge-locked-dark.png) |
| bw-mhzz | yes (merged) | [defaults-hc.png](captures/defaults-hc.png) |
| bw-dcpz | yes (merged) | [defaults-hc.png](captures/defaults-hc.png) |
| bw-cegk | **still open** | [editor-area-rule-hc.png](captures/editor-area-rule-hc.png) |
| bw-bztz | yes (merged) | [defaults-dark.png](captures/defaults-dark.png) |
| bw-dych | yes (merged) | [editor-three-layers-light.png](captures/editor-three-layers-light.png) |
| bw-surw | **still open** | [editor-three-layers-light.png](captures/editor-three-layers-light.png) |

## bw-kdec: Launch chip says Automatic for a check whose effective mode is approval before (P2)

**Before** (the review's evidence, from the child):

> three-layers, dark and light: Launch, Effective policy shows the chip "Automatic" next to "Check / approval before from global".

**After** (`three-layers`, light):

![bw-kdec after: three-layers light](captures/three-layers-light.png)

Page snapshot lines that show it:

```text
heading "Launch"
region "Launch: Launch gate"
heading "Launch gate"
Approval
review after from local Loosened from team’s approval before
Launch
Launch gate
Automatic
```

## bw-hagt (STILL OPEN): Chip says Approval but keeps the Automatic style (dashed border, ring icon) (P3)

**Before** (the review's evidence, from the child):

> three-layers, light: the Launch chip says "Approval" but keeps the Automatic style: dashed border and gear icon. Other Approval chips use a solid border and the person icon.

**After** (`three-layers`, light):

![bw-hagt after: three-layers light](captures/three-layers-light.png)

Page snapshot lines that show it:

```text
heading "Launch"
region "Launch: Launch gate"
heading "Launch gate"
Approval
Launch
Launch gate
Automatic
Launch checks
```

This child is open, so the capture above shows the defect that remains, not a fix.

## bw-yswa: Project view leaves out area-scoped rules (P2)

**Before** (the review's evidence, from the child):

> area-rule: Merge, Effective policy lists only "Person / approval before from team". The team's AI review rule for the kit-hooks area is missing. The story says the project view shows both Merge entries.

**After** (`area-rule`, dark):

![bw-yswa after: area-rule dark](captures/area-rule-dark.png)

Page snapshot lines that show it:

```text
approval before from built-in default
approval before from team
Each applies only to a bead in the area it names; choose the area, or a bead in it, to see it take effect.
AI review, review after
AI review
review after in area kit-hooks from team
```

## bw-qzkv: Page says when a settings layer could not be read (P2)

**Before** (the review's evidence, from the child):

> invalid-settings: the global file is not JSON. The page shows no message about the global layer. The only notice sits under the Merge gate only.

**After** (`invalid-settings`, dark):

![bw-qzkv after: invalid-settings dark](captures/invalid-settings-dark.png)

Page snapshot lines that show it:

```text
region "Layers not used"
heading "Some settings are not used"
Some settings are not used
global settings: not valid JSON (Unexpected end of JSON input), ignored
The local value for the Merge gate is ignored: an entry is unusable: mode must be one of approval before, review after, sampled review, automatic.
```

## bw-dxfu (STILL OPEN): "Some settings are not used" lines follow two patterns (P3)

**Before** (the review's evidence, from the child):

> invalid-settings: "global settings: not valid JSON (Unexpected end of JSON input), ignored" starts lowercase, shows the raw parser message, and is phrased unlike "The local value for the Merge gate is ignored: an entry is unusable: ..." (which also stacks two colons).

**After** (`invalid-settings`, dark):

![bw-dxfu after: invalid-settings dark](captures/invalid-settings-dark.png)

Page snapshot lines that show it:

```text
region "Layers not used"
heading "Some settings are not used"
Some settings are not used
global settings: not valid JSON (Unexpected end of JSON input), ignored
The local value for the Merge gate is ignored: an entry is unusable: mode must be one of approval before, review after, sampled review, automatic.
```

This child is open, so the capture above shows the defect that remains, not a fix.

## bw-vvxf: Notices mix display words with raw mode ids and repeat themselves (P3)

**Before** (the review's evidence, from the child):

> merge-locked: "no layer can go below approval before." next to "looser than the repo lock (minimum human-before)". invalid-settings: the notice lists raw ids and repeats itself ("ignored: entry ignored:").

**After** (`merge-locked`, dark):

![bw-vvxf after: merge-locked dark](captures/merge-locked-dark.png)

Page snapshot lines that show it:

```text
screen: gates (beadweaver.showGates); fixture: merge-locked; theme: dark
The global value for the Merge gate is ignored: it is looser than the team’s lock, which is approval before.
The local value for the Merge gate is ignored: it is looser than the team’s lock, which is approval before.
Hooks block force-pushes, history rewrites, process kills and unsafe closes
Locked by the team: no layer can go below approval before.
approval before from team Locked
```

## bw-ksqs: Merge card says no automatic checks are declared above the checks the team declared (P2)

**Before** (the review's evidence, from the child):

> long-names, Merge: "No automatic checks are declared for merge in this project's validations table." is followed by the entries "unit-tests-for-the-whole-extension-host-suite / automatic from team" and "script-tests-and-linters-and-formatters / automatic from team".

**After** (`long-names`, dark):

![bw-ksqs after: long-names dark](captures/long-names-dark.png)

Page snapshot lines that show it:

```text
unit-tests-for-the-whole-extension-host-suite
script-tests-and-linters-and-formatters
```

## bw-cjst: Regions have distinct accessible names (P3)

**Before** (the review's evidence, from the child):

> Region "Merge gate" names both the Ready to merge and Merge sections; region "Built-in checks" is used three times.

**After** (`merge-locked`, dark):

![bw-cjst after: merge-locked dark](captures/merge-locked-dark.png)

Page snapshot lines that show it:

```text
region "Layers not used"
region "Plan: Plan gate"
region "Launch: Launch gate"
region "Session: Built-in checks"
heading "Built-in checks"
region "Verify: Built-in checks"
region "Ready to merge: Merge gate"
heading "Merge gate"
```

## bw-mhzz: Edit areas... and Edit this gate... are themed buttons (P3)

**Before** (the review's evidence, from the child):

> "Edit areas..." and "Edit this gate..." render as plain browser buttons, in a different font from the page: grey fill in dark, the browser's grey style in light, grey fill with light text and no border in hc.

**After** (`defaults`, high contrast):

![bw-mhzz after: defaults hc](captures/defaults-hc.png)

Page snapshot lines that show it:

```text
button "Edit areas…"
button "Edit this gate…"
Where a bead's work is checked on its way to main, as Beadweaver works today. This is the path of a bead that ships code. Choose “Edit this gate…” to change how strictly a gate checks.
Edit areas…
Edit this gate…
```

## bw-dcpz: Buttons use --vscode-focusBorder for their focus ring (P3)

**Before** (the review's evidence, from the child):

> defaults, hc, "Edit the Plan gate": after two Tab presses, no focus ring is visible on any control. (The cause was partly the review server's untrusted key events, bw-nuym; the buttons themselves had no focus rule.)

**After** (`defaults`, high contrast):

![bw-dcpz after: defaults hc](captures/defaults-hc.png)

Page snapshot lines that show it:

```text
button "Edit areas…"
button "Edit this gate…"
Where a bead's work is checked on its way to main, as Beadweaver works today. This is the path of a bead that ships code. Choose “Edit this gate…” to change how strictly a gate checks.
Edit areas…
Edit this gate…
```

## bw-cegk (STILL OPEN): Editor in hc shows no visible focus ring after Tab (P2)

**Before** (the review's evidence, from the child):

> area-rule, hc, "Edit the Plan gate": after Tab, no control shows a focus ring. Seen in two runs. Cause unconfirmed: the missing focus style or the review server's keys not reaching the webview.

**After** (`area-rule`, high contrast, Plan gate editor open):

![bw-cegk after: area-rule hc](captures/editor-area-rule-hc.png)

Page snapshot lines that show it:

```text
combobox "Who checks " = User
combobox "Mode " = The user approves first (approval before)
Each entry says who checks, how strictly, and for which beads. A bead matching an entry is checked as it says; entries for the same check collapse to the strictest.
Who checks
Mode
```

This child is open, so the capture above shows the defect that remains, not a fix.

## bw-bztz: Gates editor names the parties "human" and "agent", not me, you and Person (P3)

**Before** (the review's evidence, from the child):

> Seen on every gate and in the editor: "You approve the plan in chat", "anything unusual asks you", "Questions for you", "Just me, on this project", "Who checks: Person", "A person approves first".

**After** (`defaults`, dark):

![bw-bztz after: defaults dark](captures/defaults-dark.png)

Page snapshot lines that show it:

```text
story: No settings anywhere. Every gate shows the built-in default (Plan and Merge: a human checks before; Launch and After merge: automatic), each labelled "built-in default", no Locked chip and no ignored layers.
```

## bw-dych: Sample field appears only for sampled review (P3)

**Before** (the review's evidence, from the child):

> The "1 in" field is shown when Mode is "approval before"; it should appear only for sampled review.

**After** (`three-layers`, light, Plan gate editor open):

![bw-dych after: three-layers light](captures/editor-three-layers-light.png)

Page snapshot lines that show it:

```text
combobox "Mode " = The user reviews afterwards (review after)
option "The user reviews 1 in N (sampled)"
spinbutton "Sample: review 1 in N"
Mode
The user reviews 1 in N (sampled)
1 in
```

## bw-surw (STILL OPEN): Editor still draws the "1 in" field for every mode (.editor label display:block overrides hidden) (P3)

**Before** (the review's evidence, from the child):

> Edit screen: the "1 in" field is visible when Mode is "approval before". bw-dych marked it hidden, but the editor's own label rule sets display and beats [hidden].

**After** (`three-layers`, light, Plan gate editor open):

![bw-surw after: three-layers light](captures/editor-three-layers-light.png)

Page snapshot lines that show it:

```text
combobox "Mode " = The user reviews afterwards (review after)
option "The user reviews 1 in N (sampled)"
spinbutton "Sample: review 1 in N"
Mode
The user reviews 1 in N (sampled)
1 in
```

This child is open, so the capture above shows the defect that remains, not a fix.

## Console

The console after the last step:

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
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
[workbench] warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.
[webview] warning: Unrecognized feature: 'local-network-access'.
```
