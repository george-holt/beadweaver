'use strict';
// loudness.js: the ebur128 summary parsed, and the bounds judged (bw-gnaj).
const test = require('node:test');
const assert = require('node:assert');
const { parseEbur128, judge, BOUNDS } = require('./loudness');

const SUMMARY = (i, peak) => `
[Parsed_ebur128_0 @ 000001] Summary:

  Integrated loudness:
    I:         ${i} LUFS
    Threshold: -35.0 LUFS

  Loudness range:
    LRA:         7.1 LU
    LRA low:   -30.2 LUFS
    LRA high:  -23.1 LUFS

  True peak:
    Peak:       ${peak} dBFS
`;

test('the summary yields the integrated loudness and the true peak, not the per-frame lines before it', () => {
  const log = `[Parsed_ebur128_0 @ 1] t: 0.1 M: -20 S: -20 I: -99.0 LUFS LRA: 0.0 LU FTPK: -3 -3 dBFS TPK: -2 -2 dBFS\n${SUMMARY('-25.0', '-10.6')}`;
  assert.deepStrictEqual(parseEbur128(log), { lufs: -25, truePeak: -10.6 });
});

test('the film as measured in take 2 (-25 LUFS) fails; one at -14.2 LUFS and -1.4 dBTP passes', () => {
  assert.strictEqual(judge({ lufs: -25, truePeak: -10.6 }).ok, false);
  assert.strictEqual(judge(parseEbur128(SUMMARY('-14.2', '-1.4'))).ok, true);
});

test('the bounds are -15 to -13 LUFS and at most -1 dBTP, edges included; a hot peak fails alone', () => {
  assert.deepStrictEqual(BOUNDS, { minLufs: -15, maxLufs: -13, maxTruePeak: -1 });
  assert.strictEqual(judge({ lufs: -15, truePeak: -1 }).ok, true);
  assert.strictEqual(judge({ lufs: -13, truePeak: -1 }).ok, true);
  assert.strictEqual(judge({ lufs: -12.9, truePeak: -2 }).ok, false);
  const hot = judge({ lufs: -14, truePeak: -0.5 });
  assert.strictEqual(hot.ok, false);
  assert.match(hot.problems.join(' '), /true peak/);
});

test('a log with no summary is refused, not read as a pass', () => {
  assert.throws(() => parseEbur128('nothing here'), /no ebur128 summary/);
});
