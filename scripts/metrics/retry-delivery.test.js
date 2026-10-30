'use strict';
// Run: node --test scripts/metrics/retry-delivery.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { retriedBeads, promptKind, measure } = require('./retry-delivery.js');

const user = (uuid, text, extra = {}) => JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: text }, ...extra });

test('retriedBeads: keeps beads with a retry or merge fix, numbers stored as strings or numbers', () => {
  const beads = retriedBeads([
    { id: 'bw-aaaa', metadata: { dispatch_retry_count: '2' } },
    { id: 'bw-bbbb', metadata: { merge_fix_count: 1 } },
    { id: 'bw-cccc', metadata: { dispatch_retry_count: '0' } },
    { id: 'bw-dddd' },
  ]);
  assert.deepEqual(beads, [
    { id: 'bw-aaaa', retries: 2, mergeFixes: 0 },
    { id: 'bw-bbbb', retries: 0, mergeFixes: 1 },
  ]);
});

test('promptKind: each retry.ts prompt, as a string or a text block; not a sidechain or another turn', () => {
  assert.equal(promptKind(JSON.parse(user('a', 'Verification of this bead failed. Fix ...'))), 'verify');
  assert.equal(promptKind(JSON.parse(user('b', [{ type: 'text', text: 'Verification found that this bead does not rebase onto current main: ...' }]))), 'conflict');
  assert.equal(promptKind(JSON.parse(user('c', 'The merge queue could not land this bead: ...'))), 'conflict');
  assert.equal(promptKind(JSON.parse(user('d', 'The merge queue rebased this branch onto current main, and the tests now fail'))), 'tests');
  assert.equal(promptKind(JSON.parse(user('e', 'Verification of this bead failed.', { isSidechain: true }))), undefined);
  assert.equal(promptKind(JSON.parse(user('f', 'please carry on'))), undefined);
});

test('measure: recorded attempts against delivered prompts per bead, a repeated uuid counted once', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retry-delivery-'));
  try {
    const a = path.join(root, 'C--repo--beads-worktrees-bw-aaaa');
    const child = path.join(root, 'C--repo--beads-worktrees-bw-aaaa-1');
    fs.mkdirSync(a);
    fs.mkdirSync(child);
    fs.writeFileSync(path.join(a, 's1.jsonl'), [user('u1', 'Verification of this bead failed. x'), user('u2', 'hello')].join('\n'));
    // a resumed session repeating u1's history, then its own retry prompt
    fs.writeFileSync(path.join(a, 's2.jsonl'), [user('u1', 'Verification of this bead failed. x'), user('u3', 'The merge queue could not land this bead: y')].join('\n'));
    fs.writeFileSync(path.join(child, 's3.jsonl'), user('u4', 'Verification of this bead failed. z'));
    const { rows, totals } = measure(
      [
        { id: 'bw-aaaa', metadata: { dispatch_retry_count: '2', merge_fix_count: '1' } },
        { id: 'bw-aaaa.1', metadata: { dispatch_retry_count: '1' } },
        { id: 'bw-bbbb', metadata: { dispatch_retry_count: '1' } },
      ],
      root,
    );
    assert.deepEqual(
      rows.map((r) => [r.id, r.transcripts, r.delivered]),
      [
        ['bw-aaaa', 2, 2],
        ['bw-aaaa.1', 1, 1],
        ['bw-bbbb', 0, 0],
      ],
    );
    assert.deepEqual(totals, { beads: 3, beadsWithTranscripts: 2, recorded: 4, delivered: 3, beadsShort: 1 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
