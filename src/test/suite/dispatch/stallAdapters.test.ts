import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { StallMonitor } from '../../../dispatch/stall';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import { newestMtimeMs, worktreeActivityMs, listRunning } from '../../../dispatch/stallAdapters';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], labels: ['dispatch-running'], ...over };
}

suite('dispatch/stallAdapters', () => {
  let dir: string;
  setup(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stall-')); });
  teardown(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const touch = (rel: string, ms: number) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'x');
    fs.utimesSync(f, ms / 1000, ms / 1000);
  };

  test('newestMtimeMs finds the newest file in nested directories', async () => {
    touch('a.txt', 1_000_000);
    touch('sub/deep/b.txt', 5_000_000);
    touch('sub/c.txt', 3_000_000);
    assert.strictEqual(await newestMtimeMs(dir, { includeDirs: false }), 5_000_000);
  });

  test('newestMtimeMs ignores .git and node_modules', async () => {
    touch('a.txt', 1_000_000);
    touch('.git/index', 9_000_000);
    touch('node_modules/p/x.js', 9_000_000);
    assert.strictEqual(await newestMtimeMs(dir, { includeDirs: false }), 1_000_000);
  });

  test('newestMtimeMs does not descend into .vscode-test or stat any *.asar entry (bw-ajmk)', async () => {
    touch('a.txt', 1_000_000);
    touch('.vscode-test/vscode-win32-x64-archive/resources/app/node_modules.asar', 9_000_000);
    touch('.vscode-test/other-file.txt', 9_000_000);
    touch('top-level.asar', 9_000_000); // an asar need not live under .vscode-test to be dangerous
    assert.strictEqual(await newestMtimeMs(dir, { includeDirs: false }), 1_000_000);
  });

  test('newestMtimeMs is undefined for a missing directory', async () => {
    assert.strictEqual(await newestMtimeMs(path.join(dir, 'nope')), undefined);
  });

  test('worktreeActivityMs reads the bead\'s git_worktree_path metadata', async () => {
    touch('f.txt', 7_000_000);
    assert.strictEqual(await worktreeActivityMs(bead('a', { metadata: { git_worktree_path: dir } })), 7_000_000);
  });

  test('worktreeActivityMs is undefined without a worktree path', async () => {
    assert.strictEqual(await worktreeActivityMs(bead('a')), undefined);
    assert.strictEqual(await worktreeActivityMs(bead('a', { metadata: { git_worktree_path: '' } })), undefined);
  });

  test('listRunning keeps only dispatch-running beads from the backend', async () => {
    const backend = { list: async () => [bead('a'), bead('b', { labels: [] }), bead('c', { status: 'closed' })] };
    assert.deepStrictEqual((await listRunning(backend)).map((i: Issue) => i.id), ['a']);
  });

  test('end to end: needsYou carries a running bead as stalled only after N minutes of no worktree change and no bead update', async () => {
    const MIN = 60_000;
    const T0 = Date.parse('2026-10-04T10:00:00Z');
    touch('work.txt', T0);
    const issue = bead('a', { updatedAt: new Date(T0).toISOString(), metadata: { git_worktree_path: dir } });
    let now = T0;
    let stalled: readonly string[] = [];
    const monitor = new StallMonitor({
      now: () => now, stallAfterMinutes: () => 10,
      listRunning: () => listRunning({ list: async () => [issue] }), worktreeActivityMs,
      onChange: (ids) => { stalled = ids; }, setInterval: () => 1, clearInterval: () => {},
    });
    const needsYouIds = () =>
      deriveDispatch({ issues: [issue], liveSessions: new Set(['a']), stalledIds: new Set(stalled), now }, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 })
        .needsYou.filter((n) => n.kind === 'stalled')
        .map((n) => n.id);
    now = T0 + 11 * MIN;
    touch('work.txt', T0 + 8 * MIN); // the agent wrote a file 3 minutes ago, though bd was not touched
    await monitor.check();
    assert.deepStrictEqual(needsYouIds(), []);
    now = T0 + 19 * MIN; // 11 minutes since the write
    await monitor.check();
    assert.deepStrictEqual(needsYouIds(), ['a']);
  });
});
