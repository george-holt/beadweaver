'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { chordInputs, tickTimes, parseIntegrated } = require('./sound-trial');

test('a pad of 63 s needs five chords of four sines', () => {
  const { inputs, graph } = chordInputs(63.36);
  assert.strictEqual(inputs.length, 20);
  assert.match(graph.at(-1), /\[bed\]$/);
});

test('ticks land at the segment start plus the click offset, inside the window only', () => {
  const plan = { segments: [{ take: 'a', from: 10, to: 20, start: 100 }, { take: 'a', from: 30, to: 40, start: 150, speed: 2 }] };
  const clicks = { a: [{ t: 12 }, { t: 25 }, { t: 34 }] };
  assert.deepStrictEqual(tickTimes(plan, clicks, 90, 70), [12, 62]);
  assert.deepStrictEqual(tickTimes(plan, clicks, 105, 10), []);
});

test('parseIntegrated reads the summary, not the running lines', () => {
  const log = ' I: -20.0 LUFS\n Integrated loudness:\n    I:         -14.2 LUFS\n';
  assert.strictEqual(parseIntegrated(log), -14.2);
});
