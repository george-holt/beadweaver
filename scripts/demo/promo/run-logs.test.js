'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startRunLogs, CONSOLE_LOG, VSCODE_LOGS } = require('./run-logs.js');

// bw-ybjy: a take's folder keeps the run's console output and the window's logs, pass or fail.
test('startRunLogs: console output, a failure and the profile logs end up in the out folder', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'runlogs-'));
  try {
    const out = path.join(root, 'out');
    const profile = path.join(root, 'profile');
    const log = path.join(profile, 'logs', '20260101T000000', 'window1', 'exthost', 'beadweaver.beadweaver', 'Beadweaver.log');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, 'dispatch: started bw-x\n');

    const logs = startRunLogs(out, profile);
    process.stdout.write('extension host says hello\n');
    process.stderr.write('a stderr line\n');
    logs.fail(new Error('timed out waiting for a row; the pane read:\nWorking (1)'));
    logs.finish();
    process.stdout.write('after finish, not kept\n');

    const text = fs.readFileSync(path.join(out, CONSOLE_LOG), 'utf8');
    assert.match(text, /extension host says hello/);
    assert.match(text, /a stderr line/);
    assert.match(text, /run failed: Error: timed out waiting for a row; the pane read:\nWorking \(1\)/);
    assert.doesNotMatch(text, /not kept/);
    assert.strictEqual(
      fs.readFileSync(path.join(out, VSCODE_LOGS, '20260101T000000', 'window1', 'exthost', 'beadweaver.beadweaver', 'Beadweaver.log'), 'utf8'),
      'dispatch: started bw-x\n',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// bw-zvbd: VS Code's repeated sign-in notices stay in console.log and out of the terminal.
test('startRunLogs: the terminal drops VS Code sign-in notices, whole or split across chunks; console.log keeps them', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'runlogs-'));
  const realOut = process.stdout.write;
  const realErr = process.stderr.write;
  const shown = { out: '', err: '' };
  process.stdout.write = (chunk) => ((shown.out += String(chunk)), true);
  process.stderr.write = (chunk) => ((shown.err += String(chunk)), true);
  let logs;
  const written = [
    'explainer take: sections457 recording\n[AgentHost] No signed-in session resolved for resource: https://api.github.com\n',
    '[AgentHost] No signed-in session resolved for resource: https://api.github.com/repos\r\n  Cold open, shot 1\n',
    '[AgentHost] No signed-in ses',
    'sion resolved for resource: https://api.github.com\n    ✔ held (16',
    '164ms)\n',
    "[CloudSandboxApi] No 'github' session with scopes [read:user, user:email, repo, workflow]\n",
    Buffer.from('a line that mentions [AgentHost] No signed-in session resolved for resource: x\n'),
    'explainer take failed at step assemble',
  ];
  let called = 0;
  try {
    logs = startRunLogs(path.join(root, 'out'));
    process.stdout.write('[AgentHost] No signed-in session resolved for resource: https://api.github.com\n', () => called++);
    for (const chunk of written) process.stdout.write(chunk);
    process.stderr.write('[AgentHost] No signed-in session resolved for resource: https://api.github.com\nError: boom\n');
    logs.finish();
  } finally {
    if (logs) logs.finish();
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
  try {
    assert.strictEqual(
      shown.out,
      'explainer take: sections457 recording\n  Cold open, shot 1\n    ✔ held (16164ms)\n' +
        'a line that mentions [AgentHost] No signed-in session resolved for resource: x\nexplainer take failed at step assemble',
    );
    assert.strictEqual(shown.err, 'Error: boom\n');
    const text = fs.readFileSync(path.join(root, 'out', CONSOLE_LOG), 'utf8');
    assert.strictEqual((text.match(/\[AgentHost\] No signed-in session resolved/g) || []).length, 6, 'console.log keeps every notice');
    assert.match(text, /\[CloudSandboxApi\] No 'github' session/);
    return new Promise((resolve) => setImmediate(resolve)).then(() => assert.strictEqual(called, 1, 'a dropped write still calls back'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
