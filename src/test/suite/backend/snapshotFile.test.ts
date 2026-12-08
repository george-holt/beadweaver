import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue, IssueBackend } from '../../../backend/types';
import { BdRunner } from '../../../backend/bdBackend';
import { SnapshotFileReader, enableExport, notingWrites, readExportConfig } from '../../../backend/snapshotFile';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `fallback ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

/** One exported row as `bd export` writes it (snake_case, `_type`, no `parent`). */
function row(id: string, over: Record<string, unknown> = {}): string {
  return JSON.stringify({ _type: 'issue', id, title: `snap ${id}`, status: 'open', priority: 1, issue_type: 'task', dependencies: [], ...over });
}

class FakeFallback {
  listCalls = 0;
  readyCalls = 0;
  async list(): Promise<Issue[]> {
    this.listCalls++;
    return [issue('fb')];
  }
  async ready(): Promise<Issue[]> {
    this.readyCalls++;
    return [issue('fb-ready')];
  }
}

suite('SnapshotFileReader', () => {
  let dir: string;
  let file: string;
  let fallback: FakeFallback;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-snapfile-'));
    file = path.join(dir, 'issues.jsonl');
    fallback = new FakeFallback();
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (...rows: string[]) => fs.writeFileSync(file, rows.join('\n') + '\n');
  const touch = (msFromNow: number) => {
    const t = new Date(Date.now() + msFromNow);
    fs.utimesSync(file, t, t);
  };

  test('fresh snapshot: list is read from the file, not from bd', async () => {
    write(
      row('a'),
      row('b', { dependencies: [{ issue_id: 'b', depends_on_id: 'a', type: 'parent-child' }, { issue_id: 'b', depends_on_id: 'c', type: 'blocks' }] }),
      row('c', { status: 'closed' }),
    );
    const reader = new SnapshotFileReader(file, fallback);
    const issues = await reader.list();
    assert.strictEqual(fallback.listCalls, 0);
    assert.strictEqual(reader.lastSource, 'snapshot');
    assert.deepStrictEqual(issues.map((i) => i.id), ['a', 'b'], 'closed beads are not in `bd list`, so not here');
    const b = issues[1];
    assert.strictEqual(b.title, 'snap b');
    assert.strictEqual(b.issueType, 'task');
    assert.strictEqual(b.parent, 'a', 'parent is derived from the parent-child edge');
    assert.deepStrictEqual(b.dependencies, [{ dependsOnId: 'a', type: 'parent-child' }, { dependsOnId: 'c', type: 'blocks' }]);
  });

  test('estimated_minutes is carried as estimatedMinutes; absent and 0 stay undefined (bw-jauv)', async () => {
    write(row('a', { estimated_minutes: 30 }), row('b'), row('c', { estimated_minutes: 0 }));
    const issues = await new SnapshotFileReader(file, fallback).list();
    assert.deepStrictEqual(issues.map((i) => i.estimatedMinutes), [30, undefined, undefined]);
  });

  test('every long-text field is carried from the export, design included (bw-yzwf.13: the bead form showed Design empty)', async () => {
    write(row('a', { description: 'D', acceptance_criteria: 'AC', design: 'DE', notes: 'N' }));
    const [a] = await new SnapshotFileReader(file, fallback).list();
    assert.deepStrictEqual([a.description, a.acceptanceCriteria, a.design, a.notes], ['D', 'AC', 'DE', 'N']);
  });

  test('listAndClosed() reads the open beads and, separately, the closed ones with closedAt from the snapshot (bw-vkgh.1, bw-mmqk), not from bd', async () => {
    write(row('a'), row('b', { status: 'closed', closed_at: '2026-10-19T20:55:36Z' }));
    const reader = new SnapshotFileReader(file, fallback);
    const { issues, closed } = await reader.listAndClosed();
    assert.strictEqual(fallback.listCalls, 0);
    assert.strictEqual(reader.lastSource, 'snapshot');
    assert.deepStrictEqual(issues.map((i) => i.id), ['a']);
    assert.deepStrictEqual(closed.map((i) => i.id), ['b']);
    assert.strictEqual(closed[0].closedAt, '2026-10-19T20:55:36Z');
  });

  test('closed beads are re-read only when the export changes (bw-szyr.3): refreshes over an unchanged file reuse the same closed list', async () => {
    write(row('a', { comment_count: 2 }), row('b', { status: 'closed' }), row('c', { status: 'closed' }));
    const reader = new SnapshotFileReader(file, fallback);
    const first = await reader.listAndClosed();
    for (let i = 0; i < 20; i++) {
      const again = await reader.listAndClosed();
      assert.strictEqual(again.closed, first.closed, 'the same closed array, not a rebuilt one');
    }
    assert.strictEqual(reader.closedReads, 1, 'twenty-one refreshes, one build of the closed beads');
    assert.strictEqual(first.issues[0].commentCount, 2, 'the open bead carries its comment count');
    write(row('a'), row('b', { status: 'closed' }), row('c', { status: 'closed' }), row('d', { status: 'closed' }));
    touch(5000);
    const after = await reader.listAndClosed();
    assert.strictEqual(reader.closedReads, 2, 'a changed export is read again');
    assert.deepStrictEqual(after.closed.map((i) => i.id), ['b', 'c', 'd']);
  });

  test('listAndClosed() falls back to one bd list --all, which already carries the closed beads, when the snapshot cannot be used', async () => {
    const reader = new SnapshotFileReader(file, fallback);
    const { issues, closed } = await reader.listAndClosed();
    assert.strictEqual(fallback.listCalls, 1);
    assert.deepStrictEqual(issues.map((i) => i.id), ['fb']);
    assert.deepStrictEqual(closed, []);
  });

  test('missing file falls back to bd', async () => {
    const reader = new SnapshotFileReader(file, fallback);
    const issues = await reader.list();
    assert.strictEqual(fallback.listCalls, 1);
    assert.strictEqual(reader.lastSource, 'fallback:missing');
    assert.deepStrictEqual(issues.map((i) => i.id), ['fb']);
  });

  test('a snapshot older than our last write falls back, and is trusted again once re-exported', async () => {
    write(row('a'));
    touch(-5000);
    const reader = new SnapshotFileReader(file, fallback);
    reader.noteWrite();
    await reader.list();
    assert.strictEqual(fallback.listCalls, 1);
    assert.strictEqual(reader.lastSource, 'fallback:stale');
    touch(+5000); // bd re-exported after the write
    const issues = await reader.list();
    assert.strictEqual(fallback.listCalls, 1, 'no further bd spawn');
    assert.strictEqual(reader.lastSource, 'snapshot');
    assert.deepStrictEqual(issues.map((i) => i.id), ['a']);
  });

  test('each read logs which source served it and the file mtime (bw-vxgp)', async () => {
    const lines: string[] = [];
    const reader = new SnapshotFileReader(file, fallback, { log: (l) => lines.push(l) });
    await reader.list(); // no file yet
    write(row('a'));
    const t = new Date('2026-11-28T20:37:51.000Z');
    fs.utimesSync(file, t, t);
    await reader.list();
    reader.noteWrite();
    await reader.list(); // the export is older than our write
    assert.deepStrictEqual(lines, [
      'snapshot read: source=fallback:missing mtime=none size=none',
      `snapshot read: source=snapshot mtime=2026-11-28T20:37:51.000Z size=${fs.statSync(file).size}`,
      `snapshot read: source=fallback:stale mtime=2026-11-28T20:37:51.000Z size=${fs.statSync(file).size}`,
    ]);
  });

  test('a write by another process (handoff.js) shows once the export lands, with no noteWrite and no reload (bw-vxgp)', async () => {
    write(row('a', { labels: ['dispatch-waiting'] }));
    const reader = new SnapshotFileReader(file, fallback);
    assert.deepStrictEqual((await reader.list())[0].labels, ['dispatch-waiting']);
    write(row('a', { labels: ['dispatch-needs-merge'] }));
    touch(+2000);
    assert.deepStrictEqual((await reader.list())[0].labels, ['dispatch-needs-merge']);
    assert.strictEqual(fallback.listCalls, 0);
  });

  test('a write by the window (verify) reads through bd until the export catches up, then from the file (bw-vxgp)', async () => {
    write(row('a', { labels: ['dispatch-waiting'] }));
    touch(-5000);
    const reader = new SnapshotFileReader(file, fallback);
    reader.noteWrite();
    await reader.list();
    assert.strictEqual(reader.lastSource, 'fallback:stale', 'never the old label while the export is behind');
    write(row('a', { labels: ['dispatch-needs-merge'] }));
    touch(+2000);
    assert.deepStrictEqual((await reader.list())[0].labels, ['dispatch-needs-merge']);
    assert.strictEqual(reader.lastSource, 'snapshot');
  });

  test('a corrupt file, or a row without id/title/status, falls back', async () => {
    fs.writeFileSync(file, row('a') + '\n{"_type":"issue","id":"b"\n');
    const reader = new SnapshotFileReader(file, fallback);
    await reader.list();
    assert.strictEqual(reader.lastSource, 'fallback:unreadable');
    write(row('a'), JSON.stringify({ _type: 'issue', id: 'x', status: 'open' }));
    await reader.list();
    assert.strictEqual(reader.lastSource, 'fallback:unreadable');
    assert.strictEqual(fallback.listCalls, 2);
  });

  test('non-issue lines are skipped, not treated as corruption', async () => {
    write(JSON.stringify({ _type: 'memory', key: 'k' }), row('a'));
    const reader = new SnapshotFileReader(file, fallback);
    assert.deepStrictEqual((await reader.list()).map((i) => i.id), ['a']);
    assert.strictEqual(reader.lastSource, 'snapshot');
  });

  test('ready is derived from blocks edges: open, unblocked, not an epic', async () => {
    write(
      row('open-free'),
      row('blocked', { dependencies: [{ issue_id: 'blocked', depends_on_id: 'open-free', type: 'blocks' }] }),
      row('unblocked-by-close', { dependencies: [{ issue_id: 'unblocked-by-close', depends_on_id: 'done', type: 'blocks' }] }),
      row('done', { status: 'closed' }),
      row('wip', { status: 'in_progress' }),
      row('deferred', { status: 'deferred' }),
      row('epic', { issue_type: 'epic' }),
      row('child', { dependencies: [{ issue_id: 'child', depends_on_id: 'blocked', type: 'parent-child' }] }),
    );
    const reader = new SnapshotFileReader(file, fallback);
    const ready = await reader.ready();
    assert.strictEqual(fallback.readyCalls, 0);
    assert.deepStrictEqual(ready.map((i) => i.id).sort(), ['child', 'open-free', 'unblocked-by-close']);
  });

  test('ready falls back when a blocks edge points outside the snapshot, and when the file is stale or missing', async () => {
    write(row('a', { dependencies: [{ issue_id: 'a', depends_on_id: 'ghost', type: 'blocks' }] }));
    const reader = new SnapshotFileReader(file, fallback);
    assert.deepStrictEqual((await reader.ready()).map((i) => i.id), ['fb-ready']);
    fs.rmSync(file);
    await reader.ready();
    assert.strictEqual(fallback.readyCalls, 2);
  });

  test('ready also respects conditional-blocks edges, same as blocks', async () => {
    write(
      row('open-free'),
      row('cond-blocked', { dependencies: [{ issue_id: 'cond-blocked', depends_on_id: 'open-free', type: 'conditional-blocks' }] }),
      row('cond-unblocked', { dependencies: [{ issue_id: 'cond-unblocked', depends_on_id: 'done', type: 'conditional-blocks' }] }),
      row('done', { status: 'closed' }),
    );
    const reader = new SnapshotFileReader(file, fallback);
    const ready = await reader.ready();
    assert.strictEqual(fallback.readyCalls, 0);
    assert.deepStrictEqual(ready.map((i) => i.id).sort(), ['cond-unblocked', 'open-free']);
  });

  test('ready respects waits-for edges: blocked until every child of the target is closed', async () => {
    write(
      row('parent-with-open-child'),
      row('open-child', { dependencies: [{ issue_id: 'open-child', depends_on_id: 'parent-with-open-child', type: 'parent-child' }] }),
      row('waiter-blocked', { dependencies: [{ issue_id: 'waiter-blocked', depends_on_id: 'parent-with-open-child', type: 'waits-for' }] }),
      row('parent-all-closed'),
      row('closed-child', { status: 'closed', dependencies: [{ issue_id: 'closed-child', depends_on_id: 'parent-all-closed', type: 'parent-child' }] }),
      row('waiter-unblocked', { dependencies: [{ issue_id: 'waiter-unblocked', depends_on_id: 'parent-all-closed', type: 'waits-for' }] }),
      row('parent-no-children'),
      row('waiter-no-children', { dependencies: [{ issue_id: 'waiter-no-children', depends_on_id: 'parent-no-children', type: 'waits-for' }] }),
    );
    const reader = new SnapshotFileReader(file, fallback);
    const ready = await reader.ready();
    assert.strictEqual(fallback.readyCalls, 0);
    assert.deepStrictEqual(
      ready.map((i) => i.id).sort(),
      ['open-child', 'parent-all-closed', 'parent-no-children', 'parent-with-open-child', 'waiter-no-children', 'waiter-unblocked'].sort(),
    );
  });

  test('ready falls back when a conditional-blocks or waits-for edge points outside the snapshot', async () => {
    write(row('a', { dependencies: [{ issue_id: 'a', depends_on_id: 'ghost', type: 'conditional-blocks' }] }));
    const reader = new SnapshotFileReader(file, fallback);
    assert.deepStrictEqual((await reader.ready()).map((i) => i.id), ['fb-ready']);
    write(row('b', { dependencies: [{ issue_id: 'b', depends_on_id: 'ghost', type: 'waits-for' }] }));
    assert.deepStrictEqual((await reader.ready()).map((i) => i.id), ['fb-ready']);
    assert.strictEqual(fallback.readyCalls, 2);
  });
});

suite('notingWrites', () => {
  test('every write notes itself before it starts; reads do not', async () => {
    const calls: string[] = [];
    const base = new Proxy({} as IssueBackend, {
      get: (_t, name: string) => async () => {
        calls.push(`backend.${name}`);
        return [];
      },
    });
    const wrapped = notingWrites(base, () => calls.push('note'));
    await wrapped.list();
    await wrapped.ready();
    await wrapped.show('a');
    assert.deepStrictEqual(calls, ['backend.list', 'backend.ready', 'backend.show']);
    calls.length = 0;
    await wrapped.addLabel('a', 'l');
    await wrapped.removeLabel('a', 'l');
    await wrapped.relabel('a', 'l', ['m']);
    await wrapped.setMetadata('a', 'k', 'v');
    await wrapped.unsetMetadata('a', 'k');
    await wrapped.setStatus('a', 'open');
    await wrapped.appendNotes('a', 't');
    await wrapped.close('a', 'r');
    assert.deepStrictEqual(
      calls,
      ['addLabel', 'removeLabel', 'relabel', 'setMetadata', 'unsetMetadata', 'setStatus', 'appendNotes', 'close'].flatMap((m) => ['note', `backend.${m}`]),
    );
  });
});

suite('notingWrites binding', () => {
  test('delegated writes keep `this` (BdBackend methods use private helpers)', async () => {
    class Stateful {
      closed: string[] = [];
      async close(id: string): Promise<void> {
        this.closed.push(id);
      }
    }
    const inner = new Stateful();
    await notingWrites(inner as unknown as IssueBackend, () => undefined).close('a', 'r');
    assert.deepStrictEqual(inner.closed, ['a']);
  });
});

suite('SnapshotFileReader reconcile', () => {
  test('with a reconcile period, a spawned read is forced when the last one is older than it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-snapfile-'));
    try {
      const file = path.join(dir, 'issues.jsonl');
      fs.writeFileSync(file, row('a') + '\n');
      const fallback = new FakeFallback();
      const reader = new SnapshotFileReader(file, fallback, { reconcileEveryMs: 60 });
      await reader.list();
      assert.strictEqual(reader.lastSource, 'fallback:reconcile', 'the first read is a reconcile: nothing has confirmed the file yet');
      await reader.list();
      assert.strictEqual(reader.lastSource, 'snapshot');
      await new Promise((r) => setTimeout(r, 80));
      await reader.list();
      assert.strictEqual(reader.lastSource, 'fallback:reconcile');
      assert.strictEqual(fallback.listCalls, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite('export config', () => {
  const runnerFor = (answers: Record<string, string>, calls: string[][] = []): BdRunner => async (args) => {
    calls.push(args);
    const out = answers[args.join(' ')];
    if (out === undefined) {
      throw Object.assign(new Error('nope'), { stderr: 'unknown' });
    }
    return { stdout: out };
  };

  test('reads whether auto-export is on and where the file is', async () => {
    const on = await readExportConfig(runnerFor({ 'config get export.auto': 'true\n', 'config get export.path': 'snap/issues.jsonl\n' }), '/ws');
    assert.deepStrictEqual(on, { auto: true, file: path.join('/ws', '.beads', 'snap/issues.jsonl') });
    const off = await readExportConfig(runnerFor({ 'config get export.auto': 'false\n', 'config get export.path': 'issues.jsonl\n' }), '/ws');
    assert.strictEqual(off.auto, false);
    const broken = await readExportConfig(runnerFor({}), '/ws');
    assert.deepStrictEqual(broken, { auto: false, file: path.join('/ws', '.beads', 'issues.jsonl') }, 'unknown means off, default path');
  });

  test('enabling sets auto on and a short interval, and nothing else', async () => {
    const calls: string[][] = [];
    await enableExport(runnerFor({ 'config set export.auto true': 'ok', 'config set export.interval 1s': 'ok' }, calls), '/ws');
    assert.deepStrictEqual(calls, [['config', 'set', 'export.auto', 'true'], ['config', 'set', 'export.interval', '1s']]);
  });
});
