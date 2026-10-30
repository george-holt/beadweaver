import * as assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { BeadsFolderWatcher, watchBeadsFolder } from '../../../dispatch/beadsWatch';
import { SnapshotReader, SnapshotSource, snapshotBackend } from '../../../dispatch/snapshot';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TIMING = { debounceMs: 20, quietMs: 150 };

/** Counts every read, so "one read per change" is a number rather than a belief. */
class FakeReader implements SnapshotReader {
  listCalls = 0;
  readyCalls = 0;
  delayMs = 0;
  constructor(public issues: Issue[] | Error = [], public ready_: Issue[] = []) {}
  async list(): Promise<Issue[]> {
    this.listCalls++;
    await sleep(this.delayMs);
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
    source = new SnapshotSource(() => reader, TIMING);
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
    await sleep(10);
    assert.strictEqual(pulled.length, 8, 'every surface saw the change');
    assert.ok(pulled.every((p) => p.length === 2));
    assert.strictEqual(reader.listCalls, 2, 'one change, one read');
  });

  test('concurrent first pulls share one read', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 30;
    source = new SnapshotSource(() => reader, TIMING);
    await Promise.all([source.get(), source.get(), source.get()]);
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
    source = new SnapshotSource(() => reader, TIMING);
    const got = await Promise.race([source.get(), sleep(1000).then(() => 'timeout' as const)]);
    looping = false;
    assert.notStrictEqual(got, 'timeout', 'get() waited for a read loop that never ends instead of for the first snapshot');
    assert.strictEqual((got as Issue[]).length, 1);
  });

  test('refreshes requested during a read collapse into one trailing read', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 40;
    source = new SnapshotSource(() => reader, TIMING);
    const first = source.refresh();
    await sleep(5);
    reader.issues = [issue('a'), issue('b')];
    const rest = [source.refresh(), source.refresh(), source.refresh()];
    await Promise.all([first, ...rest]);
    assert.strictEqual(reader.listCalls, 2, 'the in-flight read plus one trailing read');
    assert.strictEqual((await source.get()).length, 2, 'the trailing read saw the later state');
  });

  test('unchanged output fires nothing; a changed one fires once', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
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
    source = new SnapshotSource(() => reader, TIMING);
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
    source = new SnapshotSource(() => reader, TIMING);
    await source.get();
    let fired = 0;
    source.onDidChange(() => fired++);
    source.notify();
    assert.strictEqual(fired, 1);
    assert.strictEqual(reader.listCalls, 1);
  });

  test('invalidate() forgets the snapshot so the next read is reported as a change', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
    let fired = 0;
    source.onDidChange(() => fired++);
    await source.refresh();
    await source.invalidate();
    assert.strictEqual(fired, 2);
  });

  test('ready beads are read lazily, once per snapshot, and again after a change', async () => {
    const reader = new FakeReader([issue('a')], [issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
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
    source = new SnapshotSource(() => reader, TIMING);
    source.requestRefresh();
    source.requestRefresh();
    source.requestRefresh();
    assert.strictEqual(reader.listCalls, 0, 'not synchronous');
    await sleep(TIMING.debounceMs + 80);
    assert.strictEqual(reader.listCalls, 1);
  });

  test('an event just after a read is deferred to one confirming read, not dropped', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
    await source.refresh();
    reader.issues = [issue('a'), issue('b')]; // a real change, landing right after the read
    source.requestRefresh();
    await sleep(TIMING.debounceMs + 30);
    assert.strictEqual(reader.listCalls, 1, 'not read inside the quiet window');
    await sleep(TIMING.quietMs + 60);
    assert.strictEqual(reader.listCalls, 2, 'one confirming read once the window passed');
    assert.strictEqual((await source.get()).length, 2, 'and it saw the change');
  });

  test('a confirming read that finds nothing new does not chain: bd touching .beads is not a loop', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
    await source.refresh();
    source.requestRefresh(); // bd's own read touching .beads
    await sleep(TIMING.quietMs + TIMING.debounceMs + 60);
    assert.strictEqual(reader.listCalls, 2, 'the confirming read');
    source.requestRefresh(); // the confirming read's own footprint, inside its quiet window
    await sleep(TIMING.quietMs + TIMING.debounceMs + 60);
    assert.strictEqual(reader.listCalls, 2, 'no third read: the confirming read changed nothing');
  });

  test('file events during a read caused only by that read do not schedule another read (bw-qrwj)', async function () {
    this.timeout(15000);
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
    source = new SnapshotSource(() => reader, TIMING);
    await source.get();
    await sleep(5000); // idle: nothing changes
    touching = false;
    assert.ok(reader.listCalls <= 3, `idle window read ${reader.listCalls} times (the loop reads about once per ${TIMING.quietMs / 1000}s)`);

    // A real change after the quiet period still refreshes within 2 s.
    const seen = new Promise<void>((resolve) => source!.onDidChange(() => resolve()));
    reader.issues = [issue('a'), issue('b')];
    const before = Date.now();
    source.requestRefresh();
    await Promise.race([seen, sleep(2000)]);
    assert.ok(Date.now() - before < 2000, 'a real change refreshed the views within 2000 ms');
    assert.strictEqual((await source.get()).length, 2);
  });

  test('an event during a read causes exactly one trailing read', async () => {
    const reader = new FakeReader([issue('a')]);
    reader.delayMs = 40;
    source = new SnapshotSource(() => reader, TIMING);
    const first = source.refresh();
    await sleep(10);
    reader.issues = [issue('a'), issue('b')];
    source.requestRefresh();
    source.requestRefresh();
    await first;
    await sleep(TIMING.quietMs + TIMING.debounceMs + 120);
    assert.strictEqual(reader.listCalls, 2, 'the read in flight plus one trailing read');
    assert.strictEqual((await source.get()).length, 2);
  });

  test('dispose cancels a pending debounced refresh', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
    source.requestRefresh();
    source.dispose();
    await sleep(TIMING.debounceMs + 60);
    assert.strictEqual(reader.listCalls, 0);
  });

  test('the safety poll re-reads on its own and stops on dispose', async () => {
    const reader = new FakeReader([issue('a')]);
    source = new SnapshotSource(() => reader, TIMING);
    source.startSafetyPoll(30);
    await sleep(150);
    assert.ok(reader.listCalls >= 2, `polled (${reader.listCalls})`);
    source.dispose();
    const after = reader.listCalls;
    await sleep(100);
    assert.strictEqual(reader.listCalls, after);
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
      dependents: async () => [],
      delete: async (id: string) => void calls.push(`delete ${id}`),
    };
  }

  test('addComment and comments go straight to the real backend (no snapshot refresh delays an event)', async () => {
    const reader = new FakeReader([issue('a')], []);
    const source = new SnapshotSource(() => reader, TIMING);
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
    const source = new SnapshotSource(() => reader, TIMING);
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
    const source = new SnapshotSource(() => reader, TIMING);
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
    const source = new SnapshotSource(() => reader, TIMING);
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

  test('with no factory injected, falls back to a real vscode.FileSystemWatcher', () => {
    const base = vscode.Uri.file(path.join(os.tmpdir(), 'bw-watch-default'));
    const watch = watchBeadsFolder(base, () => {
      throw new Error('no event expected: this test only checks construction/disposal wire up');
    });
    assert.strictEqual(typeof watch.dispose, 'function', 'a disposable came back without an injected factory');
    assert.doesNotThrow(() => watch.dispose(), 'disposing the real watcher(s) does not throw');
  });
});
