import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCli } from '../../cli/bw';
import { waitingReasonOf } from '../../dispatch/conventions';
import { EventLog } from '../../dispatch/events';
import { WAITING_REASON_PRESENTATION } from '../../dispatch/model/dispatch';
import { gitValidatePorts } from '../../dispatch/validateRequest';
import type { LoopLimits } from '../../dispatch/validationLoop';
import type { Validation } from '../../dispatch/validations';
import { FakeRepo } from '../fakes/fakeRepo';
import { MemoryBackend, queuedBead } from '../fakes/memoryBackend';

/** bw-tfwx.9 end to end: real git, real clean checkout, real child processes; the bead store and its journal are in memory. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

suite('bw validate: the loop stops and asks the user (real git, bw-tfwx.9)', function () {
  this.timeout(180000);
  let root: string;
  let tmp: string;
  let backend: MemoryBackend;
  let limits: LoopLimits;
  let n: number;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-loop-'));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-loop-tmp-'));
    n = 1;
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'T');
    git(root, 'config', 'user.email', 't@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(root, 'marker.txt'), 'v1');
    // Passes only while marker.txt says v1, and counts its own runs by appending to a file outside the checkout.
    fs.writeFileSync(
      path.join(root, 'check.js'),
      `const fs = require('fs');\nfs.appendFileSync(${JSON.stringify(path.join(tmp, 'runs.txt'))}, 'x');\nif (fs.readFileSync('marker.txt', 'utf8') !== 'v1') { console.error('marker is not v1'); process.exit(1); }\n`,
    );
    git(root, 'add', 'marker.txt', 'check.js');
    git(root, 'commit', '-q', '-m', 'base');
    backend = new MemoryBackend([queuedBead('bw-v', root, { labels: ['dispatch-running'] })]);
    limits = { failedRounds: 3, stopOn: ['repeated-cause'], optionalRuns: 6 };
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const table: Validation[] = [{ name: 'unit', trigger: 'manual', agentMayRequest: true, commands: ['node check.js'] }];
  const runs = (): number => (fs.existsSync(path.join(tmp, 'runs.txt')) ? fs.readFileSync(path.join(tmp, 'runs.txt'), 'utf8').length : 0);

  /** A new commit that still fails (the agent "fixed" something else), then the request that asks about it. */
  async function ask(): Promise<{ exitCode: number; stdout: string }> {
    n += 1;
    fs.writeFileSync(path.join(root, 'marker.txt'), `v${n}`);
    git(root, 'commit', '-q', '-am', `attempt ${n}`);
    const fake = new FakeRepo();
    return runCli(['validate', 'bw-v', 'unit', '--cause', `attempt ${n - 1} did not help`, '--category', 'code'], {
      backend,
      workspaceFor: fake.workspaceFor,
      commands: [],
      git: fake.git,
      batchGit: fake.batchGit,
      validate: {
        ...gitValidatePorts(() => table, { tmpDir: tmp }),
        backend,
        events: new EventLog(backend, { log: () => undefined, now: Date.now }),
        loop: () => limits,
      },
    });
  }

  async function assertWaitingOnUser(reason: RegExp): Promise<void> {
    const issue = await backend.show('bw-v');
    assert.strictEqual(waitingReasonOf(issue), 'loop-stopped');
    assert.ok(issue.labels?.includes('dispatch-waiting') && !issue.labels.includes('dispatch-running'), `labels: ${issue.labels}`);
    assert.match(String(issue.metadata?.failure_reason), reason);
    assert.strictEqual(WAITING_REASON_PRESENTATION['loop-stopped'].word, 'Validation loop stopped');
  }

  suite('validation loop: rounds spent', () => {
    test('after the allowed failed rounds the next request is refused, and the bead waits on the user with the reason', async () => {
      limits = { failedRounds: 2, stopOn: ['rounds-spent'], optionalRuns: 6 };
      assert.strictEqual((await ask()).exitCode, 1);
      assert.strictEqual((await ask()).exitCode, 1);
      assert.strictEqual(runs(), 2);
      const refused = await ask();
      assert.strictEqual(refused.exitCode, 2, refused.stdout);
      assert.match(refused.stdout, /^refused: 2 failed rounds of 2 allowed are spent/m);
      assert.strictEqual(runs(), 2, 'nothing ran for the refused request');
      await assertWaitingOnUser(/2 failed rounds of 2 allowed/);
    });
  });

  suite('validation loop: same cause', () => {
    test('the same cause failing again after a fix stops the loop with rounds left', async () => {
      limits = { failedRounds: 5, stopOn: ['repeated-cause'], optionalRuns: 6 };
      assert.strictEqual((await ask()).exitCode, 1);
      assert.strictEqual((await ask()).exitCode, 1);
      const refused = await ask();
      assert.strictEqual(refused.exitCode, 2, refused.stdout);
      assert.match(refused.stdout, /the same cause failed unit again after a fix/);
      assert.strictEqual(runs(), 2, 'two of the five allowed rounds were spent');
      await assertWaitingOnUser(/the same cause failed unit again/);
    });
  });
});
