'use strict';
// The VS Code user settings for `npm run demo:capture`: the scripted session stands in for claude (no quota
// spent, deterministic), lingering so two sessions are visibly in flight, then exits so verify runs.
//
//   node scripts/demo/capture-settings.js   -> writes .demo-vscode-settings.json (gitignored)

const fs = require('node:fs');
const path = require('node:path');

const LINGER_SECONDS = 90;

// logDir: where the scripted sessions' logs go (a per-run directory under run-extest.js, bw-evtx).
// opts (bw-gyke.7): `linger` (seconds the scripted session stays up; 0 hands off at once) and `verifyCommands` replace the defaults.
function buildCaptureSettings(root, logDir = path.join(root, '.demo-vscode'), opts = {}) {
  const linger = opts.linger ?? LINGER_SECONDS;
  const fake = path.join(root, 'scripts', 'demo', 'fake-session.js').replaceAll(path.sep, '/');
  const log = logDir.replaceAll(path.sep, '/');
  return {
    'window.newWindowDimensions': 'maximized',
    'window.restoreWindows': 'none',
    'security.workspace.trust.enabled': false,
    // spawn(command, { shell: true }) in src/dispatch/processRunner.ts: cmd.exe on Windows, so plain redirection, no `;` or cmdlets.
    'beadweaver.lite.sessionCommand': `node "${fake}" {id}${linger > 0 ? ` --linger ${linger}` : ''} >> "${log}/session-{id}.log" 2>&1`,
    'beadweaver.lite.verifyCommands': opts.verifyCommands ?? ['python -m pytest -q'],
    'beadweaver.lite.maxSessions': 2,
    // bw-dfsv.1: the first-open setup page would sit over every later step; the setup scenario opens it on purpose.
    'beadweaver.setup.promptOnOpen': false,
      };
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..', '..');
  fs.writeFileSync(path.join(root, '.demo-vscode-settings.json'), JSON.stringify(buildCaptureSettings(root), null, 2));
}

module.exports = { buildCaptureSettings };
