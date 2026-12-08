'use strict';
// Run: node --test scripts/coverage-summary.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { parseLcov, summarize, formatSummary, listWebviewFiles } = require('./coverage-summary.js');

const ROOT = path.resolve('/repo');

// One loaded file (8 of 10 lines), one no test ever loaded (c8 --all writes it with LH:0), one webview file.
const LCOV = [
  'TN:',
  `SF:${path.join(ROOT, 'src', 'loaded.ts')}`,
  'DA:1,1',
  'LF:10',
  'LH:8',
  'end_of_record',
  'TN:',
  `SF:${path.join(ROOT, 'src', 'unloaded.ts')}`,
  'DA:1,0',
  'LF:30',
  'LH:0',
  'end_of_record',
  'TN:',
  `SF:${path.join(ROOT, 'webview', 'dispatch', 'strip.tsx')}`,
  'LF:50',
  'LH:0',
  'end_of_record',
  '',
].join('\n');

test('parseLcov reads each record as a repo-relative path with lines found and hit', () => {
  assert.deepStrictEqual(parseLcov(LCOV, ROOT), [
    { file: 'src/loaded.ts', found: 10, hit: 8 },
    { file: 'src/unloaded.ts', found: 30, hit: 0 },
    { file: 'webview/dispatch/strip.tsx', found: 50, hit: 0 },
  ]);
});

test('a file no test loads counts at 0% in the total instead of dropping out of it', () => {
  const s = summarize(parseLcov(LCOV, ROOT), []);
  assert.deepStrictEqual(s.total, { found: 40, hit: 8, pct: 20 });
  assert.deepStrictEqual(s.unloaded, ['src/unloaded.ts']);
  assert.match(formatSummary(s), /Total: 20\.00% of lines \(8\/40\)/);
  assert.match(formatSummary(s), /At 0%, loaded by no test: 1 file\n {2}src\/unloaded\.ts/);
});

test('a loaded file c8 --all also wrote as an empty record (Windows drive-letter case) merges by line, not doubled', () => {
  // c8 --all adds an empty report for every src file, loaded or not (its loaded-file index holds the bundle,
  // dist/extension.js, not the sources it maps to); on Windows the two copies keep apart as `c:` vs `C:`.
  const dup = [
    `SF:${path.join(ROOT, 'src', 'a.ts')}`, 'DA:1,0', 'DA:2,0', 'DA:3,0', 'LF:3', 'LH:0', 'end_of_record',
    `SF:${path.join(ROOT, 'src', 'a.ts')}`, 'DA:1,4', 'DA:2,0', 'DA:3,1', 'LF:3', 'LH:2', 'end_of_record',
  ].join('\n');
  const records = parseLcov(dup, ROOT);
  assert.deepStrictEqual(records, [{ file: 'src/a.ts', found: 3, hit: 2 }]);
  assert.deepStrictEqual(summarize(records, []).unloaded, []);
});

test('webview files get their own Not measured line, kept out of the total', () => {
  const s = summarize(parseLcov(LCOV, ROOT), ['webview/dispatch/strip.tsx', 'webview/shared/markGeometry.ts']);
  assert.strictEqual(s.total.found, 40, 'the webview record is not in the total');
  assert.deepStrictEqual(s.webview, ['webview/dispatch/strip.tsx', 'webview/shared/markGeometry.ts']);
  const out = formatSummary(s);
  assert.match(out, /Not measured \(webview, runs in a browser frame\): 2 files\n {2}webview\/dispatch\/strip\.tsx\n {2}webview\/shared\/markGeometry\.ts/);
});

test('an empty lcov reports 0% rather than NaN', () => {
  const s = summarize([], []);
  assert.deepStrictEqual(s.total, { found: 0, hit: 0, pct: 0 });
});

