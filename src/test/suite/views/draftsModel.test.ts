import * as assert from 'assert';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { approveDraft } from '../../../views/draftsApprove';
import { buildDrafts } from '../../../views/draftsModel';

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

function fake(issue: Issue, removeWorks = true): IssueBackend {
  return {
    removeLabel: async (_id: string, label: string) => {
      if (removeWorks) issue.labels = (issue.labels ?? []).filter((l) => l !== label);
    },
    show: async () => issue,
  } as unknown as IssueBackend;
}

suite('approveDraft', () => {
  test('removes the draft label and reads the bead back without it', async () => {
    const issue = bead('bw-a', { labels: ['draft', 'keep'] });
    await approveDraft(fake(issue), 'bw-a');
    assert.deepStrictEqual(issue.labels, ['keep']);
  });

  test('rejects when the label is still on the bead when read back', async () => {
    const issue = bead('bw-a', { labels: ['draft'] });
    await assert.rejects(approveDraft(fake(issue, false), 'bw-a'), (e: BackendError) => e.kind === 'bad-output');
  });
});
