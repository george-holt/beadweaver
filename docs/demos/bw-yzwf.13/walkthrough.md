# bw-yzwf.13: the bead form sizes each control to its content

Captured by `npm run demo:bead-form-sizing` in a downloaded VS Code, against a throwaway seeded bw-demo: `demo-shout` is given a description, acceptance criteria, design and notes of the length real beads carry and a `related` dependency, then opened with Edit Bead…. Each "Measured" line is read from the webview's own DOM (`getBoundingClientRect`, `getComputedStyle`) at the moment of the screenshot; the run fails if, after the change, the four long-text fields share a height, an input or select is under 28px, or a label is under 13px.

## 1. Before (normal width)

The previous stylesheet's rules, restored in the same page for this shot: every long-text field starts at the same 4em and scrolls after about three lines; labels are at the 12px meta size; inputs and selects are as short as their padding.

Measured: form 900px wide; textareas (px) description 52, acceptanceCriteria 52, design 52, notes 52; inputs/selects (px) title 27, type 28, assignee 27, labels 27; label font 12px; dependency type select 310px wide.

![Before (normal width)](screenshots/01-before.png)

## 2. After (normal width)

As shipped: each long-text field starts at its own height (description 14em, acceptance criteria 11em, design 8em, notes 6em) and grows to fit its content, up to 60% of the panel, then scrolls. Labels are at body size, inputs and selects at least 28px, and the dependency type select wide enough for its longest type.

Measured: form 900px wide; textareas (px) description 182, acceptanceCriteria 143, design 104, notes 78; inputs/selects (px) title 29, type 30, assignee 29, labels 29; label font 13px; dependency type select 150px wide.

![After (normal width)](screenshots/02-after-normal.png)

## 3. After (narrow width)

The same bead with the panel moved to a narrow right-hand editor group: the four-up row wraps, and the long-text fields grow taller to fit the same text on more, shorter lines.

Measured: form 579px wide; textareas (px) description 275, acceptanceCriteria 143, design 104, notes 78; inputs/selects (px) title 29, type 30, assignee 29, labels 29; label font 13px; dependency type select 150px wide.

![After (narrow width)](screenshots/03-after-narrow.png)
