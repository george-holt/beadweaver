'use strict';
// The VS Code user settings for `npm run demo:capture`: the scripted session stands in for claude (no quota
// spent, deterministic), lingering so two sessions are visibly in flight, then exits so verify runs.
//
//   node scripts/demo/capture-settings.js   -> writes .demo-vscode-settings.json (gitignored)

const fs = require('node:fs');
const path = require('node:path');

const LINGER_SECONDS = 90;

function buildCaptureSettings(root) {
  const fake = path.join(root, 'scripts', 'demo', 'fake-session.js').replaceAll(path.sep, '/');
  return {
    'window.newWindowDimensions': 'maximized',
    'window.restoreWindows': 'none',
    'beadweaver.lite.sessionCommand': `node "${fake}" {id} --linger ${LINGER_SECONDS}; exit`,
    'beadweaver.lite.verifyCommands': ['python -m pytest -q'],
    'beadweaver.lite.maxSessions': 2,
    'terminal.integrated.defaultProfile.windows': 'PowerShell',
  };
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..', '..');
  fs.writeFileSync(path.join(root, '.demo-vscode-settings.json'), JSON.stringify(buildCaptureSettings(root), null, 2));
}

module.exports = { buildCaptureSettings };
