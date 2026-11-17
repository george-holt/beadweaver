'use strict';
// Run: node --test scripts/metrics/local-events.test.js
// bw-kszn: the metrics scripts read high-frequency events from the local log beside the export.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { beadsDirOf, localEventTexts, withLocalEvents } = require('./local-events.js');
const { launchStarts } = require('./host.js');

const sling = (at) => `bw-event ${JSON.stringify({ v: 1, at, kind: 'sling' })}`;

function beadsDir() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-metrics-local-'));
  const dir = path.join(repo, '.beads');
  fs.mkdirSync(path.join(dir, 'bw-events'), { recursive: true });
  return { repo, dir };
}

test('localEventTexts reads the bead log and skips anything that is not an event', () => {
  const { dir } = beadsDir();
  fs.writeFileSync(path.join(dir, 'bw-events', 'bw-a.jsonl'), `${sling('2026-11-17T00:00:00.000Z')}\nnoise\n`);
  assert.deepStrictEqual(localEventTexts(dir, 'bw-a'), [sling('2026-11-17T00:00:00.000Z')]);
  assert.deepStrictEqual(localEventTexts(dir, 'bw-none'), []);
});

test('withLocalEvents appends local events to the export row, so host.js still finds the launch', () => {
  const { dir } = beadsDir();
  fs.writeFileSync(path.join(dir, 'bw-events', 'bw-a.jsonl'), `${sling('2026-11-17T00:00:00.000Z')}\n`);
  const rows = withLocalEvents([{ id: 'bw-a', comments: [{ text: 'a human note' }] }, { id: 'bw-b' }], dir);
  assert.strictEqual(rows[0].comments.length, 2);
  assert.strictEqual(rows[1].comments, undefined);
  assert.deepStrictEqual([...launchStarts(rows)], [['bw-a', [{ at: '2026-11-17T00:00:00.000Z', source: 'sling' }]]]);
});

test('beadsDirOf follows a worktree redirect', () => {
  const main = beadsDir();
  const wt = beadsDir();
  fs.writeFileSync(path.join(wt.dir, 'redirect'), path.relative(wt.dir, main.dir));
  assert.strictEqual(beadsDirOf(wt.repo), main.dir);
});
