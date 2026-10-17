import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';

interface Manifest {
  icon: string;
  contributes: { viewsContainers: { activitybar: { icon: string }[] } };
}

// out/test/suite/views -> repo root
const ROOT = path.resolve(__dirname, '../../../../');
const LOGO_DIR = path.join(ROOT, 'resources', 'logo');
const GENERATE_PATH = path.join(ROOT, 'docs', 'design', 'source', 'logo', 'generate.mjs');

const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

type Generate = {
  mark(size: number, opts: { fg: string; bead: string }): string;
  COLOR: { ink: string; paper: string; dark: string; light: string; blue: string; blueOnDark: string };
};

// A plain `await import(expr)` gets downleveled by tsc (module: commonjs) into a `require()`
// call, which can't load an ESM-only .mjs file. Going through `Function` keeps it a real,
// native dynamic import.
const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<unknown>;

async function loadGenerate(): Promise<Generate> {
  return (await dynamicImport(pathToFileURL(GENERATE_PATH).href)) as Generate;
}

const FILES: { file: string; size: number; variant: (c: Generate['COLOR']) => { fg: string; bead: string } }[] = [
  { file: 'beadweaver-24-mono.svg', size: 24, variant: () => ({ fg: 'currentColor', bead: 'currentColor' }) },
  { file: 'beadweaver-16-color-light.svg', size: 16, variant: (c) => ({ fg: c.ink, bead: c.blue }) },
  { file: 'beadweaver-16-color-dark.svg', size: 16, variant: (c) => ({ fg: c.light, bead: c.blueOnDark }) },
];

suite('logo assets', () => {
  test('each committed SVG equals mark(size, variant) from generate.mjs byte for byte', async () => {
    const gen = await loadGenerate();
    for (const { file, size, variant } of FILES) {
      const committed = fs.readFileSync(path.join(LOGO_DIR, file), 'utf8');
      const expected = gen.mark(size, variant(gen.COLOR));
      assert.strictEqual(committed, expected, `${file} does not match a fresh generate.mjs run`);
    }
  });

  test('the 16 px files have exactly one centre bead circle and no bead rect', () => {
    for (const file of ['beadweaver-16-color-light.svg', 'beadweaver-16-color-dark.svg']) {
      const svg = fs.readFileSync(path.join(LOGO_DIR, file), 'utf8');
      const circles = svg.match(/<circle\b/g) ?? [];
      assert.strictEqual(circles.length, 1, `${file}: expected exactly one <circle>, found ${circles.length}`);
      // The mask's own rects (threads) and the one masked background rect aren't beads; only
      // the <g> drawn after them can hold bead shapes.
      const afterDefs = svg.split('</defs>')[1].replace(/^<rect[^>]*\/>/, '');
      const beadRects = afterDefs.match(/<rect\b/g) ?? [];
      assert.strictEqual(beadRects.length, 0, `${file}: expected no bead <rect>, found ${beadRects.length}`);
    }
  });

  test('package.json icon and the activity-bar icon point at existing files in resources/logo/', () => {
    const iconPath = path.join(ROOT, manifest.icon);
    assert.ok(fs.existsSync(iconPath), `package.json icon does not exist: ${manifest.icon}`);
    assert.ok(iconPath.startsWith(LOGO_DIR), `package.json icon is not under resources/logo/: ${manifest.icon}`);

    const activityBarIcon = manifest.contributes.viewsContainers.activitybar[0].icon;
    const activityBarIconPath = path.join(ROOT, activityBarIcon);
    assert.ok(fs.existsSync(activityBarIconPath), `activity-bar icon does not exist: ${activityBarIcon}`);
    assert.ok(activityBarIconPath.startsWith(LOGO_DIR), `activity-bar icon is not under resources/logo/: ${activityBarIcon}`);
  });
});
