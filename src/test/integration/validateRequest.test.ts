import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCli } from '../../cli/bw';
import { BeadEvent } from '../../dispatch/events';
import { gitCiPorts, gitValidatePorts } from '../../dispatch/validateRequest';
import type { Validation } from '../../dispatch/validations';
import { FakeRepo } from '../fakes/fakeRepo';
import { MemoryBackend, queuedBead } from '../fakes/memoryBackend';

/** bw-tfwx.3 end to end: real git, real clean checkout, real child processes; the bead store and the event log are in memory. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

suite('bw validate (real git, bw-tfwx.3)', function () {
  this.timeout(120000);
  let root: string;
  let tmp: string;
  let events: BeadEvent[];
  let table: Validation[];

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-validate-'));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-validate-tmp-'));
    events = [];
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'T');
    git(root, 'config', 'user.email', 't@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(root, 'marker.txt'), 'v1');
    // A script file, not `node -e "..."`: the same command text on cmd and on sh (quotes and backticks mean different things to each).
    fs.writeFileSync(
      path.join(root, 'check.js'),
      `const fs = require('fs');\nfs.appendFileSync(${JSON.stringify(path.join(tmp, 'runs.txt'))}, 'x');\nif (fs.readFileSync('marker.txt', 'utf8') !== 'v1') { console.error('marker is not v1'); process.exit(1); }\n`,
    );
    git(root, 'add', 'marker.txt', 'check.js');
    git(root, 'commit', '-q', '-m', 'base');
    table = [
      // check.js passes only while marker.txt says v1, and counts its own runs by appending to a file outside the checkout.
      {
        name: 'unit',
        trigger: 'manual',
        agentMayRequest: true,
        commands: ['node check.js'],
      },
      { name: 'gate', commands: ['node -e "0"'], trigger: 'event', on: 'bead.merge-gate' },
    ];
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const runs = (): number => (fs.existsSync(path.join(tmp, 'runs.txt')) ? fs.readFileSync(path.join(tmp, 'runs.txt'), 'utf8').length : 0);

  function cli(args: string[]) {
    const fake = new FakeRepo();
    return runCli(['validate', 'bw-v', ...args], {
      backend: new MemoryBackend([queuedBead('bw-v', root)]),
      workspaceFor: fake.workspaceFor,
      commands: [],
      git: fake.git,
      batchGit: fake.batchGit,
      validate: { ...gitValidatePorts(() => table, { tmpDir: tmp }), backend: new MemoryBackend([queuedBead('bw-v', root)]), events: { record: async (_id, e) => void events.push(e) } },
    });
  }

  suite('bw validate: local', () => {
    test('a validation runs on the latest commit in a clean copy and prints passed, then failed with its log path', async () => {
      const passed = await cli(['unit']);
      assert.strictEqual(passed.exitCode, 0, passed.stdout);
      assert.match(passed.stdout, /^passed: unit on [0-9a-f]{7}/m);
      assert.match(passed.stdout, /^log: .+\.log$/m);
      assert.strictEqual(runs(), 1);

      fs.writeFileSync(path.join(root, 'marker.txt'), 'v2');
      git(root, 'commit', '-q', '-am', 'break it');
      const failed = await cli(['unit']);
      assert.strictEqual(failed.exitCode, 1, failed.stdout);
      assert.match(failed.stdout, /^failed: unit on [0-9a-f]{7}/m);
      const log = /^log: (.+)$/m.exec(failed.stdout)?.[1];
      assert.ok(log && fs.existsSync(log), `the printed log path exists: ${failed.stdout}`);
      assert.ok(fs.readFileSync(log, 'utf8').includes('marker is not v1'));
      assert.strictEqual(runs(), 2);
    });

    test('it runs on the commit, not on the files in the worktree: a clean copy of HEAD', async () => {
      const r = await cli(['unit']);
      assert.strictEqual(r.exitCode, 0, r.stdout);
      // An ignored file never reaches the copy, and the run left no checkout behind.
      assert.deepStrictEqual(git(root, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
    });
  });

  suite('bw validate: uncommitted', () => {
    test('with uncommitted changes the request is refused and says to commit first, and nothing runs', async () => {
      fs.writeFileSync(path.join(root, 'marker.txt'), 'edited, not committed');
      const r = await cli(['unit']);
      assert.strictEqual(r.exitCode, 2);
      assert.match(r.stdout, /uncommitted changes/);
      assert.match(r.stdout, /commit/);
      assert.strictEqual(runs(), 0);
    });

    test('an untracked file counts as uncommitted too', async () => {
      fs.writeFileSync(path.join(root, 'new.txt'), 'new');
      const r = await cli(['unit']);
      assert.strictEqual(r.exitCode, 2);
      assert.match(r.stdout, /uncommitted changes/);
    });
  });

  suite('bw validate: push (bw-tfwx.4)', () => {
    test('a GitHub CI validation pushes the bead branch to origin and nothing else: main and other local branches stay as they were', async () => {
      const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-validate-origin-'));
      try {
        git(origin, 'init', '-q', '--bare', '-b', 'main');
        git(root, 'remote', 'add', 'origin', origin);
        git(root, 'push', '-q', 'origin', 'main');
        git(root, 'branch', 'other');
        git(root, 'checkout', '-q', '-b', 'bead/bw-v');
        fs.writeFileSync(path.join(root, 'marker.txt'), 'v1 plus');
        git(root, 'commit', '-q', '-am', 'bead work');
        // main moves on locally too: a push of "everything" or of main would show.
        git(root, 'branch', '-f', 'main', 'HEAD');
        const commit = git(root, 'rev-parse', 'HEAD');
        const mainBefore = git(origin, 'rev-parse', 'refs/heads/main');
        table.push({ name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', agentMayRequest: true });

        const fake = new FakeRepo();
        const lines: string[] = [];
        let reads = 0;
        const run = { id: 9, name: 'CI', state: 'passed' as const, url: 'https://github.test/run/9', branch: 'bead/bw-v', sha: commit, createdAt: 'x', jobs: [{ id: 1, name: 'linux', state: 'passed' as const }] };
        const r = await runCli(['validate', 'bw-v', 'ci'], {
          backend: new MemoryBackend([queuedBead('bw-v', root)]),
          workspaceFor: fake.workspaceFor,
          commands: [],
          git: fake.git,
          batchGit: fake.batchGit,
          validate: {
            ...gitValidatePorts(() => table, { tmpDir: tmp }),
            backend: new MemoryBackend([queuedBead('bw-v', root)]),
            events: { record: async (_id, e) => void events.push(e) },
            ci: {
              ...gitCiPorts(root, (l) => void lines.push(l)),
              host: { runs: async () => ({ ok: true, runs: reads++ < 2 ? [] : [run] }), failedLog: async () => ({ ok: false, why: 'unreadable', message: 'not used' }) },
              sleep: async () => undefined,
              pollMs: 1,
            },
          },
        });
        assert.strictEqual(r.exitCode, 0, r.stdout);
        assert.match(r.stdout, /^passed: ci on [0-9a-f]{7} \(GitHub CI\)/m);
        assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/bead/bw-v'), commit, 'origin holds the bead branch at its tip');
        assert.deepStrictEqual(git(origin, 'for-each-ref', '--format=%(refname)').split('\n').sort(), ['refs/heads/bead/bw-v', 'refs/heads/main'], 'no other branch reached origin');
        assert.strictEqual(git(origin, 'rev-parse', 'refs/heads/main'), mainBefore, 'origin main did not move');
        assert.ok(lines.some((l) => l.startsWith('job linux: passed')));
      } finally {
        fs.rmSync(origin, { recursive: true, force: true });
      }
    });
  });

  suite('bw validate: reuse', () => {
    test('a second request on the same code returns the earlier result without running again, and says so', async () => {
      const first = await cli(['unit']);
      assert.strictEqual(first.exitCode, 0, first.stdout);
      assert.doesNotMatch(first.stdout, /not run again/);
      const second = await cli(['unit']);
      assert.strictEqual(second.exitCode, 0, second.stdout);
      assert.match(second.stdout, /^reused: unit already passed on this code/m);
      assert.match(second.stdout, /not run again/);
      assert.strictEqual(runs(), 1);
    });

    test('a failed result is reused with its failing log, and new code runs again', async () => {
      fs.writeFileSync(path.join(root, 'marker.txt'), 'v2');
      git(root, 'commit', '-q', '-am', 'break it');
      const first = await cli(['unit']);
      const second = await cli(['unit']);
      assert.strictEqual(second.exitCode, 1);
      assert.match(second.stdout, /^reused: unit already failed on this code/m);
      assert.strictEqual(/^log: (.+)$/m.exec(second.stdout)?.[1], /^log: (.+)$/m.exec(first.stdout)?.[1]);
      assert.strictEqual(runs(), 1);

      fs.writeFileSync(path.join(root, 'marker.txt'), 'v1');
      git(root, 'commit', '-q', '-am', 'fix it');
      // Asking again after a failure needs the cause and a category (bw-tfwx.7).
      const refused = await cli(['unit']);
      assert.strictEqual(refused.exitCode, 2, refused.stdout);
      assert.strictEqual(runs(), 1);
      const third = await cli(['unit', '--cause', 'The marker file held the wrong version.', '--category', 'code']);
      assert.strictEqual(third.exitCode, 0, third.stdout);
      assert.strictEqual(runs(), 2);
    });

    test('the same files in a different commit are the same code: an empty commit reuses the result', async () => {
      await cli(['unit']);
      git(root, 'commit', '-q', '--allow-empty', '-m', 'same tree');
      const again = await cli(['unit']);
      assert.match(again.stdout, /^reused:/m);
      assert.strictEqual(runs(), 1);
    });
  });
});
