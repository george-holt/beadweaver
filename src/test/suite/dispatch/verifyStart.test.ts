import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue, IssueChanges } from '../../../backend/types';
import { isDispatchLabel } from '../../../dispatch/conventions';
import { reconcileBead } from '../../../dispatch/reconcile';
import { CLAIM_DIR_NAME, readVerifyClaim, verifyClaimFile, writeVerifyClaim } from '../../../dispatch/verifyClaimFile';
import { STEALTH_EXCLUDES } from '../../../backend/stealth';
import { VerifyWorkspace } from '../../../dispatch/verify';
import { verifyFinishedSession } from '../../../dispatch/verifyWorkspace';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-xncg.2: once a handoff moves a bead to Verifying (bw-xncg.1), a verify either starts or says why it could not --
 * the bead is never left in dispatch-verifying -- and the window running it holds a `verify_claim` so another window's
 * reconciler leaves it alone.
 */
class RecordingBackend extends FakeIssueBackend {
  readonly writes: string[] = [];

  async setMetadata(id: string, key: string, value: string): Promise<void> {
    await super.setMetadata(id, key, value);
    this.writes.push(`meta ${key}`);
  }

  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    await super.relabel(id, add, remove);
    this.writes.push(`relabel +${add} -${remove.join(' -')}`);
  }

  /** bw-kmvu: a whole `update` is one logged write, however the fake applies it. */
  async update(id: string, changes: IssueChanges): Promise<void> {
    const before = this.writes.length;
    await super.update(id, changes);
    this.writes.length = before;
    this.writes.push(`update +${(changes.addLabels ?? []).join(' +')} -${(changes.removeLabels ?? []).join(' -')} {${Object.keys(changes.metadata ?? {}).sort().join(',')}}`);
  }
}

const done = { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', handoff_at: '2026-10-27T00:00:00.000Z' };

function seed(labels: string[], meta: Record<string, unknown> = {}): RecordingBackend {
  const backend = new RecordingBackend();
  const issue: Issue = {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels,
    dependencies: [],
    metadata: { git_worktree_path: '/wt', ...done, ...meta },
  };
  backend.seed(issue);
  return backend;
}

const ws: VerifyWorkspace = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '9 passing' }) };
const dispatchOf = async (b: RecordingBackend) => ((await b.show('bw-x')).labels ?? []).filter(isDispatchLabel);

suite('verify start (bw-xncg.2): could not start', () => {
  test('could not start: a dispatch-verifying bead with no git_worktree_path ends dispatch-waiting (checks-failed) with failure_reason, never left in dispatch-verifying', async () => {
    const b = seed(['dispatch-verifying', 'pool:p'], { git_worktree_path: undefined });
    const r = await verifyFinishedSession('bw-x', b, () => undefined, ['npm test']);
    assert.strictEqual(r?.notStarted, true);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-waiting']);
    const meta = (await b.show('bw-x')).metadata ?? {};
    assert.strictEqual(meta.waiting_reason, 'checks-failed');
    assert.match(String(meta.failure_reason), /^verification could not start: bw-x records no git_worktree_path/);
    // the verify record answers the handoff, so nothing starts it again on its own
    const record = JSON.parse(String(meta.verify)) as { passed: boolean; at: string };
    assert.strictEqual(record.passed, false);
    assert.ok(Date.parse(record.at) > Date.parse(done.handoff_at));
    // the reasons, the record and the label are one write (bw-kmvu)
    assert.deepStrictEqual(b.writes, ['update +dispatch-waiting -dispatch-verifying {failure_reason,verify,waiting_reason}']);
  });

  test('could not start: the verify workspace failing to open lands dispatch-waiting with its error, not left in dispatch-verifying', async () => {
    const b = seed(['dispatch-running']);
    const broken: VerifyWorkspace = { ...ws, prepare: async () => { throw new Error('git worktree add failed: locked'); } };
    const r = await verifyFinishedSession('bw-x', b, () => broken, ['npm test']);
    assert.strictEqual(r?.notStarted, true);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-waiting']);
    const meta = (await b.show('bw-x')).metadata ?? {};
    assert.strictEqual(meta.waiting_reason, 'checks-failed');
    assert.strictEqual(meta.failure_reason, 'verification could not start: git worktree add failed: locked');
  });

  test('could not start applies only to Verifying: a running bead with no worktree still throws and keeps its label', async () => {
    const b = seed(['dispatch-running'], { git_worktree_path: undefined });
    await assert.rejects(verifyFinishedSession('bw-x', b, () => undefined, ['npm test']), /no git_worktree_path/);
    assert.deepStrictEqual(await dispatchOf(b), ['dispatch-running']);
  });
});

