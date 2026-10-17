import * as assert from 'assert';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import { pathToFileURL } from 'url';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const COMPONENT_FILE = path.join(ROOT, 'webview', 'shared', 'BeadweaverMark.tsx');
const GEOMETRY_FILE = path.join(ROOT, 'webview', 'shared', 'markGeometry.ts');
const CSS_FILE = path.join(ROOT, 'webview', 'shared', 'beadweaverMark.css');
const GENERATE_MJS = path.join(ROOT, 'docs', 'design', 'source', 'logo', 'generate.mjs');
const FONT_FILE = path.join(ROOT, 'resources', 'fonts', 'IBMPlexSans-SemiBold.woff2');
const LICENSE_FILE = path.join(ROOT, 'resources', 'fonts', 'LICENSE.txt');
const FIXTURES = path.join(ROOT, 'src', 'test', 'fixtures', 'beadweaverMark');

type Size = 16 | 24 | 32 | 96;
const SIZES: Size[] = [16, 24, 32, 96];

/**
 * Compiles one webview/shared source file to an in-memory CommonJS module and loads it, resolving
 * bare imports (preact, preact/hooks) from the repo's real node_modules. webview/shared/ sits
 * outside this program's `rootDir` (src/), so it is bundled and loaded this way at test run time
 * rather than with a static `import`, which `tsc -p ./` would reject (TS6059).
 */
function loadWebviewModule(entryFile: string): any {
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  (mod as any)._compile(code, entryFile);
  return mod.exports;
}

/**
 * A real dynamic `import()`, not the `require()` TypeScript substitutes for it under
 * `module: "commonjs"` (which cannot load generate.mjs: ESM-only, `ERR_REQUIRE_ESM`). Wrapping it
 * in `new Function` hides the call from that transform, since it is parsed at runtime, not by tsc.
 */
const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;

const { BeadweaverMark } = loadWebviewModule(COMPONENT_FILE);
const { MARK_GEOMETRY } = loadWebviewModule(GEOMETRY_FILE);

/** The mask id is unique per instance (a module counter in BeadweaverMark.tsx); normalized here so
 * snapshots don't depend on how many marks rendered earlier in the same test process. */
function renderNormalized(size: Size, working: boolean): string {
  const svg: string = render(h(BeadweaverMark, { size, working }));
  return svg.replace(/bw-mark-\d+/g, 'MASK_ID');
}

/**
 * Derives the geometry generate.mjs's exported `mark()` actually produces for one size, by
 * parsing its real SVG output (never re-deriving its private `parts()`/`order()` math by hand),
 * in the same shape as `MARK_GEOMETRY[size]` in markGeometry.ts. The clockwise bead order comes
 * from the `working:true` markup's `<animate begin="Xs">` delays, sorted ascending.
 */
function extractGeometry(mark: (size: number, opts: Record<string, unknown>) => string, size: number) {
  const flat = mark(size, { fg: 'FG', bead: 'BEAD' });
  const working = mark(size, { fg: 'FG', bead: 'BEAD', working: 1 });

  const transform = /<g transform="([^"]+)">/.exec(flat)![1];

  const maskSection = flat.slice(flat.indexOf('<mask'), flat.indexOf('</mask>'));
  const rectRe = /<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"(?: rx="([-\d.]+)")? fill="([^"]+)"/g;
  const maskRects: Array<{ x: number; y: number; width: number; height: number; rx?: number; fill: string }> = [];
  let rm: RegExpExecArray | null;
  while ((rm = rectRe.exec(maskSection))) {
    maskRects.push({
      x: +rm[1],
      y: +rm[2],
      width: +rm[3],
      height: +rm[4],
      ...(rm[5] !== undefined ? { rx: +rm[5] } : {}),
      fill: rm[6],
    });
  }

  const afterDefs = flat.slice(flat.indexOf('</defs>'));
  const finalGStart = afterDefs.lastIndexOf('<g transform=');
  const finalG = afterDefs.slice(finalGStart, afterDefs.indexOf('</g>', finalGStart));
  const circleMatch = /<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)" fill="BEAD"\/>/.exec(finalG);
  const centreBead = circleMatch ? { cx: +circleMatch[1], cy: +circleMatch[2], r: +circleMatch[3] } : undefined;

  const workingAfterDefs = working.slice(working.indexOf('</defs>'));
  const workingFinalGStart = workingAfterDefs.lastIndexOf('<g transform=');
  const workingFinalG = workingAfterDefs.slice(workingFinalGStart, workingAfterDefs.indexOf('</svg>'));
  let beads: Array<{ x: number; y: number; width: number; height: number }> = [];
  if (!circleMatch) {
    const beadRe =
      /<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)" rx="([-\d.]+)" fill="BEAD" opacity="0"><animate attributeName="opacity" values="0;1;1;0;0" keyTimes="0;\.1;\.3;\.5;1" dur="2s" begin="([\d.]+)s" repeatCount="indefinite"\/><\/rect>/g;
    const found: Array<{ x: number; y: number; width: number; height: number; begin: number }> = [];
    let bm: RegExpExecArray | null;
    while ((bm = beadRe.exec(workingFinalG))) {
      found.push({ x: +bm[1], y: +bm[2], width: +bm[3], height: +bm[4], begin: +bm[6] });
    }
    found.sort((a, b) => a.begin - b.begin);
    beads = found.map(({ x, y, width, height }) => ({ x, y, width, height }));
  }

  return { size, transform, maskRects, beads, ...(centreBead ? { centreBead } : {}) };
}

