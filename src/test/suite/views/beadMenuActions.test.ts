import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { approveIfDraft, diffIfAwaitingMerge, gitBranchDiff, graphFocusFor, hubItemsFor, runEditBeadHub, sessionFor, spotlightFor, staleReason } from '../../../views/beadMenuActions';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

const bead = (id: string, labels: string[], metadata?: Record<string, unknown>): Issue => ({
  id, title: `Title ${id}`, status: 'open', priority: 1, issueType: 'task', dependencies: [], labels, metadata,
});

/** `FakeIssueBackend` (bw-auda.2) seeded with `issues`, plus the `removed` log `removeLabel` tests assert against
 * (bw-auda.6). Replaces the old hand-rolled `show`/`removeLabel` stub cast `as unknown as IssueBackend`. */
function backend(issues: Issue[]) {
  const removed: string[] = [];
  class Backend extends FakeIssueBackend {
    async removeLabel(id: string, label: string) {
      removed.push(`${id}:${label}`);
      await super.removeLabel(id, label);
    }
  }
  const b = new Backend();
  for (const i of issues) {
    b.seed(i);
  }
  return { b, removed };
}

suite('staleReason: a menu is only as fresh as the page it was drawn on', () => {
  test('no state on the argument (palette, tree) never refuses', () => {
    assert.strictEqual(staleReason('bw-a', undefined, 'ready'), undefined);
    assert.strictEqual(staleReason('bw-a', '', 'ready'), undefined);
  });

  test('the state the page drew is still the state: nothing to say', () => {
    assert.strictEqual(staleReason('bw-a', 'ready', 'ready'), undefined);
  });

  test('a changed state is named on both sides', () => {
    assert.strictEqual(staleReason('bw-a', 'ready', 'in-session'), 'bw-a is now in-session, not ready as the menu was drawn; nothing was done');
  });

  test('a bead that has left the model (closed, deleted) is stale too', () => {
    assert.strictEqual(staleReason('bw-a', 'draft', undefined), 'bw-a is now not tracked, not draft as the menu was drawn; nothing was done');
  });
});

suite('approveIfDraft: Approve from a menu re-reads the bead first', () => {
  test('a draft loses the label, and the read-back confirms it', async () => {
    const { b, removed } = backend([bead('bw-a', ['draft', 'keep'])]);
    assert.deepStrictEqual(await approveIfDraft(b, 'bw-a'), { ok: true });
    assert.deepStrictEqual(removed, ['bw-a:draft']);
  });

  test('a bead that is no longer a draft is refused and nothing is written', async () => {
    const { b, removed } = backend([bead('bw-a', ['keep'])]);
    assert.deepStrictEqual(await approveIfDraft(b, 'bw-a'), { ok: false, message: 'bw-a is not a draft' });
    assert.deepStrictEqual(removed, []);
  });

  test('a bead that cannot be read is an error, not an approval', async () => {
    const { b } = backend([]);
    await assert.rejects(approveIfDraft(b, 'bw-x'), /no such issue bw-x/);
  });
});

suite('diffIfAwaitingMerge: Open Diff from a menu re-reads the bead first', () => {
  const merge = (branch?: unknown) => bead('bw-m', ['dispatch-needs-merge'], branch === undefined ? {} : { git_branch: branch });

  test('a bead ready to merge gives the diff of the branch it records now', async () => {
    const { b } = backend([merge('bead/bw-m')]);
    const asked: string[] = [];
    const r = await diffIfAwaitingMerge(b, 'bw-m', async (br) => (asked.push(br), 'DIFF'));
    assert.deepStrictEqual(r, { ok: true, branch: 'bead/bw-m', diff: 'DIFF' });
    assert.deepStrictEqual(asked, ['bead/bw-m']);
  });

  test('a bead that is not ready to merge is refused and no diff is read', async () => {
    const { b } = backend([bead('bw-m', ['dispatch-running'], { git_branch: 'bead/bw-m' })]);
    const r = await diffIfAwaitingMerge(b, 'bw-m', async () => assert.fail('must not read a diff'));
    assert.deepStrictEqual(r, { ok: false, message: 'bw-m is not ready to merge' });
  });

  test('ready to merge with no recorded branch is refused', async () => {
    const { b } = backend([merge()]);
    assert.deepStrictEqual(await diffIfAwaitingMerge(b, 'bw-m', async () => 'x'), { ok: false, message: 'bw-m records no branch to diff' });
  });

  test('a diff that cannot be read is reported with the branch', async () => {
    const { b } = backend([merge('bead/bw-m')]);
    assert.deepStrictEqual(await diffIfAwaitingMerge(b, 'bw-m', async () => undefined), { ok: false, message: 'Could not read the diff of bead/bw-m against main' });
  });
});

