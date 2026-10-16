import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { BackendError, CreateIssueInput, Dependent, Issue, TextField } from '../../../backend/types';
import { collectCreateIssueInput, CreateIssuePrompts, IssueActions, IssueActionsBackend, IssueActionsUi, isLifecycleLabel, isValidNewLabel } from '../../../views/issueActions';
import { DISPATCH_LABELS, LABEL_DRAFT } from '../../../dispatch/conventions';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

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
  async setIssueType(id: string, issueType: string): Promise<void> {
    this.calls.push(`setIssueType ${id} ${issueType}`);
    if (this.fail?.op === 'setIssueType') {
      throw this.fail.error;
    }
  }
  async setAssignee(id: string, assignee: string | undefined): Promise<void> {
    this.calls.push(`setAssignee ${id} ${assignee ?? 'none'}`);
    if (this.fail?.op === 'setAssignee') {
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
  async reopen(id: string): Promise<void> {
    this.calls.push(`reopen ${id}`);
    if (this.fail?.op === 'reopen') {
      throw this.fail.error;
    }
  }
  async addComment(id: string, text: string): Promise<void> {
    this.calls.push(`addComment ${id} ${text}`);
    if (this.fail?.op === 'addComment') {
      throw this.fail.error;
    }
  }
  async addLabel(id: string, label: string): Promise<void> {
    this.calls.push(`addLabel ${id} ${label}`);
    if (this.fail?.op === `addLabel:${label}`) {
      throw this.fail.error;
    }
  }
  async removeLabel(id: string, label: string): Promise<void> {
    this.calls.push(`removeLabel ${id} ${label}`);
    if (this.fail?.op === `removeLabel:${label}`) {
      throw this.fail.error;
    }
  }
  async setParent(id: string, parent: string | undefined): Promise<void> {
    this.calls.push(`setParent ${id} ${parent ?? 'none'}`);
    if (this.fail?.op === 'setParent') {
      throw this.fail.error;
    }
  }
  async addDependency(id: string, dependsOnId: string, type: string): Promise<void> {
    this.calls.push(`addDependency ${id} ${dependsOnId} ${type}`);
    if (this.fail?.op === 'addDependency') {
      throw this.fail.error;
    }
  }
  async removeDependency(id: string, dependsOnId: string): Promise<void> {
    this.calls.push(`removeDependency ${id} ${dependsOnId}`);
    if (this.fail?.op === 'removeDependency') {
      throw this.fail.error;
    }
  }
  dependentsResult: Dependent[] = [];
  async dependents(id: string): Promise<Dependent[]> {
    this.calls.push(`dependents ${id}`);
    if (this.fail?.op === 'dependents') {
      throw this.fail.error;
    }
    return this.dependentsResult;
  }
  async delete(id: string): Promise<void> {
    this.calls.push(`delete ${id}`);
    if (this.fail?.op === 'delete') {
      throw this.fail.error;
    }
  }
  async updateText(id: string, field: TextField, value: string): Promise<void> {
    this.calls.push(`updateText ${id} ${field} ${value}`);
    if (this.fail?.op === 'updateText') {
      throw this.fail.error;
    }
  }
}

function make() {
  const backend = new FakeBackend();
  const asked: string[] = [];
  const askedLabels: (string | undefined)[] = [];
  const confirmAnswer = { value: true };
  const ui: IssueActionsUi = {
    confirm: async (m, label) => {
      asked.push(m);
      askedLabels.push(label);
      return confirmAnswer.value;
    },
  };
  let refreshes = 0;
  const actions = new IssueActions({ backend, ui, refresh: () => void refreshes++ });
  return { backend, asked, askedLabels, confirmAnswer, actions, refreshes: () => refreshes };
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

  test('reopen writes through the backend and refreshes for a closed issue', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.reopen(issue('bw-1', { status: 'closed' }));
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['reopen bw-1']);
    assert.strictEqual(refreshes(), 1);
  });

  test('reopen refuses an issue that is not closed, without writing', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.reopen(issue('bw-1', { status: 'open' }));
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('not closed'));
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('addComment writes through the backend and refreshes', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.addComment(issue('bw-1'), 'a note');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['addComment bw-1 a note']);
    assert.strictEqual(refreshes(), 1);
  });

  test('addComment refuses a blank comment, without writing', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.addComment(issue('bw-1'), '   ');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('required'));
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('undefer surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'undefer', error: new BackendError('command-failed', 'boom') };
    const r = await actions.undefer(issue('bw-1', { status: 'deferred' }));
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });

  test('setParent writes through the backend and refreshes', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setParent(issue('bw-1'), 'bw-0');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setParent bw-1 bw-0']);
    assert.strictEqual(refreshes(), 1);
  });

  test('setParent clears the parent when given undefined', async () => {
    const { backend, actions } = make();
    await actions.setParent(issue('bw-1'), undefined);
    assert.deepStrictEqual(backend.calls, ['setParent bw-1 none']);
  });

  test('setParent refuses to make a bead its own parent, without calling the backend', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setParent(issue('bw-1'), 'bw-1');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('own parent'));
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('setParent surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'setParent', error: new BackendError('command-failed', 'boom') };
    const r = await actions.setParent(issue('bw-1'), 'bw-0');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });

  test('addDependency writes through the backend and refreshes', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.addDependency(issue('bw-1'), 'bw-0', 'blocks');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['addDependency bw-1 bw-0 blocks']);
    assert.strictEqual(refreshes(), 1);
  });

  test('addDependency refuses a self-dependency, without calling the backend', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.addDependency(issue('bw-1'), 'bw-1', 'blocks');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('depend on itself'));
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('addDependency surfaces the backend error message (e.g. a cycle refusal)', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'addDependency', error: new BackendError('command-failed', 'adding dependency would create a cycle') };
    const r = await actions.addDependency(issue('bw-1'), 'bw-0', 'blocks');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('adding dependency would create a cycle'));
  });

  test('removeDependency writes through the backend and refreshes', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.removeDependency(issue('bw-1'), 'bw-0');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['removeDependency bw-1 bw-0']);
    assert.strictEqual(refreshes(), 1);
  });

  test('removeDependency surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'removeDependency', error: new BackendError('command-failed', 'boom') };
    const r = await actions.removeDependency(issue('bw-1'), 'bw-0');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });

  test('setParent, addDependency and removeDependency are confirmed before writing when the bead is claimed by a live session', async () => {
    const { backend, actions, asked, confirmAnswer } = make();
    const claimed = issue('bw-1', { metadata: { claude_session_id: 'sess-1' } });

    confirmAnswer.value = false;
    assert.deepStrictEqual(await actions.setParent(claimed, 'bw-0'), { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(await actions.addDependency(claimed, 'bw-0', 'blocks'), { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(await actions.removeDependency(claimed, 'bw-0'), { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(backend.calls, [], 'declined every time: nothing written');
    assert.strictEqual(asked.length, 3);
  });
});

suite('IssueActions rename', () => {
  test('writes through updateText and refreshes on success', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.rename(issue('bw-1'), 'New title');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['updateText bw-1 title New title']);
    assert.strictEqual(refreshes(), 1);
  });

  test('refuses a blank or whitespace-only title without calling bd', async () => {
    for (const bad of ['', '   ', '\t\n']) {
      const { backend, actions, refreshes } = make();
      const r = await actions.rename(issue('bw-1'), bad);
      assert.ok(!r.ok && r.reason === 'error' && r.message.includes('Title is required'), JSON.stringify(bad));
      assert.deepStrictEqual(backend.calls, [], JSON.stringify(bad));
      assert.strictEqual(refreshes(), 0, JSON.stringify(bad));
    }
  });

  test('is confirmed before writing when the bead is claimed by a live session; declining cancels and does not write', async () => {
    const { backend, actions, refreshes, asked, confirmAnswer } = make();
    const claimed = issue('bw-1', { metadata: { claude_session_id: 'sess-1' } });

    confirmAnswer.value = false;
    const declined = await actions.rename(claimed, 'New title');
    assert.deepStrictEqual(declined, { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
    assert.ok(asked[0].includes('sess-1'));

    confirmAnswer.value = true;
    const accepted = await actions.rename(claimed, 'New title');
    assert.deepStrictEqual(accepted, { ok: true });
    assert.deepStrictEqual(backend.calls, ['updateText bw-1 title New title']);
    assert.strictEqual(refreshes(), 1);
  });

  test('surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'updateText', error: new BackendError('command-failed', 'boom') };
    const r = await actions.rename(issue('bw-1'), 'New title');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });
});

suite('IssueActions setType', () => {
  test('writes through the backend and refreshes on success', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setType(issue('bw-1'), 'bug');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setIssueType bw-1 bug']);
    assert.strictEqual(refreshes(), 1);
  });

  test('is confirmed before writing when the bead is claimed by a live session; declining cancels and does not write', async () => {
    const { backend, actions, refreshes, asked, confirmAnswer } = make();
    const claimed = issue('bw-1', { metadata: { claude_session_id: 'sess-1' } });

    confirmAnswer.value = false;
    const declined = await actions.setType(claimed, 'bug');
    assert.deepStrictEqual(declined, { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
    assert.ok(asked[0].includes('sess-1'));

    confirmAnswer.value = true;
    const accepted = await actions.setType(claimed, 'bug');
    assert.deepStrictEqual(accepted, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setIssueType bw-1 bug']);
    assert.strictEqual(refreshes(), 1);
  });

  test('surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'setIssueType', error: new BackendError('command-failed', 'boom') };
    const r = await actions.setType(issue('bw-1'), 'bug');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });
});

suite('IssueActions setAssignee', () => {
  test('writes through the backend and refreshes on success', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setAssignee(issue('bw-1'), 'alice');
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setAssignee bw-1 alice']);
    assert.strictEqual(refreshes(), 1);
  });

  test('clearing the assignee (undefined) writes through the backend and refreshes', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setAssignee(issue('bw-1', { assignee: 'alice' }), undefined);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setAssignee bw-1 none']);
    assert.strictEqual(refreshes(), 1);
  });

  test('is confirmed before writing when the bead is claimed by a live session; declining cancels and does not write', async () => {
    const { backend, actions, refreshes, asked, confirmAnswer } = make();
    const claimed = issue('bw-1', { metadata: { claude_session_id: 'sess-1' } });

    confirmAnswer.value = false;
    const declined = await actions.setAssignee(claimed, 'alice');
    assert.deepStrictEqual(declined, { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
    assert.ok(asked[0].includes('sess-1'));

    confirmAnswer.value = true;
    const accepted = await actions.setAssignee(claimed, 'alice');
    assert.deepStrictEqual(accepted, { ok: true });
    assert.deepStrictEqual(backend.calls, ['setAssignee bw-1 alice']);
    assert.strictEqual(refreshes(), 1);
  });

  test('surfaces the backend error message', async () => {
    const { backend, actions } = make();
    backend.fail = { op: 'setAssignee', error: new BackendError('command-failed', 'boom') };
    const r = await actions.setAssignee(issue('bw-1'), 'alice');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
  });
});

suite('IssueActions setLabels', () => {
  test('from [a,b] to [b,c] calls exactly removeLabel(a) and addLabel(c)', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setLabels(issue('bw-1', { labels: ['a', 'b'] }), ['b', 'c']);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, ['removeLabel bw-1 a', 'addLabel bw-1 c']);
    assert.strictEqual(refreshes(), 1);
  });

  test('no change writes nothing and does not refresh', async () => {
    const { backend, actions, refreshes } = make();
    const r = await actions.setLabels(issue('bw-1', { labels: ['a', 'b'] }), ['b', 'a']);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, []);
    assert.strictEqual(refreshes(), 0);
  });

  test('adding or removing any lifecycle label asks a confirm naming it; a no writes nothing', async () => {
    for (const lifecycleLabel of [LABEL_DRAFT, ...DISPATCH_LABELS]) {
      const { backend, actions, refreshes, asked, confirmAnswer } = make();
      confirmAnswer.value = false;
      const r = await actions.setLabels(issue('bw-1', { labels: [] }), [lifecycleLabel]);
      assert.deepStrictEqual(r, { ok: false, reason: 'cancelled' }, lifecycleLabel);
      assert.deepStrictEqual(backend.calls, [], lifecycleLabel);
      assert.strictEqual(refreshes(), 0, lifecycleLabel);
      assert.strictEqual(asked.length, 1, lifecycleLabel);
      assert.ok(asked[0].includes(lifecycleLabel), `${lifecycleLabel}: ${asked[0]}`);
    }
  });

  test('a yes to the lifecycle confirm writes the lifecycle label like any other', async () => {
    const { backend, actions, refreshes, confirmAnswer } = make();
    confirmAnswer.value = true;
    const r = await actions.setLabels(issue('bw-1', { labels: [] }), [LABEL_DRAFT]);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, [`addLabel bw-1 ${LABEL_DRAFT}`]);
    assert.strictEqual(refreshes(), 1);
  });

  test('removing a lifecycle label also asks, naming it', async () => {
    const { backend, actions, asked, confirmAnswer } = make();
    confirmAnswer.value = true;
    const r = await actions.setLabels(issue('bw-1', { labels: [LABEL_DRAFT] }), []);
    assert.deepStrictEqual(r, { ok: true });
    assert.deepStrictEqual(backend.calls, [`removeLabel bw-1 ${LABEL_DRAFT}`]);
    assert.ok(asked[0].includes(LABEL_DRAFT));
  });

  test('a new label containing whitespace or a comma is refused before bd runs', async () => {
    for (const bad of ['two words', 'a,b', ' leading', 'trailing\t']) {
      const { backend, actions, refreshes } = make();
      const r = await actions.setLabels(issue('bw-1', { labels: [] }), [bad]);
      assert.ok(!r.ok && r.reason === 'error' && r.message.includes(bad), bad);
      assert.deepStrictEqual(backend.calls, [], bad);
      assert.strictEqual(refreshes(), 0, bad);
    }
  });

  test('a later write failing partway names which labels were applied and which were not, and refreshes', async () => {
    const { backend, actions, refreshes } = make();
    backend.fail = { op: 'addLabel:c', error: new BackendError('command-failed', 'boom') };
    const r = await actions.setLabels(issue('bw-1', { labels: ['a'] }), ['b', 'c']);
    assert.deepStrictEqual(backend.calls, ['removeLabel bw-1 a', 'addLabel bw-1 b', 'addLabel bw-1 c']);
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('-a') && r.message.includes('+b'), 'names what was applied');
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('+c') && r.message.includes('boom'), 'names what was not applied, and why');
    assert.strictEqual(refreshes(), 1, 'refreshes even though the overall write failed');
  });
});

