import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitCommits, locateCulprits } from '../../dispatch/culprit';
import { FullPass, knownFailureTitles } from '../../dispatch/fullPass';
import { fileRedMain, IntervalState, META_RED_TEST } from '../../dispatch/intervalChecks';
import { META_CULPRIT_BEAD, META_CULPRIT_COMMIT, META_MERGED_COMMIT } from '../../dispatch/conventions';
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
});
