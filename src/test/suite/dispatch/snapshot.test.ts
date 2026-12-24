import * as assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { BeadsFolderWatcher, watchBeadsFolder } from '../../../dispatch/beadsWatch';
import { SnapshotReader, SnapshotSource, snapshotBackend } from '../../../dispatch/snapshot';
import { FakeClock } from '../fakeClock';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const TIMING = { debounceMs: 20, quietMs: 150 };

/**
 * Counts every read, so "one read per change" is a number rather than a belief. Its read latency and the source's
 * debounce, quiet window and poll all run on `clock`, a fake one the test advances (bw-jztx.15): no real wait.
 */
class FakeReader implements SnapshotReader {
  listCalls = 0;
  readyCalls = 0;
  delayMs = 0;
  readonly clock = new FakeClock();
  constructor(public issues: Issue[] | Error = [], public ready_: Issue[] = []) {}
  async list(): Promise<Issue[]> {
    this.listCalls++;
    if (this.delayMs > 0) {
      await this.clock.sleep(this.delayMs);
    }
    if (this.issues instanceof Error) {
      throw this.issues;
    }
    return structuredClone(this.issues);
  }
  async ready(): Promise<Issue[]> {
    this.readyCalls++;
    return structuredClone(this.ready_);
  }
}

suite('SnapshotSource', () => {
  let source: SnapshotSource | undefined;
  teardown(() => source?.dispose());

  test('one change is one read, however many surfaces pull the result', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    // Eight surfaces: tree, list, inbox, drafts, queue, graph, a bead tab, the stall monitor.
    const pulled: Issue[][] = [];
    for (let i = 0; i < 8; i++) {
      source.onDidChange(() => void source!.get().then((s) => pulled.push(s)));
    }
    await source.get();
    assert.strictEqual(reader.listCalls, 1, 'first pull reads once');
    pulled.length = 0;
    reader.issues = [issue('a'), issue('b')];
    await source.refresh();
    await reader.clock.flush();
    assert.strictEqual(pulled.length, 8, 'every surface saw the change');
    assert.ok(pulled.every((p) => p.length === 2));
    assert.strictEqual(reader.listCalls, 2, 'one change, one read');
  });

  test('concurrent first pulls share one read', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 30;
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    const pulls = Promise.all([source.get(), source.get(), source.get()]);
    await reader.clock.advance(30);
    await pulls;
    assert.strictEqual(reader.listCalls, 1);
  });

  test('the first pull resolves with the first snapshot even while file events keep the read loop going (bw-rzuv.1)', async () => {
    // Each bd read touches .beads, and the watcher's event lands during the next read: the in-flight loop never ends by itself.
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 20;
    let looping = true;
    const list = reader.list.bind(reader);
    reader.list = async () => {
      if (looping) {
        source!.requestRefresh();
      }
      return list();
    };
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    const box: { got?: Issue[] } = {};
    void source.get().then((g) => (box.got = g));
    await reader.clock.advance(1000); // fake seconds: the read loop keeps going the whole time
    looping = false;
    assert.ok(box.got, 'get() waited for a read loop that never ends instead of for the first snapshot');
    assert.strictEqual(box.got.length, 1);
  });

  test('refreshes requested during a read collapse into one trailing read', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 40;
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    const first = source.refresh();
    await reader.clock.advance(5);
    reader.issues = [issue('a'), issue('b')];
    const rest = [source.refresh(), source.refresh(), source.refresh()];
    const all = Promise.all([first, ...rest]);
    await reader.clock.advance(200);
    await all;
    assert.strictEqual(reader.listCalls, 2, 'the in-flight read plus one trailing read');
    assert.strictEqual((await source.get()).length, 2, 'the trailing read saw the later state');
  });

  test('unchanged output fires nothing; a changed one fires once', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    let fired = 0;
    source.onDidChange(() => fired++);
    await source.refresh();
    assert.strictEqual(fired, 1, 'the first snapshot is a change');
    await source.refresh();
    await source.refresh();
    assert.strictEqual(fired, 1, 'same output, no event');
    assert.strictEqual(reader.listCalls, 3, 'the reads still happened');
    reader.issues = [issue('a', { title: 'renamed' })];
    await source.refresh();
    assert.strictEqual(fired, 2);
  });

  test('a failed read is served to every pull and fires once per distinct failure', async () => {
    const reader = new FakeReader(new BackendError('bd-missing', 'no bd'));
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    let fired = 0;
    source.onDidChange(() => fired++);
    await assert.rejects(source.get(), /no bd/);
    await assert.rejects(source.get(), /no bd/);
    await source.refresh();
    assert.strictEqual(fired, 1);
    reader.issues = [issue('a')];
    await source.refresh();
    assert.strictEqual(fired, 2, 'recovery is a change');
    assert.strictEqual((await source.get()).length, 1);
  });

  test('no reader (no folder open) rejects with no-workspace', async () => {
    source = new SnapshotSource(() => undefined, TIMING);
    assert.strictEqual(source.available(), false);
    await assert.rejects(source.get(), (e: unknown) => e instanceof BackendError && e.kind === 'no-workspace');
  });

  test('notify() redraws every surface without reading (derived state changed, not the beads)', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.get();
    let fired = 0;
    source.onDidChange(() => fired++);
    source.notify();
    assert.strictEqual(fired, 1);
    assert.strictEqual(reader.listCalls, 1);
  });

  test('a notify() during the first read is not the first snapshot: get() waits for the read, never throws a TypeError on .ok (bw-qgee)', async () => {
    // At activation the stall monitor, capacity store and others call source.notify() before any bead was read; the
    // first get() (the reconciler's list port) must not treat that redraw event as "a read has landed".
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 30;
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    const box: { got?: Issue[]; err?: unknown } = {};
    void source.get().then(
      (g) => (box.got = g),
      (e) => (box.err = e),
    );
    source.notify();
    await reader.clock.advance(5);
    assert.strictEqual(box.err, undefined, `get() failed on a redraw before the first read: ${String(box.err)}`);
    await reader.clock.advance(100);
    assert.strictEqual(box.err, undefined, String(box.err));
    assert.strictEqual(box.got?.length, 1, 'get() resolved with the first snapshot');
  });

  test('invalidate() forgets the snapshot so the next read is reported as a change', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    let fired = 0;
    source.onDidChange(() => fired++);
    await source.refresh();
    await source.invalidate();
    assert.strictEqual(fired, 2);
  });

  test('ready beads are read lazily, once per snapshot, and again after a change', async () => {
    const reader = new FakeReader([issue('a')], [issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.get();
    assert.strictEqual(reader.readyCalls, 0, 'nobody asked for ready');
    await Promise.all([source.getReady(), source.getReady()]);
    await source.getReady();
    assert.strictEqual(reader.readyCalls, 1);
    await source.refresh();
    await source.getReady();
    assert.strictEqual(reader.readyCalls, 1, 'unchanged snapshot keeps its ready set');
    reader.issues = [issue('a'), issue('b')];
    reader.ready_ = [issue('a'), issue('b')];
    await source.refresh();
    assert.strictEqual((await source.getReady()).length, 2);
    assert.strictEqual(reader.readyCalls, 2);
  });

  test('a burst of file events becomes one refresh after the debounce', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    source.requestRefresh();
    source.requestRefresh();
    source.requestRefresh();
    assert.strictEqual(reader.listCalls, 0, 'not synchronous');
    await reader.clock.advance(TIMING.debounceMs - 1);
    assert.strictEqual(reader.listCalls, 0, 'nothing before the debounce has passed');
    await reader.clock.advance(1);
    assert.strictEqual(reader.listCalls, 1);
    await reader.clock.advance(1000);
    assert.strictEqual(reader.listCalls, 1, 'three events, one read');
  });

  test('an event just after a read is deferred to one confirming read, not dropped', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.refresh();
    reader.issues = [issue('a'), issue('b')]; // a real change, landing right after the read
    source.requestRefresh();
    await reader.clock.advance(TIMING.quietMs - 1);
    assert.strictEqual(reader.listCalls, 1, 'not read inside the quiet window');
    await reader.clock.advance(1);
    assert.strictEqual(reader.listCalls, 2, 'one confirming read once the window passed');
    assert.strictEqual((await source.get()).length, 2, 'and it saw the change');
  });

  test('a confirming read that finds nothing new does not chain: bd touching .beads is not a loop', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.refresh();
    source.requestRefresh(); // bd's own read touching .beads
    await reader.clock.advance(TIMING.quietMs);
    assert.strictEqual(reader.listCalls, 2, 'the confirming read');
    source.requestRefresh(); // the confirming read's own footprint, inside its quiet window
    await reader.clock.advance(TIMING.quietMs + TIMING.debounceMs + 60);
    assert.strictEqual(reader.listCalls, 2, 'no third read: the confirming read changed nothing');
  });

  test('a real write landing inside the quiet window after a nothing-new spawned read is read shortly after, not left to the safety poll (bw-qkja)', async () => {
    // A spawned bd read touches .beads, so its confirming read drops events in the quiet window after it. A real write
    // landing there was dropped too, and the row kept the old state until the 60 s safety poll (seen: Done kept "Closed now").
    const reader = new FakeReader([issue('a', { labels: ['dispatch-needs-merge'] })]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.refresh();
    source.requestRefresh(); // bd's own read touching .beads
    await reader.clock.advance(TIMING.quietMs);
    assert.strictEqual(reader.listCalls, 2, 'the confirming read found nothing new');
    reader.issues = [issue('a', { labels: ['dispatch-cleanup-pending'] })]; // a real write, inside the quiet window
    source.requestRefresh();
    await reader.clock.advance(TIMING.quietMs + TIMING.debounceMs + 1000);
    assert.deepStrictEqual((await source.get())[0].labels, ['dispatch-cleanup-pending'], 'the row follows the write within seconds');
  });

  test('the late check after a dropped event is one read, and its own footprint does not arm another (bw-qkja)', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.refresh();
    source.requestRefresh();
    await reader.clock.advance(TIMING.quietMs); // the confirming read, nothing new
    source.requestRefresh(); // dropped: arms the one late check
    await reader.clock.advance(TIMING.quietMs + 1000);
    const afterLate = reader.listCalls;
    assert.strictEqual(afterLate, 3, 'one late check');
    source.requestRefresh(); // the late check's own footprint, inside its quiet window
    await reader.clock.advance(10_000);
    assert.strictEqual(reader.listCalls, afterLate, 'no further read: the late check changed nothing');
  });

  test('an export landing inside the quiet window after a nothing-new read from the snapshot file is read, not dropped (bw-vxgp)', async () => {
    // A read of the JSONL touches nothing in .beads, so an event after it is never its footprint: it is another process's export.
    const reader = new FakeReader([issue('a', { labels: ['dispatch-waiting'] })]);
    (reader as { lastSource?: string }).lastSource = 'snapshot';
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    await source.refresh();
    source.requestRefresh(); // an early event (last-touched) before the export has landed
    await reader.clock.advance(TIMING.quietMs);
    assert.strictEqual(reader.listCalls, 2, 'the confirming read found nothing new');
    reader.issues = [issue('a', { labels: ['dispatch-needs-merge'] })]; // the export lands, still inside the quiet window
    source.requestRefresh();
    await reader.clock.advance(TIMING.quietMs + TIMING.debounceMs + 60);
    assert.deepStrictEqual((await source.get())[0].labels, ['dispatch-needs-merge'], 'the row follows the export with no reload');
  });

  test('file events during a read caused only by that read do not schedule another read (bw-qrwj)', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 20;
    let touching = true;
    const list = reader.list.bind(reader);
    reader.list = async () => {
      if (touching) {
        source!.requestRefresh(); // bd's own read touching .beads, landing while the read is in flight
      }
      return list();
    };
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    const first = source.get();
    await reader.clock.advance(reader.delayMs);
    await first;
    await reader.clock.advance(5000); // idle: nothing changes
    touching = false;
    assert.ok(reader.listCalls <= 3, `idle window read ${reader.listCalls} times (the loop reads about once per ${TIMING.quietMs / 1000}s)`);

    // A real change after the quiet period still refreshes within 2 s (fake time).
    let seenAt: number | undefined;
    source.onDidChange(() => (seenAt = reader.clock.now()));
    reader.issues = [issue('a'), issue('b')];
    const before = reader.clock.now();
    source.requestRefresh();
    await reader.clock.advance(2000);
    assert.ok(seenAt !== undefined && seenAt - before < 2000, 'a real change refreshed the views within 2000 ms');
    assert.strictEqual((await source.get()).length, 2);
  });

  test('a Dolt file event from our own bd read outside any read window is deferred to one read that fires no change; a real write still does (bw-nave)', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    let changes = 0;
    source.onDidChange(() => changes++);
    await source.refresh();
    assert.strictEqual(changes, 1, 'the first read');
    // The store's own `bd comments` reads touch .dolt/noms long after the snapshot read and its quiet window.
    await reader.clock.advance(TIMING.quietMs + 5000);
    source.requestRefresh();
    await reader.clock.advance(TIMING.debounceMs);
    assert.strictEqual(reader.listCalls, 2, 'deferred to one read, not dropped');
    assert.strictEqual(changes, 1, 'nothing new: no change, so the store starts no refresh');
    // A real write lands the same way, and is seen.
    await reader.clock.advance(TIMING.quietMs + 5000);
    reader.issues = [issue('a'), issue('b')];
    source.requestRefresh();
    await reader.clock.advance(TIMING.debounceMs);
    assert.strictEqual(changes, 2, 'a real write still refreshes');
    assert.strictEqual((await source.get()).length, 2);
  });

  test('the same beads read as open+closed (file path) or all-in-issues (bd list --all) are not a change (bw-nave)', async () => {
    const open = issue('a');
    const done = { ...issue('b'), status: 'closed' as const };
    let split = true;
    const reader: SnapshotReader = {
      list: async () => [open, done],
      ready: async () => [],
      listAndClosed: async () => (split ? { issues: [open], closed: [done] } : { issues: [open, done], closed: [] }),
    };
    const fake = new FakeClock();
    source = new SnapshotSource(() => reader, TIMING, fake);
    let changes = 0;
    source.onDidChange(() => changes++);
    await source.refresh();
    assert.strictEqual(changes, 1);
    split = false; // the snapshot file went stale, so the next read fell back to bd list --all
    await source.refresh();
    assert.strictEqual(changes, 1, 'same beads from the other source: no change fired');
  });

  test('an event during a read causes exactly one trailing read', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 40;
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    const first = source.refresh();
    await reader.clock.advance(10);
    reader.issues = [issue('a'), issue('b')];
    source.requestRefresh();
    source.requestRefresh();
    await reader.clock.advance(TIMING.quietMs + TIMING.debounceMs + 120);
    await first;
    assert.strictEqual(reader.listCalls, 2, 'the read in flight plus one trailing read');
    assert.strictEqual((await source.get()).length, 2);
  });

  test('dispose cancels a pending debounced refresh', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    source.requestRefresh();
    source.dispose();
    assert.strictEqual(reader.clock.pending, 0, 'the debounce timer was cleared, not left to fire');
    await reader.clock.advance(TIMING.debounceMs + 60);
    assert.strictEqual(reader.listCalls, 0);
  });

  test('the safety poll re-reads on its own and stops on dispose', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING, reader.clock);
    source.startSafetyPoll(30);
    await reader.clock.advance(150);
    assert.strictEqual(reader.listCalls, 5, 'one read per 30 ms tick over 150 ms');
    source.dispose();
    assert.strictEqual(reader.clock.pending, 0, 'the poll timer was cleared');
    await reader.clock.advance(100);
    assert.strictEqual(reader.listCalls, 5);
  });
});

