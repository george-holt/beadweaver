'use strict';
// CI installs an exact bd version (bw-pwbu). Unpinned, a new bd release changes what every branch is tested
// against with no commit of ours: bd 1.4.0 turned script-tests red on 2026-12-10 that way (bw-useb).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ACTION = path.join(__dirname, '..', '.github', 'actions', 'setup', 'action.yml');

test('the CI setup installs bd at an exact version, never the newest release', () => {
  const installs = fs.readFileSync(ACTION, 'utf8').split(/\r?\n/).filter((l) => /npm (install|i) .*@beads\/bd/.test(l));
  assert.strictEqual(installs.length, 1, 'one line installs @beads/bd');
  assert.match(installs[0], /@beads\/bd@\d+\.\d+\.\d+(\s|$)/, `pinned to an exact version: ${installs[0].trim()}`);
});
