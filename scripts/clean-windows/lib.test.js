'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('./lib');

const okSteps = (names) => names.map((name) => ({ name, status: 'ok' }));
const fullResult = () => ({
  scenarios: [
    { id: 'bare', steps: okSteps(lib.REQUIRED_STEPS) },
    { id: 'tools', steps: okSteps([...lib.TOOL_STEPS, ...lib.REQUIRED_STEPS]) },
  ],
});

test('buildWsb maps the staging folder read-write, enables networking and runs the guest script', () => {
  const wsb = lib.buildWsb('C:\\Users\\a&b\\stage');
  assert.match(wsb, /<Networking>Enable<\/Networking>/);
  assert.match(wsb, /<HostFolder>C:\\Users\\a&amp;b\\stage<\/HostFolder>/);
  assert.match(wsb, /<SandboxFolder>C:\\bw-stage<\/SandboxFolder>/);
  assert.match(wsb, /<ReadOnly>false<\/ReadOnly>/);
  assert.match(wsb, /-File C:\\bw-stage\\guest\.ps1/);
});

test('buildGuestConfig names the vsix and both scenarios', () => {
  const c = lib.buildGuestConfig({ vsixFile: 'beadweaver.vsix', publisherDotName: 'george-holt.beadweaver' });
  assert.deepStrictEqual(c.scenarios.map((s) => [s.id, s.installTools]), [['bare', false], ['tools', true]]);
  assert.strictEqual(c.vsixFile, 'beadweaver.vsix');
});

test('evaluateResult passes only when every scenario ran every step ok', () => {
  assert.strictEqual(lib.evaluateResult(fullResult()).ok, true);
  assert.strictEqual(lib.evaluateResult(JSON.stringify(fullResult())).ok, true);
});

test('evaluateResult names a failed step, a missing step and a missing scenario', () => {
  const r = fullResult();
  r.scenarios[0].steps.find((s) => s.name === 'install-vsix').status = 'failed';
  r.scenarios[0].steps.find((s) => s.name === 'install-vsix').detail = 'exit 1';
  r.scenarios[1].steps = r.scenarios[1].steps.filter((s) => s.name !== 'install-bd');
  const e = lib.evaluateResult(r);
  assert.strictEqual(e.ok, false);
  assert.deepStrictEqual(e.scenarios[0].failed, ['install-vsix']);
  assert.deepStrictEqual(e.scenarios[1].failed, ['install-bd']);
  assert.ok(e.problems.some((p) => /install-vsix failed: exit 1/.test(p)));
  const none = lib.evaluateResult({ scenarios: [] });
  assert.strictEqual(none.ok, false);
  assert.ok(none.problems.includes('scenario bare did not run'));
});

test('evaluateResult rejects text that is not JSON', () => {
  const e = lib.evaluateResult('not json');
  assert.strictEqual(e.ok, false);
  assert.match(e.problems[0], /not JSON/);
});

test('the bare scenario does not require the tool installs', () => {
  const r = { scenarios: [{ id: 'bare', steps: okSteps(lib.REQUIRED_STEPS) }] };
  assert.deepStrictEqual(lib.evaluateResult(r, [lib.SCENARIOS[0]]).ok, true);
});

test('the last-run record round-trips and the status reads its date and result', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-cw-'));
  try {
    assert.strictEqual(lib.readLastRun(dir), undefined);
    lib.writeLastRun(dir, { at: '2026-12-01T00:00:00.000Z', passed: true, version: '0.1.0', runDir: 'x', problems: [] });
    const last = lib.readLastRun(dir);
    assert.strictEqual(last.passed, true);
    const now = new Date('2026-12-06T00:00:00.000Z');
    assert.strictEqual(lib.statusOf(last, now).ok, true);
    assert.match(lib.statusOf(last, now).message, /2026-12-01T00:00:00\.000Z: PASS/);
    assert.strictEqual(lib.statusOf(last, now, 3).ok, false);
    assert.match(lib.statusOf(last, now, 3).message, /5 days old/);
    assert.strictEqual(lib.statusOf({ ...last, passed: false }, now).ok, false);
    assert.strictEqual(lib.statusOf(undefined, now).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('keepDir honours BW_CLEAN_WINDOWS_DIR and otherwise sits under LOCALAPPDATA', () => {
  assert.strictEqual(lib.keepDir({ BW_CLEAN_WINDOWS_DIR: 'x' }), path.resolve('x'));
  assert.strictEqual(lib.keepDir({ LOCALAPPDATA: 'L' }), path.join('L', 'Beadweaver', 'clean-windows'));
});

test('guest.ps1 parses as PowerShell', { skip: process.platform !== 'win32' }, () => {
  const script = path.join(__dirname, 'guest.ps1');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${script.replace(/'/g, "''")}',[ref]$t,[ref]$e);if($e.Count){$e|%{$_.Message};exit 1}`], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
