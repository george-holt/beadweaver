import * as assert from 'assert';
import * as path from 'path';
import { costExplanationOf, investigationTranscripts, locateTurn, TranscriptFs, whyReadsOf } from '../../../dispatch/costExplanation';
import { CostTimelineResult } from '../../../dispatch/costTimeline';
import { transcriptPath } from '../../../views/sessionOutput';
import { EXPLANATION } from '../views/costExplanationFixture';

const CONFIG = '/cfg';
const WT = 'C:/repo/.beads/worktrees/bw-a';
const ROOT = 'C:/repo';

/** A fake disk: file path -> [text, mtime]. Reading returns the text itself as the "timeline" version, so order is visible. */
function fakeFs(files: Record<string, [string, number]>): TranscriptFs {
  return {
    list: (dir) => Object.keys(files).filter((f) => path.dirname(f) === dir).map((f) => path.basename(f)),
    read: (file) => files[file]?.[0],
    mtime: (file) => files[file]?.[1] ?? 0,
  };
}
const asTimeline = (text: string): CostTimelineResult => ({ kind: 'unreadable', version: text });

suite('costExplanation reader: explain cost (bw-uzkw.4)', () => {
  test('explain cost AC1: a well-formed cost_explanation parses, string or object metadata alike', () => {
    for (const raw of [JSON.stringify(EXPLANATION), EXPLANATION]) {
      const r = costExplanationOf({ metadata: { cost_explanation: raw } });
      assert.ok(r.kind === 'present');
      assert.strictEqual(r.explanation.causes.length, 2);
      assert.deepStrictEqual(r.explanation.causes[1].turnRange, [9, 10]);
      assert.strictEqual(r.explanation.sessionId, 'inv-session');
    }
  });

  test('explain cost AC3: missing and malformed are told apart; anything the writer would reject is malformed', () => {
    assert.strictEqual(costExplanationOf({}).kind, 'missing');
    assert.strictEqual(costExplanationOf({ metadata: { cost_explanation: '' } }).kind, 'missing');
    for (const bad of [
      '{nope',
      '[]',
      JSON.stringify({ ...EXPLANATION, text: ' ' }),
      JSON.stringify({ ...EXPLANATION, written_at: 'yesterday' }),
      JSON.stringify({ ...EXPLANATION, rows_covered: [] }),
      JSON.stringify({ ...EXPLANATION, causes: [{ ...EXPLANATION.causes[0], turn_range: [0, 2] }] }),
      JSON.stringify({ ...EXPLANATION, causes: [{ ...EXPLANATION.causes[0], turn_range: [3, 11] }] }),
      JSON.stringify({ ...EXPLANATION, causes: [{ ...EXPLANATION.causes[0], tokens: -1 }] }),
    ]) {
      assert.strictEqual(costExplanationOf({ metadata: { cost_explanation: bad } }).kind, 'malformed', bad);
    }
  });

  test('explain cost AC1: a turn of the concatenated transcripts maps to its own file and local turn', () => {
    const rc = EXPLANATION.rows_covered;
    assert.deepStrictEqual(locateTurn(rc, 1), { session: 'sess-a', turn: 1 });
    assert.deepStrictEqual(locateTurn(rc, 8), { session: 'sess-a', turn: 8 });
    assert.deepStrictEqual(locateTurn(rc, 9), { session: 'sess-b', turn: 1 });
    assert.strictEqual(locateTurn(rc, 11), undefined);
    assert.strictEqual(locateTurn(rc, 0), undefined);
  });

  test('explain cost AC1: the investigation transcript is looked for in the worktree project dir, then the root', () => {
    assert.deepStrictEqual(investigationTranscripts(CONFIG, { metadata: { git_worktree_path: WT } }, ROOT, 'inv'), [
      transcriptPath(CONFIG, WT, 'inv'),
      transcriptPath(CONFIG, ROOT, 'inv'),
    ]);
    assert.deepStrictEqual(investigationTranscripts(CONFIG, {}, ROOT, 'inv'), [transcriptPath(CONFIG, ROOT, 'inv')]);
  });

  test('explain cost AC1: the Why reads list every bead transcript oldest first, minus the investigation, which is read on its own', () => {
    const issue = { metadata: { git_worktree_path: WT, first_commit_at: '2026-10-21T10:00:00.000Z', cost_explanation: JSON.stringify(EXPLANATION) } };
    const fs = fakeFs({
      [transcriptPath(CONFIG, WT, 'sess-b')]: ['b', 20],
      [transcriptPath(CONFIG, WT, 'sess-a')]: ['a', 10],
      [transcriptPath(CONFIG, WT, 'inv-session')]: ['inv', 30],
    });
    const reads = whyReadsOf(issue, CONFIG, ROOT, fs, asTimeline);
    assert.deepStrictEqual(reads.costTimelines, [asTimeline('a'), asTimeline('b')]);
    assert.deepStrictEqual(reads.investigation, asTimeline('inv'));
    assert.strictEqual(reads.firstCommitAt, '2026-10-21T10:00:00.000Z');
    assert.deepStrictEqual(whyReadsOf({}, CONFIG, ROOT, fakeFs({}), asTimeline), {}, 'nothing recorded, nothing read');
  });
});
