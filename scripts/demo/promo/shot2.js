#!/usr/bin/env node
'use strict';

/*
 * Promo capture shot 2 (bw-vzhd.13): "Your backlog, as a graph" -> "Dispatch a bead. A Claude session claims it,
 * builds it, tests it, merges it." A dry run (the default) drives the scenario headless and writes events.json
 * for the dry-run test (shot2.test.js) to assert against; `--record` additionally positions the window and
 * captures the screen (scripts/demo/promo/realtime-recorder.js) into `--out` (recording.mp4/recording-meta.json).
 *
 *   node scripts/demo/promo/shot2.js [--out <dir>] [--record] [--keep]
 */

const { addReadyBeads } = require('./fixtures.js');
const { runPromoScenario, parseShotArgs, scratchOutDir } = require('./harness.js');

async function main(argv) {
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('shot2');
  const result = await runPromoScenario({
    demoScript: 'promoShot2.demo.js',
    seed: (demo) => ({ bead: addReadyBeads(demo, 1, 'demo-promo-s2')[0] }),
    env: (seeded) => ({ BW_PROMO_BEAD: seeded.bead }),
    out,
    record: args.record,
    keep: args.keep,
  });
  console.log(`shot2: wrote ${out}`);
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('shot2 failed:', err);
    process.exit(1);
  });
}

module.exports = { main };
