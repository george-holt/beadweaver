#!/usr/bin/env node
'use strict';

/*
 * Wrapper for bd-create-guard.js (bw-jjmt): records that the human has said yes to a [review] or [after-merge] acceptance
 * criterion for ONE bead (its id) or for the next `bd create` ("create"), for THIS session only.
 *
 * Never call this speculatively or on the agent's own judgement, only after the human actually said yes. The human more
 * usually types "confirm manual criteria <id|create>" as a chat message (bd-confirm-prompt.js records the same label).
 *
 * Usage: node bd-manual-criteria-confirm.js <bead-id|create>
 */

const { confirmLabel } = require('./lib/store-guard-state');
const { confirmLabelFor } = require('./lib/manual-criteria');

function main() {
  const key = process.argv[2];
  if (!key) {
    console.error('Usage: node bd-manual-criteria-confirm.js <bead-id|create>');
    process.exit(1);
  }
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sessionId) {
    console.error('CLAUDE_CODE_SESSION_ID is not set -- cannot scope a confirmation to a session.');
    process.exit(1);
  }
  confirmLabel(sessionId, confirmLabelFor(key));
  console.log(`Confirmed: human criteria for "${key}" are allowed for this session.`);
}

main();
