import * as assert from 'assert';
import { Issue, IssueChanges } from '../../../backend/types';
import { LABEL_QUEUED, META_DISPATCH_WAIT_REASON, META_SLING } from '../../../dispatch/conventions';
import { enqueueChanges } from '../../../dispatch/enqueue';
import { deriveDispatch, DispatchItem, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { BranchFilesCache, footprintOf } from '../../../dispatch/footprintSource';
import { StartQueuedResult } from '../../../dispatch/launcher';
import { deriveWaitReason, waitReasonContext } from '../../../dispatch/waitReason';
import { WaitQueue } from '../../../dispatch/waitQueue';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** Enqueueing hundreds of beads costs the cockpit nothing until one starts (bw-szyr.1). */

const QUEUED = 500;
const RUNNING = 12;

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [], ...over };
}

const running = (n: number): Issue => bead(`bw-run${n}`, { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: '2026-01-01T00:00:00Z' } });

/** The shared fake, counting every write that reaches "bd". */
class CountingBackend extends FakeIssueBackend {
  writes: string[] = [];
  private inMany = false;
  constructor(beads: Issue[]) {
    super();
    beads.forEach((b) => this.seed(b));
  }
  current(): Issue[] {
    return this.snapshot();
  }
  async update(id: string, changes: IssueChanges) {
    if (!this.inMany) {
      this.writes.push(`update ${id}`);
    }
    await super.update(id, changes);
  }
  async setMetadata(id: string, key: string, value: string) {
    if (!this.inMany) {
      this.writes.push(`setMetadata ${id}`);
    }
    await super.setMetadata(id, key, value);
  }
  async updateMany(ids: readonly string[], changes: IssueChanges, opts: { ifStatus?: string } = {}) {
    this.writes.push(`updateMany ${ids.length}`);
    this.inMany = true;
    try {
      await super.updateMany(ids, changes, opts);
    } finally {
      this.inMany = false;
    }
  }
}

const never = { startQueued: async (): Promise<StartQueuedResult> => ({ started: false, reason: 'cap', message: 'full' }) };

