'use strict';
// bw-jztx.17: the mutation lists are derived, not hand-kept. A fixture tree stands in for src/ and out/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lists = require('./derive-lists.js');

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-derive-lists-'));
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return root;
}

const PLAIN = '"use strict";\nexports.x = 1;\n';
const VSCODE = '"use strict";\nconst vscode = __importStar(require("vscode"));\nexports.x = 1;\n';
const LAZY = '"use strict";\nasync function f() {\n    const m = await Promise.resolve().then(() => __importStar(require("vscode")));\n}\n';

const base = () => ({
  'src/a.ts': '', 'out/a.js': PLAIN,
  'src/b.ts': '', 'out/b.js': VSCODE,
  'src/lazy.ts': '', 'out/lazy.js': LAZY,
  'src/views/zoom.ts': '', 'out/views/zoom.js': PLAIN,
  'src/types.d.ts': '',
  'src/test/helper.ts': '', 'out/test/helper.js': PLAIN,
  'out/test/suite/a.test.js': PLAIN,
  'out/test/suite/b.test.js': VSCODE,
  'out/test/suite/dispatch/retiredLabels.test.js': PLAIN,
  'out/test/suite/views/c.test.js': PLAIN,
});

test('mutate holds every vscode-free src module, not tests, d.ts or the stringified-webview modules', () => {
  const root = fixture(base());
  assert.deepEqual(lists.deriveMutate(root), ['src/a.ts', 'src/lazy.ts']);
});

test('adding a vscode-free module or test file needs no edit: the next derivation includes it (AC1)', async () => {
  const root = fixture(base());
  const before = await lists.deriveSpec(root, { probe: async () => true });
  assert.deepEqual(before.spec, ['out/test/suite/a.test.js', 'out/test/suite/views/c.test.js']);
  fs.writeFileSync(path.join(root, 'src/added.ts'), '');
  fs.writeFileSync(path.join(root, 'out/added.js'), PLAIN);
  fs.writeFileSync(path.join(root, 'out/test/suite/added.test.js'), PLAIN);
  assert.ok(lists.deriveMutate(root).includes('src/added.ts'));
  const after = await lists.deriveSpec(root, { probe: async () => true });
  assert.ok(after.spec.includes('out/test/suite/added.test.js'));
});

test('a candidate that fails plain mocha is left out of spec and reported', async () => {
  const root = fixture(base());
  const { spec, failed } = await lists.deriveSpec(root, { probe: async (_r, f) => !f.endsWith('c.test.js') });
  assert.deepEqual(spec, ['out/test/suite/a.test.js']);
  assert.deepEqual(failed, ['out/test/suite/views/c.test.js']);
});

test('a test file with a top-level vscode require is never probed', async () => {
  const root = fixture(base());
  const probed = [];
  await lists.deriveSpec(root, { probe: async (_r, f) => (probed.push(f), true) });
  assert.ok(!probed.some((f) => f.endsWith('b.test.js')));
  assert.ok(!probed.some((f) => f.endsWith('retiredLabels.test.js')));
});

test('a real passing file passes the probe and a throwing one does not (plain mocha, sealed)', async () => {
  const root = path.resolve(__dirname, '../..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-derive-probe-'));
  const ok = path.join(dir, 'ok.test.js');
  const bad = path.join(dir, 'bad.test.js');
  fs.writeFileSync(ok, "suite('s', () => { test('t', () => {}); });\n");
  fs.writeFileSync(bad, "throw new Error('does not load');\n");
  if (!fs.existsSync(path.join(root, 'out/test/suite/processGuard.js'))) return; // needs `tsc` output; prepare() makes it
  assert.equal(await lists.probeOne(root, ok), true);
  assert.equal(await lists.probeOne(root, bad), false);
});

test('strykerConfig reads the derived lists and the dispatch filter narrows mutate only', () => {
  const root = fixture({});
  fs.writeFileSync(
    path.join(root, lists.LISTS_FILE),
    JSON.stringify({ mutate: ['src/dispatch/x.ts', 'src/views/y.ts'], spec: ['out/test/suite/z.test.js'] }),
  );
  const cfg = lists.strykerConfig(root, { comment: 'c', mutateFilter: (m) => m.startsWith('src/dispatch/'), report: 'r' });
  assert.deepEqual(cfg.mutate, ['src/dispatch/x.ts']);
  assert.deepEqual(cfg.mochaOptions.spec, ['out/test/suite/z.test.js']);
  assert.equal(cfg.mochaOptions.grep, lists.GREP);
  assert.throws(() => lists.strykerConfig(fixture({}), { comment: 'c', mutateFilter: () => true, report: 'r' }), /derive-lists/);
});