suite('snapshotBackend', () => {
  function fakeBackend(): IssueBackend & { calls: string[] } {
    const calls: string[] = [];
    const never = async () => {
      throw new Error('unexpected');
    };
    return {
      calls,
      list: never as () => Promise<Issue[]>,
      ready: never as () => Promise<Issue[]>,
      show: async (id: string) => {
        calls.push(`show ${id}`);
        return issue(id, { status: 'closed' });
      },
      create: never as unknown as (input: Parameters<IssueBackend['create']>[0]) => Promise<Issue>,
      addLabel: async (id: string) => void calls.push(`addLabel ${id}`),
      removeLabel: async () => {},
      relabel: async () => {},
      setMetadata: async () => {},
      update: async () => {},
      unsetMetadata: async () => {},
      setStatus: async () => {},
      defer: async () => {},
      undefer: async () => {},
      reopen: async () => {},
      setPriority: async () => {},
      setIssueType: async () => {},
      setAssignee: async () => {},
      setParent: async () => {},
      addDependency: async () => {},
      removeDependency: async () => {},
      appendNotes: async () => {},
      updateText: async () => {},
      close: async () => {},
      addComment: async (id: string, text: string) => void calls.push(`addComment ${id} ${text}`),
      comments: async (id: string) => {
        calls.push(`comments ${id}`);
        return [{ text: 'c' }];
      },
      storeCommentsByBead: async () => new Map(),
      dependents: async () => [],
      delete: async (id: string) => void calls.push(`delete ${id}`),
    };
  }

  test('addComment and comments go straight to the real backend (no snapshot refresh delays an event)', async () => {
    const reader = new FakeReader([issue('a')], []);
    const source = new SnapshotSource(() => reader, TIMING, reader.clock);
    try {
      const real = fakeBackend();
      const b = snapshotBackend(source, real)!;
      await b.addComment('a', 't');
      assert.deepStrictEqual(await b.comments('a'), [{ text: 'c' }]);
      assert.deepStrictEqual(real.calls, ['addComment a t', 'comments a']);
      assert.strictEqual(reader.listCalls, 0);
    } finally {
      source.dispose();
    }
  });

  test('list, ready and show of a snapshot bead come from the snapshot, not the backend', async () => {
    const reader = new FakeReader([issue('a')], [issue('r')]);
    const source = new SnapshotSource(() => reader, TIMING, reader.clock);
    try {
      const real = fakeBackend();
      const b = snapshotBackend(source, real)!;
      assert.deepStrictEqual((await b.list()).map((i) => i.id), ['a']);
      assert.deepStrictEqual((await b.ready()).map((i) => i.id), ['r']);
      assert.strictEqual((await b.show('a')).id, 'a');
      assert.deepStrictEqual(real.calls, []);
    } finally {
      source.dispose();
    }
  });

  test('show of a bead absent from the snapshot (closed) falls back to the real backend', async () => {
    const reader = new FakeReader([issue('a')]);
    const source = new SnapshotSource(() => reader, TIMING, reader.clock);
    try {
      const real = fakeBackend();
      const shown = await snapshotBackend(source, real)!.show('gone');
      assert.strictEqual(shown.status, 'closed');
      assert.deepStrictEqual(real.calls, ['show gone']);
    } finally {
      source.dispose();
    }
  });

  test('a write goes to the backend and then refreshes the snapshot before resolving', async () => {
    const reader = new FakeReader([issue('a')]);
    const source = new SnapshotSource(() => reader, TIMING, reader.clock);
    try {
      const real = fakeBackend();
      const b = snapshotBackend(source, real)!;
      await b.list();
      reader.issues = [issue('a', { labels: ['x'] })];
      await b.addLabel('a', 'x');
      assert.deepStrictEqual(real.calls, ['addLabel a']);
      assert.deepStrictEqual((await b.list())[0].labels, ['x'], 'the next read already sees the write');
    } finally {
      source.dispose();
    }
  });

  test('no backend (no folder open) yields undefined', () => {
    const source = new SnapshotSource(() => undefined, TIMING);
    try {
      assert.strictEqual(snapshotBackend(source, undefined), undefined);
    } finally {
      source.dispose();
    }
  });
});

