import * as assert from 'assert';
import { Issue } from '../../backend/types';
import { DispatchActions } from '../../dispatch/actions';
import { DispatchPrefs, deriveDispatch } from '../../dispatch/model/dispatch';
import { activeBeadsNeedsYouRows, PRESENTATION } from '../../views/needsYouModel';
import { FakeIssueBackend } from '../fakes/fakeBackend';
import { bead, NOW } from '../suite/dispatch/model/fixture';

/**
 * bw-uvke.20 (split from bw-jjmt AC6): a bead the merge queue landed with `[after-merge]` criteria carries
 * `dispatch-review` and stays open. Needs You lists it as Review (a word and an icon, with the step text of each
 * `[after-merge]` criterion); Done records `review_done {by, at}` and closes it; Didn't work… takes a note and files a linked
 * bug bead; neither returns it to the dispatch queue. "Review" is this state, not the `[review]` criterion tag.
 */

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const CRITERIA = ['An integration test shows the behavior', '[after-merge] reinstall the extension from the VSIX', '[after-merge] reload the window and open Needs You'].join('\n');

const reviewBead = (): Issue =>
  bead('bw-rv', {
    status: 'in_progress',
    labels: ['dispatch-review'],
    priority: 1,
    title: 'Show the badge',
    acceptanceCriteria: CRITERIA,
    metadata: { merged_commit: 'abc1234', git_branch: 'bead/bw-rv', git_worktree_path: 'z:/wt/bw-rv' },
  });

class Backend extends FakeIssueBackend {
  /** Every appendNotes call: the fake's own `close` overwrites `notes`, so the note is asserted on the call. */
  readonly noted: Array<[string, string]> = [];
  issues(): Issue[] {
    return this.snapshot();
  }
  async appendNotes(id: string, text: string): Promise<void> {
    this.noted.push([id, text]);
    await super.appendNotes(id, text);
  }
}

function setup(): { backend: Backend; actions: DispatchActions; modelOf: () => ReturnType<typeof deriveDispatch> } {
  const backend = new Backend();
  backend.seed(reviewBead());
  // Another open, eligible bead, so "returned to the queue" would be visible as the queue changing.
  backend.seed(bead('bw-other'));
  const modelOf = () => deriveDispatch({ issues: backend.issues(), liveSessions: new Set(), now: NOW }, PREFS);
  const actions = new DispatchActions({
    launcher: {} as never,
    backend,
    ui: { chooseSetAside: async () => undefined },
    model: modelOf,
    verify: async () => undefined,
    reviewer: () => 'dana',
    refresh: () => undefined,
    epicBaseline: () => new Map(),
  });
  return { backend, actions, modelOf };
}

const DISPATCH_QUEUE_LABELS = ['dispatch-queued', 'dispatch-running', 'dispatch-retrying', 'dispatch-verifying', 'dispatch-needs-merge', 'dispatch-merging'];

