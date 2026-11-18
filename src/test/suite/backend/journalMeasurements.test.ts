import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { isJournalKey } from '../../../backend/journal';
import { whyReadsOf } from '../../../dispatch/costExplanation';
import { METADATA_PLACEMENT } from '../../../dispatch/dataPlacement';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { CostTimeline } from '../../../dispatch/costTimeline';

/**
 * Measurement values live in the journal, not in bead metadata (bw-puau, epic bw-kxaq; docs/design/data-placement.md): the
 * placement table decides which keys, BdBackend writes them as a file append (no bd call) and lays them back over what it
 * reads. The metrics scripts' side is scripts/metrics/journal-measurements.test.js.
 */

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const JOURNAL_KEYS = Object.keys(METADATA_PLACEMENT).filter((k) => METADATA_PLACEMENT[k].home === 'journal');

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-journal-measures-'));
  fs.mkdirSync(path.join(dir, '.beads'));
  return dir;
}

/** A BdBackend whose `bd` is a stub: records every call, and answers `show`/`list` with `rows` (a bead's store metadata). */
function backend(root: string, rows: object[] = []) {
  const calls: string[][] = [];
  const metadataSent: string[] = [];
  const run: BdRunner = async (args) => {
    calls.push(args);
    const at = args.indexOf('--metadata');
    if (at >= 0) {
      metadataSent.push(fs.readFileSync(args[at + 1].slice(1), 'utf8'));
    }
    return { stdout: JSON.stringify(rows) };
  };
  return { calls, metadataSent, backend: new BdBackend(root, run) };
}

const row = (metadata: Record<string, unknown> = {}) => ({ id: 'bw-1', title: 't', status: 'closed', priority: 2, issue_type: 'task', labels: ['x'], metadata });
const measuresOf = (root: string, id = 'bw-1') => path.join(root, '.beads', 'bw-events', `${id}.measures.jsonl`);

