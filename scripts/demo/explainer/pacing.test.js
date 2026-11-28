'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./pacing');

test('countWords counts words, not punctuation or blanks', () => {
  assert.equal(P.countWords('Worked 19% slower, but\nbelieved —  they were'), 7);
  assert.equal(P.countWords(''), 0);
  assert.equal(P.countWords(undefined), 0);
});

test('viewerMinimum is words at the reading rate plus a hold per element, never under MIN_SEGMENT', () => {
  assert.equal(P.viewerMinimum({ words: 7, elements: 2 }), 7 / P.READING_WPS + 2 * P.HOLD_PER_ELEMENT);
  assert.equal(P.viewerMinimum({ words: 0, elements: 0 }), P.MIN_SEGMENT);
  assert.ok(P.viewerMinimum({ words: 30, elements: 3 }) > P.viewerMinimum({ words: 10, elements: 3 }));
  assert.ok(P.viewerMinimum({ words: 10, elements: 5 }) > P.viewerMinimum({ words: 10, elements: 1 }));
});

test('slideCounts: words of the text, one element per line, a picture is one element', () => {
  assert.deepEqual(P.slideCounts({ text: 'Beadweaver\nDelegate more to AI.' }), { words: 5, elements: 2 });
  assert.deepEqual(P.slideCounts({ text: '' }), { words: 0, elements: 1 });
});

test('takeCounts counts only the targets logged inside the stretch', () => {
  const targets = [{ t: 1, label: 'Sling it' }, { t: 4, label: 'Open bead', typed: 'a plan' }, { t: 9, label: 'Merge' }];
  assert.deepEqual(P.takeCounts(targets, 0, 5), { words: 4, elements: 2 });
  assert.deepEqual(P.takeCounts(targets, 5, 9), { words: 0, elements: 0 });
  assert.deepEqual(P.takeCounts(undefined, 0, 5), { words: 0, elements: 0 });
});

test('takeCounts counts no words for typed text, nor for its copy in the label (bw-jkvc)', () => {
  const typed = 'I need to build a hello world app to illustrate the benefits of using Beadweaver.';
  assert.deepEqual(P.takeCounts([{ t: 0, label: `Type ${typed}`, typed }], 0, 9), { words: 1, elements: 1 });
});

test('retime holds the frame where the app is faster than the beat needs', () => {
  assert.deepEqual(P.retime({ footage: 3, need: 8, viewer: 5 }), { duration: 8, speed: 1, source: 3, hold: 5 });
  assert.deepEqual(P.retime({ footage: 3, need: 4, viewer: 6 }), { duration: 6, speed: 1, source: 3, hold: 3 });
});

test('retime leaves footage within the slack of its target as it is', () => {
  assert.deepEqual(P.retime({ footage: 8.05, need: 8, viewer: 2 }), { duration: 8.05, speed: 1, source: 8.05, hold: 0 });
  assert.ok(P.retime({ footage: 8.5, need: 8, viewer: 2 }).speed > 1, 'a longer overrun is played faster, so no silence follows the narration (gaps.js)');
});

test('retime speeds a long wait, and trims what speeding to MAX_SPEEDUP cannot fit', () => {
  assert.deepEqual(P.retime({ footage: 12, need: 8, viewer: 2 }), { duration: 8, speed: 1.5, source: 12, hold: 0 });
  const trimmed = P.retime({ footage: 60, need: 8, viewer: 2 });
  assert.equal(trimmed.speed, P.MAX_SPEEDUP);
  assert.equal(trimmed.duration, 8);
  assert.equal(trimmed.source, 8 * P.MAX_SPEEDUP);
});

test('pacingReport gives each beat its app, narration and viewer times and flags a beat shown under the minimum', () => {
  const plan = {
    clips: [{ beat: 1, duration: 5 }, { beat: 2, duration: 4 }],
    segments: [
      { beat: 1, slide: 'a', duration: 6, viewer: 4 },
      { beat: 2, take: 't', from: 10, to: 12, duration: 3, viewer: 7 },
    ],
  };
  const [one, two] = P.pacingReport(plan);
  assert.deepEqual(one, { beat: 1, app: null, narration: 5, viewer: 4, shown: 6, short: false });
  assert.deepEqual(two, { beat: 2, app: 2, narration: 4, viewer: 7, shown: 3, short: true });
  assert.match(P.formatReport([one, two]).join('\n'), /SHORT of the viewer minimum/);
});