suite('BeadweaverMark component: committed snapshots', () => {
  for (const size of SIZES) {
    for (const working of [false, true]) {
      test(`BeadweaverMark size=${size} working=${working} matches its committed snapshot`, () => {
        const fixture = path.join(FIXTURES, `${size}-${working ? 'working' : 'idle'}.svg`);
        const expected = fs.readFileSync(fixture, 'utf8').replace(/\n$/, '');
        assert.strictEqual(renderNormalized(size, working), expected);
      });
    }
  }
});

suite('BeadweaverMark component: geometry', () => {
  test('16px renders exactly one centre bead and no thread beads', () => {
    const svg = renderNormalized(16, false);
    assert.strictEqual((svg.match(/<circle/g) ?? []).length, 1, 'exactly one centre bead circle');
    assert.strictEqual((svg.match(/<rect class="bw-bead"/g) ?? []).length, 0, 'no thread-bead rects at 16px');
  });

  test('each size is drawn from its own DRAWING entry, not scaled from another', () => {
    for (const size of SIZES) {
      const svg = renderNormalized(size, false);
      assert.match(svg, new RegExp(`viewBox="0 0 ${size} ${size}"`), `size ${size} has its own viewBox`);
    }
    const widths = SIZES.map((size) => {
      const svg = renderNormalized(size, false);
      return Number(/<rect class="bw-thread" width="([\d.]+)"/.exec(svg)?.[1]);
    });
    assert.deepStrictEqual(widths, SIZES, 'the full-canvas thread rect is drawn at each size\'s own width, not a scaled copy');
  });

  test('markGeometry.ts deep-equals what docs/design/source/logo/generate.mjs produces (drift check)', async () => {
    const { mark } = await dynamicImport(pathToFileURL(GENERATE_MJS).href);
    for (const size of SIZES) {
      assert.deepStrictEqual(MARK_GEOMETRY[size], extractGeometry(mark, size), `size ${size} drifted from generate.mjs`);
    }
  });

  test('with reduced motion on, every bead is at full bead colour and opacity with no animation', () => {
    const css = fs.readFileSync(CSS_FILE, 'utf8');
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}\s*$/.exec(css)?.[1] ?? '';
    assert.match(reduced, /\.bw-bead-rest\s*\{[^}]*display:\s*none/, 'the dimmed rest layer is hidden');
    assert.match(reduced, /\.bw-bead-lit\s*\{[^}]*opacity:\s*1/, 'the lit layer is forced to full opacity');
    assert.match(reduced, /\.bw-bead-lit\s*\{[^}]*animation:\s*none/, "the lit layer's animation is turned off");
  });

  test('two instances on the same page get different mask ids', () => {
    const a = render(h(BeadweaverMark, { size: 24, working: false })) as string;
    const b = render(h(BeadweaverMark, { size: 24, working: false })) as string;
    const idOf = (svg: string) => /id="(bw-mark-\d+)"/.exec(svg)?.[1];
    assert.ok(idOf(a) && idOf(b) && idOf(a) !== idOf(b), 'each instance gets its own mask id');
  });
});

suite('Plex licence (IBM Plex Sans font)', () => {
  test('resources/fonts/IBMPlexSans-SemiBold.woff2 has the SHA-256 of the @ibm/plex-sans@1.1.0 file, with LICENSE.txt beside it', () => {
    // sha256sum of fonts/complete/woff2/IBMPlexSans-SemiBold.woff2 inside the @ibm/plex-sans@1.1.0 npm tarball.
    const EXPECTED_SHA256 = 'f78048030eab62e860efa39a0df79e2e5581bf122eb95b9bc42c0b8a4988d205';
    const fontHash = crypto.createHash('sha256').update(fs.readFileSync(FONT_FILE)).digest('hex');
    assert.strictEqual(fontHash, EXPECTED_SHA256, 'resources/fonts/IBMPlexSans-SemiBold.woff2 must be the unmodified @ibm/plex-sans@1.1.0 file');
    assert.ok(fs.existsSync(LICENSE_FILE), 'LICENSE.txt is present beside the font');
  });
});
