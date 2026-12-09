import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ghCiHost, writeJobLog } from '../../dispatch/githubCi';
import { runCommand } from '../../dispatch/prLanding';
import { githubCiRows, isCiStep } from '../../views/githubCiModel';

/**
 * bw-uwjy: Open Log on a failed GitHub CI job fetches that job's failed log and opens it. A real process stands in for `gh`:
 * a node script that answers `gh run list`, `gh run view --json jobs` and `gh run view --job N --log-failed` the way gh does,
 * and records its arguments, so the test sees what the host asked GitHub for.
 */
const STAND_IN = `
const fs = require('fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_CALLS, args.join(' ') + '\\n');
if (process.env.GH_MODE === 'signed-out') { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4); }
if (args[0] === 'run' && args[1] === 'list') {
  console.log(JSON.stringify([{ databaseId: 77, name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://github.com/o/r/actions/runs/77', headBranch: 'main', headSha: 'abc', createdAt: '2026-12-08T11:00:00Z', updatedAt: '2026-12-08T11:05:00Z' }]));
} else if (args[0] === 'run' && args[1] === 'view' && args.includes('--json')) {
  console.log(JSON.stringify({ jobs: [
    { databaseId: 501, name: 'build', status: 'completed', conclusion: 'success', url: 'https://github.com/o/r/actions/runs/77/job/501' },
    { databaseId: 502, name: 'test', status: 'completed', conclusion: 'failure', url: 'https://github.com/o/r/actions/runs/77/job/502' },
  ] }));
} else if (args[0] === 'run' && args[1] === 'view' && args.includes('--log-failed')) {
  if (args[args.indexOf('--job') + 1] !== '502') { process.exit(1); }
  console.log('test\\tRun npm test\\t1) adds two numbers\\ntest\\tRun npm test\\t   AssertionError: 4 !== 5');
} else { console.error('unexpected: ' + args.join(' ')); process.exit(2); }
`;

suite('github ci failed log (bw-uwjy)', () => {
  let dir: string;
  let calls: string;
  const gh = (mode?: string) => (_cmd: string, args: string[], cwd?: string) => {
    process.env.GH_CALLS = calls;
    process.env.GH_MODE = mode ?? '';
    return runCommand(process.execPath, [path.join(dir, 'gh.js'), ...args], cwd);
  };

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ci-'));
    calls = path.join(dir, 'calls.txt');
    fs.writeFileSync(path.join(dir, 'gh.js'), STAND_IN);
  });
  teardown(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.GH_CALLS;
    delete process.env.GH_MODE;
  });

  test('Open Log on the failed job fetches only that job\'s failed log and writes it to a file to open', async () => {
    const host = ghCiHost(() => dir, gh());
    const reading = await host.runs();
    assert.ok(reading.ok);
    const { rows } = githubCiRows(reading, 'main', Date.parse('2026-12-08T12:00:00Z'));
    const failed = rows[0].steps!.find((s) => s.state === 'failed')!;
    assert.ok(isCiStep(failed));
    const file = await writeJobLog(host, { id: rows[0].ci!.runId, name: rows[0].what }, { id: failed.jobId, name: failed.command, state: 'failed' }, path.join(dir, 'logs'));
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /GitHub CI: CI, job test \(run 77, job 502\)/);
    assert.match(text, /AssertionError: 4 !== 5/);
    const asked = fs.readFileSync(calls, 'utf8').split('\n');
    assert.ok(asked.includes('run view 77 --job 502 --log-failed'), `the failed log of job 502 was asked for: ${asked.join(' | ')}`);
    assert.ok(!asked.some((a) => a.includes('--job 501')), 'the passed job\'s log is never fetched');
  });

  test('a log that cannot be fetched opens as a one-line reason, with nothing thrown', async () => {
    const host = ghCiHost(() => dir, gh('signed-out'));
    const file = await writeJobLog(host, { id: 77, name: 'CI' }, { id: 502, name: 'test', state: 'failed' }, path.join(dir, 'logs'));
    assert.match(fs.readFileSync(file, 'utf8'), /The failed log could not be fetched: gh is not signed in \(run gh auth login\)/);
  });

  test('a job whose gh call fails (exit 1) is written as unreadable, not thrown', async () => {
    const host = ghCiHost(() => dir, gh());
    const file = await writeJobLog(host, { id: 77, name: 'CI' }, { id: 999, name: 'x', state: 'failed' }, path.join(dir, 'logs'));
    assert.match(fs.readFileSync(file, 'utf8'), /could not be fetched/);
  });
});
