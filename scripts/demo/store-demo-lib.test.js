'use strict';
const test = require('node:test');
const assert = require('node:assert');
const lib = require('./store-demo-lib.js');

const side = (over = {}) => ({
  commits: 69380,
  storeSizeMb: 1561,
  fsckSeconds: 75,
  push: { ok: false, seconds: null, detail: 'timed out' },
  writes: 11,
  commands: { commits: 'dolt log --oneline', size: 'walk', fsck: 'dolt fsck', push: 'bd dolt push', writes: 'scenario' },
  ...over,
});

test('every figure row carries the command that produced it, and a row without one is refused', () => {
  const f = { before: side(), after: side({ commits: 12, storeSizeMb: 7.3, fsckSeconds: 0.3, writes: 7, push: { ok: true, seconds: 1.2 } }) };
  const table = lib.figuresTable(f);
  assert.match(table, /\| Commits in the store \| 69380 \| `dolt log --oneline` \| 12 \|/);
  assert.match(table, /\| Backup push \| FAILED \(timed out\) \|/);
  assert.match(table, /succeeded in 1\.2 s/);
  assert.match(table, /\| bd writes per landed bead \| 11 \|.*\| 7 \|/);
  assert.throws(() => lib.figuresTable({ before: side({ commands: { ...side().commands, fsck: '' } }), after: side() }), /integrity-check|Integrity-check/);
});

test('the autopush state becomes a push result: an error is a failure with its first line, a success names its time', () => {
  assert.deepStrictEqual(lib.pushStateOf({ last_result: 'error', last_error: 'pre-push integrity check timed out\nmore' }), {
    ok: false,
    seconds: null,
    detail: 'last automatic push failed: pre-push integrity check timed out',
  });
  assert.strictEqual(lib.pushStateOf({ last_result: 'ok', last_success_at: '2026-11-18T01:00:00Z' }).ok, true);
  assert.strictEqual(lib.pushStateOf(null).ok, false);
});

test('unknown numbers print as "unknown", never as 0', () => {
  assert.strictEqual(lib.fmt(null), 'unknown');
  assert.strictEqual(lib.fmt(undefined), 'unknown');
  assert.strictEqual(lib.fmt(0, 0), '0');
});

test('the walkthrough names the screenshot and the timeline row count', () => {
  const f = { before: side(), after: side() };
  const md = lib.walkthrough({ date: '2026-11-18', liveDir: 'Z:/r/.beads/dolt/x', figures: f, conversionReport: 'Store conversion (rehearse)', notes: ['a note'], timeline: { bead: 'demo-aged', rows: 9, eventCount: 12, moved: 'rating 4' } });
  assert.match(md, /screenshots\/01-old-bead-timeline\.png/);
  assert.match(md, /Timeline \(9 rows\)/);
  assert.match(md, /- a note/);
});
