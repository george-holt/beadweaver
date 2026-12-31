import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { DecisionData, renderDecisionPanel } from '../../../views/decisionHtml';
import { ReviewRecording, reviewRecordingOf } from '../../../views/recordingReviewHtml';

const CRITERIA = '1. The header shows the title\n2. The count is shown\n3. [review] Is the text legible? Yes if it reads. No if not.\n4. The docs say so';

const EVIDENCE = [
  { criterion: 1, met: true, evidence: 'title test passes' },
  { criterion: 2, met: true, evidence: 'count test passes' },
  { criterion: 3, met: true, evidence: 'screenshots taken', review: 'Read the title in both recordings.' },
  { criterion: 4, met: true, evidence: 'docs updated' },
];

function issue(): Issue {
  return {
    id: 'bw-rec', title: 'A bead', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [],
    labels: ['dispatch-needs-merge'], acceptanceCriteria: CRITERIA, metadata: { ac_evidence: JSON.stringify(EVIDENCE) },
  };
}

const RECORDING: ReviewRecording = {
  width: 940,
  height: 300,
  after: 'https://media/after.mp4',
  before: 'https://media/before.mp4',
  chapters: [
    { criterion: 1, start: 0, end: 4, before: true },
    { criterion: 3, start: 4, end: 9, before: false },
  ],
};

const data = (over: Partial<DecisionData> = {}): DecisionData => ({ kind: 'ready', issue: issue(), demoMedia: [], ...over });
const page = (over: Partial<DecisionData> = {}): string => renderDecisionPanel(data(over), undefined, 'n0nce');
/** The page without its stylesheet and scripts, so a class name in them does not count as markup. */
const markup = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
const cardNumbers = (html: string): number[] => [...html.matchAll(/id="crit-(\d+)"/g)].map((m) => Number(m[1]));

/** The For review group: from its title to the Supporting detail group. */
const forReview = (html: string): string => {
  const m = markup(html);
  return m.slice(m.indexOf('>For review<'), m.indexOf('>Supporting detail<'));
};

