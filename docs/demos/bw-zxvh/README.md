# Demo: Claude Desktop reviews the Gates page (bw-zxvh)

## The problem

Reviewing a Beadweaver screen meant the human building each state by hand (settings in three layers, a locked gate, a broken file), switching themes, taking a screenshot and pasting it to Claude one at a time. Claude could only judge what it was given, and the human did the setup every time.

## What this run shows

This README was written by `npm run demo:ui-review`, which starts the real `scripts/ui-review/mcp-server.js` and drives it as Claude Desktop would. Nobody made a screenshot: every image below is what a tool call returned. `transcript.jsonl` holds every request and response.

Each `show` returns a crop of the page as it opens (the top of the page, the Plan and Launch gates), a smaller image of the whole VS Code window, and a text snapshot of the whole page. A gate further down, such as Merge in the "merge-locked" fixture, is in the snapshot but below the crop; Claude reads it there or scrolls with `act`.

## 1. Claude asks which screens it can see

Call: `list_screens()`

What a reviewer reads from it:

```text
gates: The Gates page: where a bead is checked on its way to main, which layer set each entry, what is locked.
  command beadweaver.showGates, view type beadweaver.gates, spec docs/design/gates.md, default fixture defaults
```

## 2. Claude asks which states each screen can be put in

Call: `list_fixtures()`

What a reviewer reads from it:

```text
defaults
  No settings anywhere. Every gate shows the built-in default (Plan and Merge: a human checks before; Launch and After merge: automatic), each labelled "built-in default", no Locked chip and no ignored layers.

three-layers
  The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.

merge-locked
  The team locks Merge at human-before. The global and local files both try to loosen Merge to automatic; the page shows the gate Locked with a padlock, says no layer can go below the floor, and lists both loosening layers as ignored with the reason "looser than the repo lock".

area-rule
  One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.

invalid-settings
  Two layers that cannot be used. The global file is not JSON at all and the local file names a mode that does not exist. The page still draws every gate, from the built-in default, and says which layers it could not read or ignored, and why, instead of failing or showing nothing.

long-names
  Layout stress. Eight areas with very long names and a Merge gate with one rule per area plus several checks. Names must wrap or truncate inside the page without horizontal scrolling or overlapping the layer chips, and the scope picker must stay usable with this many areas.
```

Each fixture comes with a story: what the page should show and why, so Claude can judge a capture against it.

## 3. Gates, "defaults", dark

Call: `show(screen: "gates", fixture: "defaults", theme: "dark")`

![Gates, "defaults", dark: 03-gates-defaults-dark.png](captures/03-gates-defaults-dark.png)

