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
    const log = path.join(profile, 'logs', '20260101T000000', 'window1', 'exthost', 'george-holt.beadweaver', 'Beadweaver.log');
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
      fs.readFileSync(path.join(out, VSCODE_LOGS, '20260101T000000', 'window1', 'exthost', 'george-holt.beadweaver', 'Beadweaver.log'), 'utf8'),
      'dispatch: started bw-x\n',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
