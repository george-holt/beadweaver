import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { BackendError } from '../../../backend/types';

const rawIssue = {
  id: 'bw-1',
  title: 'First',
  description: 'desc',
  acceptance_criteria: 'ac',
  status: 'open',
  priority: 1,
  issue_type: 'task',
  assignee: 'Ann',
  parent: 'bw-0',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-02T00:00:00Z',
  dependencies: [{ issue_id: 'bw-1', depends_on_id: 'bw-0', type: 'blocks' }],
  metadata: { claude_session_id: 'sess-1' },
  labels: ['team-x'],
};

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-adapter-'));
  fs.mkdirSync(path.join(dir, '.beads'));
  return dir;
}

function fakeRunner(stdout: string, calls: string[][] = []): BdRunner {
  return async (args) => {
    calls.push(args);
    return { stdout };
  };
}

suite('BdBackend', () => {
  test('list parses bd list --json into issues', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([rawIssue]), calls));
    const issues = await backend.list();
    assert.deepStrictEqual(calls[0], ['list', '--json']);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].id, 'bw-1');
    assert.strictEqual(issues[0].issueType, 'task');
    assert.strictEqual(issues[0].acceptanceCriteria, 'ac');
    assert.strictEqual(issues[0].parent, 'bw-0');
    assert.deepStrictEqual(issues[0].dependencies, [{ dependsOnId: 'bw-0', type: 'blocks' }]);
    assert.deepStrictEqual(issues[0].metadata, { claude_session_id: 'sess-1' });
    assert.deepStrictEqual(issues[0].labels, ['team-x']);
  });

  test('show returns the single issue from the array bd emits', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([rawIssue]), calls));
    const issue = await backend.show('bw-1');
    assert.deepStrictEqual(calls[0], ['show', 'bw-1', '--json']);
    assert.strictEqual(issue.id, 'bw-1');
  });

  test('show rejects when bd returns no issue', async () => {
    const backend = new BdBackend(workspace(), fakeRunner('[]'));
    await assert.rejects(backend.show('bw-9'), (e: BackendError) => e.kind === 'command-failed');
  });

  test('ready runs bd ready excluding containers', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([rawIssue]), calls));
    const issues = await backend.ready();
    assert.deepStrictEqual(calls[0], ['ready', '--json', '--exclude-type=epic,decision']);
    assert.strictEqual(issues[0].id, 'bw-1');
  });

  test('rejects with no-workspace when the root has no .beads, without running bd', async () => {
    const calls: string[][] = [];
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bare-'));
    const backend = new BdBackend(bare, fakeRunner('[]', calls));
    await assert.rejects(backend.list(), (e: BackendError) => e.kind === 'no-workspace');
    assert.strictEqual(calls.length, 0);
  });

  test('rejects with bd-missing when the runner reports ENOENT', async () => {
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('spawn bd ENOENT'), { code: 'ENOENT' });
    };
    const backend = new BdBackend(workspace(), runner);
    await assert.rejects(backend.list(), (e: BackendError) => e.kind === 'bd-missing');
  });

  test('rejects with command-failed carrying stderr when bd exits non-zero', async () => {
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('exit 1'), { code: 1, stderr: 'boom' });
    };
    const backend = new BdBackend(workspace(), runner);
    await assert.rejects(
      backend.list(),
      (e: BackendError) => e.kind === 'command-failed' && e.message.includes('boom'),
    );
  });

  test('rejects with bad-output when stdout is not a JSON array', async () => {
    const backend = new BdBackend(workspace(), fakeRunner('not json'));
    await assert.rejects(backend.list(), (e: BackendError) => e.kind === 'bad-output');
  });

  test('show rejects ids that are not plain bead ids, without running bd', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner('[]', calls));
    await assert.rejects(backend.show('bw-1 & calc'), (e: BackendError) => e.kind === 'command-failed');
    assert.strictEqual(calls.length, 0);
  });

  test('rejects with bd-missing when the Windows shell reports command not found (9009)', async () => {
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('exit 9009'), { code: 9009 });
    };
    await assert.rejects(new BdBackend(workspace(), runner).list(), (e: BackendError) => e.kind === 'bd-missing');
  });
});
