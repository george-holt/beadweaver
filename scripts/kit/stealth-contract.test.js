'use strict';
// Run: node --test scripts/kit/stealth-contract.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPlugin } = require('./build-plugin.js');
const { stealthDispatchContract } = require('./stealth-contract.js');

const ROOT = path.join(__dirname, '..', '..');
const BASE = path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md');

test('bw-nxjr: the built bw-dispatch-stealth.md never names .claude/kit/scripts/bw-phase.js (a Stealth repo has no .claude/kit)', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stealthplugin-')), 'plugin');
  buildPlugin(path.join(ROOT, 'kit'), out, path.join(ROOT, 'scripts', 'dispatch'), BASE);
  const text = fs.readFileSync(path.join(out, 'commands', 'bw-dispatch-stealth.md'), 'utf8');
  // bw-jksn: the base contract reports phases through the extension-shipped phase.js (derived from $1), so it names
  // no .claude/kit path at all; the Stealth variant must not either, and must keep the phase-report lines.
  assert.ok(!text.includes('.claude/kit'));
  assert.ok(!text.includes('bw-phase.js'));
  assert.match(text, /node <phase-script> \$0 scope/);
  assert.ok(!fs.readFileSync(BASE, 'utf8').includes('.claude/kit'));
});

test('bw-nxjr: the plugin ships bw-phase.js where the contract points, and it runs standalone', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stealthplugin-')), 'plugin');
  buildPlugin(path.join(ROOT, 'kit'), out, path.join(ROOT, 'scripts', 'dispatch'), BASE);
  const script = path.join(out, 'scripts', 'bw-phase.js');
  assert.ok(fs.existsSync(script));
  assert.ok(fs.existsSync(path.join(out, 'hooks', 'lib', 'bd-common.js')));
  const { spawnSync } = require('node:child_process');
  // No <id>: it must load (its bd-common require resolves) and fail on the usage error, not on MODULE_NOT_FOUND.
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /missing <id>/);
});

test('bw-nxjr: every phase-report line is rewritten, not only the first', () => {
  const text = stealthDispatchContract(fs.readFileSync(BASE, 'utf8'));
  assert.ok(!/bw-phase\.js/.test(text.replace(/node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/bw-phase\.js"/g, '')));
});