![Gates, "defaults", dark: 03-gates-defaults-dark-window.png](captures/03-gates-defaults-dark-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: defaults; theme: dark
story: No settings anywhere. Every gate shows the built-in default (Plan and Merge: a human checks before; Launch and After merge: automatic), each labelled "built-in default", no Locked chip and no ignored layers.
spec: docs/design/gates.md
```

## 4. Gates, "defaults", light

Call: `show(screen: "gates", fixture: "defaults", theme: "light")`

![Gates, "defaults", light: 04-gates-defaults-light.png](captures/04-gates-defaults-light.png)

![Gates, "defaults", light: 04-gates-defaults-light-window.png](captures/04-gates-defaults-light-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: defaults; theme: light
story: No settings anywhere. Every gate shows the built-in default (Plan and Merge: a human checks before; Launch and After merge: automatic), each labelled "built-in default", no Locked chip and no ignored layers.
spec: docs/design/gates.md
```

## 5. Gates, "defaults", high contrast

Call: `show(screen: "gates", fixture: "defaults", theme: "hc")`

![Gates, "defaults", high contrast: 05-gates-defaults-hc.png](captures/05-gates-defaults-hc.png)

![Gates, "defaults", high contrast: 05-gates-defaults-hc-window.png](captures/05-gates-defaults-hc-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: defaults; theme: hc
story: No settings anywhere. Every gate shows the built-in default (Plan and Merge: a human checks before; Launch and After merge: automatic), each labelled "built-in default", no Locked chip and no ignored layers.
spec: docs/design/gates.md
```

## 6. Gates, "three-layers", dark

Call: `show(screen: "gates", fixture: "three-layers", theme: "dark")`

![Gates, "three-layers", dark: 06-gates-three-layers-dark.png](captures/06-gates-three-layers-dark.png)

![Gates, "three-layers", dark: 06-gates-three-layers-dark-window.png](captures/06-gates-three-layers-dark-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: three-layers; theme: dark
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

## 7. Gates, "three-layers", light

Call: `show(screen: "gates", fixture: "three-layers", theme: "light")`

![Gates, "three-layers", light: 07-gates-three-layers-light.png](captures/07-gates-three-layers-light.png)

![Gates, "three-layers", light: 07-gates-three-layers-light-window.png](captures/07-gates-three-layers-light-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: three-layers; theme: light
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

## 8. Gates, "three-layers", high contrast

Call: `show(screen: "gates", fixture: "three-layers", theme: "hc")`

![Gates, "three-layers", high contrast: 08-gates-three-layers-hc.png](captures/08-gates-three-layers-hc.png)

![Gates, "three-layers", high contrast: 08-gates-three-layers-hc-window.png](captures/08-gates-three-layers-hc-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: three-layers; theme: hc
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

## 9. Gates, "merge-locked", dark

Call: `show(screen: "gates", fixture: "merge-locked", theme: "dark")`

![Gates, "merge-locked", dark: 09-gates-merge-locked-dark.png](captures/09-gates-merge-locked-dark.png)

![Gates, "merge-locked", dark: 09-gates-merge-locked-dark-window.png](captures/09-gates-merge-locked-dark-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: merge-locked; theme: dark
story: The team locks Merge at human-before. The global and local files both try to loosen Merge to automatic; the page shows the gate Locked with a padlock, says no layer can go below the floor, and lists both loosening layers as ignored with the reason "looser than the repo lock".
spec: docs/design/gates.md
```

## 10. Gates, "merge-locked", light

Call: `show(screen: "gates", fixture: "merge-locked", theme: "light")`

![Gates, "merge-locked", light: 10-gates-merge-locked-light.png](captures/10-gates-merge-locked-light.png)

![Gates, "merge-locked", light: 10-gates-merge-locked-light-window.png](captures/10-gates-merge-locked-light-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: merge-locked; theme: light
story: The team locks Merge at human-before. The global and local files both try to loosen Merge to automatic; the page shows the gate Locked with a padlock, says no layer can go below the floor, and lists both loosening layers as ignored with the reason "looser than the repo lock".
spec: docs/design/gates.md
```

## 11. Gates, "merge-locked", high contrast

Call: `show(screen: "gates", fixture: "merge-locked", theme: "hc")`

![Gates, "merge-locked", high contrast: 11-gates-merge-locked-hc.png](captures/11-gates-merge-locked-hc.png)

![Gates, "merge-locked", high contrast: 11-gates-merge-locked-hc-window.png](captures/11-gates-merge-locked-hc-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: merge-locked; theme: hc
story: The team locks Merge at human-before. The global and local files both try to loosen Merge to automatic; the page shows the gate Locked with a padlock, says no layer can go below the floor, and lists both loosening layers as ignored with the reason "looser than the repo lock".
spec: docs/design/gates.md
```

## 12. Gates, "area-rule", dark

Call: `show(screen: "gates", fixture: "area-rule", theme: "dark")`

![Gates, "area-rule", dark: 12-gates-area-rule-dark.png](captures/12-gates-area-rule-dark.png)

![Gates, "area-rule", dark: 12-gates-area-rule-dark-window.png](captures/12-gates-area-rule-dark-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: area-rule; theme: dark
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md
```

## 13. Gates, "area-rule", light

Call: `show(screen: "gates", fixture: "area-rule", theme: "light")`

![Gates, "area-rule", light: 13-gates-area-rule-light.png](captures/13-gates-area-rule-light.png)

![Gates, "area-rule", light: 13-gates-area-rule-light-window.png](captures/13-gates-area-rule-light-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: area-rule; theme: light
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md
```

## 14. Gates, "area-rule", high contrast

Call: `show(screen: "gates", fixture: "area-rule", theme: "hc")`

![Gates, "area-rule", high contrast: 14-gates-area-rule-hc.png](captures/14-gates-area-rule-hc.png)

![Gates, "area-rule", high contrast: 14-gates-area-rule-hc-window.png](captures/14-gates-area-rule-hc-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: area-rule; theme: hc
story: One rule applies to one area. The team defines the kit-hooks area and asks for an AI review at Merge only for beads in it. The project view shows both Merge entries; choosing the kit-hooks area in the scope picker shows the rule applying, and another area does not.
spec: docs/design/gates.md
```

## 15. Gates, "invalid-settings", dark

Call: `show(screen: "gates", fixture: "invalid-settings", theme: "dark")`

![Gates, "invalid-settings", dark: 15-gates-invalid-settings-dark.png](captures/15-gates-invalid-settings-dark.png)

![Gates, "invalid-settings", dark: 15-gates-invalid-settings-dark-window.png](captures/15-gates-invalid-settings-dark-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: invalid-settings; theme: dark
story: Two layers that cannot be used. The global file is not JSON at all and the local file names a mode that does not exist. The page still draws every gate, from the built-in default, and says which layers it could not read or ignored, and why, instead of failing or showing nothing.
spec: docs/design/gates.md
```

## 16. Gates, "invalid-settings", light

Call: `show(screen: "gates", fixture: "invalid-settings", theme: "light")`

![Gates, "invalid-settings", light: 16-gates-invalid-settings-light.png](captures/16-gates-invalid-settings-light.png)

![Gates, "invalid-settings", light: 16-gates-invalid-settings-light-window.png](captures/16-gates-invalid-settings-light-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: invalid-settings; theme: light
story: Two layers that cannot be used. The global file is not JSON at all and the local file names a mode that does not exist. The page still draws every gate, from the built-in default, and says which layers it could not read or ignored, and why, instead of failing or showing nothing.
spec: docs/design/gates.md
```

## 17. Gates, "invalid-settings", high contrast

Call: `show(screen: "gates", fixture: "invalid-settings", theme: "hc")`

![Gates, "invalid-settings", high contrast: 17-gates-invalid-settings-hc.png](captures/17-gates-invalid-settings-hc.png)

![Gates, "invalid-settings", high contrast: 17-gates-invalid-settings-hc-window.png](captures/17-gates-invalid-settings-hc-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: invalid-settings; theme: hc
story: Two layers that cannot be used. The global file is not JSON at all and the local file names a mode that does not exist. The page still draws every gate, from the built-in default, and says which layers it could not read or ignored, and why, instead of failing or showing nothing.
spec: docs/design/gates.md
```

## 18. Gates, "long-names", dark

Call: `show(screen: "gates", fixture: "long-names", theme: "dark")`

![Gates, "long-names", dark: 18-gates-long-names-dark.png](captures/18-gates-long-names-dark.png)

![Gates, "long-names", dark: 18-gates-long-names-dark-window.png](captures/18-gates-long-names-dark-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: long-names; theme: dark
story: Layout stress. Eight areas with very long names and a Merge gate with one rule per area plus several checks. Names must wrap or truncate inside the page without horizontal scrolling or overlapping the layer chips, and the scope picker must stay usable with this many areas.
spec: docs/design/gates.md
```

## 19. Gates, "long-names", light

Call: `show(screen: "gates", fixture: "long-names", theme: "light")`

![Gates, "long-names", light: 19-gates-long-names-light.png](captures/19-gates-long-names-light.png)

![Gates, "long-names", light: 19-gates-long-names-light-window.png](captures/19-gates-long-names-light-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: long-names; theme: light
story: Layout stress. Eight areas with very long names and a Merge gate with one rule per area plus several checks. Names must wrap or truncate inside the page without horizontal scrolling or overlapping the layer chips, and the scope picker must stay usable with this many areas.
spec: docs/design/gates.md
```

## 20. Gates, "long-names", high contrast

Call: `show(screen: "gates", fixture: "long-names", theme: "hc")`

![Gates, "long-names", high contrast: 20-gates-long-names-hc.png](captures/20-gates-long-names-hc.png)

![Gates, "long-names", high contrast: 20-gates-long-names-hc-window.png](captures/20-gates-long-names-hc-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: long-names; theme: hc
story: Layout stress. Eight areas with very long names and a Merge gate with one rule per area plus several checks. Names must wrap or truncate inside the page without horizontal scrolling or overlapping the layer chips, and the scope picker must stay usable with this many areas.
spec: docs/design/gates.md
```

## 21. Gates, "three-layers", high contrast, before the act step

Call: `show(screen: "gates", fixture: "three-layers", theme: "hc")`

![Gates, "three-layers", high contrast, before the act step: 21-gates-before-act.png](captures/21-gates-before-act.png)

![Gates, "three-layers", high contrast, before the act step: 21-gates-before-act-window.png](captures/21-gates-before-act-window.png)

What a reviewer reads from it:

```text
shown
screen: gates (beadweaver.showGates); fixture: three-layers; theme: hc
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

## 22. Claude opens a gate's editor

Call: `act(action: "click", text: "Edit this gate…")`

![Claude opens a gate's editor: 22-act-open-editor.png](captures/22-act-open-editor.png)

![Claude opens a gate's editor: 22-act-open-editor-window.png](captures/22-act-open-editor-window.png)

What a reviewer reads from it:

```text
did click (clicked button)
screen: gates (beadweaver.showGates); fixture: three-layers; theme: hc
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

The click was delivered, but this image was taken before the extension host drew the editor (about 2 to 3 s): the page still shows the policy list. A reviewer who sees this should look again, as the next step does.

## 23. Claude looks again once the editor has had time to draw

Call: `act(action: "command", command: "workbench.action.focusActiveEditorGroup")`

![Claude looks again once the editor has had time to draw: 23-act-look-again.png](captures/23-act-look-again.png)

![Claude looks again once the editor has had time to draw: 23-act-look-again-window.png](captures/23-act-look-again-window.png)

What a reviewer reads from it:

```text
did command
screen: gates (beadweaver.showGates); fixture: three-layers; theme: hc
story: The three layers at once (bw-uvke.5). Global sets a Launch check, the local file sets Plan to human-after, and the team sets Plan, locks Merge and adds a kit-hooks rule. The page shows each entry with its own layer chip (global, local, team); Plan reads human-after from local because the team did not lock it, and Merge is Locked.
spec: docs/design/gates.md
```

The Gates page now shows the Plan gate's editor (who checks, mode, which beads, which layer the change is for, Save) instead of the policy list: Claude opened it without the human touching VS Code.

## 24. Claude checks the console for errors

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

A clean capture with an error here would mean the review is not finished.