suite('wait queue: 500 queued (bw-szyr.1)', () => {
  const ids = Array.from({ length: QUEUED }, (_, n) => `bw-q${n}`);

  test('AC1: one write enqueues 500 beads; passes while nothing starts write nothing (cap full)', async () => {
    const backend = new CountingBackend([...Array.from({ length: RUNNING }, (_, n) => running(n)), ...ids.map((id) => bead(id))]);
    await backend.updateMany(ids, enqueueChanges(ids, '2026-01-02T00:00:00Z'));
    assert.deepStrictEqual(backend.writes, [`updateMany ${QUEUED}`], 'one write for the enqueue');
    const queue = new WaitQueue({
      launcher: never,
      maxSessions: () => RUNNING,
      pools: { sizes: () => ({}) },
      overlap: { enabled: () => true, footprint: async () => [], hot: async () => new Set(), setReason: (id) => backend.setMetadata(id, META_DISPATCH_WAIT_REASON, 'x') },
      gate: { input: () => undefined, hold: (id) => backend.setMetadata(id, META_DISPATCH_WAIT_REASON, 'x'), raiseAsk() {}, spend() {}, clearAsk() {} },
    });
    for (let n = 0; n < 5; n++) {
      await queue.process([...backend.current(), bead(`bw-noise${n}`)]);
    }
    assert.deepStrictEqual(backend.writes, [`updateMany ${QUEUED}`], 'no write per pass');
  });

  test('AC1: queued beads whose pool is full stay queued without a write per bead', async () => {
    const pooled = ids.map((id) => bead(id, { labels: [LABEL_QUEUED, 'pool:gpu'], status: 'in_progress', metadata: { [META_DISPATCH_WAIT_REASON]: 'blocked', [META_SLING]: '2026-01-02T00:00:00Z' } }));
    const holder = bead('bw-h', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
    const backend = new CountingBackend([holder, ...pooled]);
    const queue = new WaitQueue({ launcher: never, maxSessions: () => 50, pools: { sizes: () => ({ gpu: 1 }) } });
    for (let n = 0; n < 3; n++) {
      const outcomes = await queue.process([...backend.current(), bead(`bw-noise${n}`)]);
      if (n === 0) {
        assert.strictEqual(outcomes.length, QUEUED);
      }
    }
    assert.deepStrictEqual(backend.writes, []);
  });

  test('AC2: a pass over 500 queued and 12 running spawns at most one git command per running bead, cached by tip, in under 2 s', async () => {
    const runningBeads = Array.from({ length: RUNNING }, (_, n) => running(n));
    const queuedBeads = ids.map((id, n) => bead(id, { labels: [LABEL_QUEUED], status: 'in_progress', metadata: { [META_SLING]: `2026-01-02T00:00:${String(n % 60).padStart(2, '0')}Z` } }));
    const tips = new Map(runningBeads.map((b, n) => [b.id, `tip${n}`]));
    let diffs = 0;
    let tipReads = 0;
    const cache = new BranchFilesCache({
      diff: async (id) => (diffs++, [`src/${id}.ts`]),
      tips: async () => (tipReads++, tips),
    });
    const queue = new WaitQueue({
      launcher: never,
      maxSessions: () => RUNNING + 1,
      overlap: {
        enabled: () => true,
        beginPass: () => cache.beginPass(),
        // The extension's wiring: a queued bead has no branch, so it costs no git.
        footprint: async (issue) => footprintOf(issue, (issue.labels ?? []).includes(LABEL_QUEUED) ? [] : await cache.branchFiles(issue.id)),
        hot: async () => new Set(),
        setReason: async () => undefined,
      },
    });
    const started = Date.now();
    await queue.process([...runningBeads, ...queuedBeads]);
    assert.ok(diffs <= RUNNING, `${diffs} diffs for ${RUNNING} running beads`);
    assert.strictEqual(tipReads, 0, 'a cold pass needs no tip read');
    diffs = 0;
    // A newly queued bead changes what the queue reads, so each of these passes really runs.
    const extra = (n: number) => bead(`bw-extra${n}`, { labels: [LABEL_QUEUED], status: 'in_progress', metadata: { [META_SLING]: '2026-01-02T00:01:00Z' } });
    await queue.process([...runningBeads, ...queuedBeads, extra(1)]);
    await queue.process([...runningBeads, ...queuedBeads, extra(1), extra(2)]);
    assert.strictEqual(diffs, 0, 'unchanged tips are not re-diffed');
    assert.strictEqual(tipReads, 2, 'one tip read per warm pass');
    tips.set('bw-run3', 'moved');
    await queue.process([...runningBeads, ...queuedBeads, extra(1), extra(2), extra(3)]);
    assert.strictEqual(diffs, 1, 'only the bead whose tip moved is diffed again');
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  });
});

suite('wait reason derived (bw-szyr.1)', () => {
  const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 2, gateLabels: [], staleAfterDays: 5, pools: { gpu: 1 } };
  const queued = (id: string, over: Partial<Issue> = {}): Issue => bead(id, { status: 'in_progress', labels: [LABEL_QUEUED], metadata: { [META_DISPATCH_WAIT_REASON]: 'blocked', [META_SLING]: '2026-01-02T00:00:00Z' }, ...over });
  const item = (issues: Issue[]): DispatchItem[] => deriveDispatch({ issues, liveSessions: new Set(), now: Date.parse('2026-01-03T00:00:00Z') }, PREFS).items;

  test('the row and panel read the snapshot: blocked, then a full pool, then a full cap, then nothing', () => {
    const open = bead('bw-x', { dependencies: [] });
    const blocked = queued('bw-b', { dependencies: [{ dependsOnId: 'bw-x', type: 'blocks' }] });
    const pool = queued('bw-p', { labels: [LABEL_QUEUED, 'pool:gpu'] });
    const holder = bead('bw-h', { status: 'in_progress', labels: ['dispatch-running', 'pool:gpu'] });
    const plain = queued('bw-a', { metadata: { [META_SLING]: '2026-01-02T00:00:00Z' } });
    const reasons = (issues: Issue[]) => Object.fromEntries(item(issues).filter((i) => i.state === 'queued').map((i) => [i.id, i.waitReason]));
    assert.deepStrictEqual(reasons([open, holder, blocked, pool, plain]), { 'bw-b': 'blocked', 'bw-p': 'pool:gpu', 'bw-a': undefined });
    const second = bead('bw-r2', { status: 'in_progress', labels: ['dispatch-running'] });
    assert.strictEqual(reasons([holder, second, plain])['bw-a'], 'sessions', 'cap of 2 is used up');
    const stalePool = queued('bw-s', { labels: [LABEL_QUEUED, 'pool:gpu'], metadata: { [META_DISPATCH_WAIT_REASON]: 'pool:gpu', [META_SLING]: '2026-01-02T00:00:00Z' } });
    assert.strictEqual(reasons([stalePool])['bw-s'], undefined, 'a stored pool reason is dropped once the snapshot says the pool is free');
  });

  test('a reason the snapshot cannot derive (a capacity hold) is still shown from the store', () => {
    const issues = [queued('bw-a', { metadata: { [META_DISPATCH_WAIT_REASON]: 'window:2026-01-03T05:00:00Z', [META_SLING]: '2026-01-02T00:00:00Z' } })];
    assert.strictEqual(deriveWaitReason(issues[0], waitReasonContext(issues, new Set(), 5)), 'window:2026-01-03T05:00:00Z');
  });
});
