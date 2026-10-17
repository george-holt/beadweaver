# beadweaver-mark.woff

Status-bar icon font, contributed as `beadweaver-mark` via `package.json` `contributes.icons`.

Built once from the 16 px mono mark (`mark(16, {fg:'currentColor', bead:'currentColor'})` in
`docs/design/source/logo/generate.mjs`), not as a build step. The mask-based SVG that
`generate.mjs` produces isn't itself valid icon-font input (icon-font tools read `<path>`
shapes, not `<mask>`/`<defs>` compositing), so it was rasterised with a real SVG renderer
(`@resvg/resvg-js`) and vectorised back into a single `fill-rule="evenodd"` path with
`potrace`, then run through `fantasticon` to produce this `.woff`.

To regenerate (from a scratch directory, with none of these added as project dependencies):

```js
// 1. Render + trace the mono mark to a flat path (bypasses generate.mjs's <mask>, which
//    fantasticon can't read):
const { mark } = await import('<path-to>/docs/design/source/logo/generate.mjs');
const { Resvg } = require('@resvg/resvg-js');
const potrace = require('potrace');
const svg = mark(16, { fg: '#000000', bead: '#000000' });
const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1024 }, background: 'white' }).render().asPng();
potrace.trace(png, { threshold: 128, turdSize: 2, optCurve: true }, (err, tracedSvg) => { /* write tracedSvg to icons/beadweaver-mark.svg */ });

// 2. Font-generate (fantasticon's CLI fails to find the input SVG on Windows: its internal
//    glob() call omits `windowsPathsNoEscape`, so glob>=9 treats '\' in the pattern as an
//    escape char rather than a path separator and silently matches nothing -- patch the glob
//    module fantasticon resolves before requiring fantasticon, or run on a non-Windows host):
const { generateFonts } = require('fantasticon');
await generateFonts({ inputDir: '<scratch>/icons', outputDir: '<scratch>/out', name: 'beadweaver-mark', fontTypes: ['woff'], assetTypes: ['json'], normalize: true, fontHeight: 512 }, true);
// -> copy <scratch>/out/beadweaver-mark.woff here. Codepoint is 0xF101 (fontCharacter "\\F101").
```
