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

test('bw-mzwa AC5: an agent check run through the session wrapper adds nothing to the team\'s tree', () => {
  const { spawnSync } = require('node:child_process');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'stealth-session-run-'));
  const git = (...a) => {
    const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.test.js'), "console.log('ok 1 - a');\n");
  git('add', '-A');
  git('commit', '-q', '-m', 'team commit');
  git('checkout', '-q', '-b', 'bead/bw-stealth');
  const hook = path.join(ROOT, 'kit', 'hooks', 'session-run-capture.js');
  const out = spawnSync(process.execPath, [hook], {
    encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'node --test a.test.js 2>&1 | tail -n 3' }, cwd: repo }),
  });
  const { command } = JSON.parse(out.stdout).hookSpecificOutput.updatedInput;
  spawnSync('bash', ['-c', command], { cwd: repo, encoding: 'utf8' });
  // Nothing untracked, ignored or modified: no .claude/, .beads/ or log folder in the checkout, no commit made.
  assert.strictEqual(git('status', '--porcelain', '--ignored'), '');
  assert.strictEqual(git('rev-list', '--count', 'main..HEAD'), '0');
  // The record is under the git dir, which no push carries.
  const runs = path.join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'beadweaver', 'runs');
  assert.ok(fs.readdirSync(runs).some((f) => f.endsWith('.json')), 'the record was kept');
  fs.rmSync(repo, { recursive: true, force: true });
});
