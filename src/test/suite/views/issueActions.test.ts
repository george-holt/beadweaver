import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { BackendError, CreateIssueInput, Issue } from '../../../backend/types';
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
