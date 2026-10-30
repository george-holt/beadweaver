'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { splitReport, latestWeekBlocks } = require('./run-metrics-demo.js');

const REPO = path.resolve('/repo');

test('splitReport cuts report.js output at the lines it prints between its parts (bw-jqem)', () => {
  const text = [
    'land rate (2026-W44): BREACH 40 (threshold >= 70)',
    '',
    REPO,
    'week  path',
    '2026-W44  dispatched',
    'experience rating',
    'week  merges',
    '',
    `${REPO} -- flow metrics`,
    'cycle time (2026-W44): 1.2h',
    '',
  ].join('\n');
  assert.deepStrictEqual(splitReport(text, REPO), {
    alerts: 'land rate (2026-W44): BREACH 40 (threshold >= 70)\n',
    weekly: 'week  path\n2026-W44  dispatched\n',
    rating: 'experience rating\nweek  merges\n',
    flow: 'cycle time (2026-W44): 1.2h\n',
  });
});

test('latestWeekBlocks keeps only the most recent week\'s frame rows', () => {
  const text = [
    'cycle time: 0.08h (n=36, 2026-W40)',
    '  definition: x',
    '',
    'cycle time: 1.1h (n=35, 2026-W44)',
    '  definition: x',
    '  gap: y',
    '',
    'WIP: 13 (n=13, 2026-W43)',
    '',
    'WIP: 19 (n=19, 2026-W44)',
    '',
  ].join('\n');
  assert.deepStrictEqual(latestWeekBlocks(text), {
    week: '2026-W44',
    text: 'cycle time: 1.1h (n=35, 2026-W44)\n  definition: x\n  gap: y\n\nWIP: 19 (n=19, 2026-W44)\n',
  });
  assert.strictEqual(latestWeekBlocks('no data\n'), null);
});

test('splitReport refuses output missing a part rather than writing a wrong section', () => {
  assert.throws(() => splitReport('alerts off: baseline (0 weeks collected)\n', REPO), /no longer has the parts/);
});