suite('gitBranchDiff', () => {
  test('refuses branch names that could be read as options or contain odd characters', async () => {
    const read = gitBranchDiff('.');
    assert.strictEqual(await read('--output=x'), undefined);
    assert.strictEqual(await read('a b'), undefined);
    assert.strictEqual(await read(''), undefined);
  });
});

suite('the context menu\'s Spotlight epic, Spotlight state and Copy session ID read the current model (bw-vczt.7)', () => {
  const model = {
    epics: [{ id: 'bw-ep' }],
    items: [
      { id: 'bw-a', epicId: 'bw-ep', group: 'ready' as const, session: 's-1' },
      { id: 'bw-b', group: 'you' as const },
    ],
  };

  test('Spotlight epic: the bead\'s epic; an epic itself (a lane head); refused for a bead with no epic or one not on the board', () => {
    assert.deepStrictEqual(spotlightFor(model, 'bw-a', 'epic'), { ok: true, request: { epic: 'bw-ep' } });
    assert.deepStrictEqual(spotlightFor(model, 'bw-ep', 'epic'), { ok: true, request: { epic: 'bw-ep' } });
    assert.deepStrictEqual(spotlightFor(model, 'bw-b', 'epic'), { ok: false, message: 'bw-b has no epic to spotlight' });
    assert.deepStrictEqual(spotlightFor(model, 'bw-x', 'epic'), { ok: false, message: 'bw-x is not on the dispatch board' });
    assert.deepStrictEqual(spotlightFor(undefined, 'bw-a', 'epic'), { ok: false, message: 'Beadweaver is still reading the beads; try again in a moment.' });
  });

  test('Spotlight state: the bead\'s legend group; refused for an epic or a bead not on the board', () => {
    assert.deepStrictEqual(spotlightFor(model, 'bw-a', 'state'), { ok: true, request: { group: 'ready' } });
    assert.deepStrictEqual(spotlightFor(model, 'bw-b', 'state'), { ok: true, request: { group: 'you' } });
    assert.deepStrictEqual(spotlightFor(model, 'bw-ep', 'state'), { ok: false, message: 'bw-ep is not on the dispatch board' });
  });

  test('Copy session ID: the session the bead records now, refused when it records none', () => {
    assert.deepStrictEqual(sessionFor(model, 'bw-a'), { ok: true, session: 's-1' });
    assert.deepStrictEqual(sessionFor(model, 'bw-b'), { ok: false, message: 'bw-b records no session' });
    assert.deepStrictEqual(sessionFor(model, 'bw-x'), { ok: false, message: 'bw-x records no session' });
  });
});

