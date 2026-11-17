import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { beadsDirOf, isLocalEvent } from '../../../backend/localEvents';
import { eventsFromComments, EventLog, formatEvent, BeadEvent } from '../../../dispatch/events';

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-local-events-'));
  fs.mkdirSync(path.join(dir, '.beads'));
  return dir;
}

const AT = '2026-11-17T00:00:00.000Z';
const text = (event: BeadEvent, at = AT) => formatEvent(event, at);

suite('local bw-event log (bw-kszn)', () => {
  suite('classification: which kinds stay in the shared store', () => {
    const local: BeadEvent[] = [
      { kind: 'step', step: 'squash', edge: 'started' },
      { kind: 'phase', phase: 'scope' },
      { kind: 'session', edge: 'started', source: 'dispatcher' },
      { kind: 'sling' },
      { kind: 'verb', name: 'merge', prompted: false },
      { kind: 'reconcile', rule: 'retry-cleanup' },
      { kind: 'dependency-repair', context: 'session', ok: true, detail: '' },
      { kind: 'decision-pick', option: 'x', recommended: true },
      { kind: 'decision-detail' },
      { kind: 'decision-discuss' },
      { kind: 'state', to: 'queued' },
      { kind: 'state', to: 'running' },
      { kind: 'state', to: 'verifying' },
    ];
    const shared: BeadEvent[] = [
      { kind: 'verify', attempt: 1, passed: true, failed: [] },
      { kind: 'conflict', files: ['a.ts'] },
      { kind: 'conflict-resolved', files: ['a.ts'] },
      { kind: 'state', to: 'needs-merge' },
      { kind: 'state', to: 'needs-input' },
      { kind: 'state', to: 'failed' },
      { kind: 'state', to: 'merged' },
      { kind: 'state', to: 'parked' },
    ];

    test('high-frequency kinds are local', () => {
      for (const e of local) {
        assert.strictEqual(isLocalEvent(text(e)), true, JSON.stringify(e));
      }
    });

    test('durable outcome kinds stay shared', () => {
      for (const e of shared) {
        assert.strictEqual(isLocalEvent(text(e)), false, JSON.stringify(e));
      }
    });

    test('a human comment or a malformed event is never local, so it is never dropped', () => {
      assert.strictEqual(isLocalEvent('looks good'), false);
      assert.strictEqual(isLocalEvent('bw-event {not json'), false);
      assert.strictEqual(isLocalEvent('bw-event []'), false);
    });
  });

  suite('BdBackend routing', () => {
    function backend(root: string, rows: object[] = []) {
      const calls: string[][] = [];
      const run: BdRunner = async (args) => {
        calls.push(args);
        if (args[0] === 'comments' && args[1] === 'add') {
          return { stdout: JSON.stringify({ text: 'echo' }) };
        }
        return { stdout: JSON.stringify(rows) };
      };
      return { calls, backend: new BdBackend(root, run) };
    }

    test('a local event is a file append and starts no bd process', async () => {
      const root = workspace();
      const b = backend(root);
      await b.backend.addComment('bw-1', text({ kind: 'step', step: 'squash', edge: 'started' }));
      await b.backend.addComment('bw-1', text({ kind: 'phase', phase: 'red' }, '2026-11-17T00:00:01.000Z'));
      assert.deepStrictEqual(b.calls, []);
      assert.strictEqual(fs.readFileSync(path.join(root, '.beads', 'bw-events', 'bw-1.jsonl'), 'utf8').trim().split('\n').length, 2);
    });

    test('a shared event and a human comment still go to bd', async () => {
      const b = backend(workspace(), []);
      const shared = text({ kind: 'verify', attempt: 1, passed: true, failed: [] });
      await assert.rejects(b.backend.addComment('bw-1', shared), /./, 'the echo is checked, so the stub fails it');
      assert.deepStrictEqual(b.calls[0].slice(0, 3), ['comments', 'add', 'bw-1']);
    });

    test('comments returns the store rows then the local events, and eventsFromComments reads them in time order', async () => {
      const root = workspace();
      const sharedText = text({ kind: 'state', to: 'merged' }, '2026-11-17T00:00:05.000Z');
      const b = backend(root, [{ id: 'c1', text: sharedText, created_at: '2026-11-17T00:00:05Z' }, { id: 'c2', text: 'a human note' }]);
      await b.backend.addComment('bw-1', text({ kind: 'sling' }, '2026-11-17T00:00:01.000Z'));
      await b.backend.addComment('bw-1', text({ kind: 'phase', phase: 'scope' }, '2026-11-17T00:00:02.000Z'));
      const got = await b.backend.comments('bw-1');
      assert.strictEqual(got[1].text, 'a human note');
      const kinds = eventsFromComments(got).map((e) => e.kind);
      assert.deepStrictEqual(kinds, ['sling', 'phase', 'state']);
    });

    test('a bead with no local file reads as store comments only', async () => {
      const b = backend(workspace(), [{ id: 'c1', text: 'note' }]);
      assert.deepStrictEqual(await b.backend.comments('bw-2'), [{ id: 'c1', text: 'note' }]);
    });

    test('a worktree redirect writes to the main beads directory', async () => {
      const main = workspace();
      const wt = workspace();
      fs.writeFileSync(path.join(wt, '.beads', 'redirect'), path.relative(path.join(wt, '.beads'), path.join(main, '.beads')));
      assert.strictEqual(beadsDirOf(wt), path.join(main, '.beads'));
      await backend(wt).backend.addComment('bw-3', text({ kind: 'sling' }));
      assert.ok(fs.existsSync(path.join(main, '.beads', 'bw-events', 'bw-3.jsonl')));
    });
  });

  suite('commit drop (AC2)', () => {
    test('a launch-plus-merge burst of 40 events starts bd only for the shared ones', async () => {
      const root = workspace();
      const calls: string[][] = [];
      let lastText = '';
      const run: BdRunner = async (args) => {
        calls.push(args);
        return { stdout: JSON.stringify({ text: lastText }) };
      };
      const inner = new BdBackend(root, run);
      const log = new EventLog({ addComment: async (id, t) => { lastText = t; await inner.addComment(id, t); } }, { log: () => undefined, now: () => Date.parse(AT) });
      const burst: BeadEvent[] = [
        ...Array.from({ length: 12 }, (_, i): BeadEvent => ({ kind: 'step', step: `s${i}`, edge: i % 2 ? 'ended' : 'started' })),
        ...Array.from({ length: 12 }, (_, i): BeadEvent => ({ kind: 'phase', phase: i % 2 ? 'green' : 'red' })),
        ...Array.from({ length: 6 }, (): BeadEvent => ({ kind: 'session', edge: 'went-quiet', source: 'dispatcher' })),
        { kind: 'sling' },
        { kind: 'state', to: 'queued' },
        { kind: 'state', to: 'running' },
        { kind: 'state', to: 'verifying' },
        { kind: 'verb', name: 'merge', prompted: false },
        { kind: 'reconcile', rule: 'retry-cleanup' },
        { kind: 'verify', attempt: 1, passed: true, failed: [] },
        { kind: 'state', to: 'needs-merge' },
        { kind: 'state', to: 'merged' },
      ];
      for (const e of burst) {
        await log.record('bw-1', e);
      }
      const bdCommits = calls.filter((c) => c[0] === 'comments' && c[1] === 'add').length;
      assert.strictEqual(burst.length, 39);
      assert.strictEqual(bdCommits, 3, 'only verify, needs-merge and merged reach Dolt: 3 of 39, over 10x fewer');
    });
  });
});
