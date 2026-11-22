'use strict';
// gaps.js: silencedetect's log parsed, each silence matched to the cut between two clips, and judged by its kind (bw-acee).
const test = require('node:test');
const assert = require('node:assert');
const { parseSilences, gapsOf, judge } = require('./gaps');

const LOG = `
[silencedetect @ 0x1] silence_start: 10.5
[silencedetect @ 0x1] silence_end: 11.2 | silence_duration: 0.7
[silencedetect @ 0x1] silence_start: 20
`;

// Beats 1 and 2 in section 1, beat 3 in section 2, beat 4 the reroll in section 2, beat 5 after it.
const PLAN = {
  clips: [
    { beat: 1, start: 0, duration: 10 },
    { beat: 2, start: 11, duration: 10 },
    { beat: 3, start: 23, duration: 5 },
    { beat: 4, start: 34, duration: 5 },
    { beat: 5, start: 40, duration: 5 },
  ],
  segments: [
    { beat: 1, section: 1 },
    { beat: 2, section: 1 },
    { beat: 3, section: 1 },
    { beat: 4, section: 2, slide: 'failure-dice-roll-reroll' },
    { beat: 5, section: 3 },
  ],
};

test('silencedetect: each silence start and end, one still open at the end of the file running to its length', () => {
  assert.deepStrictEqual(parseSilences(LOG, 30), [{ start: 10.5, end: 11.2 }, { start: 20, end: 30 }]);
});

test('each cut between two clips takes the silence across it, with the kind of cut it falls on', () => {
  const gaps = gapsOf([{ start: 10.2, end: 10.9 }, { start: 21.2, end: 22.9 }, { start: 28.1, end: 33.5 }, { start: 39.2, end: 39.6 }], PLAN);
  assert.deepStrictEqual(gaps.map((g) => [g.beat, g.kind, Math.round(g.duration * 10) / 10]), [[1, 'inside', 0.7], [2, 'inside', 1.7], [3, 'boundary', 5.4], [4, 'reroll', 0.4]]);
});

test('a cut no silence covers has no length', () => {
  assert.ok(gapsOf([], PLAN).every((g) => g.duration === 0));
  assert.strictEqual(judge(gapsOf([], PLAN)).ok, false);
});

test('judged by kind: inside under 0.8 s, a boundary 1.2 s or more, the reroll about 5 s; one breaking its bound fails', () => {
  const g = (kind, duration) => ({ beat: 1, next: 2, at: 0, kind, duration });
  assert.deepStrictEqual(judge([g('inside', 0.5), g('boundary', 1.6), g('reroll', 5.2)]), { ok: true, problems: [] });
  for (const bad of [g('inside', 0.8), g('inside', 1.65), g('boundary', 1.1), g('reroll', 3), g('reroll', 7)]) assert.strictEqual(judge([bad]).ok, false, `${bad.kind} ${bad.duration}`);
  assert.match(judge([g('inside', 1.65)]).problems[0], /not under 0\.8s/);
});
