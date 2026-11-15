import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * view-spawns (bw-whek, docs/design/architecture.md Rules): a view never spawns a process. This scans the non-test
 * files under src/views for an import or require of `child_process` / `node:child_process`. There is no allowance:
 * a view that needs git or another process goes through a dispatch or backend module.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..');

const SPAWN_IMPORT = /(?:\bfrom|\bimport|\brequire\s*\()\s*['"](?:node:)?child_process['"]/;

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      tsFiles(p, out);
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** Every non-test file under `<srcDir>/views` that imports child_process. */
export function viewSpawnViolations(srcDir: string): string[] {
  const views = path.join(srcDir, 'views');
  if (!fs.existsSync(views)) { return []; }
  return tsFiles(views)
    .filter((f) => SPAWN_IMPORT.test(fs.readFileSync(f, 'utf8')))
    .map((f) => `${path.relative(srcDir, f).split(path.sep).join('/')} imports child_process (views must not spawn processes)`);
}

suite('view-spawns (bw-whek)', () => {
  test('view-spawns: no file under src/views imports child_process', () => {
    assert.deepStrictEqual(viewSpawnViolations(path.join(ROOT, 'src')), []);
  });

  test('view-spawns: a planted fixture is caught, in both import spellings and a nested folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-viewspawns-'));
    try {
      fs.mkdirSync(path.join(dir, 'views', 'sub'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'dispatch'));
      fs.writeFileSync(path.join(dir, 'views', 'a.ts'), "import { execFile } from 'child_process';\nexport const a = execFile;\n");
      fs.writeFileSync(path.join(dir, 'views', 'sub', 'b.ts'), "import { spawn } from 'node:child_process';\nexport const b = spawn;\n");
      fs.writeFileSync(path.join(dir, 'views', 'ok.ts'), "import * as path from 'path';\nexport const ok = path;\n");
      fs.writeFileSync(path.join(dir, 'dispatch', 'd.ts'), "import { execFile } from 'child_process';\nexport const d = execFile;\n");
      assert.deepStrictEqual(viewSpawnViolations(dir), [
        'views/a.ts imports child_process (views must not spawn processes)',
        'views/sub/b.ts imports child_process (views must not spawn processes)',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
