#!/usr/bin/env node
'use strict';

/*
 * Promo capture shot 4 (bw-vzhd.13): "Look up only when an agent asks." A dispatched bead whose scripted session
 * asks a question (BW_FAKE_ASK) instead of building, landing in Needs you.
 *
 *   node scripts/demo/promo/shot4.js [--out <dir>] [--record] [--keep]
 */

const { addBead } = require('./fixtures.js');
const { runPromoScenario, parseShotArgs, scratchOutDir } = require('./harness.js');

const BEAD = 'demo-promo-s4';

async function main(argv) {
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('shot4');
  const result = await runPromoScenario({
    demoScript: 'promoShot4.demo.js',
    seed: (demo) => {
      addBead(demo, {
        id: BEAD,
        title: "Greet in the visitor's language",
        description:
          "greet.py is English only. Add multi-language greetings. Which languages, and whether the choice is a flag or an " +
          "environment variable, is the owner's call and is NOT specified here -- a session should ask rather than guess.",
        acceptance: '1. The languages to support are confirmed by the owner\n2. greet.py greets in each confirmed language, with a test per language',
      });
      return { bead: BEAD };
    },
    env: { BW_FAKE_ASK: BEAD, BW_PROMO_BEAD: BEAD },
    out,
    record: args.record,
    keep: args.keep,
  });
  console.log(`shot4: wrote ${out}`);
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('shot4 failed:', err);
    process.exit(1);
  });
}

module.exports = { main };
