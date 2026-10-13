import * as assert from 'assert';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { approveDraft } from '../../../views/draftsApprove';
import { buildDrafts } from '../../../views/draftsModel';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

const bead = (id: string, over: Partial<Issue> = {}): Issue => ({
  id, title: `Title ${id}`, status: 'open', priority: 1, issueType: 'task', dependencies: [], ...over,
});

suite('buildDrafts', () => {
  test('lists open beads labelled draft, and nothing else', () => {
    const drafts = buildDrafts([
      bead('bw-a', { labels: ['draft'] }),
      bead('bw-b', { labels: ['other'] }),
      bead('bw-c'),
      bead('bw-d', { labels: ['draft'], status: 'closed' }),
    ]);
    assert.deepStrictEqual(drafts.map((d) => d.id), ['bw-a']);
  });

  test('carries title, type and parent for display', () => {
    const [d] = buildDrafts([bead('bw-a.1', { labels: ['draft'], issueType: 'feature', parent: 'bw-a' })]);
    assert.deepStrictEqual({ title: d.title, type: d.type, parent: d.parent }, { title: 'Title bw-a.1', type: 'feature', parent: 'bw-a' });
  });
});

/** `FakeIssueBackend` (bw-auda.2) seeded with `issue`; `removeWorks: false` makes `removeLabel` an accepted no-op,
 * for the write-confirmation failure path below (bw-auda.6). */
function fake(issue: Issue, removeWorks = true): IssueBackend {
  class Fake extends FakeIssueBackend {
    async removeLabel(id: string, label: string) {
      if (removeWorks) {
        await super.removeLabel(id, label);
      }
    }
  }
  const b = new Fake();
  b.seed(issue);
  return b;
}

suite('approveDraft', () => {
  test('removes the draft label and reads the bead back without it', async () => {
    const b = fake(bead('bw-a', { labels: ['draft', 'keep'] }));
    await approveDraft(b, 'bw-a');
    assert.deepStrictEqual((await b.show('bw-a')).labels, ['keep']);
  });

  test('rejects when the label is still on the bead when read back', async () => {
    const b = fake(bead('bw-a', { labels: ['draft'] }), false);
    await assert.rejects(approveDraft(b, 'bw-a'), (e: BackendError) => e.kind === 'bad-output');
  });
});
