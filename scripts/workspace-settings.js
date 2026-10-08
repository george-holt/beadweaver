'use strict';
// Preflight for runners that open or copy bw-demo (bw-phxb.10): a workspace .vscode/settings.json beats the
// runner's profile settings, so a leftover beadweaver.lite.sessionCommand silently replaces the session the run
// meant to launch (the survival sleeper did, in bw-phxb.5's first demo run).
const fs = require('node:fs');
const path = require('node:path');

/** Throws, naming the file, when the workspace's .vscode/settings.json sets beadweaver.lite.sessionCommand. */
function assertNoSessionCommandOverride(workspace) {
  const file = path.join(workspace, '.vscode', 'settings.json');
  if (!fs.existsSync(file)) return;
  // settings.json is JSONC, so match the key textually rather than parse it
  if (/["']beadweaver\.lite\.sessionCommand["']/.test(fs.readFileSync(file, 'utf8'))) {
    throw new Error(`${file} sets beadweaver.lite.sessionCommand, which would replace the session this run launches; delete it (node scripts/seed-bw-demo.js removes it) and re-run`);
  }
}

module.exports = { assertNoSessionCommandOverride };
