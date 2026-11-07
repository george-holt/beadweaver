#!/usr/bin/env node
'use strict';

/*
 * Wrapper for bd-create-guard.js (bw-jjmt): records that the human has said yes to a [review] or [after-merge] acceptance
 * criterion for ONE bead (its id) or for the next `bd create` ("create"), for THIS session only.
 *
 * Never call this speculatively or on the agent's own judgement, only after the human actually said yes. The human more
 * usually types "confirm manual criteria <id|create>" as a chat message (bd-confirm-prompt.js records the same label).
 *
 * Usage: node bd-manual-criteria-confirm.js <bead-id|create|label:x|status:x|type:x>...  (bw-juap: several ids and/or a selector,
 * resolved now; see lib/manual-criteria-confirm.js)
 */

const { confirmLabel } = require('./lib/store-guard-state');
const { confirmLabelFor } = require('./lib/manual-criteria');
const { resolveConfirmation } = require('./lib/manual-criteria-confirm');

function main() {
  const words = process.argv.slice(2);
  if (words.length === 0) {
    console.error('Usage: node bd-manual-criteria-confirm.js <bead-id|create|label:x|status:x|type:x>...');
    process.exit(1);
  }
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sessionId) {
    console.error('CLAUDE_CODE_SESSION_ID is not set -- cannot scope a confirmation to a session.');
    process.exit(1);
  }
  const r = resolveConfirmation(words, process.cwd());
  if (r.error) {
    console.error(`Nothing confirmed: ${r.error}.`);
    process.exit(1);
  }
  for (const id of r.ids) confirmLabel(sessionId, confirmLabelFor(id));
  console.log(`Confirmed: human criteria for ${r.ids.join(', ')} are allowed for this session.`);
}

main();
