import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { ActionsBackend, ActionsUi, DispatchActions, UnmarkedCriterion } from '../../../dispatch/actions';
import {
  LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_WAITING, META_MERGE_UNWATCHED, META_REVIEW_APPROVAL, unapprovedReviewCriteria,
} from '../../../dispatch/conventions';
import { RecordingWatch, UnwatchedSetting } from '../../../dispatch/recordingWatch';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** bw-rabb: Merge approves only what is marked Looks right; the record is read back from the store. */

const ID = 'bw-um';
const CRITERIA = '1. The header shows the title\n2. [review] Is the text legible? Yes if it reads. No if not.\n3. [review] Is the colour right? Yes if so. No if not.';

const issue = (over: Partial<Issue> = {}): Issue => ({
  id: ID, title: 'A bead', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [],
  labels: [LABEL_NEEDS_MERGE], acceptanceCriteria: CRITERIA, metadata: { git_branch: `bead/${ID}` }, ...over,
});

suite('merge unmarked (bw-rabb)', () => {
  let root: string;
  let backend: FakeIssueBackend;
  let setting: UnwatchedSetting;
  let asked: Array<{ criteria: readonly UnmarkedCriterion[]; unwatched?: string }>;
  let answer: boolean;
  let actions: DispatchActions;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-unmarked-'));
    const folder = path.join(root, '.beads', 'bw-media', ID, 'recording');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'after.mp4'), 'x');
    fs.writeFileSync(path.join(folder, 'chapters.json'), JSON.stringify({ width: 640, height: 360, chapters: [{ criterion: 1, start: 0, end: 4, before: false }] }));
    setting = 'off';
    asked = [];
    answer = true;
    backend = new FakeIssueBackend();
    backend.seed(issue());
    const values = new Map<string, unknown>();
    const watch = new RecordingWatch({
      setting: () => setting,
      memento: { get: <T>(key: string) => values.get(key) as T | undefined, update: async (key, value) => void values.set(key, value) },
      tip: async () => 'aaa',
      repoRoot: () => root,
    });
    const ui = {
      confirmMergeUnmarked: async (_id: string, criteria: readonly UnmarkedCriterion[], unwatched?: string) => (asked.push({ criteria, ...(unwatched ? { unwatched } : {}) }), answer),
      confirmMergeUnwatched: async () => assert.fail('the unmarked question carries the unwatched count'),
    } as unknown as ActionsUi;
    actions = new DispatchActions({
      launcher: { showSession: async () => ({ shown: true, resumed: false }) } as never,
      backend: backend as unknown as ActionsBackend,
      ui,
      model: () => undefined,
      verify: async () => undefined,
      refresh: () => undefined,
      epicBaseline: () => new Map(),
      reviewer: () => 'sam',
      recordingWatch: watch,
    });
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  const current = async (): Promise<Issue> => backend.show(ID);
  const labels = async (): Promise<string[]> => (await current()).labels ?? [];
  const record = async (): Promise<any> => {
    const raw = (await current()).metadata?.[META_REVIEW_APPROVAL];
    return raw === undefined ? undefined : JSON.parse(String(raw));
  };

  test('every [review] criterion marked Looks right merges with no question', async () => {
    assert.deepStrictEqual(await actions.merge(ID, { approved: [2, 3] }), { queued: true });
    assert.deepStrictEqual(asked, []);
    const got = await record();
    assert.deepStrictEqual(got.criteria, [2, 3]);
    assert.strictEqual(got.anyway, undefined);
    assert.strictEqual(got.by, 'sam');
  });

  test('an unmarked [review] criterion is named, and Cancel writes nothing', async () => {
    answer = false;
    const got = await actions.merge(ID, { approved: [2] });
    assert.strictEqual(!got.queued && got.reason, 'cancelled');
    assert.deepStrictEqual(asked, [{ criteria: [{ n: 3, text: 'Is the colour right?', notRight: false }] }]);
    assert.strictEqual(await record(), undefined);
    assert.deepStrictEqual(await labels(), [LABEL_NEEDS_MERGE]);
  });

  test('Merge anyway approves only what is marked Looks right and records the rest', async () => {
    assert.deepStrictEqual(await actions.merge(ID, { approved: [2] }), { queued: true });
    const got = await record();
    assert.deepStrictEqual(got.criteria, [2]);
    assert.deepStrictEqual(got.anyway, [3]);
    assert.deepStrictEqual(unapprovedReviewCriteria([2, 3], (await current()).metadata?.[META_REVIEW_APPROVAL]), [], 'the queue lands it');
    assert.deepStrictEqual(await labels(), [LABEL_MERGING]);
  });

  test("the sidebar's Merge, with nothing marked, names every [review] criterion", async () => {
    await actions.merge(ID);
    assert.deepStrictEqual(asked[0].criteria.map((c) => c.n), [2, 3]);
    assert.deepStrictEqual((await record()).criteria, []);
  });

  test('a criterion marked Not right is named even when it is not a [review] one', async () => {
    await actions.merge(ID, { approved: [2, 3], notRight: [1] });
    assert.deepStrictEqual(asked[0].criteria, [{ n: 1, text: 'The header shows the title', notRight: true }]);
    assert.deepStrictEqual((await record()).anyway, [1]);
  });

  test('with the recording unwatched too, one question says both and both are recorded', async () => {
    setting = 'ask';
    await actions.merge(ID, { approved: [2] });
    assert.strictEqual(asked.length, 1);
    assert.strictEqual(asked[0].unwatched, '1 of 1 recorded criterion not watched to the end');
    assert.deepStrictEqual(JSON.parse(String((await current()).metadata?.[META_MERGE_UNWATCHED])).criteria, [1]);
  });

  test('a bead queued again after a failed landing keeps its record and is not asked again', async () => {
    const stored = JSON.stringify({ criteria: [2], anyway: [3], by: 'kim', at: '2026-10-01T00:00:00.000Z' });
    backend.seed(issue({ labels: [LABEL_WAITING], metadata: { git_branch: `bead/${ID}`, waiting_reason: 'landing-failed', verify: JSON.stringify({ passed: true, label: LABEL_NEEDS_MERGE, checks: [] }), [META_REVIEW_APPROVAL]: stored } }));
    assert.deepStrictEqual(await actions.merge(ID), { queued: true });
    assert.deepStrictEqual(asked, []);
    assert.strictEqual((await current()).metadata?.[META_REVIEW_APPROVAL], stored);
  });

  test('Accept and defer defers the criteria marked Not right, recorded ones included', async () => {
    const got = await actions.acceptAndDefer(ID, [1, 3], 'second pass', { approved: [2] });
    assert.ok(got.queued, JSON.stringify(got));
    assert.deepStrictEqual(asked, [], 'nothing is left unmarked');
    const saved = await record();
    assert.deepStrictEqual(saved.criteria, [2]);
    assert.deepStrictEqual(saved.deferred, { '1': got.followUpId, '3': got.followUpId });
    assert.match((await backend.show(got.followUpId)).description ?? '', /header shows the title[\s\S]*colour right/);
    assert.deepStrictEqual(unapprovedReviewCriteria([2, 3], (await current()).metadata?.[META_REVIEW_APPROVAL]), []);
  });

  test('Accept and defer with another [review] criterion unmarked asks first, and Cancel creates no follow-up', async () => {
    answer = false;
    const got = await actions.acceptAndDefer(ID, [3], 'later');
    assert.strictEqual(!got.queued && got.reason, 'cancelled');
    assert.deepStrictEqual(asked[0].criteria.map((c) => c.n), [2]);
    assert.strictEqual((await backend.list()).length, 1);
  });

  test('Accept and defer refuses a criterion that is neither [review] nor recorded', async () => {
    backend.seed(issue({ acceptanceCriteria: '1. a\n2. [review] b\n3. c' }));
    const got = await actions.acceptAndDefer(ID, [3], 'later');
    assert.strictEqual(!got.queued && got.reason, 'no-criteria');
  });
});
