import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  appendStoreJournal,
  CompactionEntry,
  CompactionPorts,
  compactStore,
  describeConfirm,
  describeResult,
  parseBeadCounts,
  parseCount,
  parseTotalCommits,
  readStoreJournal,
  RemoteState,
  sqlArg,
  StoreMeasure,
} from '../../../dispatch/storeCompaction';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const BEFORE: StoreMeasure = { commits: 900, beads: 40, comments: 120, bytes: 50 * 1024 * 1024 };
const AFTER: StoreMeasure = { commits: 3, beads: 40, comments: 120, bytes: 4 * 1024 * 1024 };

/** Ports that record every call, so a test can say what ran and in what order. */
function fakePorts(over: Partial<{ busy: string; remote: RemoteState; confirm: boolean; compactError: string; pushError: string }> = {}) {
  const calls: string[] = [];
  const journal: CompactionEntry[] = [];
  let measures = 0;
  let clock = 1_000;
  const ports: CompactionPorts = {
    busyReason: () => over.busy,
    async measure() {
      calls.push('measure');
      return measures++ === 0 ? BEFORE : AFTER;
    },
    async remoteState() {
      calls.push('remoteState');
      return over.remote ?? 'contained';
    },
    async confirm() {
      calls.push('confirm');
      return over.confirm ?? true;
    },
    async compact(days) {
      calls.push(`compact:${days}`);
      if (over.compactError) {
        throw new Error(over.compactError);
      }
    },
    async forcePush() {
      calls.push('forcePush');
      if (over.pushError) {
        throw new Error(over.pushError);
      }
    },
    journal: (e) => journal.push(e),
    now: () => (clock += 500),
  };
  return { ports, calls, journal };
}

const WRITES = ['compact:', 'forcePush'];
const wrote = (calls: string[]): boolean => calls.some((c) => WRITES.some((w) => c.startsWith(w)));

