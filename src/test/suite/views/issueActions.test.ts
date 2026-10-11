import * as assert from 'assert';
import { BackendError, CreateIssueInput, Issue } from '../../../backend/types';
import { collectCreateIssueInput, CreateIssuePrompts, IssueActions, IssueActionsBackend, IssueActionsUi } from '../../../views/issueActions';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

class FakeBackend implements IssueActionsBackend {
  calls: string[] = [];
  /** When set, the next matching write rejects with this instead of succeeding. */
  fail?: { op: string; error: BackendError };
  async create(input: CreateIssueInput): Promise<Issue> {
    this.calls.push(`create ${input.title}`);
    if (this.fail?.op === 'create') {
      throw this.fail.error;
    }
    return issue('bw-9', { title: input.title, issueType: input.issueType, priority: input.priority, description: input.description });
  }
  async setStatus(id: string, status: string): Promise<void> {
    this.calls.push(`setStatus ${id} ${status}`);
    if (this.fail?.op === 'setStatus') {
      throw this.fail.error;
    }
  }
  async setPriority(id: string, priority: number): Promise<void> {
    this.calls.push(`setPriority ${id} ${priority}`);
    if (this.fail?.op === 'setPriority') {
      throw this.fail.error;
    }
  }
  async close(id: string, reason: string): Promise<void> {
    this.calls.push(`close ${id} ${reason}`);
    if (this.fail?.op === 'close') {
      throw this.fail.error;
    }
  }
  async undefer(id: string): Promise<void> {
    this.calls.push(`undefer ${id}`);
    if (this.fail?.op === 'undefer') {
      throw this.fail.error;
    }
  }
}

function make() {
  const backend = new FakeBackend();
  const asked: string[] = [];
  const confirmAnswer = { value: true };
  const ui: IssueActionsUi = {
    confirm: async (m) => {
      asked.push(m);
      return confirmAnswer.value;
    },
  };
  let refreshes = 0;
  const actions = new IssueActions({ backend, ui, refresh: () => void refreshes++ });
  return { backend, asked, confirmAnswer, actions, refreshes: () => refreshes };
}

