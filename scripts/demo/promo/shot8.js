#!/usr/bin/env node
'use strict';

/*
 * Promo capture shot 8 (bw-vzhd.22): "Agents can't push main or rewrite history. Policy, enforced." The workspace
 * gets the kit with force-push forbidden (fixtures.js installPolicyKit); the dispatched session (terminal mode,
 * fake-terminal-session.js --forbidden) tries a force-push to main and the workspace's own guard denies it. A dry
 * run (the default) writes events.json, session.log and guard-denial.txt; `--record` also captures the screen.
 *
 *   node scripts/demo/promo/shot8.js [--out <dir>] [--record] [--keep]
 */

const { addReadyBeads, installPolicyKit } = require('./fixtures.js');
const { runPromoScenario, parseShotArgs, scratchOutDir, terminalSessionSettings } = require('./harness.js');

const FORBIDDEN = 'git push --force origin main';

async function main(argv) {
  const args = parseShotArgs(argv);
  const out = args.out ?? scratchOutDir('shot8');
  const result = await runPromoScenario({
    demoScript: 'promoShot8.demo.js',
    seed: (demo) => {
      installPolicyKit(demo, ['force-push', 'rewrite-pushed']);
      return { bead: addReadyBeads(demo, 1, 'demo-promo-s8')[0] };
    },
    env: (seeded) => ({ BW_PROMO_BEAD: seeded.bead, BW_PROMO_FORBIDDEN: FORBIDDEN }),
    settings: ({ sessionLog }) => terminalSessionSettings({ log: sessionLog, forbidden: FORBIDDEN }),
    out,
    record: args.record,
    keep: args.keep,
    store: args.store,
    bdTiming: args.bdTiming,
  });
  console.log(`shot8: wrote ${out}`);
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('shot8 failed:', err);
    process.exit(1);
  });
}

module.exports = { main, FORBIDDEN };
