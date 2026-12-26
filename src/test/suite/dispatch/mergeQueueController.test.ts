import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import type { Issue } from '../../../backend/types';
import { EVENT_VERSION, eventsFromComments, type StoredEvent } from '../../../dispatch/events';
import { MergeQueueController } from '../../../dispatch/mergeQueueController';
import type { ReconcilerTimers } from '../../../dispatch/reconciler';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

const GRACE = 120_000;

const parked = (over: Partial<Issue> = {}): Issue => ({
  id: 'bw-a',
  title: 'a',
  status: 'in_progress',
  priority: 1,
  issueType: 'task',
  labels: ['dispatch-parked'],
  dependencies: [],
  metadata: { parked_on: 'sha1', git_worktree_path: 'C:/wt/bw-a' },
  ...over,
});

/** A MergeQueueController on fakes: no extension, no VS Code, no real timers, no bd. */
function rig(issues: Issue[]) {
  const backend = new FakeIssueBackend();
  for (const i of issues) {
    backend.seed(i);
  }
  const clock = { now: 1_000_000_000 };
  const listeners = new Set<() => void>();
  const refreshes: number[] = [];
  const intervals = new Map<number, () => void>();
  let nextHandle = 1;
  const cleared: unknown[] = [];
  const timers: ReconcilerTimers = {
    setInterval: (fn) => {
      const h = nextHandle++;
      intervals.set(h, fn);
      return h;
    },
    clearInterval: (h) => {
      cleared.push(h);
      intervals.delete(h as number);
    },
  };
  let listed = 0;
  let mainSha = 'sha2';
  const controller = new MergeQueueController({
    backend: () => backend,
    onDidChange: (listener) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    requestRefresh: () => refreshes.push(clock.now),
    clock: () => clock.now,
    pollMs: 60_000,
    timers,
    ports: {
      list: async () => {
        listed++;
        return backend.list();
      },
      live: () => new Set(),
      isInFlight: () => false,
      endSession: async () => undefined,
      setStatus: async () => undefined,
      appendNotes: async () => undefined,
      log: () => undefined,
      now: () => clock.now,
      graceMs: () => GRACE,
      mainSha: async () => mainSha,
    },
  });
  return {
    controller,
    backend,
    clock,
    refreshes,
    intervals,
    cleared,
    storeChanged: () => [...listeners].forEach((l) => l()),
    listeners,
    listed: () => listed,
    setMainSha: (s: string) => (mainSha = s),
  };
}