suite('watchBeadsFolder', () => {
  /** A `BeadsFolderWatcher` whose events fire synchronously on demand, so tests need no real file-system timing. */
  function fakeWatcher(): BeadsFolderWatcher & { fireCreate(uri: vscode.Uri): void; fireChange(uri: vscode.Uri): void; disposed: boolean } {
    const change = new vscode.EventEmitter<vscode.Uri>();
    const create = new vscode.EventEmitter<vscode.Uri>();
    const del = new vscode.EventEmitter<vscode.Uri>();
    const w = {
      onDidChange: change.event,
      onDidCreate: create.event,
      onDidDelete: del.event,
      fireCreate: (uri: vscode.Uri) => create.fire(uri),
      fireChange: (uri: vscode.Uri) => change.fire(uri),
      disposed: false,
      dispose: () => {
        w.disposed = true;
        change.dispose();
        create.dispose();
        del.dispose();
      },
    };
    return w;
  }

  test('delivers .beads and .beads/embeddeddolt events but never anything under .beads/worktrees', () => {
    const base = vscode.Uri.file(path.join(os.tmpdir(), 'bw-watch-fake'));
    const watchers: ReturnType<typeof fakeWatcher>[] = [];
    const patterns: string[] = [];
    const seen: string[] = [];
    const watch = watchBeadsFolder(
      base,
      (uri) => seen.push(uri.fsPath.replace(/\\/g, '/')),
      (pattern) => {
        patterns.push(pattern.pattern);
        const w = fakeWatcher();
        watchers.push(w);
        return w;
      },
    );
    try {
      assert.deepStrictEqual(patterns, ['.beads/*', '.beads/embeddeddolt/**'], 'one watcher per glob, in order');
      const uriFor = (p: string) => vscode.Uri.file(path.join(base.fsPath, p)).fsPath.replace(/\\/g, '/');

      // `.beads/*` also matches the worktrees directory itself, being created -- deliberately filtered.
      watchers[0].fireCreate(vscode.Uri.file(path.join(base.fsPath, '.beads', 'worktrees')));
      watchers[0].fireChange(vscode.Uri.file(path.join(base.fsPath, '.beads', 'last-touched')));
      // `.beads/embeddeddolt/**` delivers a nested change.
      watchers[1].fireChange(vscode.Uri.file(path.join(base.fsPath, '.beads', 'embeddeddolt', 'db', 'noms', 'manifest')));

      assert.deepStrictEqual(seen, [uriFor('.beads/last-touched'), uriFor('.beads/embeddeddolt/db/noms/manifest')]);
    } finally {
      watch.dispose();
      assert.ok(watchers.every((w) => w.disposed), 'dispose() disposes every underlying watcher');
    }
  });

  test("ignores the files bd's own reads change in the store's noms folder, but not a real write's export (bw-ehkh)", () => {
    const base = vscode.Uri.file(path.join(os.tmpdir(), 'bw-watch-reads'));
    const watchers: ReturnType<typeof fakeWatcher>[] = [];
    const seen: string[] = [];
    const watch = watchBeadsFolder(
      base,
      (uri) => seen.push(uri.fsPath.replace(/\\/g, '/')),
      () => {
        const w = fakeWatcher();
        watchers.push(w);
        return w;
      },
    );
    try {
      const noms = (name: string) => vscode.Uri.file(path.join(base.fsPath, '.beads', 'embeddeddolt', 'demo', '.dolt', 'noms', name));
      // What a plain bd read changes (bw-qvwf): none of these is a reason to refresh.
      for (const name of ['journal.idx', 'manifest', 'nbs_manifest_2510877070', 'v'.repeat(32)]) {
        watchers[1].fireChange(noms(name));
      }
      assert.strictEqual(seen.length, 0, 'own-read store churn is not delivered');

      // A write from outside also rewrites the export and last-touched under `.beads/*`: that refreshes.
      watchers[0].fireChange(vscode.Uri.file(path.join(base.fsPath, '.beads', 'issues.jsonl')));
      watchers[0].fireChange(vscode.Uri.file(path.join(base.fsPath, '.beads', 'last-touched')));
      // Anything else under the store (a gc'd table file in oldgen) still counts.
      watchers[1].fireCreate(vscode.Uri.file(path.join(base.fsPath, '.beads', 'embeddeddolt', 'demo', '.dolt', 'noms', 'oldgen', 'abc123')));
      assert.deepStrictEqual(
        seen.map((p) => p.split('/.beads/')[1]),
        ['issues.jsonl', 'last-touched', 'embeddeddolt/demo/.dolt/noms/oldgen/abc123'],
      );
    } finally {
      watch.dispose();
    }
  });

  test('with no factory injected, falls back to a real vscode.FileSystemWatcher', () => {
    const base = vscode.Uri.file(path.join(os.tmpdir(), 'bw-watch-default'));
    const watch = watchBeadsFolder(base, () => {
      throw new Error('no event expected: this test only checks construction/disposal wire up');
    });
    assert.strictEqual(typeof watch.dispose, 'function', 'a disposable came back without an injected factory');
    assert.doesNotThrow(() => watch.dispose(), 'disposing the real watcher(s) does not throw');
  });
});