suite('IssueActions', () => {
  test('create writes through the backend and refreshes on success', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.create({ title: 'New one', issueType: 'task', priority: 2 });
    assert.ok(r.ok);
    assert.strictEqual(r.ok && r.issue.id, 'bw-9');
    assert.deepStrictEqual(backend.calls, ['create New one']);
    assert.strictEqual(refreshes(), 1);
  });

  test('create maps a BackendError to a readable message and does not refresh', async () => {
    const { backend, actions, refreshes } = make();
    backend.fail = { op: 'create', error: new BackendError('bd-missing', 'x') };
    const r = await actions.create({ title: 'New one', issueType: 'task', priority: 2 });
    assert.strictEqual(r.ok, false);
    assert.ok(!r.ok && r.message.includes('bd CLI was not found'), 'uses messageFor');
    assert.strictEqual(refreshes(), 0);
  });

  test('setStatus writes and refreshes on an untracked issue (no live session)', async () => {
    const { backend, actions, refreshes, asked } = make();
    const r = await actions.setStatus(issue('bw-1'), 'blocked');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setStatus bw-1 blocked']);
    assert.strictEqual(refreshes(), 1);
    assert.deepStrictEqual(asked, [], 'no live session: no confirmation asked');
  });

  test('a bead claimed by a live Claude session is confirmed before the write; declining cancels and does not write', async () => {
    const { backend, actions, refreshes, asked, confirmAnswer } = make();
    const claimed = issue('bw-1', { metadata: { claude_session_id: 'sess-1' } });

    confirmAnswer.value = false;
    const declined = await actions.setPriority(claimed, 1);
    assert.deepStrictEqual(declined, { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(backend.calls, [], 'declined: nothing written');
    assert.strictEqual(refreshes(), 0);
    assert.strictEqual(asked.length, 1);
    assert.ok(asked[0].includes('sess-1'));

    confirmAnswer.value = true;
    const accepted = await actions.setPriority(claimed, 1);
    assert.deepStrictEqual(accepted, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setPriority bw-1 1']);
    assert.strictEqual(refreshes(), 1);
  });

  test('a closed issue carries no live session even with the metadata tag still set', async () => {
    const { backend, actions, asked } = make();
    const closed = issue('bw-1', { status: 'closed', metadata: { claude_session_id: 'sess-1' } });
    await actions.close(closed, 'done');
    assert.deepStrictEqual(asked, []);
    assert.deepStrictEqual(backend.calls, ['close bw-1 done']);
  });

  test('each write op maps every BackendError kind through messageFor and does not refresh', async () => {
    const kinds: BackendError['kind'][] = ['bd-missing', 'no-workspace', 'command-failed', 'bad-output', 'access-denied', 'tls', 'unreachable', 'database-not-found', 'identity-mismatch'];
    for (const kind of kinds) {
      const { backend, actions, refreshes } = make();
      backend.fail = { op: 'close', error: new BackendError(kind, `boom ${kind}`) };
      const r = await actions.close(issue('bw-1'), 'why');
      assert.strictEqual(r.ok, false, kind);
      assert.ok(!r.ok && r.reason === 'error' && r.message.length > 0, `${kind}: readable message`);
      assert.strictEqual(refreshes(), 0, kind);
    }
  });

  test('setStatus surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'setStatus', error: new BackendError('command-failed', 'invalid status') };
    const r = await actions.setStatus(issue('bw-1'), 'bogus');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('invalid status'));
  });

  test('undefer writes through the backend and refreshes for a deferred issue', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.undefer(issue('bw-1', { status: 'deferred' }));
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['undefer bw-1']);
    assert.strictEqual(refreshes(), 1);
  });

  test('undefer refuses an issue that is not deferred, without writing', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.undefer(issue('bw-1', { status: 'open' }));
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('not deferred'));
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('undefer surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'undefer', error: new BackendError('command-failed', 'boom') };
    const r = await actions.undefer(issue('bw-1', { status: 'deferred' }));
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });
});

suite('collectCreateIssueInput', () => {
  function prompts(over: Partial<CreateIssuePrompts> = {}): CreateIssuePrompts {
    return {
      title: async () => 'A title',
      issueType: async () => 'task',
      priority: async () => 2,
      description: async () => '',
      ...over,
    };
  }

  test('collects every answer into a CreateIssueInput, trimming title and dropping a blank description', async () => {
    const r = await collectCreateIssueInput(prompts({ title: async () => '  A title  ', description: async () => '  ' }));
    assert.deepStrictEqual(r, { title: 'A title', issueType: 'task', priority: 2, description: undefined });
  });

  test('keeps a non-blank description', async () => {
    const r = await collectCreateIssueInput(prompts({ description: async () => 'Some detail' }));
    assert.deepStrictEqual(r?.description, 'Some detail');
  });

  test('a cancelled title (undefined) creates nothing', async () => {
    const r = await collectCreateIssueInput(prompts({ title: async () => undefined }));
    assert.strictEqual(r, undefined);
  });

  test('a blank title creates nothing, without prompting further', async () => {
    let typeAsked = false;
    const r = await collectCreateIssueInput(prompts({ title: async () => '   ', issueType: async () => ((typeAsked = true), 'task') }));
    assert.strictEqual(r, undefined);
    assert.strictEqual(typeAsked, false, 'the flow stops at the blank title');
  });

  test('cancelling issueType, priority or description creates nothing', async () => {
    assert.strictEqual(await collectCreateIssueInput(prompts({ issueType: async () => undefined })), undefined);
    assert.strictEqual(await collectCreateIssueInput(prompts({ priority: async () => undefined })), undefined);
    assert.strictEqual(await collectCreateIssueInput(prompts({ description: async () => undefined })), undefined);
  });
});