suite('compactStore (bw-dsca)', () => {
  test('AC2: a declined confirmation runs no write and journals nothing', async () => {
    const { ports, calls, journal } = fakePorts({ confirm: false });
    const r = await compactStore(ports);
    assert.deepStrictEqual(r, { kind: 'declined' });
    assert.strictEqual(wrote(calls), false, calls.join(','));
    assert.deepStrictEqual(journal, []);
  });

  test('AC3: refused with the reason while a session runs or a merge is in progress, before anything is measured or asked', async () => {
    for (const busy of ['a session is running', 'a merge is in progress']) {
      const { ports, calls } = fakePorts({ busy });
      assert.deepStrictEqual(await compactStore(ports), { kind: 'refused', reason: busy });
      assert.deepStrictEqual(calls, []);
    }
  });

  test('AC3: refused when the store goes busy while the confirmation is open', async () => {
    const { ports, calls } = fakePorts();
    let asked = false;
    const base = ports.confirm;
    ports.confirm = async (p) => {
      asked = true;
      return base(p);
    };
    ports.busyReason = () => (asked ? 'a merge is in progress' : undefined);
    const r = await compactStore(ports);
    assert.strictEqual(r.kind, 'refused');
    assert.strictEqual(wrote(calls), false);
  });

  test('AC4: a remote with commits the local store lacks aborts before any write and any question', async () => {
    const { ports, calls } = fakePorts({ remote: 'diverged' });
    const r = await compactStore(ports);
    assert.strictEqual(r.kind, 'diverged');
    assert.strictEqual(wrote(calls), false);
    assert.ok(!calls.includes('confirm'));
  });

  test('AC4: a contained remote compacts, then force pushes last', async () => {
    const { ports, calls } = fakePorts({ remote: 'contained' });
    const r = await compactStore(ports, 0);
    assert.strictEqual(r.kind, 'compacted');
    assert.deepStrictEqual(calls, ['measure', 'remoteState', 'confirm', 'compact:0', 'measure', 'forcePush']);
    assert.strictEqual(r.kind === 'compacted' && r.pushed, true);
  });

  test('AC4: no remote configured compacts and never pushes', async () => {
    const { ports, calls } = fakePorts({ remote: 'none' });
    const r = await compactStore(ports);
    assert.strictEqual(r.kind === 'compacted' && r.pushed, false);
    assert.ok(!calls.includes('forcePush'));
  });

  test('AC5: the outcome (before, after, duration, pushed) is journalled', async () => {
    const { ports, journal } = fakePorts();
    await compactStore(ports, 7);
    assert.strictEqual(journal.length, 1);
    const e = journal[0];
    assert.deepStrictEqual({ ok: e.ok, pushed: e.pushed, kind: e.kind, keepDays: e.keepDays }, { ok: true, pushed: true, kind: 'compact', keepDays: 7 });
    assert.deepStrictEqual(e.before, BEFORE);
    assert.deepStrictEqual(e.after, AFTER);
    assert.ok(e.durationMs > 0);
  });

  test('AC5: a failed compact is journalled as not ok, with the error, and never pushes', async () => {
    const { ports, calls, journal } = fakePorts({ compactError: 'dolt gc failed' });
    const r = await compactStore(ports);
    assert.strictEqual(r.kind, 'failed');
    assert.ok(!calls.includes('forcePush'));
    assert.deepStrictEqual({ ok: journal[0].ok, error: journal[0].error, pushed: journal[0].pushed }, { ok: false, error: 'dolt gc failed', pushed: false });
  });

  test('AC5: a failed force push says the backup is stale and is journalled as not pushed', async () => {
    const { ports, journal } = fakePorts({ pushError: 'rejected' });
    const r = await compactStore(ports);
    assert.strictEqual(r.kind, 'push-failed');
    assert.match(describeResult(r), /backup is stale/);
    assert.deepStrictEqual({ ok: journal[0].ok, pushed: journal[0].pushed }, { ok: false, pushed: false });
    assert.deepStrictEqual(journal[0].after, AFTER);
  });

  test('AC5: the journal file is appended under the beads dir and read back', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-storejournal-'));
    try {
      const entry: CompactionEntry = { v: 1, at: '2026-11-18T00:00:00.000Z', kind: 'compact', ok: true, before: BEFORE, after: AFTER, durationMs: 4200, pushed: true, keepDays: 7 };
      appendStoreJournal(dir, entry);
      appendStoreJournal(dir, { ...entry, pushed: false });
      assert.ok(fs.existsSync(path.join(dir, '.beads', 'bw-store-journal.jsonl')));
      const back = readStoreJournal(dir);
      assert.strictEqual(back.length, 2);
      assert.deepStrictEqual(back[0], entry);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the confirmation text names the force push and the resync other clones need; no remote says nothing is pushed', () => {
    const withRemote = describeConfirm({ before: BEFORE, remote: 'contained', keepDays: 7 });
    assert.match(withRemote, /force push/);
    assert.match(withRemote, /reset --hard/);
    assert.match(withRemote, /900 commits/);
    assert.match(describeConfirm({ before: BEFORE, remote: 'none', keepDays: 7 }), /nothing is pushed/);
  });

  test('parseCount reads a one-row count whatever its shape', () => {
    assert.strictEqual(parseCount('[{"c": 12}]'), 12);
    assert.strictEqual(parseCount('{"rows":[{"count(*)":"7"}]}'), 7);
    assert.throws(() => parseCount('[]'));
  });

  test('the real measurements parse what bd prints', () => {
    assert.strictEqual(parseTotalCommits('DRY RUN\n\n  Total commits:  82\n  Old (>30 days): 0'), 82);
    assert.throws(() => parseTotalCommits('nothing'));
    assert.deepStrictEqual(parseBeadCounts('[{"id":"a","comment_count":2},{"id":"b"},{"id":"c","comment_count":1}]'), { beads: 3, comments: 3 });
  });

  test('a SQL statement is quoted for the Windows shell only, and one a shell could read is refused', () => {
    assert.strictEqual(sqlArg('select 1', 'win32'), '"select 1"');
    assert.strictEqual(sqlArg('select 1', 'linux'), 'select 1');
    assert.throws(() => sqlArg('select "x" & calc', 'win32'));
  });

  test('AC2: no session, hook, kit or script file invokes compaction; only the extension host command does', () => {
    const roots = ['src', 'kit', 'scripts', '.claude', 'plugin', 'pack'];
    const pattern = /storeCompaction|compactStore|\bbd compact\b|\[\s*['"]compact['"]\s*,\s*['"]--days/;
    const allowed = new Set(
      ['src/dispatch/storeCompaction.ts', 'src/extension.ts', 'src/metrics/catalogueLatency.ts', 'src/views/actionCatalogue.ts', 'src/test/suite/dispatch/storeCompaction.test.ts', 'src/test/integration/storeCompaction.test.ts', 'src/test/integration/noForcePush.test.ts'].map((p) => path.join(ROOT, ...p.split('/'))),
    );
    const hits: string[] = [];
    const walk = (dir: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== 'node_modules' && e.name !== 'worktrees' && e.name !== 'out' && e.name !== '.vscode-test') {
            walk(p);
          }
        } else if (/\.(ts|js|mjs|cjs|md|json|sh|toml)$/.test(e.name) && !allowed.has(p) && pattern.test(fs.readFileSync(p, 'utf8'))) {
          hits.push(path.relative(ROOT, p));
        }
      }
    };
    roots.forEach((r) => walk(path.join(ROOT, r)));
    assert.deepStrictEqual(hits.filter((h) => !h.endsWith('.md')), [], 'compaction must be reachable only from the extension host command');
  });
});
