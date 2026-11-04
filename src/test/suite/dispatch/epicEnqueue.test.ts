import * as assert from 'assert';
import { BackendError, Issue, IssueChanges, StopResult } from '../../../backend/types';
import { DispatchActions } from '../../../dispatch/actions';
import { applyEnqueueRepair, ENQUEUE_REPAIR_WINDOW_MS, enqueueChanges, enqueueRepairs, META_ENQUEUE_SET } from '../../../dispatch/enqueue';
import { LABEL_QUEUED, LABEL_RUNNING, META_DISPATCH_WAIT_REASON, META_SLING } from '../../../dispatch/conventions';
import { epicSlingIds, slingEpicSummary } from '../../../dispatch/epicSling';
import { BeadWorkspace, BeadWorkspaces, Launcher, SessionTerminals } from '../../../dispatch/launcher';
import { Reconciler, ReconcilerPorts } from '../../../dispatch/reconciler';
import { WaitQueue } from '../../../dispatch/waitQueue';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** Sling epic's durable enqueue (bw-pbhb): one write, restart-safe, repairable. */

const EPIC = 'bw-e';
const IDS = Array.from({ length: 9 }, (_, n) => `${EPIC}.${n + 1}`);

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: id, status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [], ...over };
}

/** The epic and nine children: .2 waits on .1 and .3 on .2 (a chain), the other six are free. */
function epicBeads(): Issue[] {
  return [
    bead(EPIC, { issueType: 'epic' }),
    ...IDS.map((id, n) => {
      const dependencies = n === 1 ? [{ dependsOnId: IDS[0], type: 'blocks' }] : n === 2 ? [{ dependsOnId: IDS[1], type: 'blocks' }] : [];
      return bead(id, { parent: EPIC, dependencies });
    }),
  ];
}

/** Sling order: blockers first (epicSling.ts), so the chain's .2 and .3 follow the six free children. */
const ORDER = epicSlingIds(epicBeads(), EPIC);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The shared fake with bd's cost: every call that reaches "bd" waits `latencyMs` once (a multi-id update is one process, so
 * one wait), and is counted. `dieAfter` makes the next `updateMany` write that many ids and then die, as a host restart
 * does part way through bd's one-at-a-time run.
 */
class BdLikeBackend extends FakeIssueBackend {
  calls: string[] = [];
  dieAfter: number | undefined;
  private inMany = false;
  constructor(beads: Issue[], private readonly latencyMs = 0) {
    super();
    beads.forEach((b) => this.seed(b));
  }
  /** The fake's current state, public for the assertions. */
  current(): Issue[] {
    return this.snapshot();
  }
  private async cost(name: string): Promise<void> {
    this.calls.push(name);
    if (this.latencyMs > 0) {
      await sleep(this.latencyMs);
    }
  }
  async list() {
    await this.cost('list');
    return super.list();
  }
  async show(id: string) {
    await this.cost('show');
    return super.show(id);
  }
  async update(id: string, changes: IssueChanges) {
    if (!this.inMany) {
      await this.cost('update');
    }
    await super.update(id, changes);
  }
  async setMetadata(id: string, key: string, value: string) {
    if (!this.inMany) {
      await this.cost('setMetadata');
    }
    await super.setMetadata(id, key, value);
  }
  async unsetMetadata(id: string, key: string) {
    await this.cost('unsetMetadata');
    await super.unsetMetadata(id, key);
  }
  async updateMany(ids: readonly string[], changes: IssueChanges, opts: { ifStatus?: string } = {}) {
    await this.cost('updateMany');
    this.inMany = true;
    try {
      const die = this.dieAfter;
      this.dieAfter = undefined;
      if (die !== undefined) {
        await super.updateMany(ids.slice(0, die), changes, opts);
        throw new BackendError('command-failed', 'extension host restarted');
      }
      await super.updateMany(ids, changes, opts);
    } finally {
      this.inMany = false;
    }
  }
}