suite('isLifecycleLabel and isValidNewLabel', () => {
  test('every DISPATCH_LABELS entry and draft are lifecycle labels; a plain label is not', () => {
    for (const l of [LABEL_DRAFT, ...DISPATCH_LABELS]) {
      assert.ok(isLifecycleLabel(l), l);
    }
    assert.ok(!isLifecycleLabel('bug'));
    assert.ok(!isLifecycleLabel('needs-merge'), 'the bare word, not the dispatch- form, is not a lifecycle label');
  });

  test('whitespace or a comma makes a new label invalid', () => {
    assert.ok(isValidNewLabel('bug'));
    assert.ok(isValidNewLabel('p0-fix'));
    assert.ok(!isValidNewLabel('two words'));
    assert.ok(!isValidNewLabel('a,b'));
    assert.ok(!isValidNewLabel('tab\there'));
  });
});

suite('issue menus', () => {
  test('package.json declares beadweaver.editLabels', () => {
    const commands: { command: string; title: string }[] = manifest.contributes.commands;
    assert.ok(commands.some((c) => c.command === 'beadweaver.editLabels' && c.title.includes('Edit Labels')));
  });

  test('Edit Labels… is on every issue row of the Issues tree', () => {
    const entries: { command: string; when: string }[] = manifest.contributes.menus['view/item/context'] ?? [];
    const onIssues = entries.filter((e) => e.command === 'beadweaver.editLabels');
    assert.ok(onIssues.length > 0, 'no view/item/context entry for beadweaver.editLabels');
    for (const e of onIssues) {
      assert.ok(e.when.includes('beadweaver.issues'), e.when);
      assert.ok(/viewItem\s*=~\s*\/\^issue\\\.\//.test(e.when) || e.when.includes('issue.open') || e.when.includes('issue.deferred'), `not scoped to the Issues tree's issue rows: ${e.when}`);
    }
  });

  test('beadweaver.editLabels is not excluded from the command palette', () => {
    const paletteEntries: { command: string; when?: string }[] = manifest.contributes.menus.commandPalette ?? [];
    const excluded = paletteEntries.find((e) => e.command === 'beadweaver.editLabels' && e.when === 'false');
    assert.strictEqual(excluded, undefined, 'beadweaver.editLabels must be reachable from the palette');
  });

  test('Rename Bead…, Set Bead Type… and Set Assignee… are declared, on every issue row of the Issues tree, and reachable from the palette', () => {
    const commands: { command: string; title: string }[] = manifest.contributes.commands;
    const itemEntries: { command: string; when: string }[] = manifest.contributes.menus['view/item/context'] ?? [];
    const paletteEntries: { command: string; when?: string }[] = manifest.contributes.menus.commandPalette ?? [];
    for (const [command, titleFragment] of [
      ['beadweaver.renameIssue', 'Rename Bead'],
      ['beadweaver.setIssueType', 'Set Bead Type'],
      ['beadweaver.setIssueAssignee', 'Set Assignee'],
    ]) {
      assert.ok(commands.some((c) => c.command === command && c.title.includes(titleFragment)), `${command} not declared with "${titleFragment}" in its title`);
      const onIssues = itemEntries.filter((e) => e.command === command);
      assert.ok(onIssues.length > 0, `no view/item/context entry for ${command}`);
      for (const e of onIssues) {
        assert.ok(e.when.includes('beadweaver.issues'), e.when);
        assert.ok(/viewItem\s*=~\s*\/\^issue\\\.\//.test(e.when), `not scoped to the Issues tree's issue rows: ${e.when}`);
      }
      const excluded = paletteEntries.find((e) => e.command === command && e.when === 'false');
      assert.strictEqual(excluded, undefined, `${command} must be reachable from the palette`);
    }
  });
});

suite('IssueActions delete', () => {
  test('confirms with a message naming the dependents and children, saying it cannot be undone, and only an explicit Delete writes', async () => {
    const { backend, actions, refreshes, asked, askedLabels, confirmAnswer } = make();
    backend.dependentsResult = [
      { id: 'bw-child', type: 'parent-child' },
      { id: 'bw-dep', type: 'blocks' },
    ];

    confirmAnswer.value = false;
    const declined = await actions.delete(issue('bw-1'));
    assert.deepStrictEqual(declined, { ok: false, reason: 'cancelled' });
    assert.deepStrictEqual(backend.calls, ['dependents bw-1'], 'dependents fetched but nothing deleted');
    assert.strictEqual(refreshes(), 0);
    assert.strictEqual(asked.length, 1);
    assert.ok(asked[0].includes('bw-child'), 'names the child');
    assert.ok(asked[0].includes('bw-dep'), 'names the dependent');
    assert.ok(asked[0].includes('cannot be undone'));
    assert.strictEqual(askedLabels[0], 'Delete', 'the confirm button is labelled Delete, not a generic Continue');

    confirmAnswer.value = true;
    const accepted = await actions.delete(issue('bw-1'));
    assert.deepStrictEqual(accepted, { ok: true });
    assert.deepStrictEqual(backend.calls, ['dependents bw-1', 'dependents bw-1', 'delete bw-1']);
    assert.strictEqual(refreshes(), 1);
  });

  test('a bead with no dependents or children is still confirmed, with a message naming neither', async () => {
    const { backend, actions, asked } = make();
    backend.dependentsResult = [];
    await actions.delete(issue('bw-1'));
    assert.strictEqual(asked.length, 1);
    assert.ok(!asked[0].includes('Children:') && !asked[0].includes('Dependents:'));
    assert.deepStrictEqual(backend.calls, ['dependents bw-1', 'delete bw-1']);
  });

  test('a bead claimed by a live Claude session refuses with no confirm and writes nothing', async () => {
    const { backend, actions, refreshes, asked } = make();
    const claimed = issue('bw-1', { metadata: { claude_session_id: 'sess-1' } });
    const r = await actions.delete(claimed);
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('sess-1'));
    assert.deepStrictEqual(asked, [], 'no confirm dialog at all');
    assert.deepStrictEqual(backend.calls, [], 'nothing written, not even a dependents read');
    assert.strictEqual(refreshes(), 0);
  });

  test('a bead with a recorded worktree refuses, naming the path, with no confirm', async () => {
    const { backend, actions, asked } = make();
    const withWorktree = issue('bw-1', { metadata: { git_worktree_path: 'C:/wt/bw-1' } });
    const r = await actions.delete(withWorktree);
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('C:/wt/bw-1'));
    assert.deepStrictEqual(asked, []);
    assert.deepStrictEqual(backend.calls, []);
  });

  test('a closed issue carries no live session even with the metadata tag still set (consistent with the other writes)', async () => {
    const { backend, actions, asked } = make();
    const closed = issue('bw-1', { status: 'closed', metadata: { claude_session_id: 'sess-1' } });
    await actions.delete(closed);
    assert.strictEqual(asked.length, 1, 'confirmed normally, not refused');
    assert.deepStrictEqual(backend.calls, ['dependents bw-1', 'delete bw-1']);
  });

  test('a dependents read failure surfaces the backend error message and asks no confirm', async () => {
    const { backend, actions, asked } = make();
    backend.fail = { op: 'dependents', error: new BackendError('command-failed', 'boom') };
    const r = await actions.delete(issue('bw-1'));
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('boom'));
    assert.deepStrictEqual(asked, []);
  });

  test('a delete failure surfaces the backend error message and does not refresh', async () => {
    const { backend, actions, refreshes } = make();
    backend.fail = { op: 'delete', error: new BackendError('command-failed', 'issue bw-1 has dependents not in deletion set') };
    const r = await actions.delete(issue('bw-1'));
    assert.ok(!r.ok && r.reason === 'error' && r.message.includes('dependents not in deletion set'));
    assert.strictEqual(refreshes(), 0);
  });

  test('never passes --cascade to bd, through a real BdBackend wired via IssueActions', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-issueactions-delete-'));
    fs.mkdirSync(path.join(dir, '.beads'));
    const calls: string[][] = [];
    const runner: BdRunner = async (args) => {
      calls.push(args);
      if (args[0] === 'dep' && args[1] === 'list') {
        return { stdout: '[]' };
      }
      if (args[0] === 'show') {
        throw Object.assign(new Error('not found'), { stderr: 'Issue bw-1 not found', stdout: '{"error":"no issues found matching the provided IDs"}' });
      }
      // both the --dry-run check and the --force delete succeed
      return { stdout: '{"schema_version":1}' };
    };
    const backend = new BdBackend(dir, runner);
    const ui: IssueActionsUi = { confirm: async () => true };
    const actions = new IssueActions({ backend, ui, refresh: () => {} });
    const r = await actions.delete(issue('bw-1'));
    assert.deepStrictEqual(r, { ok: true });
    assert.ok(calls.some((c) => c[0] === 'delete'), 'delete was actually attempted');
    assert.ok(!calls.some((c) => c.includes('--cascade')), 'no call to bd ever includes --cascade');
  });
});

