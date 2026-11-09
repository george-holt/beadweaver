#!/usr/bin/env node
'use strict';

/*
 * bw-dfys.3 AC2: kit/commands/bead.md (the /bead command's source) states the rule that file edits
 * go through Edit/Write only, overriding Claude Code's auto-mode suggestion to edit through Bash,
 * and names the two claim-guard rule ids that enforce it.
 * Run: node kit/test/test-command-edit-rule.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

const text = fs.readFileSync(path.resolve(__dirname, '..', 'commands', 'bead.md'), 'utf8');

test('bead.md: file edits go through Edit/Write only, overriding auto mode', () => {
  assert.match(text, /\*\*File edits go through Edit\/Write only\.\*\*/);
  assert.match(text, /overrides[^.]*auto-mode[^.]*editing files through Bash/i);
});

test('bead.md: names both claim-guard rule ids', () => {
  assert.match(text, /claim-guard\/shell-edit/);
  assert.match(text, /claim-guard\/shell-write-outside/);
});

process.exit(failed ? 1 : 0);
