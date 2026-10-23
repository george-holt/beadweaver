import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_SLING } from '../../../dispatch/conventions';
import { StartQueuedResult } from '../../../dispatch/launcher';
import { WaitQueue } from '../../../dispatch/waitQueue';

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: id,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works.',
    labels: ['dispatch-queued'],
    dependencies: [],
    metadata: { dispatch_wait_reason: 'sessions' },
    ...over,
  };
}

/** A queued bead, slung at `at`. */
const queued = (id: string, at: string, over: Partial<Issue> = {}) => bead(id, { metadata: { dispatch_wait_reason: 'sessions', [META_SLING]: at }, ...over });

const running = (id: string) => bead(id, { labels: ['dispatch-running'] });

/** A fake session registry: starting a bead marks it running (so a second queued bead in the same pass sees the slot taken). */
class FakeLauncher {
  readonly started: string[] = [];
  refuse: Record<string, StartQueuedResult> = {};
  throwFor = new Set<string>();
  constructor(private readonly beads: Issue[]) {}
  async startQueued(id: string): Promise<StartQueuedResult> {
    if (this.throwFor.has(id)) {
      throw new Error(`boom: ${id}`);
    }
    if (this.refuse[id]) {
      return this.refuse[id];
    }
    const b = this.beads.find((x) => x.id === id)!;
    b.labels = ['dispatch-running'];
    this.started.push(id);
    return { started: true };
  }
}

