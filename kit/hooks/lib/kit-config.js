'use strict';

/*
 * Per-repo kit config (bw-dtmc): <repo>/.claude/kit/config.json, found by walking up from a
 * directory (so a bead worktree, which carries its own checkout of the file, reads its own copy).
 *   idFormat            'bw' enforces the bw- bead-id policy (bd-create-guard.js, bd-id.js); absent = no id guard.
 *   dispatchHumanLabel  true makes a manual claim add dispatch-human (lib/dispatch-label.js); absent = off.
 * A missing, unreadable or non-object file is {} -- the kit enforces nothing it was not told to.
 */

const fs = require('fs');
const path = require('path');

function readKitConfig(startDir) {
  let dir = path.resolve(startDir || process.cwd());
  for (;;) {
    const file = path.join(dir, '.claude', 'kit', 'config.json');
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return {};
    dir = parent;
  }
}

module.exports = { readKitConfig };
