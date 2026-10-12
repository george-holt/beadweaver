# bw-reme.12: the epic drag grip is lighter at rest

[grips.png](grips.png), made by [render.js](render.js) (`node render.js <worktree> <outDir>`, then headless Edge on
grips.html). Per theme: real size on top, 4x zoom below; old rest, new rest, old hover, new hover. The new resting
gradient is read from `webview/dispatch/dispatch.css`; the old one is the bw-reme.8 rule.

| | old (bw-reme.8) | new |
|---|---|---|
| rest colour | `var(--muted)` | `color-mix(in srgb, var(--muted) 80%, transparent)` |
| dot radius | 1.3px (edge 1.8px) | 1.1px (edge 1.6px) |
| pitch / footprint / hit area | 5px / 10x15px / 22px | unchanged |
| hover, focus | `var(--vscode-foreground)` 1.3px | unchanged |

Resting contrast of the dot centre against the page background (the epic row is `background: transparent`):

| theme | background | `--muted` | old | new (80%) | hover (fg on hover bg) |
|---|---|---|---|---|---|
| light | #f8f8f8 | #717171 | 4.60:1 | 3.17:1 | 10.01:1 |
| dark | #1f1f1f | #9d9d9d | 6.08:1 | 4.40:1 | 8.64:1 |

The values are representative Light Modern / Dark Modern stubs, not resolved from a real theme (that is not possible
offline); high contrast was not computed. The mix was raised from the suggested 60-70% to 80% because light theme falls
below 3:1 at 70% (2.67) and 65% (2.45); 80% is the weakest mix that holds 3:1 there. Dots are still the only resting
cue shape, so the grid shape stays visible.