suite('WaitQueue (bw-hjrn.3)', () => {
  test('starts the oldest queued bead first when exactly one slot is free', async () => {
    const beads = [queued('bw-old', '2026-01-01T00:00:00Z'), queued('bw-new', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 1 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-old' }]);
    assert.deepStrictEqual(launcher.started, ['bw-old']);
  });

  test('fills every free slot in one pass, oldest first, and stops at the cap', async () => {
    const beads = [running('bw-r'), queued('bw-c', '2026-01-03T00:00:00Z'), queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 3 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-a', 'bw-b']);
  });

  test('no free slot: nothing is started, nothing is called', async () => {
    const beads = [running('bw-r1'), running('bw-r2'), queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    assert.deepStrictEqual(await queue.process(beads), []);
    assert.deepStrictEqual(launcher.started, []);
  });

  test('AC3 (bw-eptd.2): a live session waiting on the human, or idle after its handoff, counts against maxSessions', async () => {
    const waiting = bead('bw-w', { labels: ['dispatch-needs-input'] });
    const idle = bead('bw-i', { labels: ['dispatch-needs-merge'] });
    const beads = [waiting, idle, queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const full = new WaitQueue({ launcher, maxSessions: () => 2, liveSessions: () => new Set(['bw-w', 'bw-i']) });
    assert.deepStrictEqual(await full.process(beads), [], 'both slots are held by live sessions');
    assert.deepStrictEqual(launcher.started, []);
    const oneFree = new WaitQueue({ launcher, maxSessions: () => 2, liveSessions: () => new Set(['bw-w']) });
    assert.deepStrictEqual(await oneFree.process(beads), [{ kind: 'started', id: 'bw-a' }], 'the ended one frees its slot');
  });

  test('a running bead with a live session is counted once, not twice', async () => {
    const beads = [running('bw-r'), queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2, liveSessions: () => new Set(['bw-r']) });
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-a' }]);
  });

  test('re-checks eligibility, ignoring the bead\'s own dispatch-queued label, and skips one that lost its criteria', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z', { acceptanceCriteria: '' }), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const outcomes = await queue.process(beads);
    assert.strictEqual(outcomes[0].kind, 'ineligible');
    assert.strictEqual(outcomes[0].id, 'bw-a');
    assert.deepStrictEqual(outcomes[1], { kind: 'started', id: 'bw-b' });
    assert.deepStrictEqual(launcher.started, ['bw-b']);
  });

  test('a launcher refusal (lost the race for the slot) is reported, not thrown; the bead stays queued', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    launcher.refuse['bw-a'] = { started: false, reason: 'cap', message: '1 of 1 sessions already running (beadweaver.lite.maxSessions)' };
    const queue = new WaitQueue({ launcher, maxSessions: () => 1 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'still-queued', id: 'bw-a', reason: '1 of 1 sessions already running (beadweaver.lite.maxSessions)' }]);
  });

  test('a launcher throw becomes an error outcome for that bead; the pass continues to the next', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z'), queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    launcher.throwFor.add('bw-a');
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'error', id: 'bw-a', message: 'boom: bw-a' }, { kind: 'started', id: 'bw-b' }]);
  });

  test('a call while a pass runs queues one trailing pass over the newest snapshot (matching MergeQueue\'s own contract)', async () => {
    const bwA = queued('bw-a', '2026-01-01T00:00:00Z');
    const bwB = queued('bw-b', '2026-01-02T00:00:00Z');
    // The launcher must know about bw-b from the start: it is only in the snapshot the second, trailing call passes.
    const launcher = new FakeLauncher([bwA, bwB]);
    let resolveStart!: () => void;
    const gate = new Promise<void>((r) => (resolveStart = r));
    const realStart = launcher.startQueued.bind(launcher);
    launcher.startQueued = async (id: string) => {
      await gate;
      return realStart(id);
    };
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const first = queue.process([bwA]);
    assert.ok(queue.busy());
    const second = queue.process([bwA, bwB]);
    resolveStart();
    const [firstOutcomes, secondOutcomes] = await Promise.all([first, second]);
    assert.deepStrictEqual(firstOutcomes, secondOutcomes, 'both calls resolve to the same combined run');
    // bw-b was not in the first call's snapshot; it is only picked up because the trailing pass re-reads the newest one.
    assert.deepStrictEqual(firstOutcomes, [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
    assert.ok(!queue.busy());
  });

  test('a still-blocked queued bead is skipped without calling the launcher or reporting it; an unblocked one behind it gets the slot (bw-fuzw)', async () => {
    const blocker = bead('bw-x', { status: 'open', labels: [] });
    const blocked = queued('bw-a', '2026-01-01T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const beads = [blocker, blocked, queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const reports: string[] = [];
    const queue = new WaitQueue({ launcher, maxSessions: () => 1, report: (m) => reports.push(m) });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-b']);
    assert.ok(!reports.some((r) => r.includes('bw-a')), `no report for the blocked bead: ${reports.join(' | ')}`);
  });

  test('a queued bead blocked only through its parent or grandparent is skipped while that blocker is open, and started once it closes (bw-ukrn)', async () => {
    const blocker = bead('bw-x', { status: 'open', labels: [] });
    const top = bead('bw-top', { status: 'open', issueType: 'epic', labels: [], dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const mid = bead('bw-mid', { status: 'open', issueType: 'epic', labels: [], parent: 'bw-top' });
    const viaParent = queued('bw-p', '2026-01-01T00:00:00Z', { parent: 'bw-top' });
    const viaGrandparent = queued('bw-g', '2026-01-02T00:00:00Z', { parent: 'bw-mid' });
    const beads = [blocker, top, mid, viaParent, viaGrandparent, queued('bw-b', '2026-01-03T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 3 });
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-b' }]);
    blocker.status = 'closed';
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-p' }, { kind: 'started', id: 'bw-g' }]);
  });

  test('a queued bead whose blocker has closed, or dropped out of the list, is started (bw-fuzw)', async () => {
    const beads = [
      bead('bw-x', { status: 'closed', labels: [] }),
      queued('bw-a', '2026-01-01T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] }),
      queued('bw-b', '2026-01-02T00:00:00Z', { dependencies: [{ dependsOnId: 'bw-gone', type: 'blocks' }] }),
    ];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    assert.deepStrictEqual(await queue.process(beads), [{ kind: 'started', id: 'bw-a' }, { kind: 'started', id: 'bw-b' }]);
  });

  test('a held queued bead is not started; an unheld one behind it still gets the slot (bw-eptd.5)', async () => {
    const held = queued('bw-held', '2026-01-01T00:00:00Z', { labels: ['dispatch-queued', 'hold'] });
    const beads = [held, queued('bw-b', '2026-01-02T00:00:00Z')];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 2 });
    const outcomes = await queue.process(beads);
    assert.deepStrictEqual(outcomes, [{ kind: 'started', id: 'bw-b' }]);
    assert.deepStrictEqual(launcher.started, ['bw-b']);
  });

  test('closed beads are never started even if mislabelled', async () => {
    const beads = [queued('bw-a', '2026-01-01T00:00:00Z', { status: 'closed' })];
    const launcher = new FakeLauncher(beads);
    const queue = new WaitQueue({ launcher, maxSessions: () => 5 });
    assert.deepStrictEqual(await queue.process(beads), []);
  });
});
