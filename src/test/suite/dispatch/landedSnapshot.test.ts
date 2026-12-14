import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SnapshotFileReader } from '../../../backend/snapshotFile';
import { Issue } from '../../../backend/types';
import { DispatchModel, DispatchPrefs } from '../../../dispatch/model/dispatch';
import { SnapshotReader, SnapshotSource } from '../../../dispatch/snapshot';
import { DispatchStore } from '../../../dispatch/store';
import { landedNode } from '../../../views/dispatchTreeModel';
import { buildNowView } from '../../../views/nowModel';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * Landed through the real read path (bw-mmqk): a JSONL snapshot file, `SnapshotFileReader`, `SnapshotSource` and
 * `DispatchStore`, not `landedBeads()` alone -- the fresh-snapshot read used to drop every closed bead before the
 * landed model saw it, so Landed was empty whenever the export file was fresh.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-24T20:00:00Z');
const HOUR = 60 * 60 * 1000;
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();

function bead(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `title ${id}`, status: 'open', priority: 2, issueType: 'task', acceptanceCriteria: '1. it works', dependencies: [], ...over };
}

/** The store: an epic, a bead closed 1h ago that was the last blocker of an open one, one closed 5h ago, a reopened one. */
function store(): Issue[] {
  return [
    bead('bw-epic', { issueType: 'epic' }),
    bead('bw-recent', { status: 'closed', closedAt: at(1 * HOUR), dependencies: [{ dependsOnId: 'bw-epic', type: 'parent-child' }] }),
    bead('bw-older', { status: 'closed', closedAt: at(5 * HOUR) }),
    bead('bw-freed', { dependencies: [{ dependsOnId: 'bw-recent', type: 'blocks' }] }),
    bead('bw-reopened', { status: 'open' }),
    bead('bw-waiting', { dependencies: [{ dependsOnId: 'bw-freed', type: 'blocks' }] }),
  ];
}

/** One row as `bd export` writes it. */
function row(i: Issue): string {
  return JSON.stringify({
    _type: 'issue',
    id: i.id,
    title: i.title,
    status: i.status,
    priority: i.priority,
    issue_type: i.issueType,
    acceptance_criteria: i.acceptanceCriteria,
    closed_at: i.closedAt,
    dependencies: i.dependencies.map((d) => ({ issue_id: i.id, depends_on_id: d.dependsOnId, type: d.type })),
  });
}

const noSessions = { liveSessions: () => [], onDidChange: () => undefined };

