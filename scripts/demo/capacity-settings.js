'use strict';
// The VS Code user settings for `npm run demo:capacity` (bw-hjrn.6): a session cap of 1 so the
// fixture's two independent P1 beads (demo-shout, demo-bye) cannot both run at once -- the second
// sling must queue with a wait reason, then start once the first session's slot frees. The scripted
// session (fake-session.js) stands in for claude so no quota is spent and the timing is deterministic.

const path = require('node:path');

// logDir: where the scripted sessions' logs go (a per-run directory under run-extest.js, bw-evtx).
function buildCapacitySettings(root, logDir, lingerSeconds = 20) {
  const fake = path.join(root, 'scripts', 'demo', 'fake-session.js').replaceAll(path.sep, '/');
  const log = logDir.replaceAll(path.sep, '/');
  return {
    'window.newWindowDimensions': 'maximized',
    'window.restoreWindows': 'none',
    'security.workspace.trust.enabled': false,
    // spawn(command, { shell: true }) in src/dispatch/processRunner.ts: cmd.exe on Windows, so plain redirection, no `;` or cmdlets.
    'beadweaver.lite.sessionCommand': `node "${fake}" {id} --linger ${lingerSeconds} >> "${log}/session-{id}.log" 2>&1`,
    'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
    'beadweaver.lite.maxSessions': 1,
  };
}

module.exports = { buildCapacitySettings };