class Terminals implements SessionTerminals {
  readonly opened: string[] = [];
  live = new Set<string>();
  open(id: string) {
    this.opened.push(id);
    this.live.add(id);
  }
  openPlain() {}
  focus(id: string) {
    return this.live.has(id);
  }
  show(id: string) {
    return this.live.has(id);
  }
  hide(id: string) {
    return this.live.has(id);
  }
  isLive(id: string) {
    return this.live.has(id);
  }
  async stop(id: string): Promise<StopResult> {
    return { stopped: this.live.delete(id) } as StopResult;
  }
}

class Workspaces implements BeadWorkspaces {
  async push() {}
  async discard() {}
  async ensure(id: string): Promise<BeadWorkspace> {
    return { branch: `bead/${id}`, path: `C:/repo/.beads/worktrees/${id}`, created: { branch: true, worktree: true } };
  }
}

function launcherOver(backend: BdLikeBackend, terminals = new Terminals(), max = 3): Launcher {
  return new Launcher(backend, terminals, () => max, () => [], () => undefined, new Workspaces(), () => `sid-${terminals.opened.length}`);
}

function actionsOver(backend: BdLikeBackend, launcher: Launcher, refreshed: { n: number }): DispatchActions {
  return new DispatchActions({
    launcher,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: () => undefined,
    verify: async () => {},
    refresh: () => void refreshed.n++,
    epicBaseline: () => new Map(),
    // The snapshot is in memory; a read of bd here would be the seconds the bead is about.
    cachedIssues: async () => backend.current(),
    listIssues: async () => {
      throw new Error('Sling epic must not read bd before its one write');
    },
  });
}

suite('Sling epic enqueues durably, in one write (bw-pbhb)', () => {
  test('AC1/AC4: nine children are queued, with their count and ids reported, in under 1 s at 600 ms per bd call, by one write', async () => {
    const backend = new BdLikeBackend(epicBeads(), 600);
    const refreshed = { n: 0 };
    const actions = actionsOver(backend, launcherOver(backend), refreshed);
    const items: string[] = [];
    const started = Date.now();
    const results = await actions.slingEpic(EPIC, undefined, (r) => items.push(r.id));
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
    assert.deepStrictEqual(backend.calls, ['updateMany'], 'one bd write, no read before it');
    assert.deepStrictEqual(backend.updateManyCalls, [ORDER]);
    assert.deepStrictEqual(results, ORDER.map((id) => ({ id, launched: true, queued: true })));
    assert.deepStrictEqual(items, ORDER, 'each child reported queued as the write returned');
    assert.strictEqual(refreshed.n, 1, 'the views are told to re-read once');
    for (const id of IDS) {
      const b = backend.current().find((i) => i.id === id)!;
      assert.ok(b.labels?.includes(LABEL_QUEUED), id);
      assert.strictEqual(b.status, 'in_progress', id);
      assert.strictEqual(b.metadata?.[META_DISPATCH_WAIT_REASON], 'blocked', id);
      assert.strictEqual(b.metadata?.[META_ENQUEUE_SET], ORDER.join(','), id);
      assert.ok(typeof b.metadata?.[META_SLING] === 'string', id);
    }
    assert.ok(slingEpicSummary(EPIC, results).startsWith(`${EPIC}: queued 9 of 9 (${ORDER.join(', ')})`), slingEpicSummary(EPIC, results));
  });

  test('a child that is not ready is refused by id and the rest are still queued in the one write', async () => {
    const beads = epicBeads();
    beads.find((b) => b.id === IDS[4])!.acceptanceCriteria = '';
    const backend = new BdLikeBackend(beads);
    const results = await actionsOver(backend, launcherOver(backend), { n: 0 }).slingEpic(EPIC);
    const refused = results.filter((r) => !r.launched);
    assert.deepStrictEqual(refused.map((r) => r.id), [IDS[4]]);
    assert.strictEqual(backend.updateManyCalls.length, 1);
    assert.ok(!backend.updateManyCalls[0].includes(IDS[4]));
    assert.strictEqual(backend.current().filter((b) => b.labels?.includes(LABEL_QUEUED)).length, 8);
  });

  test('the wait queue then starts the unblocked children up to the cap, each once', async () => {
    const backend = new BdLikeBackend(epicBeads());
    const terminals = new Terminals();
    const launcher = launcherOver(backend, terminals);
    await actionsOver(backend, launcher, { n: 0 }).slingEpic(EPIC);
    const queue = new WaitQueue({ launcher, maxSessions: () => 3, liveSessions: () => terminals.live });
    await queue.process(backend.current());
    assert.deepStrictEqual([...terminals.opened].sort(), [IDS[0], IDS[3], IDS[4]].sort(), 'the chain waits behind .1; the cap is 3');
    for (const id of terminals.opened) {
      assert.ok(backend.current().find((i) => i.id === id)!.labels?.includes(LABEL_RUNNING));
    }
  });
});