suite('Landed through the snapshot read (bw-mmqk)', () => {
  let dir: string;
  let file: string;
  const disposables: { dispose(): void }[] = [];
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-landed-'));
    file = path.join(dir, 'issues.jsonl');
  });
  teardown(() => {
    disposables.splice(0).forEach((d) => d.dispose());
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const writeSnapshot = (issues: Issue[]) => fs.writeFileSync(file, issues.map(row).join('\n') + '\n');

  function fallbackOf(issues: Issue[]): FakeIssueBackend {
    const backend = new FakeIssueBackend();
    issues.forEach((i) => backend.seed(i));
    return backend;
  }

  async function modelThrough(reader: SnapshotReader): Promise<{ model: DispatchModel; source: SnapshotSource; store: DispatchStore }> {
    const source = new SnapshotSource(() => reader, { debounceMs: 0, quietMs: 0 });
    const s = new DispatchStore(source, noSessions, () => PREFS, () => NOW);
    disposables.push(source, s);
    await s.refresh();
    assert.ok(s.model, `no model: ${String(s.error)}`);
    return { model: s.model, source, store: s };
  }

  test('AC1: a fresh snapshot file with a bead closed 1h ago puts it in model.landed, with its closedAt and age', async () => {
    writeSnapshot(store());
    const reader = new SnapshotFileReader(file, fallbackOf([]));
    const { model } = await modelThrough(reader);
    assert.strictEqual(reader.lastSource, 'snapshot', 'served from the JSONL, not the bd fallback');
    assert.deepStrictEqual(model.landed, [{ id: 'bw-recent', title: 'title bw-recent', closedAt: at(1 * HOUR), age: '1h 0m', unblocked: ['bw-freed'] }]);
  });

  test('AC2: a bead closed more than 4h ago, or a reopened one, is not in model.landed', async () => {
    writeSnapshot(store());
    const { model } = await modelThrough(new SnapshotFileReader(file, fallbackOf([])));
    // Exact: bw-older (closed 5h ago) and bw-reopened (no closedAt) are out, and the recent one is still in --
    // two "not includes" checks alone passed on an empty landed list.
    assert.deepStrictEqual(model.landed.map((l) => l.id), ['bw-recent']);
  });

  test('AC3: the fresh-snapshot path and the bd fallback (bd list --all) give the same model.landed', async () => {
    writeSnapshot(store());
    const fresh = new SnapshotFileReader(file, fallbackOf([]));
    const viaFallback = new SnapshotFileReader(path.join(dir, 'missing.jsonl'), fallbackOf(store()));
    const a = (await modelThrough(fresh)).model.landed;
    const b = (await modelThrough(viaFallback)).model.landed;
    assert.strictEqual(fresh.lastSource, 'snapshot');
    assert.strictEqual(viaFallback.lastSource, 'fallback:missing');
    assert.deepStrictEqual(a, b);
    assert.deepStrictEqual(a[0].unblocked, ['bw-freed']);
  });

  test('AC4: closed beads read for Landed change nothing else the snapshot feeds', async () => {
    writeSnapshot(store());
    const reader = new SnapshotFileReader(file, fallbackOf([]));
    const withClosed = await modelThrough(reader);
    // The same reader with only list/ready, as before bw-mmqk: the model without the closed read.
    const without = await modelThrough({ list: () => reader.list(), ready: () => reader.ready() });
    const { landed: _a, ...rest } = withClosed.model;
    const { landed: _b, ...restWithout } = without.model;
    assert.deepStrictEqual(rest, restWithout, 'items, queue, Needs you, epics, ledger (the badge) are unchanged');
    assert.deepStrictEqual(without.model.landed, [], 'the old wiring: Landed empty on a fresh snapshot');
    assert.deepStrictEqual((await reader.list()).map((i) => i.id).sort(), ['bw-epic', 'bw-freed', 'bw-reopened', 'bw-waiting']);
    assert.deepStrictEqual((await withClosed.source.get()).map((i) => i.id).sort(), ['bw-epic', 'bw-freed', 'bw-reopened', 'bw-waiting'], 'the issue tree and every list() consumer still see open beads only');
  });

  test('AC5: the Now tab and the Active Beads Done group (Landed until bw-eptd.7) both show it, from the one model.landed', async () => {
    writeSnapshot(store());
    const { model } = await modelThrough(new SnapshotFileReader(file, fallbackOf([])));
    assert.deepStrictEqual(buildNowView(model, undefined).done.map((l) => l.id), ['bw-recent']);
    const node = landedNode(model)!;
    assert.strictEqual(node.label, 'Done (4h)');
    assert.deepStrictEqual(node.children.map((c) => c.id), ['bw-recent']);
  });

  test('AC6: a bead closed while running shows in Landed on the next snapshot refresh, without a reload', async () => {
    writeSnapshot(store());
    const { source, store: s } = await modelThrough(new SnapshotFileReader(file, fallbackOf([])));
    const changed = new Promise<void>((resolve) => {
      // A pass already running when the file changed fires first with the old data (refreshes coalesce, bw-caec): wait for the new.
      const sub = s.onDidChange(() => {
        if (s.model?.landed.some((l) => l.id === 'bw-freed' && l.age === '10m')) {
          sub.dispose();
          resolve();
        }
      });
    });
    writeSnapshot(store().map((i) => (i.id === 'bw-freed' ? { ...i, status: 'closed', closedAt: at(10 * 60 * 1000) } : i)));
    await source.refresh();
    await changed;
    assert.deepStrictEqual(s.model!.landed.map((l) => [l.id, l.age]), [['bw-freed', '10m'], ['bw-recent', '1h 0m']]);
    assert.deepStrictEqual(s.model!.landed[0].unblocked, ['bw-waiting']);
  });
});
