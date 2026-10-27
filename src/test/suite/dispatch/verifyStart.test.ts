import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { isDispatchLabel } from '../../../dispatch/conventions';
import { VerifyWorkspace } from '../../../dispatch/verify';
import { verifyFinishedSession } from '../../../dispatch/verifyWorkspace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-xncg.2: once a handoff moves a bead to Verifying (bw-xncg.1), a verify either starts or says why it could not --
 * the bead is never left in dispatch-verifying -- and the window running it holds a `verify_claim` so another window's
 * reconciler leaves it alone.
 */
class RecordingBackend extends FakeIssueBackend {
  readonly writes: string[] = [];

  async setMetadata(id: string, key: string, value: string): Promise<void> {
    await super.setMetadata(id, key, value);
    this.writes.push(`meta ${key}`);
  }

  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    await super.relabel(id, add, remove);
    this.writes.push(`relabel +${add} -${remove.join(' -')}`);
  }
}

const done = { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', handoff_at: '2026-10-27T00:00:00.000Z' };

function seed(labels: string[], meta: Record<string, unknown> = {}): RecordingBackend {
  const backend = new RecordingBackend();
  const issue: Issue = {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels,
    dependencies: [],
    metadata: { git_worktree_path: '/wt', ...done, ...meta },
  };
  backend.seed(issue);
  return backend;
}

const ws: VerifyWorkspace = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '9 passing' }) };
const dispatchOf = async (b: RecordingBackend) => ((await b.show('bw-x')).labels ?? []).filter(isDispatchLabel);

suite('verify start (bw-xncg.2): could not start', () => {
  test('could not start: a dispatch-verifying bead with no git_worktree_path ends dispatch-waiting (checks-failed) with failure_reason, never left in dispatch-verifying', async () => {
    const b = seed(['dispatch-verifying', 'pool:p'], { git_worktree_path: undefined });
    const r = await verifyFinishedSession('bw-x', b, () => undefined, ['npm test']);
    assert.strictEqual(r?.notStarted, true);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-waiting']);
    const meta = (await b.show('bw-x')).metadata ?? {};
    assert.strictEqual(meta.waiting_reason, 'checks-failed');
    assert.match(String(meta.failure_reason), /^verification could not start: bw-x records no git_worktree_path/);
    // the verify record answers the handoff, so nothing starts it again on its own
    const record = JSON.parse(String(meta.verify)) as { passed: boolean; at: string };
    assert.strictEqual(record.passed, false);
    assert.ok(Date.parse(record.at) > Date.parse(done.handoff_at));
    // reasons before the label, and one label write
    assert.deepStrictEqual(b.writes.filter((w) => w.startsWith('relabel')), ['relabel +dispatch-waiting -dispatch-verifying']);
    assert.ok(b.writes.indexOf('meta failure_reason') < b.writes.indexOf('relabel +dispatch-waiting -dispatch-verifying'));
    assert.ok(b.writes.indexOf('meta waiting_reason') < b.writes.indexOf('relabel +dispatch-waiting -dispatch-verifying'));
  });

  test('could not start: the verify workspace failing to open lands dispatch-waiting with its error, not left in dispatch-verifying', async () => {
    const b = seed(['dispatch-running']);
    const broken: VerifyWorkspace = { ...ws, prepare: async () => { throw new Error('git worktree add failed: locked'); } };
    const r = await verifyFinishedSession('bw-x', b, () => broken, ['npm test']);
    assert.strictEqual(r?.notStarted, true);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-waiting']);
    const meta = (await b.show('bw-x')).metadata ?? {};
    assert.strictEqual(meta.waiting_reason, 'checks-failed');
    assert.strictEqual(meta.failure_reason, 'verification could not start: git worktree add failed: locked');
  });

  test('could not start applies only to Verifying: a running bead with no worktree still throws and keeps its label', async () => {
    const b = seed(['dispatch-running'], { git_worktree_path: undefined });
    await assert.rejects(verifyFinishedSession('bw-x', b, () => undefined, ['npm test']), /no git_worktree_path/);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-running']);
  });
});

suite('verify start (bw-xncg.2): verify claim', () => {
  test('verify claim: stamped with this window and the time before the verify starts, and refreshed while it runs', async () => {
    const b = seed(['dispatch-verifying']);
    let clock = Date.parse('2026-10-27T10:00:00.000Z');
    const claims: string[] = [];
    const slow: VerifyWorkspace = {
      ...ws,
      run: async () => {
        claims.push(String((await b.show('bw-x')).metadata?.verify_claim));
        clock += 5000;
        await new Promise((r) => setTimeout(r, 60)); // several refreshes at 10ms
        claims.push(String((await b.show('bw-x')).metadata?.verify_claim));
        return { exitCode: 0, output: '9 passing' };
      },
    };
    const r = await verifyFinishedSession('bw-x', b, () => slow, ['npm test'], undefined, { windowId: 'win-1', refreshMs: 10, now: () => clock });
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.ok(b.writes.indexOf('meta verify_claim') < b.writes.indexOf('meta verify'), b.writes.join(', '));
    assert.deepStrictEqual(JSON.parse(claims[0]), { window: 'win-1', at: '2026-10-27T10:00:00.000Z' });
    assert.deepStrictEqual(JSON.parse(claims[1]), { window: 'win-1', at: '2026-10-27T10:00:05.000Z' }, 'refreshed while running');
    // the refresh stops with the verify
    const n = b.writes.filter((w) => w === 'meta verify_claim').length;
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual(b.writes.filter((w) => w === 'meta verify_claim').length, n);
  });

  test('verify claim: none is written without one, and a claim write that fails does not stop the verify', async () => {
    const plain = seed(['dispatch-verifying']);
    await verifyFinishedSession('bw-x', plain, () => ws, ['npm test']);
    assert.ok(!plain.writes.includes('meta verify_claim'));
    const flaky = seed(['dispatch-verifying']);
    const setMetadata = flaky.setMetadata.bind(flaky);
    flaky.setMetadata = async (id, key, value) => {
      if (key === 'verify_claim') {
        throw new Error('store busy');
      }
      await setMetadata(id, key, value);
    };
    const r = await verifyFinishedSession('bw-x', flaky, () => ws, ['npm test'], undefined, { windowId: 'w', refreshMs: 1000 });
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
  });
});
