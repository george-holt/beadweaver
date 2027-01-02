'use strict';
// Run: node --test scripts/select-tests.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selectTests, buildGraph, select, format } = require('./select-tests.js');

const universe = {
  integration: ['src/test/integration/a.test.ts', 'src/test/integration/b.test.ts', 'src/test/contracts/c.real.test.ts'],
  kit: ['kit/test/test-one.js', 'kit/test/test-two.js'],
  tooling: ['scripts/tool.test.js', 'scripts/other.test.js'],
};
const deps = {
  'src/test/integration/a.test.ts': ['src/mergeQueue.ts'],
  'src/test/integration/b.test.ts': ['src/other.ts'],
  'src/test/contracts/c.real.test.ts': ['src/test/contracts/world.ts'],
  'src/test/contracts/world.ts': ['src/deep.ts'],
  'src/mergeQueue.ts': ['src/util.ts'],
  'src/util.ts': [],
  'src/other.ts': [],
  'src/deep.ts': [],
  'src/orphan.ts': [],
  'scripts/tool.js': [],
  'scripts/tool.test.js': ['scripts/tool.js'],
  'scripts/other.test.js': ['scripts/helper.js'],
  'scripts/helper.js': [],
  'kit/hooks/h.js': [],
  'kit/test/test-one.js': [],
  'kit/test/test-two.js': [],
};
const run = (changed, exists) => selectTests({ changed, universe, deps, exists });
const files = (r) => r.selected.map((s) => s.file);

test('AC1: changed files list the integration tests that reach them, with a reason each', () => {
  const r = run(['src/util.ts']);
  assert.strictEqual(r.everything, false);
  assert.deepStrictEqual(files(r), ['src/test/integration/a.test.ts']);
  assert.match(r.selected[0].reasons[0], /src\/util\.ts: reached via src\/test\/integration\/a\.test\.ts -> src\/mergeQueue\.ts -> src\/util\.ts/);
  assert.strictEqual(r.selected[0].tier, 'integration');
  assert.match(format(r), /because src\/util\.ts/);
});

test('AC1: a dependency reached only through a shared module still selects the tests behind it', () => {
  assert.deepStrictEqual(files(run(['src/deep.ts'])), ['src/test/contracts/c.real.test.ts']);
});

test('AC1: two changes selecting one test give it both reasons once each', () => {
  const r = run(['src/util.ts', 'src/mergeQueue.ts', 'src/util.ts']);
  assert.deepStrictEqual(files(r), ['src/test/integration/a.test.ts']);
  assert.strictEqual(r.selected[0].reasons.length, 2);
});

test('kit/ selects the kit tests by prefix; a scripts file selects the test beside it and importers', () => {
  assert.deepStrictEqual(files(run(['kit/hooks/h.js'])), ['kit/test/test-one.js', 'kit/test/test-two.js']);
  assert.deepStrictEqual(files(run(['scripts/tool.js'])), ['scripts/tool.test.js']);
  assert.deepStrictEqual(files(run(['scripts/helper.js'])), ['scripts/other.test.js']);
});

test('a code file no test reaches selects nothing', () => {
  assert.deepStrictEqual(run(['src/orphan.ts']), { everything: false, everythingBecause: [], selected: [] });
});

test('AC2: docs-only and film-only changes select no integration tests', () => {
  for (const changed of [['docs/design/x.md'], ['docs/demos/bw-1/shot.png'], ['video/a.mp4'], ['README.md', 'docs/decisions.md'], ['media/icon.png']]) {
    const r = run(changed);
    assert.strictEqual(r.everything, false, changed.join());
    assert.deepStrictEqual(r.selected, [], changed.join());
  }
  assert.strictEqual(format(run(['docs/x.md'])), 'no integration, kit or tooling tests selected');
});

test('AC3: a change the mapping cannot place selects every integration test', () => {
  for (const changed of [['package.json'], ['package-lock.json'], ['tsconfig.json'], ['esbuild.js'], ['mystery.bin'], ['src/test/fakes/fakeBd.ts'], ['src/ghost.ts']]) {
    const r = run(changed);
    assert.strictEqual(r.everything, true, changed.join());
    assert.deepStrictEqual(files(r).sort(), [...universe.integration, ...universe.kit, ...universe.tooling].sort(), changed.join());
    assert.match(r.selected[0].reasons[0], /^everything: /);
  }
  // alongside a placeable change, an unplaceable one still wins
  assert.strictEqual(run(['src/util.ts', 'package.json']).everything, true);
});