suite('collectCreateIssueInput', () => {
  function prompts(over: Partial<CreateIssuePrompts> = {}): CreateIssuePrompts {
    return {
      title: async () => 'A title',
      issueType: async () => 'task',
      priority: async () => 2,
      description: async () => '',
      parent: async () => ({ parent: undefined }),
      labels: async () => [],
      ...over,
    };
  }

  test('collects every answer into a CreateIssueInput, trimming title and dropping a blank description', async () => {
    const r = await collectCreateIssueInput(prompts({ title: async () => '  A title  ', description: async () => '  ' }));
    assert.deepStrictEqual(r, { title: 'A title', issueType: 'task', priority: 2, description: undefined, parent: undefined, labels: undefined });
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

  test('cancelling issueType, priority or description creates nothing, without prompting for parent or labels', async () => {
    let parentAsked = false;
    const askParent = async () => ((parentAsked = true), { parent: undefined });
    assert.strictEqual(await collectCreateIssueInput(prompts({ issueType: async () => undefined, parent: askParent })), undefined);
    assert.strictEqual(await collectCreateIssueInput(prompts({ priority: async () => undefined, parent: askParent })), undefined);
    assert.strictEqual(await collectCreateIssueInput(prompts({ description: async () => undefined, parent: askParent })), undefined);
    assert.strictEqual(parentAsked, false, 'the flow never reaches the parent step on an earlier cancel');
  });

  test('a cancelled parent step (undefined) creates nothing, without prompting for labels', async () => {
    let labelsAsked = false;
    const r = await collectCreateIssueInput(prompts({ parent: async () => undefined, labels: async () => ((labelsAsked = true), []) }));
    assert.strictEqual(r, undefined);
    assert.strictEqual(labelsAsked, false, 'the flow stops at the cancelled parent step');
  });

  test('explicitly choosing "No parent" (parent: undefined) still continues to the labels step', async () => {
    let labelsAsked = false;
    const r = await collectCreateIssueInput(prompts({ parent: async () => ({ parent: undefined }), labels: async () => ((labelsAsked = true), []) }));
    assert.strictEqual(r?.parent, undefined);
    assert.strictEqual(labelsAsked, true);
  });

  test('a chosen parent is carried onto the result', async () => {
    const r = await collectCreateIssueInput(prompts({ parent: async () => ({ parent: 'bw-epic' }) }));
    assert.strictEqual(r?.parent, 'bw-epic');
  });

  test('a cancelled labels step (undefined) creates nothing', async () => {
    const r = await collectCreateIssueInput(prompts({ labels: async () => undefined }));
    assert.strictEqual(r, undefined);
  });

  test('confirming the labels step with none picked creates the issue with no labels', async () => {
    const r = await collectCreateIssueInput(prompts({ labels: async () => [] }));
    assert.strictEqual(r?.labels, undefined);
  });

  test('chosen labels are carried onto the result', async () => {
    const r = await collectCreateIssueInput(prompts({ labels: async () => ['bug', 'p0'] }));
    assert.deepStrictEqual(r?.labels, ['bug', 'p0']);
  });

  test('a preset parent (New Child Bead…) skips the parent step entirely', async () => {
    let parentAsked = false;
    const r = await collectCreateIssueInput(prompts({ parent: async () => ((parentAsked = true), { parent: undefined }) }), { parent: 'bw-epic' });
    assert.strictEqual(r?.parent, 'bw-epic');
    assert.strictEqual(parentAsked, false, 'the parent step is never called once a parent is preset');
  });
});
