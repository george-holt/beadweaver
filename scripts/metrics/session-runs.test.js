'use strict';
// Run: node --test scripts/metrics/session-runs.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validationStages, count, format, report, BASELINE } = require('./session-runs.js');

test('bw-mzwa AC6: a validation stage followed by a pipe is piped, one that is not, is not', () => {
  assert.deepStrictEqual(validationStages('npm test 2>&1 | tail -n 5'), [{ piped: true }]);
  assert.deepStrictEqual(validationStages('npm test'), [{ piped: false }]);
  assert.deepStrictEqual(validationStages('npm run compile && node --test a.test.js | grep ok'), [{ piped: false }, { piped: true }]);
  assert.deepStrictEqual(validationStages('node kit/test/test-x.js'), [{ piped: false }], "this repo's own check scripts count");
});

test('bw-mzwa AC6: demo, git and other commands are not validation', () => {
  assert.deepStrictEqual(validationStages('npm run demo:capture | tail'), []);
  assert.deepStrictEqual(validationStages('git status | head && ls'), []);
});

function transcript(dir, rows) {
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
  return file;
}
const call = (timestamp, command, extra = {}) => ({ type: 'assistant', timestamp, ...extra, message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } });

test('bw-mzwa AC6: counts only calls since the date, and ignores subagent entries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-runs-'));
  const file = transcript(dir, [
    call('2026-12-01T10:00:00Z', 'npm test | tail'),
    call('2026-12-09T10:00:00Z', 'npm test | tail'),
    call('2026-12-09T10:01:00Z', 'npm test'),
    call('2026-12-09T10:02:00Z', 'npm test | tail', { isSidechain: true }),
    call('2026-12-09T10:03:00Z', 'git status'),
  ]);
  const r = count([file], new Date('2026-12-09'));
  assert.deepStrictEqual(r, { sessions: 1, calls: 3, validation: 2, piped: 1 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bw-mzwa AC6: the report names the 56% measured before beside the share after', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-runs-'));
  const proj = path.join(dir, 'Z--beadweaver--beads-worktrees-bw-abcd');
  fs.mkdirSync(proj);
  transcript(proj, [call('2026-12-09T10:00:00Z', 'npm test'), call('2026-12-09T10:01:00Z', 'npm test | tail')]);
  const text = format(report(new Date('2026-12-09'), dir));
  assert.match(text, /since 2026-12-09: 50% \(1 of 2/);
  assert.match(text, /56% \(1,738 of 3,102\)/);
  assert.strictEqual(BASELINE.share, 0.56);
  const cli = spawnSync(process.execPath, [path.join(__dirname, 'session-runs.js'), '--since', '2026-12-09', '--projects', dir], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /50%/);
  assert.strictEqual(spawnSync(process.execPath, [path.join(__dirname, 'session-runs.js')], { encoding: 'utf8' }).status, 2, 'no --since is a usage error');
  fs.rmSync(dir, { recursive: true, force: true });
});
