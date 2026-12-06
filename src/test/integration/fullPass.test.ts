import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitCommits, locateCulprits } from '../../dispatch/culprit';
import { FullPass, knownFailureTitles } from '../../dispatch/fullPass';
import { fileRedMain, IntervalState, META_RED_TEST } from '../../dispatch/intervalChecks';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT } from '../../dispatch/conventions';
import { runInCleanCheckout } from '../../dispatch/verifyWorkspace';
import { MemoryBackend } from '../fakes/memoryBackend';

/**
 * bw-qhkb.6 end to end: a real git repo whose main gets three merges after a green pass, the middle one bad. The next
 * full pass groups all three, reports the failure once, and the bisect names the middle merge and its bead.
 */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

const TITLE = 'the feature file must be sound';

suite('full pass traces a new failure to the merge that caused it (real git)', function () {
  this.timeout(60000);
  let root: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fullpass-'));
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'T');
    git(root, 'config', 'user.email', 't@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  function land(file: string, content: string, message: string): string {
    fs.writeFileSync(path.join(root, file), content);
    git(root, 'add', file);
    git(root, 'commit', '-q', '-m', message);
    return git(root, 'rev-parse', 'HEAD');
  }

  test('three merges land after a green pass, one is bad: the new failure is reported once and traced to it', async () => {
    const base = land('feature.txt', 'sound', 'base');
    const m1 = land('one.txt', '1', 'merge one (bw-one)');
    const bad = land('feature.txt', 'broken', 'merge two (bw-two)');
    const m3 = land('three.txt', '3', 'merge three (bw-three)');

    const issue = (id: string, merged: string) =>
      ({ id, title: id, status: 'closed', priority: 2, issueType: 'task', labels: [], dependencies: [], metadata: { [META_MERGED_COMMIT]: merged } }) as never;
    const backend = new MemoryBackend([issue('bw-one', m1), issue('bw-two', bad), issue('bw-three', m3)]);

    // The "test" reads feature.txt at the commit under test, as a clean checkout of it would.
    const runAt = async (sha: string) => {
      const content = git(root, 'show', `${sha}:feature.txt`);
      return { failingTests: content === 'sound' ? [] : [TITLE], failedCommands: [] };
    };
    let state: IntervalState = { lastRunSha: base, lastGreenSha: base };
    const category = { name: 'unit', commands: ['npm test'] };
    const reports: string[][] = [];
    const pass = new FullPass({
      categories: () => [category],
      mainTip: async () => git(root, 'rev-parse', 'main'),
      run: (sha) => runAt(sha),
      groupSize: () => 5,
      known: () => knownFailureTitles(backend),
      fileNew: async (c, titles, sha, since) => {
        reports.push([...titles]);
        await fileRedMain(backend, titles, sha, since, c.name);
        await locateCulprits(backend, { commits: gitCommits(root), run: (s) => runAt(s) }, c.commands, titles);
      },
      state: { get: async () => state, set: async (s) => void (state = s) },
      now: () => 0,
    });

    const first = await pass.tick();
    assert.ok(first.kind === 'done' && first.since === base && first.sha === m3, 'the group is every merge since the last pass');
    assert.deepStrictEqual(first.newFailures, [TITLE]);

    const red = (await backend.list()).find((i) => i.metadata?.[META_RED_TEST] === TITLE);
    assert.ok(red, 'a red-main bead was filed');
    assert.strictEqual(red.metadata?.[META_CULPRIT_COMMIT], bad);
    assert.strictEqual(red.metadata?.[META_CULPRIT_BEAD], 'bw-two');

    // A later merge: the failure is still there but a bead tracks it, so the next pass reports nothing new.
    land('four.txt', '4', 'merge four');
    const second = await pass.tick();
    assert.ok(second.kind === 'done');
    assert.deepStrictEqual(second.newFailures, []);
    assert.strictEqual(reports.length, 1);
  });

  /** One squash commit per bead on `main`, counted the way the extension counts a group (extension.ts `mergeCount`). */
  const mergeCount = async (since: string | undefined, sha: string) => (since ? Number(git(root, 'rev-list', '--count', '--first-parent', `${since}..${sha}`)) : 1);

  test('three merges land with one bad and the pass restarts between them: the new failure is still traced to the bad one (bw-jxjg.2)', async () => {
    const base = land('feature.txt', 'sound', 'base');
    const issue = (id: string, merged: string) =>
      ({ id, title: id, status: 'closed', priority: 2, issueType: 'task', labels: [], dependencies: [], metadata: { [META_MERGED_COMMIT]: merged } }) as never;
    const backend = new MemoryBackend([]);
    const runAt = async (sha: string) => {
      const content = git(root, 'show', `${sha}:feature.txt`);
      return { failingTests: content === 'sound' ? [] : [TITLE], failedCommands: [] };
    };
    let state: IntervalState = { lastRunSha: base, lastGreenSha: base };
    const category = { name: 'unit', commands: ['npm test'] };
    const reports: Array<{ titles: string[]; since: string | undefined }> = [];
    const started: string[] = [];
    let final = '';
    const pass = new FullPass({
      categories: () => [category],
      mainTip: async () => git(root, 'rev-parse', 'main'),
      // Every run but the one on the final tip waits to be stopped, as a run that a landing bead interrupts does.
      run: async (sha, _c, signal) => {
        started.push(sha);
        if (sha !== final) {
          await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
        }
        return runAt(sha);
      },
      groupSize: () => 5,
      mergeCount,
      known: () => knownFailureTitles(backend),
      fileNew: async (c, titles, sha, since) => {
        reports.push({ titles: [...titles], since });
        await fileRedMain(backend, titles, sha, since, c.name);
        await locateCulprits(backend, { commits: gitCommits(root), run: (s) => runAt(s) }, c.commands, titles);
      },
      state: { get: async () => state, set: async (s) => void (state = s) },
      now: () => 0,
    });

    const m1 = land('one.txt', '1', 'merge one (bw-one)');
    backend.seed(issue('bw-one', m1));
    const first = pass.tick();
    await new Promise((r) => setTimeout(r, 50));
    const bad = land('feature.txt', 'broken', 'merge two (bw-two)'); // restart one
    backend.seed(issue('bw-two', bad));
    assert.strictEqual((await pass.tick()).kind, 'stopping');
    await new Promise((r) => setTimeout(r, 50));
    const m3 = land('three.txt', '3', 'merge three (bw-three)'); // restart two
    backend.seed(issue('bw-three', m3));
    final = m3;
    assert.strictEqual((await pass.tick()).kind, 'stopping');

    const done = await first;
    assert.deepStrictEqual(started, [m1, bad, m3], 'two runs were stopped and a third finished');
    assert.ok(done.kind === 'done' && done.since === base && done.sha === m3, 'the group is still every merge since the last finished pass');
    assert.deepStrictEqual(done.kind === 'done' && done.newFailures, [TITLE]);
    assert.deepStrictEqual(reports.map((r) => r.titles), [[TITLE]], 'reported once');

    const red = (await backend.list()).find((i) => i.metadata?.[META_RED_TEST] === TITLE);
    assert.ok(red, 'a red-main bead was filed');
    assert.strictEqual(red.metadata?.[META_CULPRIT_COMMIT], bad, 'traced to the middle merge after two restarts');
    assert.strictEqual(red.metadata?.[META_CULPRIT_BEAD], 'bw-two');
  });

  test('a stopped run leaves no test process, frees the test slot, files no red-main bead and shows in the run log as stopped (bw-jxjg.2)', async function () {
    this.timeout(120000);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fullpass-stop-'));
    const savedLog = process.env.BW_RUN_LOG_FILE;
    const logFile = path.join(scratch, 'runs.jsonl');
    process.env.BW_RUN_LOG_FILE = logFile;
    try {
      // One machine slot: a stopped run that kept it would leave the next run (and the check below) waiting for ever.
      const home = path.join(scratch, 'home');
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(path.join(home, 'machine.json'), JSON.stringify({ testSlots: 1 }));
      const slotEnv = { BEADWEAVER_HOME: home, BW_TEST_SLOT_DIR: path.join(scratch, 'slots') };
      const heldFile = path.join(scratch, 'held.txt');
      const takeSlot = path.resolve(__dirname, '../../../scripts/take-slot.js');
      const holder = `const { takeSlot } = require(process.env.BW_TEST_TAKE_SLOT);
takeSlot({ cwd: process.cwd(), log() {} }).then(() => {
  require('fs').writeFileSync(process.env.BW_TEST_HELD_FILE, String(process.pid));
  setInterval(() => {}, 1000);
});
`;
      const base = land('holder.js', 'process.exit(0);\n', 'base');
      const blocking = land('holder.js', holder, 'merge one (bw-one)');
      const backend = new MemoryBackend([]);
      const filed: string[][] = [];
      let state: IntervalState = { lastRunSha: base, lastGreenSha: base };
      const category = { name: 'unit', commands: ['node holder.js'] };
      const pass = new FullPass({
        categories: () => [category],
        mainTip: async () => git(root, 'rev-parse', 'main'),
        run: (sha, c, signal) =>
          runInCleanCheckout(root, sha, [...c.commands], { timeoutMs: 60_000, signal, tmpDir: scratch }, 'pass', {
            ...slotEnv,
            BW_TEST_TAKE_SLOT: takeSlot,
            BW_TEST_HELD_FILE: heldFile,
            BW_NO_CACHE: '1',
          }),
        groupSize: () => 5,
        mergeCount,
        known: () => knownFailureTitles(backend),
        fileNew: async (_c, titles) => void filed.push([...titles]),
        state: { get: async () => state, set: async (s) => void (state = s) },
        now: () => 0,
      });

      const first = pass.tick();
      const until = async (ok: () => boolean, what: string) => {
        for (let i = 0; i < 600 && !ok(); i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        assert.ok(ok(), what);
      };
      await until(() => fs.existsSync(heldFile), 'the test command took its slot and is running');
      const pid = Number(fs.readFileSync(heldFile, 'utf8'));
      const alive = (p: number) => {
        try {
          process.kill(p, 0);
          return true;
        } catch {
          return false;
        }
      };
      assert.ok(alive(pid));

      land('holder.js', 'process.exit(0);\n', 'merge two (bw-two)'); // lands while the run covers one bead
      assert.strictEqual((await pass.tick()).kind, 'stopping');
      const done = await first; // the restarted run on the new tip finished
      assert.ok(done.kind === 'done' && done.sha !== blocking && done.failed.length === 0);

      await until(() => !alive(pid), 'the stopped run left no test process running');
      // The slot is free: a new run takes it at once instead of queueing behind the stopped one.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const testSlot = require('../../../scripts/test-slot.js') as { acquire(o: object): Promise<{ release(): void }> };
      const slot = await Promise.race([
        testSlot.acquire({ env: { ...process.env, ...slotEnv }, cwd: root, log: () => {} }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the test slot was not freed')), 20_000)),
      ]);
      slot.release();

      assert.deepStrictEqual(filed, [], 'no red-main bead was filed for the stopped run');
      assert.deepStrictEqual(await backend.list(), []);
      const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
      const stopped = lines.filter((l) => l.stopped === true);
      assert.strictEqual(stopped.length, 1, 'the run log has one stopped line');
      assert.strictEqual(stopped[0].failed, 0, 'stopped, not failed');
      assert.deepStrictEqual(stopped[0].failingTests, []);
    } finally {
      if (savedLog === undefined) {
        delete process.env.BW_RUN_LOG_FILE;
      } else {
        process.env.BW_RUN_LOG_FILE = savedLog;
      }
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
});