suite('Sling epic survives a restart at every step boundary (bw-pbhb)', () => {
  const GRACE = 60_000;

  /** One extension-host activation over what `backend` holds: the reconciler repairs, the wait queue starts what it can. */
  async function activate(backend: BdLikeBackend, terminals: Terminals, clock: { now: number }): Promise<void> {
    const ports: ReconcilerPorts = {
      list: async () => backend.current(),
      show: async (id) => backend.show(id),
      live: () => terminals.live,
      isInFlight: () => false,
      endSession: async () => {},
      setStatus: async (id, status) => backend.setStatus(id, status),
      appendNotes: async () => {},
      log: () => {},
      now: () => clock.now,
      graceMs: () => GRACE,
      repairEnqueue: (r) => applyEnqueueRepair(backend, r),
    };
    const rec = new Reconciler(ports);
    await rec.check();
    clock.now += GRACE;
    await rec.check();
    const launcher = launcherOver(backend, terminals);
    const queue = new WaitQueue({ launcher, maxSessions: () => 3, liveSessions: () => terminals.live });
    for (let pass = 0; pass < 3; pass++) {
      await queue.process(backend.current());
    }
  }

  for (let landed = 0; landed <= IDS.length; landed++) {
    test(`AC2/AC3: the host dies after ${landed} of 9 children were written: all are queued or running after activation, none twice${landed === 0 ? ' (untouched: nothing half-written)' : ''}`, async () => {
      const backend = new BdLikeBackend(epicBeads());
      const terminals = new Terminals();
      const clock = { now: Date.now() };
      backend.dieAfter = landed === IDS.length ? undefined : landed;
      await actionsOver(backend, launcherOver(backend, terminals), { n: 0 }).slingEpic(EPIC);
      // The extension host is gone. Before anything repairs it, the store holds a whole epic or nothing of it.
      const labelled = () => backend.current().filter((b) => IDS.includes(b.id) && (b.labels ?? []).some((l) => l.startsWith('dispatch-')));
      assert.ok(labelled().length === landed || labelled().length === IDS.length, `${labelled().length} labelled`);
      for (const b of backend.current().filter((x) => IDS.includes(x.id))) {
        const has = (b.labels ?? []).includes(LABEL_QUEUED);
        assert.strictEqual(b.metadata?.[META_DISPATCH_WAIT_REASON] !== undefined, has, `${b.id}: label and reason always together`);
        assert.strictEqual(b.status === 'in_progress', has, `${b.id}: label and status always together`);
      }

      await activate(backend, terminals, clock);
      await activate(backend, terminals, clock); // a second activation changes nothing

      const after = backend.current().filter((b) => IDS.includes(b.id));
      if (landed === 0) {
        assert.ok(after.every((b) => b.status === 'open' && (b.labels ?? []).length === 0 && b.metadata?.[META_DISPATCH_WAIT_REASON] === undefined), 'untouched');
        assert.deepStrictEqual(terminals.opened, []);
        return;
      }
      for (const b of after) {
        assert.ok(b.labels?.includes(LABEL_QUEUED) || b.labels?.includes(LABEL_RUNNING), `${b.id} is queued or running: ${JSON.stringify(b.labels)}`);
      }
      assert.strictEqual(new Set(terminals.opened).size, terminals.opened.length, `a session was opened twice: ${terminals.opened.join(', ')}`);
      assert.strictEqual(terminals.opened.length, 3);
    });
  }
});

