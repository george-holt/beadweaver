import * as assert from 'assert';
import { CreateIssueInput, Issue, TextField } from '../../../backend/types';
import { createFollowUpBead, editEpicCriterion, OutcomesBackend, reparentChildren } from '../../../closeout/outcomes';

/** An in-memory store: every write lands in `issues` and a later `show` reads it back. */
function fakeBackend(seed: Issue[]): OutcomesBackend & { issues: Map<string, Issue>; writes: string[] } {
  const issues = new Map(seed.map((i) => [i.id, { ...i }]));
  const writes: string[] = [];
  return {
    issues,
    writes,
    async show(id) {
      const i = issues.get(id);
      if (!i) {
        throw new Error(`no such bead ${id}`);
      }
      return { ...i };
    },
    async updateText(id: string, field: TextField, value: string) {
      writes.push(`updateText ${id} ${field}`);
      (issues.get(id) as unknown as Record<string, unknown>)[field] = value;
    },
    async setParent(id, parent) {
      writes.push(`setParent ${id}`);
      issues.get(id)!.parent = parent;
    },
    async create(input: CreateIssueInput) {
      writes.push('create');
      const issue: Issue = { id: `fx-${issues.size}`, title: input.title, description: input.description, status: 'open', priority: input.priority, issueType: input.issueType, parent: input.parent, dependencies: [] };
      issues.set(issue.id, issue);
      return { ...issue };
    },
  };
}

const bead = (id: string, extra: Partial<Issue> = {}): Issue => ({ id, title: id, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...extra });

const epic = () => bead('bw-e', { issueType: 'epic', description: 'Customer value: Faster merges.\n\nBody.', acceptanceCriteria: '1. first\n2. second\n3. third' });

suite('closeout outcomes (bw-msxj.10)', () => {
  test('AC edit rewords one criterion, writes, and reads the epic back', async () => {
    const b = fakeBackend([epic()]);
    const r = await editEpicCriterion(b, { epicId: 'bw-e', n: 2, text: 'second, reworded', confirm: true });
    assert.strictEqual(b.issues.get('bw-e')!.acceptanceCriteria, '1. first\n2. second, reworded\n3. third');
    assert.strictEqual(r.after, '1. first\n2. second, reworded\n3. third');
  });

  test('AC edit refuses without confirm and writes nothing', async () => {
    const b = fakeBackend([epic()]);
    await assert.rejects(editEpicCriterion(b, { epicId: 'bw-e', n: 2, text: 'x', confirm: false }), /confirm/i);
    assert.deepStrictEqual(b.writes, []);
  });

  test('AC edit refuses a criterion number the epic does not have', async () => {
    const b = fakeBackend([epic()]);
    await assert.rejects(editEpicCriterion(b, { epicId: 'bw-e', n: 9, text: 'x', confirm: true }), /no criterion 9/);
    assert.deepStrictEqual(b.writes, []);
  });

  test('re-parent moves each child, then reads each back under the new epic', async () => {
    const b = fakeBackend([epic(), bead('bw-e2', { issueType: 'epic' }), bead('c1', { parent: 'bw-e' }), bead('c2', { parent: 'bw-e' })]);
    const r = await reparentChildren(b, { childIds: ['c1', 'c2'], toEpicId: 'bw-e2', confirm: true });
    assert.strictEqual(b.issues.get('c1')!.parent, 'bw-e2');
    assert.strictEqual(b.issues.get('c2')!.parent, 'bw-e2');
    assert.deepStrictEqual(r.moved, ['c1', 'c2']);
  });

  test('re-parent refuses without confirm and writes nothing', async () => {
    const b = fakeBackend([epic(), bead('c1', { parent: 'bw-e' })]);
    await assert.rejects(reparentChildren(b, { childIds: ['c1'], toEpicId: 'bw-e2', confirm: false }), /confirm/i);
    assert.deepStrictEqual(b.writes, []);
  });

  test('follow-up bead is created under the epic with its Customer value and a pointer to the report', async () => {
    const b = fakeBackend([epic()]);
    const r = await createFollowUpBead(b, { epicId: 'bw-e', reportPath: 'docs/closeouts/bw-e/2026-10-31T061648Z.md', reason: 'AC 2 needs a second pass', criteria: [{ n: 2, text: 'second' }], confirm: true });
    const made = b.issues.get(r.id)!;
    assert.strictEqual(made.parent, 'bw-e');
    assert.ok(made.description?.includes('Customer value: Faster merges.'));
    assert.ok(made.description?.includes('docs/closeouts/bw-e/2026-10-31T061648Z.md'));
    assert.ok(made.description?.includes('2. second'));
  });

  test('follow-up refuses without confirm and creates nothing', async () => {
    const b = fakeBackend([epic()]);
    await assert.rejects(createFollowUpBead(b, { epicId: 'bw-e', reportPath: 'p.md', reason: 'r', criteria: [], confirm: false }), /confirm/i);
    assert.deepStrictEqual(b.writes, []);
  });
});