test('--run prints the summary even when the wrapped test command fails, and exits with its code', () => {
  // test:coverage wraps the suite this way: a red suite (main has failing tests) must still print the total.
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-covsum-'));
  try {
    const lcov = path.join(dir, 'lcov.info');
    fs.writeFileSync(lcov, LCOV);
    const r = spawnSync(
      process.execPath,
      [path.join(__dirname, 'coverage-summary.js'), '--lcov', lcov, '--run', 'node', '-e', 'console.log("suite ran"); process.exit(3)'],
      { encoding: 'utf8' },
    );
    assert.strictEqual(r.status, 3);
    assert.match(r.stdout, /suite ran[\s\S]*Total: /);
    assert.match(r.stdout, /Not measured \(webview, runs in a browser frame\): /);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function istanbulFile(file, hits) {
  const statementMap = {};
  const s = {};
  hits.forEach((h, i) => {
    statementMap[i] = { start: { line: i + 1, column: 0 }, end: { line: i + 1, column: 5 } };
    s[i] = h;
  });
  return { path: file, statementMap, s, fnMap: {}, f: {}, branchMap: {}, b: {} };
}

test('normalizeCoveragePath gives one spelling to file:///c:/, c:\\ and C:\\ forms', () => {
  const { normalizeCoveragePath } = require('./coverage-summary.js');
  // A backslash is a separator only where path is win32; elsewhere the forward-slash spellings are the ones that must agree (bw-ufnv).
  const want = normalizeCoveragePath(process.platform === 'win32' ? 'C:\\r\\src\\a.ts' : 'C:/r/src/a.ts');
  if (process.platform === 'win32') assert.strictEqual(normalizeCoveragePath('c:\\r\\src\\a.ts'), want);
  assert.strictEqual(normalizeCoveragePath('c:/r/src/a.ts'), want);
  assert.strictEqual(normalizeCoveragePath('file:///c:/r/src/a.ts'), want);
  assert.strictEqual(normalizeCoveragePath('/r/src/a.ts'), path.normalize('/r/src/a.ts'));
});

test('mergeCoverageJson + writeReports: a file keyed twice by drive-letter case is one lcov record and one html row', () => {
  const { mergeCoverageJson, writeReports } = require('./coverage-summary.js');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-covsum-'));
  try {
    const map = mergeCoverageJson({
      'C:\\r\\src\\a.ts': istanbulFile('C:\\r\\src\\a.ts', [0, 0, 0, 0]),
      'c:\\r\\src\\a.ts': istanbulFile('c:\\r\\src\\a.ts', [3, 0, 1, 0]),
      'C:\\r\\src\\b.ts': istanbulFile('C:\\r\\src\\b.ts', [0, 0]),
    });
    assert.strictEqual(map.files().length, 2);
    writeReports(map, dir);
    const lcov = fs.readFileSync(path.join(dir, 'lcov.info'), 'utf8');
    assert.strictEqual((lcov.match(/^SF:/gm) || []).length, 2);
    const s = summarize(parseLcov(lcov, path.resolve('C:\\r')), []);
    assert.deepStrictEqual(s.total, { found: 6, hit: 2, pct: 33.33 });
    assert.ok(fs.existsSync(path.join(dir, 'index.html')));
    assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /33\.33%/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('listWebviewFiles lists webview .ts/.tsx sources, repo-relative and sorted, skipping .d.ts', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-covsum-'));
  try {
    fs.mkdirSync(path.join(dir, 'webview', 'b'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'webview', 'a'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'webview', 'b', 'x.tsx'), '');
    fs.writeFileSync(path.join(dir, 'webview', 'a', 'y.ts'), '');
    fs.writeFileSync(path.join(dir, 'webview', 'a', 'types.d.ts'), '');
    fs.writeFileSync(path.join(dir, 'webview', 'tsconfig.json'), '{}');
    assert.deepStrictEqual(listWebviewFiles(dir), ['webview/a/y.ts', 'webview/b/x.tsx']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
