# Prompt for Claude Code

Paste this into Claude Code from the Beadweaver repo root, after copying this folder to `docs/design/source/logo/`.

---

Read `docs/design/source/logo/README.md` in full and open `Logo Assets.dc.html` in a browser. The mark is final; don't redraw or "improve" it. `generate.mjs` is the source of truth for geometry and colour.

Wire the logo into the product:

1. **Assets.** First run `node docs/design/source/logo/generate.mjs` from that folder to create `assets/working/` (the animated 8d files aren't shipped pre-built). Then copy the files listed in README §5 into the places our build expects: extension `media/` or `resources/`, the JetBrains `META-INF/` and icons folders, and docs. Add `generate.mjs` to the repo as `scripts/logo/generate.mjs` with an npm script `logo:build`, so assets can be regenerated.
2. **VS Code manifest.** Set the `icon` in `package.json` to the 256 px blue PNG. Set the activity-bar view container icon to the 24 px mono SVG. Set `iconPath` on the Dispatch webview panel to the light and dark 16 px SVGs.
3. **Webview component.** In `webview/` (Preact), add `<BeadweaverMark size={16|24|32|96} working={boolean} />`. It renders the SVG inline from the same geometry as `generate.mjs`. Share the geometry and don't duplicate it: export the drawing data from one module that both the script and the component import. Map colours to theme variables as in README §6. Implement 8d exactly as in README §4, with a `prefers-reduced-motion` fallback (CSS or SMIL is fine in the component; under reduced motion render all beads lit). `working` must come from model state (any session spending tokens), never be derived in the webview.
4. **Dispatch header.** Replace the current header title with the small lockup (24 px mark + wordmark). It animates while `working` is true.
5. **Status bar.** Build an icon font from the 16 px mono SVG (fantasticon or similar, committed as a build step) and contribute it as `beadweaver-mark` through `contributes.icons`. Use `$(beadweaver-mark)` in the existing status bar item. Don't try to animate it.
6. **JetBrains.** Add `pluginIcon.svg` / `pluginIcon_dark.svg`, and use the tool-window SVGs for the tool window icon.
7. **Docs and README.** Add the horizontal lockup at the top of the repo README via `<picture>` (light and dark), with the text outlined, or as a PNG if outlining isn't available. Add the favicon to the docs site.

Before writing code, list the exact files you'll touch and anything in README §5 that doesn't match our current structure, then wait for my OK.

Checks:
- The 16 px drawing has a single centre bead, not four.
- No size is produced by scaling another size's drawing.
- No gap between bead and thread at any size.
- Snapshot-test `BeadweaverMark` at each size and in each `working` state, and check that reduced motion leaves all beads lit.
- `vsce package` succeeds with the new icon.
