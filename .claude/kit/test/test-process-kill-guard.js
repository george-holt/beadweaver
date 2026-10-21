#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for process-kill-guard.js (bw-jbnb.2): an agent may not kill processes
 * by image name when the name is Code, claude or node -- each covers many unrelated processes (the
 * VS Code window hosting every dispatched session's terminal, other sessions), so a by-name kill
 * takes them all down. Killing by PID stays allowed. Drives the real script over stdin, once as
 * the Bash tool and once as the PowerShell tool.
 *
 *   node kit/test/test-process-kill-guard.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const GUARD = path.resolve(__dirname, '..', 'hooks', 'process-kill-guard.js');
const RULE_TAG = /\[rule:process-kill-guard\/kill-by-name kit:(?:src|[0-9a-f]{7})\]$/;

function run(toolName, command) {
  try {
    return execFileSync('node', [GUARD], {
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: toolName, tool_input: { command }, session_id: 'session-A' }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error(`guard exited ${e.status}: ${(e.stderr || e.message || '').trim()}`);
  }
}

function denial(out) {
  assert.notStrictEqual(out, '', 'expected a denial, got none');
  const p = JSON.parse(out);
  assert.strictEqual(p.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(p.hookSpecificOutput.permissionDecision, 'deny');
  return p.hookSpecificOutput.permissionDecisionReason;
}
function allowed(out, why) {
  assert.strictEqual(out, '', `expected allow (${why}), got: ${out}`);
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

const TOOLS = ['Bash', 'PowerShell'];

// --- criterion 1: kill-by-name of Code, claude, node is denied ------------
const DENIED = [
  'taskkill /IM Code.exe',
  'taskkill //F //IM Code.exe',
  'taskkill /IM claude.exe',
  'Stop-Process -Name Code',
  'Get-Process code | Stop-Process',
  'pkill code',
  'killall node',
  // shapes around the same verbs
  'taskkill /F /IM node.exe /T',
  'taskkill -im "Code.exe" -f',
  'taskkill /IM cod*',
  'taskkill /F /FI "IMAGENAME eq node.exe"',
  'Stop-Process -Name node -Force',
  'Stop-Process -Name "Code","notepad"',
  'Stop-Process -ProcessName claude',
  'spps -n code',
  'kill -Name node',
  'Get-Process -Name node | Stop-Process -Force',
  'gps code | kill',
  'Get-Process | Where-Object { $_.Name -eq "node" } | Stop-Process',
  'Get-Process node | ForEach-Object { $_.Kill() }',
  'pgrep node | xargs kill',
  'ps aux | grep node | xargs kill -9',
  'pkill -f node',
  'pkill -9 claude',
  'killall -9 Code',
  'killall node.exe',
  'sudo pkill node',
  'npm run build && taskkill /F /IM Code.exe',
  'cd C:/x; Stop-Process -Name code',
  'powershell -Command "Stop-Process -Name Code"',
  'pwsh -c "Get-Process node | Stop-Process"',
  'cmd /c taskkill /IM node.exe /F',
  'bash -c "pkill node"',
  '& taskkill.exe /IM claude.exe',
  'C:/Windows/System32/taskkill.exe /IM Code.exe',
  'wmic process where name="node.exe" delete',
  'wmic process where "name=\'Code.exe\'" call terminate',
];

for (const tool of TOOLS) {
  for (const command of DENIED) {
    record(`[ac1] ${tool}: denies ${command}`, () => {
      denial(run(tool, command));
    });
  }
}

// --- criterion 1: kill-by-PID and unrelated commands are allowed ----------
const ALLOWED = [
  'taskkill /PID 1234',
  'kill 39773',
  'Stop-Process -Id 1234',
  'taskkill /F /PID 1234 /T',
  'kill -9 39773',
  'Stop-Process -Id 1234,5678 -Force',
  'Get-Process -Id 1234 | Stop-Process',
  'Get-Process code',
  'Get-Process node | Select-Object Id,StartTime,Path',
  'tasklist /FI "IMAGENAME eq node.exe"',
  'pgrep node',
  'taskkill /IM notepad.exe',
  'Stop-Process -Name notepad',
  'pkill vite',
  'killall nodemon',
  'pkill codex-helper',
  'node kit/test/test-process-kill-guard.js',
  'npm test',
  'git status',
  '',
];

for (const tool of TOOLS) {
  for (const command of ALLOWED) {
    record(`[ac1] ${tool}: allows ${command || '(empty command)'}`, () => {
      allowed(run(tool, command), command);
    });
  }
}

record('[ac1] a non-shell tool is never judged', () => {
  allowed(run('Edit', 'taskkill /IM Code.exe'), 'Edit tool');
});

// --- criterion 2: the message says to kill by PID and carries the rule id --
for (const tool of TOOLS) {
  record(`[ac2] ${tool}: deny message points to PID kill and ends with the rule id`, () => {
    const reason = denial(run(tool, 'taskkill //F //IM Code.exe'));
    assert.match(reason, /PID/, `reason must say to kill by PID: ${reason}`);
    assert.match(reason, /taskkill \/PID <pid>/, `reason must give the taskkill PID form: ${reason}`);
    assert.match(reason, /Stop-Process -Id <pid>/, `reason must give the Stop-Process PID form: ${reason}`);
    assert.match(reason, /kill <pid>/, `reason must give the kill PID form: ${reason}`);
    assert.match(reason, RULE_TAG, `reason must end with the rule id: ${reason}`);
  });
}

record('[ac2] the rule id is listed in kit/POLICY.md\'s rule table', () => {
  const policy = fs.readFileSync(path.resolve(__dirname, '..', 'POLICY.md'), 'utf8');
  assert.match(policy, /^\| process-kill-guard \| kill-by-name \|/m, 'kit/POLICY.md needs a "| process-kill-guard | kill-by-name |" table row');
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
process.exit(failed.length ? 1 : 0);