suite('measurements in the journal (bw-puau)', () => {
  suite('AC1: recording a journal key writes one journal record and makes no bd call', () => {
    test('the table sends first_commit_at, branch_commit_count, dx_rating, dx_note and the session-end pair to the journal', () => {
      for (const key of ['first_commit_at', 'branch_commit_count', 'dx_rating', 'dx_note', 'dispatch_exit_code', 'dispatch_session_log']) {
        assert.ok(JOURNAL_KEYS.includes(key), key);
        assert.strictEqual(isJournalKey(key), true, key);
      }
      assert.strictEqual(isJournalKey('merged_commit'), false);
      assert.strictEqual(isJournalKey('not_in_the_table'), false);
    });

    for (const key of JOURNAL_KEYS) {
      test(`setMetadata(${key}) appends one journal record and starts no bd process`, async () => {
        const root = workspace();
        const b = backend(root);
        await b.backend.setMetadata('bw-1', key, 'v1');
        assert.deepStrictEqual(b.calls, []);
        const lines = fs.readFileSync(measuresOf(root), 'utf8').trim().split('\n');
        assert.strictEqual(lines.length, 1);
        const rec = JSON.parse(lines[0]);
        assert.deepStrictEqual([rec.key, rec.value, rec.v], [key, 'v1', 1]);
      });
    }

    test('an update of journal keys alone is journaled with no bd call; mixed with a bead key it is one bd write without them', async () => {
      const root = workspace();
      const b = backend(root, [row({ merged_commit: 'abc' })]);
      await b.backend.update('bw-1', { metadata: { first_commit_at: '2026-11-17T00:00:00.000Z', branch_commit_count: '3' } });
      assert.strictEqual(b.calls.length, 0);
      assert.strictEqual(fs.readFileSync(measuresOf(root), 'utf8').trim().split('\n').length, 2);

      await b.backend.update('bw-1', { metadata: { merged_commit: 'abc', dx_rating: '4' }, addLabels: ['x'] });
      assert.strictEqual(b.calls.length, 1, 'one bd write');
      const sent = b.calls[0].join(' ');
      assert.ok(sent.includes('--add-label'), sent);
      assert.deepStrictEqual(b.metadataSent.map((m) => JSON.parse(m)), [{ merged_commit: 'abc' }], 'the journal key is not in the bd write');
    });

    test('updateMany journals each id and starts no bd process when only journal keys are set', async () => {
      const root = workspace();
      const b = backend(root);
      await b.backend.updateMany(['bw-1', 'bw-2'], { metadata: { dx_note: 'fine' } });
      assert.deepStrictEqual(b.calls, []);
      assert.ok(fs.existsSync(measuresOf(root, 'bw-1')) && fs.existsSync(measuresOf(root, 'bw-2')));
    });

    test('unsetMetadata of a journal key journals an unset and starts no bd process', async () => {
      const root = workspace();
      const b = backend(root, [row({ dispatch_session_log: 'C:/old.log' })]);
      await b.backend.unsetMetadata('bw-1', 'dispatch_session_log');
      assert.deepStrictEqual(b.calls.filter((c) => c[0] === 'update'), []);
      b.calls.length = 0;
      const [issue] = await b.backend.list();
      assert.strictEqual(issue.metadata?.dispatch_session_log, undefined, 'the journaled unset hides the stale bead value');
    });
  });

  suite('reads: the journal first, the bead for beads not yet converted', () => {
    test('show and list lay journaled values over the store row; a key the journal lacks keeps the bead value', async () => {
      const root = workspace();
      const b = backend(root, [row({ dx_rating: '2', merged_commit: 'abc' })]);
      await b.backend.setMetadata('bw-1', 'dx_rating', '5');
      await b.backend.setMetadata('bw-1', 'first_commit_at', '2026-11-17T01:00:00.000Z');
      const shown = await b.backend.show('bw-1');
      assert.strictEqual(shown.metadata?.dx_rating, '5', 'the journal wins');
      assert.strictEqual(shown.metadata?.first_commit_at, '2026-11-17T01:00:00.000Z');
      assert.strictEqual(shown.metadata?.merged_commit, 'abc', 'a bead key is untouched');
      assert.strictEqual((await b.backend.list())[0].metadata?.dx_rating, '5');
    });

    test('a bead with nothing journaled reads exactly as the store has it (fallback)', async () => {
      const b = backend(workspace(), [row({ dx_rating: '3', first_commit_at: '2026-10-01T00:00:00.000Z' })]);
      const shown = await b.backend.show('bw-1');
      assert.deepStrictEqual(shown.metadata, { dx_rating: '3', first_commit_at: '2026-10-01T00:00:00.000Z' });
    });

    test('the newest record of a key wins', async () => {
      const b = backend(workspace(), [row()]);
      await b.backend.setMetadata('bw-1', 'dispatch_exit_code', '1');
      await b.backend.setMetadata('bw-1', 'dispatch_exit_code', '0');
      assert.strictEqual((await b.backend.show('bw-1')).metadata?.dispatch_exit_code, '0');
    });
  });

  suite('AC3: the bead panel still shows those values for a bead whose values are only in the journal', () => {
    const timeline = (): CostTimeline => ({
      kind: 'ok',
      entries: [
        { timestamp: '2026-10-20T09:00:00.000Z', model: 'claude-sonnet-5-5', inputTokens: 0, outputTokens: 0, thinkingTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.5, toolName: undefined, stopReason: undefined, isSubagent: false, toolResultSize: undefined },
        { timestamp: '2026-10-20T11:00:00.000Z', model: 'claude-sonnet-5-5', inputTokens: 0, outputTokens: 0, thinkingTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.25, toolName: undefined, stopReason: undefined, isSubagent: false, toolResultSize: undefined },
      ],
      aggregates: { reconstructedTotalUsd: 0.75, reportedTotalUsd: undefined, unpricedCallCount: 0, idleMs: undefined },
    });

    test('Spend before first commit and the Metadata table read the journal through BdBackend.show', async () => {
      const b = backend(workspace(), [row({ merged_commit: 'abc' })]);
      await b.backend.update('bw-1', { metadata: { first_commit_at: '2026-10-20T10:00:00.000Z', dx_rating: '4', dx_note: 'went smoothly' } });
      assert.deepStrictEqual(b.calls, [], 'nothing was written to the bead');

      const issue = await b.backend.show('bw-1');
      const reads = whyReadsOf(issue, '', undefined, { list: () => [], read: () => undefined, mtime: () => 0 }, () => timeline());
      assert.strictEqual(reads.firstCommitAt, '2026-10-20T10:00:00.000Z');
      const html = renderBeadPanel({ kind: 'bead', issue, costTimelines: [timeline()], firstCommitAt: reads.firstCommitAt });
      assert.ok(html.includes('Spend before first commit: $0.50'), 'the panel computes spend before the journaled first commit');
      assert.ok(html.includes('<th>dx_rating</th><td>4</td>'), 'the Metadata table shows the journaled rating');
      assert.ok(html.includes('went smoothly'));
    });
  });

  suite('AC4: one writer module and one reader module', () => {
    const SOURCES = ['src', 'kit', 'scripts'];
    function files(dir: string, out: string[] = []): string[] {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!['node_modules', 'test', 'vendor', 'fixtures'].includes(e.name)) { files(p, out); }
        } else if (/\.(js|ts)$/.test(e.name) && !/\.test\.(js|ts)$/.test(e.name) && !e.name.endsWith('.d.ts')) {
          out.push(p);
        }
      }
      return out;
    }

    test('only the kit writer builds a path into the journal directory (merely naming it, e.g. to skip it in a size walk, is fine)', () => {
      const builds = /path\.(join|resolve)\([^)]*['"`]bw-events['"`]/;
      const spelled = SOURCES.flatMap((s) => files(path.join(ROOT, s))).filter((f) => builds.test(fs.readFileSync(f, 'utf8')));
      assert.deepStrictEqual(spelled.map((f) => path.relative(ROOT, f).split(path.sep).join('/')), ['kit/hooks/lib/local-events.js']);
    });

    test('the extension, the kit hooks and the metrics scripts reach the journal through those two modules', () => {
      const need = (file: string, re: RegExp) => assert.ok(re.test(fs.readFileSync(path.join(ROOT, file), 'utf8')), `${file} should match ${re}`);
      need('src/backend/journal.ts', /kit\/hooks\/lib\/local-events/);
      need('src/backend/journal.ts', /kit\/hooks\/lib\/journal-reader/);
      need('kit/hooks/lib/session-events.js', /require\('\.\/local-events'\)/);
      need('kit/scripts/bw-phase.js', /local-events/);
      need('scripts/metrics/local-events.js', /kit\/hooks\/lib\/local-events/);
      need('scripts/metrics/local-events.js', /kit\/hooks\/lib\/journal-reader/);
    });
  });
});