suite('Show Bead… keeps the bead on the graph: the epic focus it needs (bw-twjg)', () => {
  const model = {
    epics: [{ id: 'bw-ep' }, { id: 'bw-eq' }],
    items: [
      { id: 'bw-a', epicId: 'bw-ep', group: 'ready' as const },
      { id: 'bw-c', epicId: 'bw-eq', group: 'ready' as const },
      { id: 'bw-b', group: 'you' as const },
      // An epic the model does not list (closed): the bead is drawn in the No epic lane.
      { id: 'bw-d', epicId: 'bw-gone', group: 'ready' as const },
    ],
  };

  test('no focus (every epic drawn) stays unfocused', () => {
    assert.strictEqual(graphFocusFor(model, undefined, 'bw-a'), undefined);
  });

  test("focused on the bead's own epic: the focus is kept", () => {
    assert.strictEqual(graphFocusFor(model, 'bw-ep', 'bw-a'), 'bw-ep');
  });

  test("focused on another epic: moves to the bead's epic", () => {
    assert.strictEqual(graphFocusFor(model, 'bw-eq', 'bw-a'), 'bw-ep');
  });

  test('a bead with no epic, or whose epic is not open, is in the No epic lane: the focus is cleared', () => {
    assert.strictEqual(graphFocusFor(model, 'bw-ep', 'bw-b'), undefined);
    assert.strictEqual(graphFocusFor(model, 'bw-ep', 'bw-d'), undefined);
  });

  test('an epic itself focuses that epic', () => {
    assert.strictEqual(graphFocusFor(model, 'bw-eq', 'bw-ep'), 'bw-ep');
  });

  test('a bead not on the board, or no model yet, leaves the focus as it is', () => {
    assert.strictEqual(graphFocusFor(model, 'bw-ep', 'bw-x'), 'bw-ep');
    assert.strictEqual(graphFocusFor(undefined, 'bw-ep', 'bw-a'), 'bw-ep');
  });
});

suite('Edit Bead… hub (bw-yzwf.9): every field action, Reopen instead of Close on a closed bead', () => {
  const COMMANDS = [
    'beadweaver.renameIssue',
    'beadweaver.setIssueType',
    'beadweaver.setIssuePriority',
    'beadweaver.setIssueStatus',
    'beadweaver.setIssueAssignee',
    'beadweaver.editLabels',
    'beadweaver.editIssueDescription',
    'beadweaver.editAcceptanceCriteria',
    'beadweaver.editIssueDesign',
    'beadweaver.editIssueNotes',
    'beadweaver.setIssueParent',
    'beadweaver.addIssueDependency',
    'beadweaver.removeIssueDependency',
    'beadweaver.addIssueComment',
    'beadweaver.deleteIssue',
  ];

  test('an open bead lists rename, type, priority, status, assignee, labels, the four text fields, parent, dependencies, add comment, Close and delete', () => {
    const commands = hubItemsFor(bead('bw-1', [])).map((i) => i.command);
    for (const c of [...COMMANDS, 'beadweaver.closeIssue']) {
      assert.ok(commands.includes(c), c);
    }
    assert.ok(!commands.includes('beadweaver.reopenIssue'), 'an open bead offers Close, not Reopen');
  });

  test('a closed bead offers Reopen Issue… instead of Close Issue…', () => {
    const commands = hubItemsFor({ ...bead('bw-1', []), status: 'closed' }).map((i) => i.command);
    for (const c of COMMANDS) {
      assert.ok(commands.includes(c), c);
    }
    assert.ok(commands.includes('beadweaver.reopenIssue'));
    assert.ok(!commands.includes('beadweaver.closeIssue'));
  });

  test('runEditBeadHub shows hubItemsFor(issue) and runs the chosen command with the bead id', async () => {
    const issue = bead('bw-1', []);
    const runCalls: [string, string][] = [];
    await runEditBeadHub(
      issue,
      async (items) => {
        assert.deepStrictEqual(items, hubItemsFor(issue));
        return items.find((i) => i.command === 'beadweaver.setIssueAssignee');
      },
      async (command, id) => void runCalls.push([command, id]),
    );
    assert.deepStrictEqual(runCalls, [['beadweaver.setIssueAssignee', 'bw-1']]);
  });

  test('runEditBeadHub does nothing when the pick is cancelled', async () => {
    const runCalls: unknown[] = [];
    await runEditBeadHub(
      bead('bw-1', []),
      async () => undefined,
      async (...args) => void runCalls.push(args),
    );
    assert.deepStrictEqual(runCalls, []);
  });
});
