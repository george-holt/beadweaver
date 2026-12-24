'use strict';
// Run: node --test scripts/run-selected.test.js   (starts no process: it checks the plan, not a run)
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { plan } = require('./run-selected.js');

const ROOT = path.resolve(__dirname, '..');

test('host: one VS Code run, narrowed by BW_TEST_FILES to the compiled copies of the files', () => {
  const [run] = plan('host', ['src/test/suite/views/a.test.ts', 'src/test/suite/b.test.ts']);
  assert.deepStrictEqual(run.argv.slice(1), ['node', './out/test/runTest.js', '--tier=unit']);
  assert.strictEqual(run.env.BW_TEST_FILES, [path.join(ROOT, 'out/test/suite/views/a.test.js'), path.join(ROOT, 'out/test/suite/b.test.js')].join(','));
});

test('integration: the plain-node runner, narrowed by BW_INTEGRATION_FILES; contracts too', () => {
  const [run] = plan('integration', ['src/test/integration/x.test.ts', 'src/test/contracts/y.real.test.ts']);
  assert.match(run.argv[0], /run-integration\.js$/);
  assert.strictEqual(run.env.BW_INTEGRATION_FILES, [path.join(ROOT, 'out/test/integration/x.test.js'), path.join(ROOT, 'out/test/contracts/y.real.test.js')].join(','));
});

test('tooling: the script runner, narrowed by BW_SCRIPT_TEST_FILES; kit: one pooled run of the named files', () => {
  const [tool] = plan('tooling', ['scripts/a.test.js']);
  assert.strictEqual(tool.env.BW_SCRIPT_TEST_FILES, path.join(ROOT, 'scripts/a.test.js'));
  const kit = plan('kit', ['kit/test/test-a.js', 'kit/test/test-b.js']);
  // bw-ylpcq: one file at a time took 30 minutes for the whole tier, past verify's limit; run-all.js pools them.
  assert.strictEqual(kit.length, 1);
  assert.deepStrictEqual(kit[0].argv.slice(1), ['node', 'kit/test/run-all.js', 'kit/test/test-a.js', 'kit/test/test-b.js']);
});

test('an unknown tier throws', () => {
  assert.throws(() => plan('e2e', ['x']), /unknown tier "e2e"/);
});
