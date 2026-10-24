#!/usr/bin/env node
'use strict';

/*
 * Promo capture shot 5 (bw-vzhd.13, reworked by bw-eptd.8): "Conflict? The bead's own session fixes it, and you
 * approve the fix." Two beads whose scripted sessions both edit the same file (BW_FAKE_SHARED_EDIT), so merging the
 * second -- after the first has landed -- makes the merge queue's own rebase conflict; the queue sends it to that
 * bead's own scripted session (fake-claude.js resuming it, fake-conflict-session.js finishing the rebase), whose
 * fresh handoff is verified back to Ready to merge and merged again. See src/test/demo/promoShot5.demo.ts.
 *
 *   node scripts/demo/promo/shot5.js [--out <dir>] [--record] [--keep]
 */

const { addConflictPair } = require('./fixtures.js');
const { runPromoScenario, parseShotArgs, scratchOutDir } = require('./harness.js');

const BEAD_A = 'demo-promo-s5-a';
const BEAD_B = 'demo-promo-s5-b';

async function main(argv) {
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('shot5');
  const result = await runPromoScenario({
    demoScript: 'promoShot5.demo.js',
    seed: (demo) => {
      addConflictPair(demo, BEAD_A, BEAD_B);
      return { beadA: BEAD_A, beadB: BEAD_B };
    },
    env: { BW_FAKE_SHARED_EDIT: `${BEAD_A},${BEAD_B}`, BW_PROMO_BEAD_A: BEAD_A, BW_PROMO_BEAD_B: BEAD_B },
    out,
    record: args.record,
    keep: args.keep,
    store: args.store,
    bdTiming: args.bdTiming,
  });
  console.log(`shot5: wrote ${out}`);
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('shot5 failed:', err);
    process.exit(1);
  });
}

module.exports = { main };