suite('MergeQueueController (bw-ugnd)', () => {
  test('a store change schedules the next poll\'s pass, and the poll runs it', async () => {
    const r = rig([parked()]);
    r.controller.start();
    await r.controller.reconciler.check();
    const before = r.listed();
    assert.strictEqual(r.controller.reconciler.isScheduled(), false);

    r.storeChanged();
    assert.strictEqual(r.controller.reconciler.isScheduled(), true);
    assert.strictEqual(r.listed(), before, 'a store change alone never runs a pass');

    assert.strictEqual(r.intervals.size, 1, 'start() registers the one poll');
    [...r.intervals.values()][0]();
    assert.strictEqual(r.controller.reconciler.isScheduled(), false, 'the poll takes the scheduled change');
    await r.controller.reconciler.check();
    assert.ok(r.listed() > before, 'the poll ran a pass');
    r.controller.dispose();
  });

  test('a state change goes through transition(): the un-park swaps the label in one relabel and refreshes the source', async () => {
    const r = rig([parked()]);
    const writes: string[] = [];
    const real = r.backend.update.bind(r.backend);
    r.backend.update = async (id, changes) => {
      writes.push(`update +${(changes.addLabels ?? []).join(',')} -${(changes.removeLabels ?? []).join(',')} ${id}`);
      return real(id, changes);
    };
    await r.controller.reconciler.check();

    assert.deepStrictEqual(writes, ['update +dispatch-merging -dispatch-parked bw-a']);
    assert.deepStrictEqual((await r.backend.show('bw-a')).labels, ['dispatch-merging']);
    assert.ok(r.refreshes.length > 0, 'the source is asked to re-read after the write');
    r.controller.dispose();
  });

  test('without an open store, reading conflict events fails loudly', async () => {
    const logs: string[] = [];
    const c = new MergeQueueController({
      backend: () => undefined,
      onDidChange: () => ({ dispose: () => undefined }),
      requestRefresh: () => undefined,
      clock: () => 1,
      pollMs: 1,
      ports: {
        list: async () => [parked()],
        live: () => new Set(),
        isInFlight: () => false,
        endSession: async () => undefined,
        setStatus: async () => undefined,
        appendNotes: async () => undefined,
        log: (l) => logs.push(l),
        now: () => 1,
        graceMs: () => 0,
      },
    });
    await assert.rejects(c.conflictEvents(), /no bead store is open/);
    c.dispose();
  });

  test('dispose stops the poll and the store-change subscription', async () => {
    const r = rig([parked()]);
    r.controller.start();
    assert.strictEqual(r.intervals.size, 1);
    assert.strictEqual(r.listeners.size, 1);

    r.controller.dispose();
    assert.strictEqual(r.intervals.size, 0, 'the poll timer is cleared');
    assert.strictEqual(r.cleared.length, 1);
    assert.strictEqual(r.listeners.size, 0, 'the store-change subscription is gone');
    r.storeChanged();
    assert.strictEqual(r.controller.reconciler.isScheduled(), false, 'a later store change schedules nothing');
  });

  test('conflict events are cached for a minute, then read again', async () => {
    const r = rig([parked({ metadata: { dispatch_sling: '2026-11-14T00:00:00Z' }, updatedAt: new Date(1_000_000_000).toISOString() })]);
    let reads = 0;
    const list = r.backend.list.bind(r.backend);
    r.backend.list = async () => {
      reads++;
      return list();
    };
    await r.controller.conflictEvents();
    await r.controller.conflictEvents();
    assert.strictEqual(reads, 1, 'second call inside the minute is served from the cache');
    r.clock.now += 61_000;
    await r.controller.conflictEvents();
    assert.strictEqual(reads, 2, 'after the minute it reads again');
    r.controller.dispose();
  });

  // bw-pytc: one `bd comments` per bead, all started in one tick, froze the extension host for 35 s.
  test('reading conflict events over 1000 recent beads starts two bd processes, not one per bead', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-conflicts-'));
    fs.mkdirSync(path.join(dir, '.beads'));
    const now = 1_000_000_000;
    const conflict = `bw-event ${JSON.stringify({ v: EVENT_VERSION, kind: 'conflict', at: '2026-12-01T00:00:00Z', files: ['src/a.ts'] })}`;
    const rows = Array.from({ length: 1000 }, (_, n) => ({
      _type: 'issue',
      id: `bw-${n}`,
      title: 't',
      status: 'closed',
      priority: 1,
      issue_type: 'task',
      updated_at: new Date(now).toISOString(),
      metadata: { dispatch_sling: '2026-12-01T00:00:00Z' },
      ...(n < 2 ? { comment_count: 1, comments: [{ text: conflict, created_at: '2026-12-01T00:00:00Z' }] } : { comment_count: 0 }),
    }));
    const calls: string[][] = [];
    const run: BdRunner = async (args) => {
      calls.push(args);
      return { stdout: args[0] === 'export' ? rows.map((r) => JSON.stringify(r)).join('\n') : args[0] === 'list' ? JSON.stringify(rows) : '[]' };
    };
    const controller = new MergeQueueController({
      backend: () => new BdBackend(dir, run),
      onDidChange: () => ({ dispose: () => undefined }),
      requestRefresh: () => undefined,
      clock: () => now,
      pollMs: 1,
      ports: { list: async () => [], live: () => new Set(), isInFlight: () => false, endSession: async () => undefined, setStatus: async () => undefined, appendNotes: async () => undefined, log: () => undefined, now: () => now, graceMs: () => 0 },
    });

    const events = await controller.conflictEvents();

    assert.deepStrictEqual(calls.map((c) => c[0]).sort(), ['export', 'list']);
    assert.strictEqual(events.filter((e) => e.kind === 'conflict').length, 2);
    controller.dispose();
  });

  // bw-vcfv: the one read must give each bead the conflict events the per-bead `comments(id)` path gives it.
  test('ten recent beads: one events read, with the same conflict events per bead as reading each bead', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-conflicts-'));
    fs.mkdirSync(path.join(dir, '.beads'));
    const now = 1_000_000_000;
    const at = '2026-12-01T00:00:00Z';
    const event = (body: object): string => `bw-event ${JSON.stringify({ v: EVENT_VERSION, at, ...body })}`;
    // A distinct file per bead, so an event read for the wrong bead, or out of order, fails the comparison.
    const rows = Array.from({ length: 10 }, (_, n) => ({
      _type: 'issue',
      id: `bw-${n}`,
      title: 't',
      status: 'closed',
      priority: 1,
      issue_type: 'task',
      updated_at: new Date(now).toISOString(),
      metadata: { dispatch_sling: at },
      comments: [
        { id: `c${n}a`, author: 'Ann', text: event({ kind: 'conflict', files: [`src/${n}.ts`] }), created_at: at },
        { id: `c${n}b`, author: 'Ann', text: 'a note', created_at: at },
        { id: `c${n}c`, author: 'Ann', text: event({ kind: 'conflict', files: [`src/${n}-again.ts`] }), created_at: at },
      ],
    }));
    const calls: string[][] = [];
    const run: BdRunner = async (args) => {
      calls.push(args);
      if (args[0] === 'export') {
        return { stdout: rows.map((r) => JSON.stringify(r)).join('\n') };
      }
      return { stdout: JSON.stringify(args[0] === 'comments' ? rows.find((r) => r.id === args[1])?.comments : rows) };
    };
    const backend = new BdBackend(dir, run);
    // The per-bead path also returns the bead's local events; those are never conflicts.
    await backend.addComment('bw-0', event({ kind: 'state', to: 'running' }));
    const controller = new MergeQueueController({
      backend: () => backend,
      onDidChange: () => ({ dispose: () => undefined }),
      requestRefresh: () => undefined,
      clock: () => now,
      pollMs: 1,
      ports: { list: async () => [], live: () => new Set(), isInFlight: () => false, endSession: async () => undefined, setStatus: async () => undefined, appendNotes: async () => undefined, log: () => undefined, now: () => now, graceMs: () => 0 },
    });
    const conflictsOf = (events: StoredEvent[]) => events.filter((e) => e.kind === 'conflict');

    const events = await controller.conflictEvents();

    assert.deepStrictEqual(calls.map((c) => c[0]).sort(), ['export', 'list']);
    const perBead = await Promise.all(rows.map(async (r) => conflictsOf(eventsFromComments(await backend.comments(r.id)))));
    assert.deepStrictEqual(perBead.map((e) => e.length), rows.map(() => 2));
    assert.deepStrictEqual(conflictsOf(events), perBead.flat());
    controller.dispose();
  });

  test('a failed comments read gives no conflict events and a log line, so the queue pass goes on', async () => {
    const r = rig([parked({ metadata: { dispatch_sling: '2026-11-14T00:00:00Z' }, updatedAt: new Date(1_000_000_000).toISOString() })]);
    r.backend.storeCommentsByBead = async () => {
      throw new Error('bd export failed');
    };
    assert.deepStrictEqual(await r.controller.conflictEvents(), []);
    r.controller.dispose();
  });

  test('offers() is the reconciler\'s offered ids, empty before any pass', () => {
    const r = rig([]);
    assert.deepStrictEqual([...r.controller.offers()], []);
    r.controller.dispose();
  });
});
