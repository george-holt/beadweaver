import * as assert from 'assert';
import { CreateIssueInput, Issue } from '../../../backend/types';
import { createFollowUp, FollowUpBackend } from '../../../dispatch/followUp';

function fakeBackend(): FollowUpBackend & { created: CreateIssueInput[] } {
  const created: CreateIssueInput[] = [];
  return {
    created,
    async create(input: CreateIssueInput): Promise<Issue> {
      created.push(input);
      return { id: 'fx-0001', title: input.title, status: 'open', priority: input.priority, issueType: input.issueType, dependencies: [], parent: input.parent };
    },
  };
}

suite('createFollowUp (bw-jmqz.5): the follow-up bead Accept and defer… creates', () => {
  test('under the same epic, with the customer value and "Deferred from <id> at Merge: <reason>", plus the deferred criteria', async () => {
    const backend = fakeBackend();
    const r = await createFollowUp(backend, {
      beadId: 'bw-m',
      epicId: 'bw-epic',
      priority: 2,
      customerValue: 'Faster merges.',
      reason: 'needs a second pass',
      criteria: [{ n: 2, text: '[review] looks right' }],
    });
    assert.strictEqual(r.id, 'fx-0001');
    const input = backend.created[0];
    assert.strictEqual(input.parent, 'bw-epic');
    assert.strictEqual(input.issueType, 'task');
    assert.strictEqual(input.priority, 2);
    assert.ok(input.description?.includes('Customer value: Faster merges.'));
    assert.ok(input.description?.includes('Deferred from bw-m at Merge: needs a second pass'));
    assert.ok(input.description?.includes('2. [review] looks right'));
  });

  test('without a customer value, the description has no "Customer value:" paragraph', async () => {
    const backend = fakeBackend();
    await createFollowUp(backend, { beadId: 'bw-m', epicId: undefined, priority: 1, customerValue: undefined, reason: 'x', criteria: [] });
    assert.ok(!backend.created[0].description?.includes('Customer value:'));
    assert.strictEqual(backend.created[0].parent, undefined);
  });
});
