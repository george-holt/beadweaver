import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listRuns, RunHandle } from '../../dispatch/runRecord';
import { runCommand, runInCleanCheckout, runsDir } from '../../dispatch/verifyWorkspace';

/** bw-tbws end to end: real git, real child processes. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

suite('run keeps its log and record (real git, bw-tbws)', function () {
  this.timeout(60000);
  let root: string;
  let tmp: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-runrec-'));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-runrec-tmp-'));
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'T');
    git(root, 'config', 'user.email', 't@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(root, 'a.txt'), 'a');
    git(root, 'add', 'a.txt');
    git(root, 'commit', '-q', '-m', 'base');
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const node = (code: string): string => `node -e "${code}"`;

  for (const [source, check] of [['interval', 'interval'], ['baseline', 'baseline'], ['culprit', 'culprit'], ['pass', 'pass']] as const) {
    test(`a green and a red ${source} run each keep the complete output, the commit, what started them and every command's exit code`, async () => {
      const sha = git(root, 'rev-parse', 'HEAD');
      const green = await runInCleanCheckout(root, sha, [node("console.log('hello from green')")], { tmpDir: tmp }, source);
      const red = await runInCleanCheckout(root, sha, [node("console.log('before'); console.error('boom detail'); process.exit(3)"), node("console.log('second')")], { tmpDir: tmp }, source);
      assert.ok(green.runId && green.logPath && red.runId && red.logPath, 'each run names its id and log');

      const runs = await listRuns(await runsDir(root));
      const g = runs.find((r) => r.id === green.runId)!;
      const r = runs.find((x) => x.id === red.runId)!;
      assert.strictEqual(g.state, 'passed');
      assert.strictEqual(r.state, 'failed');
      assert.strictEqual(r.commit, sha);
      assert.strictEqual(r.source, source);
      assert.strictEqual(r.check, check);
      assert.deepStrictEqual(r.commands.map((c) => c.exitCode), [3, 0]);
      assert.ok(r.commands.every((c) => c.startedAt && c.endedAt));

      assert.ok(fs.readFileSync(green.logPath!, 'utf8').includes('hello from green'));
      const log = fs.readFileSync(red.logPath!, 'utf8');
      for (const piece of ['before', 'boom detail', 'second', '[exit 3', '[exit 0']) {
        assert.ok(log.includes(piece), `the red run's log lacks "${piece}":\n${log}`);
      }
    });
  }

  test('a run whose first command fails before any test starts still leaves a record and a log', async () => {
    const sha = git(root, 'rev-parse', 'HEAD');
    const result = await runInCleanCheckout(root, sha, ['node definitely-not-a-file.js'], { tmpDir: tmp }, 'interval');
    assert.deepStrictEqual(result.failedCommands, ['node definitely-not-a-file.js']);
    const [record] = (await listRuns(await runsDir(root))).filter((r) => r.id === result.runId);
    assert.strictEqual(record.state, 'failed');
    assert.ok(fs.readFileSync(record.log, 'utf8').includes('definitely-not-a-file'));
  });
});

suite('log grows while the run is live (bw-tbws)', function () {
  this.timeout(30000);
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-runlive-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('the first line is readable from the log while the command is still running, and the record says running', async () => {
    const run = new RunHandle(dir, { check: 'queue', source: 'queue' });
    const script = "console.log('first line'); setTimeout(() => { console.log('last line'); }, 1500);";
    const done = run.command('slow', (onOutput) => runCommand(`node -e "${script}"`, dir, 20000, {}, undefined, undefined, onOutput));
    const deadline = Date.now() + 10000;
    let midway = '';
    while (Date.now() < deadline) {
      midway = fs.readFileSync(run.logPath, 'utf8');
      if (midway.includes('first line')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(midway.includes('first line'), `no output in the log while running: ${midway}`);
    assert.ok(!midway.includes('last line'), 'the command was still running when the log was read');
    assert.strictEqual((await listRuns(dir))[0].state, 'running');
    await done;
    run.finishFromCommands();
    assert.ok(fs.readFileSync(run.logPath, 'utf8').includes('last line'));
    assert.strictEqual((await listRuns(dir))[0].state, 'passed');
  });
});
