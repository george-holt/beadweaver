'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyConflicts } = require('./conflict-classes.js');

const ev = (o) => ({ text: 'bw-event ' + JSON.stringify({ v: 1, ...o }) });
const bead = (id, parent, labels, sha, mergedAt, extra = []) => ({
  id,
  labels,
  dependencies: parent ? [{ issue_id: id, depends_on_id: parent, type: 'parent-child' }] : [],
  metadata: sha ? { merged_commit: sha } : {},
  comments: [...(mergedAt ? [ev({ at: mergedAt, kind: 'state', to: 'merged' })] : []), ...extra],
});
const conflict = (at, files) => ev({ at, kind: 'conflict', files });

const files = { s1: ['a.ts'], s2: ['a.ts', 'b.ts'], s3: ['c.ts'], s4: ['a.ts'] };
const filesOf = (sha) => files[sha] || null;

test('classifies each pair class and picks the most recent merged toucher', () => {
  const beads = [
    bead('p-1', 'E1', ['pool:plan-x'], 's1', '2026-11-01T01:00:00Z'),
    bead('p-2', 'E1', ['pool:plan-x'], null, null, [conflict('2026-11-01T02:00:00Z', ['a.ts'])]), // pooled vs p-1
    bead('u-1', 'E1', [], 's2', '2026-11-01T03:00:00Z'),
    bead('u-2', 'E1', [], null, null, [conflict('2026-11-01T04:00:00Z', ['b.ts'])]), // unpooled vs u-1 (b.ts)
    bead('x-1', 'E2', [], null, null, [conflict('2026-11-01T05:00:00Z', ['b.ts'])]), // across vs u-1
    bead('n-1', null, [], null, null, [conflict('2026-11-01T05:30:00Z', ['b.ts'])]), // no epic
    bead('z-1', 'E3', [], null, null, [conflict('2026-11-01T06:00:00Z', ['c.ts'])]), // nobody merged c.ts: s3 not merged
    bead('m-3', 'E3', [], 's3', '2026-11-01T07:00:00Z'),
    bead('z-2', 'E3', [], null, null, [conflict('2026-11-01T06:30:00Z', ['c.ts'])]), // m-3 merged later: unattributable
    bead('g-1', 'E1', [], 'gone', '2026-11-01T01:30:00Z'),
    bead('w-1', 'E1', [], null, null, [conflict('2026-11-01T01:45:00Z', [])]), // no files
  ];
  const r = classifyConflicts(beads, filesOf);
  assert.equal(r.total, 7);
  const by = Object.fromEntries(r.rows.map((x) => [x.bead, x]));
  assert.equal(by['p-2'].class, 'same-epic-pooled');
  assert.equal(by['p-2'].partner, 'p-1');
  assert.equal(by['u-2'].class, 'same-epic-unpooled');
  assert.equal(by['u-2'].partner, 'u-1');
  assert.equal(by['x-1'].class, 'across-epics');
  assert.equal(by['n-1'].class, 'no-epic');
  assert.equal(by['z-1'].class, 'unattributable');
  assert.equal(by['z-2'].class, 'unattributable');
  assert.equal(by['w-1'].class, 'unattributable');
  assert.equal(r.commitsMissing, 1);
  assert.deepEqual(r.counts, { 'same-epic-pooled': 1, 'same-epic-unpooled': 1, 'across-epics': 1, 'no-epic': 1, unattributable: 3 });
});
