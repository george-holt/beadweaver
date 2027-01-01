import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { ActionsBackend, ActionsUi, DispatchActions } from '../../../dispatch/actions';
import { LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_WAITING, META_MERGE_UNWATCHED } from '../../../dispatch/conventions';
import { Memento, RecordingWatch, UnwatchedSetting, unwatchedSettingOf } from '../../../dispatch/recordingWatch';
import { renderDecisionPanel } from '../../../views/decisionHtml';
import { ReviewRecording } from '../../../views/recordingReviewHtml';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** bw-czcn.7: Merge and the recorded criteria the user has not watched. */

const ID = 'bw-rec';
const CRITERIA = '1. The header shows the title\n2. [review] Is the text legible? Yes if it reads. No if not.\n3. The docs say so';
/** Criterion 1 is shown by both recordings, criterion 2 by the after recording only; 3 is not recorded. */
const CHAPTERS = [
  { criterion: 1, start: 0, end: 4, before: true },
  { criterion: 2, start: 4, end: 8, before: false },
];

const issue = (): Issue => ({
  id: ID, title: 'A bead', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [],
  labels: [LABEL_NEEDS_MERGE], acceptanceCriteria: CRITERIA, metadata: { git_branch: `bead/${ID}` },
});

const memento = (): Memento => {
  const values = new Map<string, unknown>();
  return { get: <T>(key: string) => values.get(key) as T | undefined, update: async (key, value) => void values.set(key, value) };
};

