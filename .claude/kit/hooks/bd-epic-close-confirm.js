#!/usr/bin/env node
'use strict';

/*
 * Wrapper for bd-close-guard.js's epic check (bw-tvqe.14): records that the human has
 * explicitly said yes to closing the named epic, for THIS session only.
 *
 * Never call this speculatively or on the agent's own judgement, only after the human has
 * actually said yes -- having been shown each child's close reason and the demo first (CLAUDE.md,
 * "Epics"). The human's own typed phrase ("confirm epic <id>", bd-confirm-prompt.js) is the normal
 * path; this script is the fallback for the human to run directly with the ! prefix.
 *
 * Usage: node bd-epic-close-confirm.js <epic-id>
 */

const { confirmEpicClose } = require('./lib/epic-close-state');

function main() {
  const epicId = process.argv[2];
  if (!epicId) {
    console.error('Usage: node bd-epic-close-confirm.js <epic-id>');
    process.exit(1);
  }
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sessionId) {
    console.error('CLAUDE_CODE_SESSION_ID is not set -- cannot scope a confirmation to a session.');
    process.exit(1);
  }
  confirmEpicClose(sessionId, epicId);
  console.log(`Confirmed: closing ${epicId} is allowed for this session.`);
}

main();