test('AC4: a changed test file selects itself', () => {
  assert.deepStrictEqual(files(run(['src/test/integration/b.test.ts'])), ['src/test/integration/b.test.ts']);
  assert.deepStrictEqual(files(run(['kit/test/test-two.js'])), ['kit/test/test-two.js']);
  assert.deepStrictEqual(files(run(['scripts/other.test.js'])), ['scripts/other.test.js']);
  assert.match(run(['src/test/integration/b.test.ts']).selected[0].reasons[0], /changed test file/);
});

test('a deleted test file selects nothing, and does not trip the fail-safe', () => {
  const r = run(['src/test/integration/gone.test.ts'], () => false);
  assert.deepStrictEqual(r, { everything: false, everythingBecause: [], selected: [] });
});

test('bw-qhkb.5: host tests (suite files that load vscode) are selected by what they reach; a vscode-free suite file is unit', () => {
  const hostUniverse = { ...universe, host: ['src/test/suite/views/screen.test.ts'] };
  const hostDeps = { ...deps, 'src/test/suite/views/screen.test.ts': ['src/views/screen.ts'], 'src/views/screen.ts': [], 'src/test/suite/plain.test.ts': ['src/views/screen.ts'] };
  const r = selectTests({ changed: ['src/views/screen.ts'], universe: hostUniverse, deps: hostDeps });
  assert.deepStrictEqual(r.selected.map((s) => [s.tier, s.file]), [['host', 'src/test/suite/views/screen.test.ts']]);
  assert.match(r.selected[0].reasons[0], /src\/views\/screen\.ts: reached via src\/test\/suite\/views\/screen\.test\.ts -> src\/views\/screen\.ts/);
  // a changed host test selects itself; a changed unit suite file selects nothing and is not "unplaceable"
  assert.deepStrictEqual(selectTests({ changed: ['src/test/suite/views/screen.test.ts'], universe: hostUniverse, deps: hostDeps }).selected.map((s) => s.file), ['src/test/suite/views/screen.test.ts']);
  assert.deepStrictEqual(selectTests({ changed: ['src/test/suite/plain.test.ts'], universe: hostUniverse, deps: hostDeps }), { everything: false, everythingBecause: [], selected: [] });
  // out/ not built: the host tests cannot be told apart, so a code change selects everything, prose still nothing
  assert.strictEqual(selectTests({ changed: ['src/views/screen.ts'], universe, deps: hostDeps, hostUnknown: true }).everything, true);
  assert.strictEqual(selectTests({ changed: ['docs/a.md'], universe, deps: hostDeps, hostUnknown: true }).everything, false);
});

test('buildGraph reads imports, requires and index files from disk', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-select-tests-'));
  try {
    const put = (f, body) => {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), body);
    };
    put('src/lib/index.ts', 'export const x = 1;');
    put('src/a.ts', "import { x } from './lib';\nimport type { Y } from './b.js';");
    put('src/b.ts', 'export type Y = 1;');
    put('src/test/integration/t.test.ts', "import './../../a';\nconst z = require('../../../scripts/s');");
    put('scripts/s.js', "const p = require('node:path'); module.exports = 1;");
    const g = buildGraph(root);
    assert.deepStrictEqual(g.universe.integration, ['src/test/integration/t.test.ts']);
    assert.deepStrictEqual(g.deps['src/a.ts'].sort(), ['src/b.ts', 'src/lib/index.ts']);
    assert.deepStrictEqual(g.deps['src/test/integration/t.test.ts'].sort(), ['scripts/s.js', 'src/a.ts']);
    const r = select({ changed: ['src/lib/index.ts'], root });
    assert.deepStrictEqual(files(r), ['src/test/integration/t.test.ts']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the real repo graph finds the integration tests and places a src file they import', () => {
  const g = buildGraph();
  assert.ok(g.universe.integration.length > 20);
  assert.ok(g.universe.kit.length > 20);
  // out/ may or may not be built here, which decides `hostUnknown`; the reach of an integration test does not depend on it
  const r = selectTests({ changed: ['src/dispatch/mergeQueue.ts'], universe: g.universe, deps: g.deps });
  assert.strictEqual(r.everything, false);
  assert.ok(files(r).includes('src/test/integration/mergeQueue.test.ts'));
});

test('bw-rhme: a kit change selects every kit file the shards hold, and the selector and the shards list the same integration files', () => {
  const { allFiles } = require('./test-shards.js');
  const g = buildGraph();
  const r = selectTests({ changed: ['kit/hooks/bd-id.js'], universe: g.universe, deps: g.deps });
  assert.deepStrictEqual(r.selected.filter((s) => s.tier === 'kit').map((s) => s.file).sort(), allFiles('kit'));
  assert.deepStrictEqual([...g.universe.integration].sort(), allFiles('integration'));
});
