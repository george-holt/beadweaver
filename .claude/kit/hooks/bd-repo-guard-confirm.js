#!/usr/bin/env node
'use strict';

/*
 * Wrapper for bd-repo-guard.js's edit-requires-a-repo invariant
 * (machineTranslate-0pdg.19): records that the human has explicitly
 * confirmed an out-of-repo edit under the given directory for this session.
 *
 * Never call this speculatively or on the agent's own judgement -- it exists
 * so a confirmation always traces back to one deliberate call made AFTER the
 * human actually said yes, mirroring bd-claim.js/bd-session-release.js's
 * role for Bead ownership. Confirming without having asked defeats the
 * entire point of the invariant.
 *
 * Usage: node bd-repo-guard-confirm.js <directory>
 */

const { confirmDirectory } = require('./lib/repo-guard-state');

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node bd-repo-guard-confirm.js <directory>');
    process.exit(1);
  }
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (!sessionId) {
    console.error('CLAUDE_CODE_SESSION_ID is not set -- cannot scope a confirmation to a session.');
    process.exit(1);
  }
  const normalized = confirmDirectory(sessionId, dir);
  console.log(`Confirmed: out-of-repo edits under ${normalized} are allowed for this session.`);
}

main();
