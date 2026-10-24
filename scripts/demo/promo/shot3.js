#!/usr/bin/env node
'use strict';

/*
 * Promo capture shot 3 (bw-vzhd.13; six beads since bw-vzhd.14, not twenty): a batch of independent ready beads
 * dispatched together, each run through to merged in real time (the time-lapse speed-up is a Remotion footage
 * effect applied in post, bw-vzhd.4).
 *
 *   node scripts/demo/promo/shot3.js [--out <dir>] [--record] [--keep] [--count <n>] [--server-store] [--bd-timing]
 */

const { addReadyBeads } = require('./fixtures.js');
const { runPromoScenario, parseShotArgs, scratchOutDir } = require('./harness.js');
const { SHOT3_COUNT } = require('./shot-requirements.js');

function parseArgs(argv) {
  const count = argv.includes('--count') ? Number(argv[argv.indexOf('--count') + 1]) : SHOT3_COUNT;
  const rest = argv.filter((a, i) => a !== '--count' && argv[i - 1] !== '--count');
  return { count, shotArgs: parseShotArgs(rest) };
}

async function main(argv) {
  const { count, shotArgs: args } = parseArgs(argv);
  const out = args.out ?? scratchOutDir('shot3');
  const result = await runPromoScenario({
    demoScript: 'promoShot3.demo.js',
    seed: (demo) => ({ ids: addReadyBeads(demo, count, 'demo-promo-s3') }),
    env: (seeded) => ({ BW_PROMO_IDS: JSON.stringify(seeded.ids) }),
    out,
    record: args.record,
    keep: args.keep,
    store: args.store,
    bdTiming: args.bdTiming,
  });
  console.log(`shot3: wrote ${out}`);
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('shot3 failed:', err);
    process.exit(1);
  });
}

module.exports = { main };
