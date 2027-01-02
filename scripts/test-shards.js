#!/usr/bin/env node
'use strict';
/**
 * Runs one shard of the integration or kit suite, so no one command runs near its time limit (bw-rhme).
 *
 *   node scripts/test-shards.js <integration|kit> <i>/<n>     (npm run test:integration:1, npm run test:kit:1, ...)
 *
 * A shard runs through run-selected.js, so through the tier's own runner. Every file of the tier is in exactly one
 * shard (scripts/test-shards.test.js). The balancing is scripts/shard-balance.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const { SHARDS, load, balance, splitFiles } = require('./shard-balance.js');

const ROOT = path.resolve(__dirname, '..');

function walk(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
}

/** Every test file of the tier, as repo-relative sources. */
function allFiles(tier) {
  if (tier === 'kit') return walk('kit/test').filter((f) => /^kit\/test\/test-[^/]*\.js$/.test(f)).sort();
  if (tier === 'integration') return ['src/test/integration', 'src/test/contracts'].flatMap(walk).filter((f) => f.endsWith('.test.ts')).sort();
  throw new Error(`no shards for tier "${tier}": expected integration or kit`);
}

/** Shard `i` (1-based) of `n` of the whole tier. */
function shardFiles(tier, i, n) {
  if (!Number.isInteger(i) || !Number.isInteger(n) || i < 1 || i > n) throw new Error(`shard ${i}/${n}: expected 1..${n}`);
  return balance(tier, allFiles(tier), n)[i - 1];
}

function main(argv) {
  const [tier, which] = argv;
  const m = /^(\d+)\/(\d+)$/.exec(which ?? '');
  if (!SHARDS[tier] || !m) {
    console.error('usage: node scripts/test-shards.js <integration|kit> <i>/<n>');
    return 2;
  }
  return require('./run-selected.js').main([tier, ...shardFiles(tier, Number(m[1]), Number(m[2]))]);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { SHARDS, allFiles, shardFiles, splitFiles, load };
