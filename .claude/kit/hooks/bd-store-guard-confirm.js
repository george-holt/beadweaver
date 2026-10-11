#!/usr/bin/env node
'use strict';

/*
 * Wrapper for bd-store-guard.js (bw-qtch): records that the human has
 * explicitly said yes to one store-topology action for THIS session.
 *
 * Never call this speculatively or on the agent's own judgement, only after
 * the human actually said yes to the labelled action the denial named.
 *
 * Usage: node bd-store-guard-confirm.js "<label from the denial>"
 */

const { confirmLabel } = require('./lib/store-guard-state');

function main() {
  const label = process.argv[2];
  if (!label) {
    console.error('Usage: node bd-store-guard-confirm.js "<label from the denial>"');
    process.exit(1);
  }
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sessionId) {
    console.error('CLAUDE_CODE_SESSION_ID is not set -- cannot scope a confirmation to a session.');
    process.exit(1);
  }
  confirmLabel(sessionId, label);
  console.log(`Confirmed: "${label}" is allowed for this session.`);
}

main();
