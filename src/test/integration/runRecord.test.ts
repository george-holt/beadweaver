import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listRuns, RunHandle } from '../../dispatch/runRecord';
import { runSteps } from '../../dispatch/runSteps';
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

const node = (code: string): string => `node -e "${code}"`;

suite('steps recorded per check (real git, bw-gtzc)', function () {
  this.timeout(60000);
  let root: string;
  let tmp: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-steps-'));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-steps-tmp-'));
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

  // Scheduled checks (interval, pass), Post-merge checks (shadow), the main baseline and the Re-check (queue) all go through
  // runInCleanCheckout under their own source; Build and tests (verify) plans through the verify workspace's `plan`.
  for (const source of ['interval', 'pass', 'shadow', 'baseline', 'queue']) {
    test(`a ${source} run records a step for each command, planned before the first starts, with each step's log line`, async () => {
      const sha = git(root, 'rev-parse', 'HEAD');
      const commands = [node("console.log('one')"), node('process.exit(4)'), node("console.log('three')")];
      const result = await runInCleanCheckout(root, sha, commands, { tmpDir: tmp }, source);
      const rec = (await listRuns(await runsDir(root))).find((r) => r.id === result.runId)!;
      assert.deepStrictEqual(rec.planned, commands);
      const steps = runSteps(rec, Date.now());
      assert.deepStrictEqual(steps.map((s) => s.state), ['done', 'failed', 'done']);
      const lines = fs.readFileSync(rec.log, 'utf8').split('\n');
      for (const s of steps) {
        assert.strictEqual(lines[(s.logLine ?? 0) - 1], `$ ${s.command}`, `step ${s.n}'s line`);
      }
    });
  }

  test('a Re-check batch records a step for each command', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-steps-batch-'));
    try {
      const run = new RunHandle(dir, { check: 'batch', source: 'queue' });
      const commands = ['a', 'b'];
      run.plan(commands);
      assert.deepStrictEqual(runSteps((await listRuns(dir))[0], Date.now()).map((s) => s.state), ['waiting', 'waiting']);
      for (const c of commands) {
        await run.command(c, (o) => runCommand(node(`console.log('${c}')`), dir, 20000, {}, undefined, undefined, o));
      }
      run.finishFromCommands();
      assert.deepStrictEqual(runSteps((await listRuns(dir))[0], Date.now()).map((s) => s.state), ['done', 'done']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a run whose checkout fails reads could not run, with the commands not run', async () => {
    const result = await runInCleanCheckout(root, 'not-a-real-commit', ['npm test'], { tmpDir: tmp }, 'baseline').catch(() => undefined);
    assert.strictEqual(result, undefined, 'the checkout failure is thrown');
    const [rec] = await listRuns(await runsDir(root));
    assert.strictEqual(rec.state, 'failed');
    assert.ok(rec.couldNotRun, 'the record says why');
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