suite('Review state: Needs You row and its Done / Didn’t work… verbs (bw-uvke.20)', () => {
  test('AC1: a dispatch-review bead appears in Needs You as Review, with an icon, the word Review and the [after-merge] step text', () => {
    const { modelOf } = setup();
    const model = modelOf();
    assert.strictEqual(model.items.find((i) => i.id === 'bw-rv')?.state, 'review');
    assert.deepStrictEqual(model.needsYou.filter((n) => n.id === 'bw-rv'), [{ id: 'bw-rv', kind: 'review' }]);
    const row = activeBeadsNeedsYouRows(model).find((r) => r.id === 'bw-rv');
    assert.ok(row, 'the Review bead is a Needs You row');
    assert.strictEqual(row.icon, 'eye');
    assert.strictEqual(PRESENTATION.review.label, 'Review');
    assert.ok(/^Review · P1/.test(row.description as string), `the word Review leads the row: ${row.description}`);
    assert.ok((row.description as string).includes('reinstall the extension from the VSIX'));
    assert.ok((row.description as string).includes('reload the window and open Needs You'));
    assert.ok(!(row.description as string).includes('[after-merge]'), 'the tag is stripped from the step text');
    assert.ok((row.tooltip as string).includes('1. reinstall the extension from the VSIX'));
    assert.ok((row.tooltip as string).includes('2. reload the window and open Needs You'));
    assert.ok(!(row.description as string).includes('An integration test shows'), 'only the after-merge criteria are listed');
    assert.strictEqual(row.contextValue, 'needsyou.review');
  });

  test('AC2: Done records review_done {by, at} and closes the bead', async () => {
    const { backend, actions } = setup();
    const r = await actions.reviewDone('bw-rv');
    assert.ok(r.done);
    const after = await backend.show('bw-rv');
    assert.strictEqual(after.status, 'closed');
    const stored = after.metadata?.review_done;
    const meta = (typeof stored === 'string' ? JSON.parse(stored) : stored) as { by: string; at: string };
    assert.strictEqual(meta.by, 'dana');
    assert.ok(!Number.isNaN(Date.parse(meta.at)), `at is a timestamp: ${meta.at}`);
    assert.ok(!(after.labels ?? []).includes('dispatch-review'), 'the Review label is cleared');
    const again = await actions.reviewDone('bw-rv');
    assert.strictEqual(again.done, false, 'a closed bead is not in Review');
  });

  test('AC3: Didn’t work… takes a note and creates a linked bug bead; the original closes (docs/design/conventions.md)', async () => {
    const { backend, actions } = setup();
    const empty = await actions.reviewDidntWork('bw-rv', '  ');
    assert.strictEqual(empty.filed, false, 'a note is required');
    assert.strictEqual((await backend.show('bw-rv')).status, 'in_progress', 'nothing was written for an empty note');
    const r = await actions.reviewDidntWork('bw-rv', 'the badge never shows after reload');
    assert.ok(r.filed);
    const bug = await backend.show(r.bugId);
    assert.strictEqual(bug.issueType, 'bug');
    assert.ok((bug.description ?? '').includes('the badge never shows after reload'), 'the note is on the bug');
    assert.ok((bug.description ?? '').includes('reinstall the extension from the VSIX'), 'the steps are on the bug');
    assert.ok(bug.dependencies.some((d) => d.dependsOnId === 'bw-rv' && d.type === 'discovered-from'), 'the bug is linked to the original');
    const original = await backend.show('bw-rv');
    assert.ok(backend.noted.some(([id, text]) => id === 'bw-rv' && text.includes('the badge never shows after reload') && text.includes(r.bugId)), 'the note, and the bug it filed, are on the original too');
    assert.strictEqual(original.status, 'closed', 'the original closes: its commit is on main, so the open work is the bug');
    const stored = original.metadata?.review_failed;
    const meta = (typeof stored === 'string' ? JSON.parse(stored) : stored) as { by: string; note: string; bug: string };
    assert.deepStrictEqual([meta.by, meta.note, meta.bug], ['dana', 'the badge never shows after reload', r.bugId]);
    const conventions = require('fs').readFileSync(require('path').join(__dirname, '..', '..', '..', 'docs', 'design', 'conventions.md'), 'utf8') as string;
    assert.ok(/Didn.t work.{0,200}closes? the original|original[^.]{0,80}clos/i.test(conventions), 'conventions.md records that the original closes');
  });

  test('AC4: neither verb returns the bead to the dispatch queue', async () => {
    for (const verb of ['done', 'didnt-work'] as const) {
      const { backend, actions, modelOf } = setup();
      const before = modelOf();
      assert.ok(!before.queue.includes('bw-rv') && !before.batch.includes('bw-rv'), 'while in Review it is not in the queue');
      if (verb === 'done') {
        await actions.reviewDone('bw-rv');
      } else {
        await actions.reviewDidntWork('bw-rv', 'broken');
      }
      const after = await backend.show('bw-rv');
      assert.ok(!(after.labels ?? []).some((l) => DISPATCH_QUEUE_LABELS.includes(l)), `${verb}: no queue label was added: ${after.labels}`);
      const model = modelOf();
      assert.ok(!model.queue.includes('bw-rv') && !model.batch.includes('bw-rv'), `${verb}: not in the queue or the batch`);
      assert.ok(!model.items.some((i) => i.id === 'bw-rv' && (i.state === 'ready' || i.state === 'queued')), `${verb}: not eligible or queued`);
      assert.strictEqual(after.status, 'closed');
    }
  });
});
