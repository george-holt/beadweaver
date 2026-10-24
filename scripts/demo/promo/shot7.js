#!/usr/bin/env node
'use strict';

/*
 * Promo capture shot 7 (bw-vzhd.22): "Tested. One click lands it." The decision screen of a Ready-to-merge bead,
 * with its verify result, then Merge clicked on screen and the bead landing. A dry run (the default) drives the
 * scenario headless and writes events.json; `--record` also captures the screen into `--out`.
 *
 *   node scripts/demo/promo/shot7.js [--out <dir>] [--record] [--keep]
 */

const { addReadyBeads } = require('./fixtures.js');
const { runPromoScenario, parseShotArgs, scratchOutDir } = require('./harness.js');

async function main(argv) {
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('shot7');
  const result = await runPromoScenario({
    demoScript: 'promoShot7.demo.js',
    seed: (demo) => ({ bead: addReadyBeads(demo, 1, 'demo-promo-s7')[0] }),
    env: (seeded) => ({ BW_PROMO_BEAD: seeded.bead }),
    out,
    record: args.record,
    keep: args.keep,
    store: args.store,
    bdTiming: args.bdTiming,
  });
  console.log(`shot7: wrote ${out}`);
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('shot7 failed:', err);
    process.exit(1);
  });
}

module.exports = { main };
