'use strict';
// The pure parts of the enqueue-large demo (bw-szyr.6): the 300-bead seed and the README it writes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLargeSeed, taskIds, renderReadme, lingersFor } = require('./run-enqueue-large-demo.js');

test('the seed is 15 epics and 300 tasks, each task a child of its epic', () => {
  const rows = buildLargeSeed();
  assert.equal(rows.filter((r) => r.issue_type === 'epic').length, 15);
  assert.equal(taskIds(rows).length, 300);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'ids are unique');
  for (const t of rows.filter((r) => r.issue_type === 'task')) {
    assert.ok(t.dependencies.some((d) => d.type === 'parent-child' && d.depends_on_id === t.id.slice(0, 8)), `${t.id} has its epic as parent`);
    assert.match(t.acceptance_criteria, /^1\./, 'every bead is born with acceptance criteria');
  }
});

test('a task after the fifth waits on the one five before it, and every blocker is in the seed', () => {
  const rows = buildLargeSeed();
  const ids = new Set(rows.map((r) => r.id));
  const blocks = rows.flatMap((r) => r.dependencies.filter((d) => d.type === 'blocks'));
  assert.equal(blocks.length, 15 * 15);
  for (const d of blocks) assert.ok(ids.has(d.depends_on_id));
  assert.equal(rows.find((r) => r.id === 'demo-e01-06').dependencies.find((d) => d.type === 'blocks').depends_on_id, 'demo-e01-01');
});

test('lingers name every task', () => {
  const ids = taskIds(buildLargeSeed());
  assert.equal(lingersFor(ids).split(',').length, 300);
});

const metrics = {
  epics: 15, slung: 300, slingReturnMs: 840, queuedAfterSling: 298, watchedSeconds: 240, samples: [{}, {}],
  p50Ms: 11, p99Ms: 48, maxEventLoopDelayMs: 142, startedInWatch: 40, peakRunning: 6, startGapsSeconds: [4, 6], screenshots: ['01.png'],
};

test('the README opens with the Customer value line, then the before figures next to the measured after figures', () => {
  const text = renderReadme(metrics, { asOf: '2026-11-22' });
  const lines = text.split('\n');
  assert.match(lines[2], /^Customer value: a user who slings a whole plan/);
  for (const figure of ['264 s', '101 s', '112 s', '66 s per launch']) assert.ok(text.includes(figure), figure);
  assert.ok(text.includes('840 ms'), 'measured sling return');
  assert.ok(text.includes('142 ms'), 'measured largest delay');
  assert.match(text, /returned within 2 s and the largest event-loop delay stayed under 300 ms/);
});

test('a delay past 1 s is reported as not meeting the bar, not softened', () => {
  assert.match(renderReadme({ ...metrics, maxEventLoopDelayMs: 1500 }), /does not meet the bar/);
  assert.match(renderReadme({ ...metrics, slingReturnMs: 5000 }), /sits between the bars/);
});