suite('verify start (bw-xncg.2, bw-akqa): verify claim file', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-claim-'));
    fs.mkdirSync(path.join(root, '.beads'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('verify claim: a file with this window and the time is written before the verify starts, refreshed while it runs, removed after, and no bd write is made for it', async () => {
    const b = seed(['dispatch-verifying']);
    let clock = Date.parse('2026-10-27T10:00:00.000Z');
    const claims: string[] = [];
    const file = verifyClaimFile(root, 'bw-x');
    const slow: VerifyWorkspace = {
      ...ws,
      run: async () => {
        claims.push(fs.readFileSync(file, 'utf8'));
        clock += 5000;
        await new Promise((r) => setTimeout(r, 60)); // several refreshes at 10ms
        claims.push(fs.readFileSync(file, 'utf8'));
        return { exitCode: 0, output: '9 passing' };
      },
    };
    const r = await verifyFinishedSession('bw-x', b, () => slow, ['npm test'], undefined, { root, windowId: 'win-1', refreshMs: 10, now: () => clock });
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
    assert.ok(!b.writes.includes('meta verify_claim'), b.writes.join(', '));
    assert.strictEqual(path.relative(root, file).split(path.sep).join('/'), '.beads/bw-coord/verify-bw-x.json');
    assert.deepStrictEqual(JSON.parse(claims[0]), { window: 'win-1', at: '2026-10-27T10:00:00.000Z' });
    assert.deepStrictEqual(JSON.parse(claims[1]), { window: 'win-1', at: '2026-10-27T10:00:05.000Z' }, 'refreshed while running');
    assert.ok(!fs.existsSync(file), 'removed when the verify ends');
    // the refresh stops with the verify
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(!fs.existsSync(file), 'no refresh after the verify');
  });

  test('verify claim: none is written without one, and a claim that cannot be written does not stop the verify', async () => {
    const plain = seed(['dispatch-verifying']);
    await verifyFinishedSession('bw-x', plain, () => ws, ['npm test']);
    assert.ok(!fs.existsSync(path.join(root, '.beads', 'bw-coord')));
    // bw-coord is a file, so the claim directory cannot be created
    fs.writeFileSync(path.join(root, '.beads', 'bw-coord'), 'not a directory');
    const blocked = seed(['dispatch-verifying']);
    const r = await verifyFinishedSession('bw-x', blocked, () => ws, ['npm test'], undefined, { root, windowId: 'w', refreshMs: 1000 });
    assert.strictEqual(r?.label, 'dispatch-needs-merge');
  });

  test('verify claim: a claim another window took over is left in place when this verify ends', async () => {
    const b = seed(['dispatch-verifying']);
    const file = verifyClaimFile(root, 'bw-x');
    const takenOver: VerifyWorkspace = { ...ws, run: async () => (writeVerifyClaim(root, 'bw-x', 'win-2', Date.now()), { exitCode: 0, output: '9 passing' }) };
    await verifyFinishedSession('bw-x', b, () => takenOver, ['npm test'], undefined, { root, windowId: 'win-1', refreshMs: 100_000 });
    assert.strictEqual(readVerifyClaim(root, 'bw-x')?.window, 'win-2');
    assert.ok(fs.existsSync(file));
  });

  test('a stale claim file (older than verifyStartSeconds) does not hold a verify back; a fresh one from another window does', () => {
    const START = 60_000;
    const now = Date.parse('2026-10-27T10:00:00.000Z');
    const reconcile = (atMs: number) => {
      writeVerifyClaim(root, 'bw-x', 'other', atMs);
      const issue: Issue = { id: 'bw-x', title: 'x', status: 'in_progress', priority: 1, issueType: 'task', labels: ['dispatch-verifying'], dependencies: [], metadata: { git_worktree_path: '/wt', ...done } };
      return reconcileBead(issue, { live: false, verifyInFlight: false, now, graceMs: 120_000, windowId: 'me', verifyStartMs: START, verifyClaim: readVerifyClaim(root, 'bw-x') });
    };
    assert.strictEqual(reconcile(now - START + 1).mode, 'skip', 'fresh claim');
    assert.strictEqual(reconcile(now - START).mode, 'auto', 'stale claim file');
    assert.strictEqual(reconcile(now - 10 * START).mode, 'auto', 'long-stale claim file');
  });

  test('a missing, empty or malformed claim file reads as no claim', () => {
    assert.strictEqual(readVerifyClaim(root, 'bw-x'), undefined, 'missing');
    const file = verifyClaimFile(root, 'bw-x');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const text of ['', 'not json', 'null', '{"window":"","at":"2026-10-27T10:00:00.000Z"}', '{"window":42,"at":"2026-10-27T10:00:00.000Z"}', '{"window":"w","at":"nope"}', '{"window":"w"}']) {
      fs.writeFileSync(file, text);
      assert.strictEqual(readVerifyClaim(root, 'bw-x'), undefined, JSON.stringify(text));
    }
  });

  test('the claim file follows a worktree\'s redirect to the main beads dir', () => {
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-claim-wt-'));
    try {
      fs.mkdirSync(path.join(wt, '.beads'));
      fs.writeFileSync(path.join(wt, '.beads', 'redirect'), path.join(root, '.beads'));
      writeVerifyClaim(wt, 'bw-x', 'w', 1);
      assert.ok(fs.existsSync(path.join(root, '.beads', 'bw-coord', 'verify-bw-x.json')));
    } finally {
      fs.rmSync(wt, { recursive: true, force: true });
    }
  });

  test('the claim directory is git-ignored, so it is never committed or synced', () => {
    // The bead store is no longer tracked (59ec5035e), so there is no repo file to read: the claim file sits inside the
    // beads dir, and `.beads/` is a line Beadweaver puts in every repo's .git/info/exclude (STEALTH_EXCLUDES).
    const root = path.join(path.sep, 'repo');
    assert.ok(verifyClaimFile(root, 'bw-x').startsWith(path.join(root, '.beads') + path.sep), 'the claim file must live under .beads/');
    assert.ok(STEALTH_EXCLUDES.some((e) => e.line === '.beads/'), 'the exclude lines must hide .beads/');
  });
});