suite('recording review: the decision page opens For review with the recording (bw-czcn.5)', () => {
  test('the player is the first thing in For review, with both recordings', () => {
    const part = forReview(page({ recording: RECORDING }));
    assert.match(part, /^>For review<span class="group-hint">[^<]*<\/span><\/h2>\s*<div class="review-block" id="row-criteria">\s*<div class="rv-player"/);
    assert.deepStrictEqual([...part.matchAll(/<video [^>]*src="([^"]+)"/g)].map((m) => m[1]), ['https://media/before.mp4', 'https://media/after.mp4']);
  });

  test('the recorded criteria are listed under it in criterion order, each with a play button and its Look for line', () => {
    const part = forReview(page({ recording: RECORDING }));
    const list = part.slice(part.indexOf('<div class="rv-list">'), part.indexOf('<div class="rv-others">'));
    assert.deepStrictEqual(cardNumbers(list), [1, 3]);
    assert.deepStrictEqual([...list.matchAll(/<button [^>]*class="[^"]*rv-play[^"]*" data-chapter="(\d+)"/g)].map((m) => m[1]), ['0', '1']);
    assert.strictEqual(list.split('class="rv-look"').length - 1, 1, 'only a criterion with a review note has a Look for line');
    assert.match(list, /Look for:<\/strong> Read the title in both recordings\./);
    assert.strictEqual(list.split('Read the title in both recordings.').length - 1, 1, 'the note is said once');
  });

  test('the timeline has one chapter per recorded criterion', () => {
    const part = forReview(page({ recording: RECORDING }));
    assert.deepStrictEqual([...part.matchAll(/<button [^>]*class="rv-chap"[^>]*>#(\d+)</g)].map((m) => m[1]), ['1', '3']);
  });

  test('criteria with no clip are listed below with their evidence', () => {
    const part = forReview(page({ recording: RECORDING }));
    const others = part.slice(part.indexOf('<div class="rv-others">'));
    assert.deepStrictEqual(cardNumbers(others), [2, 4]);
    assert.match(others, /count test passes/);
    assert.match(others, /docs updated/);
  });

  test('every criterion keeps one card, and a recorded [review] one keeps its unsatisfied box', () => {
    const html = markup(page({ recording: RECORDING }));
    assert.deepStrictEqual(cardNumbers(html).sort(), [1, 2, 3, 4]);
    assert.match(html, /class="unsat" data-n="3"/);
  });

  test('an after-only recording shows one recording and says there is no before', () => {
    const { before: _, ...rest } = RECORDING;
    const part = forReview(page({ recording: { ...rest, chapters: RECORDING.chapters.map((c) => ({ ...c, before: false })) } }));
    assert.strictEqual(part.split('<video ').length - 1, 1);
    assert.match(part, /There is no before recording/);
  });

  test('a bead with no recording shows the page as it is today', () => {
    const plain = page();
    assert.ok(!/rv-|review-block/.test(plain), 'nothing of the player is on the page, not even its style or script');
    assert.deepStrictEqual(cardNumbers(plain), [3, 1, 2, 4], '[review] criteria first, as before');
    assert.match(plain, /Read the title in both recordings\./);
  });

  test('the recording is not listed again as demo media', () => {
    const item = (rel: string) => ({ rel, uri: `https://media/${rel}`, kind: 'video' as const, dir: '.beads/bw-media/bw-rec' });
    const only = markup(page({ recording: RECORDING, demoMedia: [item('recording/after.mp4'), item('recording/before.mp4')] }));
    assert.strictEqual(only.split('<video ').length - 1, 2);
    assert.ok(!only.includes('>Demo<'));
    const more = markup(page({ recording: RECORDING, demoMedia: [item('recording/after.mp4'), item('other.mp4')] }));
    assert.strictEqual(more.split('<video ').length - 1, 3);
  });

  test('a review note naming the recording file does not put a third copy of it on the card', () => {
    const i = issue();
    i.metadata!.ac_evidence = JSON.stringify([{ criterion: 3, met: true, evidence: 'e', review: 'See .beads/bw-media/bw-rec/recording/after.mp4' }]);
    const html = markup(page({ issue: i, recording: RECORDING, mediaFor: (rel) => ({ rel, uri: 'https://media/again', kind: 'video' }) }));
    assert.strictEqual(html.split('<video ').length - 1, 2);
  });

  test('the page lets the review grow to hold two recordings side by side, beside the card only when that costs no size', () => {
    const html = page({ recording: RECORDING });
    assert.match(html, /grid-template-columns: minmax\(0, 1884px\)/);
    // beside the card while one recording fits next to it and two would not fit even alone, and again once two fit next to it
    assert.match(html, /@media \(min-width: 1410px\) and \(max-width: 1931px\)/);
    assert.match(html, /@media \(min-width: 2352px\)/);
  });
});

suite('recording review: the recording read from the bead\'s media folder (bw-czcn.5)', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rec-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  const write = (rel: string, text = 'x'): void => {
    const file = path.join(root, '.beads', 'bw-media', 'bw-rec', 'recording', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  test('each file is turned into a URI, and only a file of the media folder', () => {
    write('after.mp4');
    write('chapters.json', JSON.stringify({ width: 640, height: 360, chapters: [{ criterion: 1, start: 0, end: 2, before: false }] }));
    const asked: string[] = [];
    const got = reviewRecordingOf(root, 'bw-rec', CRITERIA, (file) => (asked.push(file), 'uri'));
    assert.strictEqual(got?.after, 'uri');
    assert.strictEqual(got?.before, undefined);
    assert.deepStrictEqual(asked, [path.join(root, '.beads', 'bw-media', 'bw-rec', 'recording', 'after.mp4')]);
  });

  test('no recording and a rejected one are both nothing to play', () => {
    assert.strictEqual(reviewRecordingOf(root, 'bw-rec', CRITERIA, () => 'uri'), undefined);
    write('after.mp4');
    assert.strictEqual(reviewRecordingOf(root, 'bw-rec', CRITERIA, () => 'uri'), undefined);
  });
});
