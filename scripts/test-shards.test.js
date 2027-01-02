'use strict';
// Run: node --test scripts/test-shards.test.js   (needs out/ from `npm run compile:tests`; starts no process)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { SHARDS, allFiles, shardFiles, splitFiles, load } = require('./test-shards.js');
const { discoverFiles } = require('./run-integration.js');
const runAll = require('../kit/test/run-all.js');
const pkg = require('../package.json');

const ROOT = path.resolve(__dirname, '..');
const compiled = (f) => path.join(ROOT, 'out', f.replace(/^src\//, '').replace(/\.ts$/, '.js'));

/** What the whole-suite command runs, in the repo-relative source names the shards use. */
const before = {
  integration: () => discoverFiles().map((f) => path.relative(path.join(ROOT, 'out'), f).split(path.sep).join('/')).map((f) => `src/${f.replace(/\.js$/, '.ts')}`),
  kit: () => runAll.testFiles().map((f) => `kit/test/${f}`),
};

for (const tier of ['integration', 'kit']) {
  test(`${tier}: every file the whole suite runs is in exactly one shard`, () => {
    const all = before[tier]().sort();
    assert.ok(all.length > 30, `the whole ${tier} suite was found (${all.length} files)`);
    const after = [];
    for (let i = 1; i <= SHARDS[tier]; i++) {
      const files = shardFiles(tier, i, SHARDS[tier]);
      assert.ok(files.length > 0, `shard ${i} is not empty`);
      after.push(...files);
    }
    assert.deepStrictEqual(after.sort(), all);
    if (tier === 'integration') for (const f of all) assert.ok(fs.existsSync(compiled(f)), `${f} is compiled`);
  });

  test(`${tier}: package.json has one command per shard`, () => {
    const names = Object.keys(pkg.scripts).filter((n) => new RegExp(`^test:${tier}:\\d+$`).test(n));
    assert.strictEqual(names.length, SHARDS[tier]);
    for (let i = 1; i <= SHARDS[tier]; i++) {
      assert.strictEqual(pkg.scripts[`test:${tier}:${i}`], `node scripts/test-shards.js ${tier} ${i}/${SHARDS[tier]}`);
      // npm runs a pre hook only for the exact script name, so each integration shard builds for itself.
      if (tier === 'integration') assert.strictEqual(pkg.scripts[`pretest:integration:${i}`], 'npm run pretest');
    }
  });

  test(`${tier}: no shard carries much more than its share of the measured time`, () => {
    const loads = [];
    for (let i = 1; i <= SHARDS[tier]; i++) loads.push(load(tier, shardFiles(tier, i, SHARDS[tier])));
    assert.ok(Math.max(...loads) <= 1.1 * (loads.reduce((a, b) => a + b, 0) / loads.length), loads.join(', '));
  });
}

test('splitFiles: a small selection stays one group; the whole suite splits into SHARDS groups, each file once', () => {
  assert.deepStrictEqual(splitFiles('kit', ['kit/test/test-b.js', 'kit/test/test-a.js']), [['kit/test/test-b.js', 'kit/test/test-a.js']]);
  for (const tier of ['integration', 'kit']) {
    const all = allFiles(tier);
    const groups = splitFiles(tier, all);
    assert.strictEqual(groups.length, SHARDS[tier]);
    assert.deepStrictEqual(groups.flat().sort(), [...all].sort());
  }
});

test('splitFiles: a tier with no shards is one group', () => {
  assert.deepStrictEqual(splitFiles('host', ['a', 'b']), [['a', 'b']]);
});

test('a shard number outside 1..n throws', () => {
  assert.throws(() => shardFiles('kit', 4, 3), /shard/);
  assert.throws(() => shardFiles('kit', 0, 3), /shard/);
});
