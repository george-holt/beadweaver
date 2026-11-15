import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Layering (bw-hsmx, docs/design/architecture.md): a lower layer never imports a higher one. `backend` is lowest, then
 * `dispatch`, then `views`. This walks the import graph of the non-test files under src/ and names every edge that points up.
 * A new edge that must point up is a design change, not an exception to add here.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..');

/** Lower layer → the top-level src directories it must not import. */
export const FORBIDDEN: Readonly<Record<string, readonly string[]>> = {
  backend: ['dispatch', 'views'],
  dispatch: ['views'],
};

const SPEC = /(?:\bfrom|\bimport|\brequire\s*\()\s*['"](\.{1,2}\/[^'"]*)['"]/g;

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'test') { tsFiles(p, out); }
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** Every relative import in a non-test file of `srcDir` that crosses from a lower layer into a forbidden one. */
export function layeringViolations(srcDir: string): string[] {
  const bad: string[] = [];
  for (const file of tsFiles(srcDir)) {
    const layer = path.relative(srcDir, file).split(path.sep)[0];
    const banned = FORBIDDEN[layer];
    if (banned === undefined) { continue; }
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(SPEC)) {
      const target = path.relative(srcDir, path.resolve(path.dirname(file), m[1])).split(path.sep)[0];
      if (banned.includes(target)) {
        bad.push(`${path.relative(srcDir, file).split(path.sep).join('/')} imports ${m[1]} (${layer} must not import ${target})`);
      }
    }
  }
  return bad;
}

suite('layering (bw-hsmx)', () => {
  test('no backend file imports dispatch or views, and no dispatch file imports views', () => {
    assert.deepStrictEqual(layeringViolations(path.join(ROOT, 'src')), []);
  });

  test('a planted fixture is caught: dispatch → views and backend → dispatch', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-layering-'));
    try {
      for (const d of ['dispatch', 'backend', 'views']) { fs.mkdirSync(path.join(dir, d)); }
      fs.writeFileSync(path.join(dir, 'views', 'v.ts'), 'export const v = 1;\n');
      fs.writeFileSync(path.join(dir, 'dispatch', 'd.ts'), "import { v } from '../views/v';\nexport const d = v;\n");
      fs.writeFileSync(path.join(dir, 'backend', 'b.ts'), "import { d } from '../dispatch/d';\nexport const b = d;\n");
      fs.writeFileSync(path.join(dir, 'backend', 'ok.ts'), "import { b } from './b';\nexport const ok = b;\n");
      assert.deepStrictEqual(layeringViolations(dir), [
        'backend/b.ts imports ../dispatch/d (backend must not import dispatch)',
        'dispatch/d.ts imports ../views/v (dispatch must not import views)',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
