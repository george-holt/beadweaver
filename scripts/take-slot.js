'use strict';
/**
 * A validation runner's first step (bw-unfy.10): take a machine-wide test slot (scripts/test-slot.js) before launching
 * anything, and hand it to the processes the runner starts (BW_TEST_SLOT_HELD, bw-unfy.8) so a child that also asks
 * for one does not queue behind its own parent. The class follows the caller: a shadow or interval run
 * (BW_RUN_SCOPE=shadow / BW_RUN_SOURCE=interval, set by the merge queue and interval checks) waits as background; a run
 * started any other way waits as sessions. The slot is released when the process exits.
 */
const path = require('node:path');
const testSlot = require('./test-slot.js');

async function takeSlot({ cwd = path.resolve(__dirname, '..'), env = process.env, log } = {}) {
  const slot = await testSlot.acquire({ env, cwd, ...(log ? { log } : {}) });
  if (env === process.env) Object.assign(process.env, slot.env);
  return slot;
}

module.exports = { takeSlot };
