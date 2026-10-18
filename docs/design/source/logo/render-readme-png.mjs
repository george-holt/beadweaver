// Renders the horizontal lockup to PNG for README.md.
//
// Two reasons PNG, not the SVG `generate.mjs` already produces:
// - vsce rejects any README <img>/<source> SVG whose rewritten (GitHub-raw) host isn't on its
//   trusted-SVG allowlist, so `vsce package` fails outright with these as SVGs (bw-gvzn).
// - This file's own README.md (section 5) already says the lockup needs its text outlined
//   "before using them anywhere the font may be missing (marketplace banner, social cards,
//   print)" -- a GitHub README render is exactly that case, since GitHub strips live <text>'s
//   font-family and falls back to its own UI font.
//
// So this outlines "BeadWeaver" with fontkit, using the bundled IBMPlexSans-SemiBold.woff2
// (resources/fonts/README.md) rather than whatever font happens to be installed wherever this
// script runs, then rasterizes with sharp. Both are devDependencies used only here --
// generate.mjs itself stays dependency-free, per its own header comment.
//
// Run: node docs/design/source/logo/render-readme-png.mjs
//   writes docs/images/beadweaver-lockup-horizontal-{light,dark}.png
// Re-run after changing the mark/colour/text in generate.mjs or swapping the font file.

import * as fontkit from 'fontkit';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockup, COLOR } from './generate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const FONT_PATH = path.join(ROOT, 'resources', 'fonts', 'IBMPlexSans-SemiBold.woff2');
const OUT_DIR = path.join(ROOT, 'docs', 'images');

// Must match the <text> attributes generate.mjs's lockup('horizontal', theme) emits.
const TEXT = 'BeadWeaver';
const TEXT_X = 80;
const TEXT_Y = 47;
const FONT_SIZE = 44;
const LETTER_SPACING = -1.1;
const DENSITY = 216; // 3x the SVG's nominal 336x64 (96 dpi baseline * 3 / 96 * 72 = 216)

function outlinedTextPath(fg) {
  const font = fontkit.openSync(FONT_PATH);
  const run = font.layout(TEXT);
  const scale = FONT_SIZE / font.unitsPerEm;
  let x = TEXT_X;
  const subpaths = [];
  for (let i = 0; i < run.glyphs.length; i++) {
    const glyph = run.glyphs[i];
    const advance = run.positions[i].xAdvance * scale;
    subpaths.push(glyph.path.scale(scale, -scale).translate(x, TEXT_Y).toSVG());
    x += advance + LETTER_SPACING;
  }
  return `<path d="${subpaths.join(' ')}" fill="${fg}"/>`;
}

function svgWithOutlinedText(theme) {
  const fg = theme === 'dark' ? COLOR.light : COLOR.ink;
  const svg = lockup('horizontal', theme);
  const textTag = /<text [^>]*>BeadWeaver<\/text>/;
  if (!textTag.test(svg)) {
    throw new Error("expected a <text>BeadWeaver</text> element in lockup('horizontal', ...) output");
  }
  return svg.replace(textTag, outlinedTextPath(fg));
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const theme of ['light', 'dark']) {
    const svg = svgWithOutlinedText(theme);
    const outPath = path.join(OUT_DIR, `beadweaver-lockup-horizontal-${theme}.png`);
    await sharp(Buffer.from(svg), { density: DENSITY }).png().toFile(outPath);
    console.log('wrote', outPath);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