suite('merge waits for the recording (bw-czcn.7)', () => {
  let root: string;
  let setting: UnwatchedSetting;
  let tip: string;
  let backend: FakeIssueBackend;
  let watch: RecordingWatch;
  let asked: Array<[string, number, number]>;
  let answer: boolean;
  let actions: DispatchActions;
  /** The one question a Merge asks when a [review] criterion is unmarked (bw-rabb): the numbers and the unwatched words. */
  let unmarked: Array<[number[], string | undefined]>;

  const current = async (): Promise<Issue> => backend.show(ID);
  const labels = async (): Promise<string[]> => (await current()).labels ?? [];
  const see = async (criterion: number, which: 'before' | 'after', at = tip) => watch.mark(await current(), at, criterion, which);
  const seeAll = async () => {
    await see(1, 'before');
    await see(1, 'after');
    await see(2, 'after');
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-waits-'));
    const folder = path.join(root, '.beads', 'bw-media', ID, 'recording');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'after.mp4'), 'x');
    fs.writeFileSync(path.join(folder, 'before.mp4'), 'x');
    fs.writeFileSync(path.join(folder, 'chapters.json'), JSON.stringify({ width: 640, height: 360, chapters: CHAPTERS }));
    setting = 'ask';
    tip = 'aaa';
    asked = [];
    answer = true;
    backend = new FakeIssueBackend();
    backend.seed(issue());
    watch = new RecordingWatch({ setting: () => setting, memento: memento(), tip: async () => tip, repoRoot: () => root });
    unmarked = [];
    const ui = {
      confirmMergeUnwatched: async (id: string, n: number, of: number) => (asked.push([id, n, of]), answer),
      confirmMergeUnmarked: async (_id: string, criteria: Array<{ n: number }>, unwatched?: string) => (unmarked.push([criteria.map((c) => c.n), unwatched]), answer),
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

  const page = async (): Promise<string> => {
    const state = await watch.state(await current());
    const recording: ReviewRecording = { width: 640, height: 360, after: 'a', before: 'b', chapters: CHAPTERS };
    return renderDecisionPanel({ kind: 'ready', issue: await current(), demoMedia: [], recording, watch: state }, undefined, 'n0nce')
      .replace(/<style>[\s\S]*?<\/style>/g, '')
      .replace(/<script[\s\S]*?<\/script>/g, '');
  };
  const button = (html: string, id: string): string => new RegExp(`<button id="${id}"[^>]*>`).exec(html)?.[0] ?? '';
  const line = (html: string): string => /<p id="watch-line"[^>]*>([^<]*)<\/p>/.exec(html)?.[1] ?? '';

  test('the setting is Ask unless it says off or wait, and package.json says the same', () => {
    assert.strictEqual(unwatchedSettingOf(undefined), 'ask');
    assert.strictEqual(unwatchedSettingOf('nonsense'), 'ask');
    assert.strictEqual(unwatchedSettingOf('off'), 'off');
    assert.strictEqual(unwatchedSettingOf('wait'), 'wait');
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'));
    const property = [pkg.contributes.configuration].flat().map((c: { properties: Record<string, unknown> }) => c.properties['beadweaver.review.unwatchedRecording']).find(Boolean) as { enum: string[]; default: string };
    assert.deepStrictEqual(property.enum, ['off', 'ask', 'wait']);
    assert.strictEqual(property.default, 'ask');
  });

  test('a criterion is unwatched until every recording that shows it was watched', async () => {
    assert.deepStrictEqual((await watch.unwatched(await current())), [1, 2]);
    await see(1, 'after');
    await see(2, 'after');
    assert.deepStrictEqual((await watch.unwatched(await current())), [1], 'criterion 1 still needs before; 2 has none');
    await see(1, 'before');
    assert.deepStrictEqual((await watch.unwatched(await current())), []);
  });

  test('Off: the line under the buttons only counts, and Merge neither asks nor waits', async () => {
    setting = 'off';
    await see(2, 'after');
    const html = await page();
    assert.strictEqual(line(html), '1 of 2 recorded criteria not watched to the end yet.');
    assert.ok(!button(html, 'btn-merge').includes('disabled'));
    assert.strictEqual(await actions.mergeOpensDecision(ID), false);
    assert.deepStrictEqual(await actions.merge(ID, { approved: [2] }), { queued: true });
    assert.deepStrictEqual(asked, []);
    assert.strictEqual((await current()).metadata?.[META_MERGE_UNWATCHED], undefined);
  });

  test('Ask: Merge says how many are unwatched, and Cancel leaves the bead as it was', async () => {
    answer = false;
    const got = await actions.merge(ID, { approved: [2] });
    assert.deepStrictEqual(asked, [[ID, 2, 2]]);
    assert.strictEqual(got.queued, false);
    assert.strictEqual(!got.queued && got.reason, 'cancelled');
    assert.deepStrictEqual(await labels(), [LABEL_NEEDS_MERGE]);
    assert.strictEqual((await current()).metadata?.[META_MERGE_UNWATCHED], undefined);
    assert.ok(!button(await page(), 'btn-merge').includes('disabled'));
  });

  test('Ask: a Merge anyway is recorded on the bead', async () => {
    await see(2, 'after');
    assert.deepStrictEqual(await actions.merge(ID, { approved: [2] }), { queued: true });
    const record = JSON.parse(String((await current()).metadata?.[META_MERGE_UNWATCHED]));
    assert.deepStrictEqual(record.criteria, [1]);
    assert.strictEqual(record.by, 'sam');
    assert.ok(!Number.isNaN(Date.parse(record.at)));
    assert.deepStrictEqual(await labels(), [LABEL_MERGING]);
  });

  test('Ask: Accept and defer asks too, and a cancel creates no follow-up', async () => {
    answer = false;
    const got = await actions.acceptAndDefer(ID, [2], 'later');
    assert.strictEqual(!got.queued && got.reason, 'cancelled');
    assert.strictEqual((await backend.list()).length, 1);
    answer = true;
    assert.strictEqual((await actions.acceptAndDefer(ID, [2], 'later')).queued, true);
    assert.deepStrictEqual(JSON.parse(String((await current()).metadata?.[META_MERGE_UNWATCHED])).criteria, [1, 2]);
  });

  test('Ask: nothing is asked once everything was watched', async () => {
    await seeAll();
    assert.deepStrictEqual(await actions.merge(ID, { approved: [2] }), { queued: true });
    assert.deepStrictEqual(asked, []);
  });

  test('Wait: Merge is disabled and says why, and no way to merge goes through', async () => {
    setting = 'wait';
    const html = await page();
    assert.match(button(html, 'btn-merge'), / disabled title="Merge waits for the recording/);
    assert.match(button(html, 'btn-defer'), / disabled /);
    assert.strictEqual(line(html), 'Merge waits for the recording: 2 of 2 recorded criteria not watched to the end yet.');
    const merged = await actions.merge(ID);
    assert.strictEqual(!merged.queued && merged.reason, 'unwatched');
    assert.match(!merged.queued ? merged.message : '', /2 of 2 recorded criteria/);
    const deferred = await actions.acceptAndDefer(ID, [2], 'later');
    assert.strictEqual(!deferred.queued && deferred.reason, 'unwatched');
    assert.deepStrictEqual(asked, []);
    assert.deepStrictEqual(await labels(), [LABEL_NEEDS_MERGE]);
    assert.strictEqual((await backend.list()).length, 1);
  });

  test('Wait: Reject is never held', async () => {
    setting = 'wait';
    assert.ok(!button(await page(), 'btn-reject').includes('disabled'));
    assert.strictEqual((await actions.reject(ID, 'not legible')).rejected, true);
  });

  test('Wait: once everything was watched Merge goes through', async () => {
    setting = 'wait';
    await seeAll();
    const html = await page();
    assert.ok(!button(html, 'btn-merge').includes('disabled'));
    assert.strictEqual(line(html), '');
    assert.deepStrictEqual(await actions.merge(ID, { approved: [2] }), { queued: true });
  });

  test('each recorded criterion shows before seen and after seen; an after-only one only after seen', async () => {
    await see(1, 'before');
    const chips = [...(await page()).matchAll(/<span class="seen" data-seen="(before|after)" data-on="(true|false)">([^<]*)<\/span>/g)].map((m) => m.slice(1));
    assert.deepStrictEqual(chips, [
      ['before', 'true', '✓ before seen'],
      ['after', 'false', '○ after not seen yet'],
      ['after', 'false', '○ after not seen yet'],
    ]);
  });

  test("the sidebar's Merge opens the decision page under Ask or Wait, only while something is unwatched", async () => {
    for (const s of ['ask', 'wait'] as const) {
      setting = s;
      assert.strictEqual(await actions.mergeOpensDecision(ID), true, s);
    }
    await seeAll();
    assert.strictEqual(await actions.mergeOpensDecision(ID), false);
    fs.rmSync(path.join(root, '.beads'), { recursive: true });
    tip = 'bbb';
    assert.strictEqual(await actions.mergeOpensDecision(ID), false, 'no recording, nothing to hold for');
  });

  suite('a bead that failed its checks, whose decision page has no Merge button', () => {
    setup(() => {
      backend.seed({
        ...issue(),
        labels: [LABEL_WAITING],
        metadata: { git_branch: `bead/${ID}`, waiting_reason: 'checks-failed', verify: JSON.stringify({ checks: [{ name: 'rerun', ok: false, detail: 'x' }] }) },
      });
    });
    const override = () => actions.mergeOverride(ID, { checks: ['rerun'], reason: 'known flake' });

    test("under Ask the sidebar's Merge stays, and offers Merge anyway or Cancel", async () => {
      assert.strictEqual(await actions.mergeOpensDecision(ID), false);
      answer = false;
      const cancelled = await override();
      assert.strictEqual(!cancelled.queued && cancelled.reason, 'cancelled');
      assert.deepStrictEqual(await labels(), [LABEL_WAITING]);
      answer = true;
      assert.deepStrictEqual(await override(), { queued: true });
      const question: [number[], string] = [[2], '2 of 2 recorded criteria not watched to the end'];
      assert.deepStrictEqual(unmarked, [question, question]);
      assert.deepStrictEqual(JSON.parse(String((await current()).metadata?.[META_MERGE_UNWATCHED])).criteria, [1, 2]);
    });

    test('under Wait it opens the page, and the override is refused until watched', async () => {
      setting = 'wait';
      assert.strictEqual(await actions.mergeOpensDecision(ID), true);
      const got = await override();
      assert.strictEqual(!got.queued && got.reason, 'unwatched');
    });
  });

  test('a new commit on the bead branch clears what was watched', async () => {
    setting = 'wait';
    await seeAll();
    tip = 'bbb';
    assert.deepStrictEqual(await watch.unwatched(await current()), [1, 2]);
    const merged = await actions.merge(ID);
    assert.strictEqual(!merged.queued && merged.reason, 'unwatched');
  });

  test('a clip that finishes on a page drawn before the new commit counts for nothing', async () => {
    tip = 'bbb';
    await see(2, 'after');
    await see(1, 'after', 'aaa');
    assert.deepStrictEqual(await watch.unwatched(await current()), [1]);
  });
});
