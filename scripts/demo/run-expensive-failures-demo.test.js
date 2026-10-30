'use strict';
// Run: node --test scripts/demo/run-expensive-failures-demo.test.js
const test = require('node:test');
const assert = require('node:assert');
const { liveStoreCheck } = require('./run-expensive-failures-demo');

test('an unchanged live store passes, counts equal (bw-jbnb.12 AC2)', () => {
  const r = liveStoreCheck(new Set(['bw-a', 'bw-b']), new Set(['bw-a', 'bw-b']));
  assert.deepStrictEqual({ before: r.before, after: r.after, ok: r.ok, added: r.added }, { before: 2, after: 2, ok: true, added: [] });
});

test('beads other sessions created meanwhile are reported, not blamed on the demo', () => {
  const r = liveStoreCheck(new Set(['bw-a']), new Set(['bw-a', 'bw-new']));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.added, ['bw-new']);
});

test('a demo bead reaching the live store, or a bead disappearing, fails', () => {
  assert.strictEqual(liveStoreCheck(new Set(['bw-a']), new Set(['bw-a', 'demo-ask'])).ok, false);
  assert.strictEqual(liveStoreCheck(new Set(['bw-a', 'bw-b']), new Set(['bw-a'])).ok, false);
});
