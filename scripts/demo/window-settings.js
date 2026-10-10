'use strict';
// The VS Code user settings for the driven-window scenarios (bw-rdef, scripts/demo/run-window-scenarios.js): the scripted
// session stands in for claude and reports its pid and session id; the reconciler's grace is the scenario's.
// A dispatched session runs as spawn(command, { shell: true }) (cmd.exe) or typed into a terminal (PowerShell): plain redirection only.

const path = require('node:path');

function buildWindowSettings(root, logDir, { linger, graceSeconds }) {
  const fake = path.join(root, 'scripts', 'demo', 'fake-session.js').replaceAll(path.sep, '/');
  const log = logDir.replaceAll(path.sep, '/');
  return {
    'window.newWindowDimensions': 'maximized',
    'window.restoreWindows': 'none',
    'security.workspace.trust.enabled': false,
    'beadweaver.lite.sessionCommand': `node "${fake}" {id} --session-id {session} --linger ${linger} >> "${log}/session-{id}.log" 2>&1`,
    'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
    'beadweaver.lite.maxSessions': 2,
    'beadweaver.lite.reconcileGraceSeconds': graceSeconds,
  };
}

module.exports = { buildWindowSettings };
