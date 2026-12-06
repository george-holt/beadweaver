import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/**
 * bw-ecuc AC3: no test file starts bd through a shell on its own. On Windows `bd` is an npm launcher (bd.cmd), and
 * a shell plus node in front of bd.exe costs about 0.9 s per call; src/test/fakes/realBd.ts finds bd.exe and
 * spawns it with plain argv. A test file that names `bd` and also passes `shell:` to a spawn is the shape this
 * catches.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..');

/** Test files that name bd and use `shell:` for something that is not starting the real bd. */
const ALLOWED: Record<string, string> = {
  'scripts/demo/promo/bd-timing.test.js': 'spawns a fake bd.cmd shim on purpose, to measure the shim itself',
};

function testFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name === 'node_modules' || e.name === 'corpus' ? [] : testFiles(p);
    }
    return /(\.test\.(ts|js)|\.real\.test\.ts|[\\/]test-[\w.-]+\.js)$/.test(p) ? [p] : [];
  });
}

/** Lines of a test file that start bd through a shell: a `shell:` option in a file that spawns `'bd'`. */
export function shellBdLines(text: string): number[] {
  if (!/(?:spawnSync|spawn|execFileSync|execFile)\(\s*(?:cmd|command|bin)?\s*,?\s*['"]?bd['"]/.test(text) && !/['"]bd['"]\s*,/.test(text)) {
    return [];
  }
  return text
    .split(/\r?\n/)
    .map((line, i) => (/\bshell\s*:\s*(?!false\b)/.test(line) || /\bshell\s*[,}]/.test(line) ? i + 1 : 0))
    .filter(Boolean);
}

suite('no test starts bd through a shell (bw-ecuc)', () => {
  test('AC3 the scan itself flags a shell spawn of bd and passes the helper form', () => {
    assert.deepStrictEqual(shellBdLines("execFileSync('bd', ['x'], { shell: process.platform === 'win32' });"), [1]);
    assert.deepStrictEqual(shellBdLines("spawnSync('bd', args, { cwd, shell: true });"), [1]);
    assert.deepStrictEqual(shellBdLines("runBd(['x'], { cwd });\nconst a = 'bd', b = 1;"), []);
    assert.deepStrictEqual(shellBdLines("spawnSync('git', ['x'], { shell: true });"), []);
  });

  test('AC3 no test file under src/test, kit/test or scripts passes shell: to a bd spawn', () => {
    const files = [
      ...testFiles(path.join(ROOT, 'src', 'test', 'integration')),
      ...testFiles(path.join(ROOT, 'src', 'test', 'contracts')),
      ...testFiles(path.join(ROOT, 'src', 'test', 'suite')),
      ...testFiles(path.join(ROOT, 'kit', 'test')),
      ...testFiles(path.join(ROOT, 'scripts')),
    ].filter((f) => !/realBd(Lint)?\.test/.test(f)); // these two name `shell:` as the thing under test
    assert.ok(files.length > 50, `scan found only ${files.length} test files`);
    const offenders = files
      .map((f) => ({ rel: path.relative(ROOT, f).replace(/\\/g, '/'), lines: shellBdLines(fs.readFileSync(f, 'utf8')) }))
      .filter((o) => o.lines.length > 0 && !(o.rel in ALLOWED))
      .map((o) => `${o.rel}:${o.lines.join(',')}`);
    assert.deepStrictEqual(offenders, [], `use runBd/bdSpawn from src/test/fakes/realBd.ts (docs/testing.md): ${offenders.join('; ')}`);
  });
});