suite('enqueueRepairs (bw-pbhb)', () => {
  const NOW = Date.parse('2026-11-04T10:00:00Z');
  const queued = (id: string, set: string[], at = '2026-11-04T09:59:00.000Z'): Issue =>
    bead(id, { parent: EPIC, status: 'in_progress', labels: [LABEL_QUEUED], metadata: { ...(enqueueChanges(set, at).metadata as Record<string, string>) } });

  test('a sibling of a queued bead that the same write never reached is finished, once', () => {
    const issues = [queued(IDS[0], IDS.slice(0, 3)), queued(IDS[1], IDS.slice(0, 3)), bead(IDS[2], { parent: EPIC })];
    assert.deepStrictEqual(enqueueRepairs(issues, NOW), [{ kind: 'finish-enqueue', ids: [IDS[2]], set: IDS.slice(0, 3).join(','), at: '2026-11-04T09:59:00.000Z' }]);
  });

  test('nothing is repaired when every sibling landed, or one is no longer slingable', () => {
    const set = IDS.slice(0, 3);
    assert.deepStrictEqual(enqueueRepairs([queued(IDS[0], set), queued(IDS[1], set), queued(IDS[2], set)], NOW), []);
    const humanOnly = bead(IDS[2], { parent: EPIC, labels: ['human-only'] });
    const closed = bead(IDS[1], { parent: EPIC, status: 'closed' });
    assert.deepStrictEqual(enqueueRepairs([queued(IDS[0], set), closed, humanOnly], NOW), []);
  });

  test('a set older than the window is left alone: a bead left unqueued for a day was left on purpose', () => {
    const old = new Date(NOW - ENQUEUE_REPAIR_WINDOW_MS - 1000).toISOString();
    assert.deepStrictEqual(enqueueRepairs([queued(IDS[0], IDS.slice(0, 2), old), bead(IDS[1], { parent: EPIC })], NOW), []);
  });

  test('AC5: a bead in the bw-pjwd.6 shape (open, a wait reason, no dispatch label) has the reason cleared; one with a label is untouched', () => {
    const shaped = bead('bw-pjwd.6', { metadata: { [META_DISPATCH_WAIT_REASON]: 'blocked' } });
    const live = bead('bw-pjwd.2', { status: 'in_progress', labels: [LABEL_QUEUED], metadata: { [META_DISPATCH_WAIT_REASON]: 'blocked' } });
    assert.deepStrictEqual(enqueueRepairs([shaped, live], NOW), [{ kind: 'clear-wait-reason', id: 'bw-pjwd.6' }]);
  });

  test('AC5: the reconciler clears the leftover once it has been seen for the grace, and only then', async () => {
    const backend = new BdLikeBackend([bead('bw-pjwd.6', { metadata: { [META_DISPATCH_WAIT_REASON]: 'blocked' } })]);
    const clock = { now: NOW };
    const logs: string[] = [];
    const rec = new Reconciler({
      list: async () => backend.current(),
      show: async (id) => backend.show(id),
      live: () => new Set(),
      isInFlight: () => false,
      endSession: async () => {},
      setStatus: async () => {},
      appendNotes: async () => {},
      log: (l) => logs.push(l),
      now: () => clock.now,
      graceMs: () => 60_000,
      repairEnqueue: (r) => applyEnqueueRepair(backend, r),
    });
    await rec.check();
    assert.strictEqual(backend.current()[0].metadata?.[META_DISPATCH_WAIT_REASON], 'blocked', 'a write that may still be landing is not raced');
    clock.now += 60_000;
    await rec.check();
    assert.strictEqual(backend.current()[0].metadata?.[META_DISPATCH_WAIT_REASON], undefined);
    assert.ok(logs.some((l) => l.includes('bw-pjwd.6') && l.includes('cleared')), logs.join('\n'));
  });
});
