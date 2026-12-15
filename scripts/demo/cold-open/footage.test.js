'use strict';

/*
 * The cold open as its own video and as part of an explainer take (bw-djga): which recordings it is built from, and what the
 * command is asked to do. node --test scripts/demo/cold-open/footage.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('./footage');
const { parseArgs } = require('./build');

const BEATS = { beats: [{ name: 'running-hold', t: 40 }, { name: 'parallel', t: 46.5 }, { name: 'walk-top', t: 90 }] };
const CLICKS = { clicks: [{ t: 120, label: 'Merge' }] };

/** Writes the three recordings of `footage`, filmed at `startedAt`. */
function film(footage, startedAt, { beats = BEATS } = {}) {
  for (const dir of Object.values(footage)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'recording.mp4'), 'x');
    fs.writeFileSync(path.join(dir, 'recording-meta.json'), JSON.stringify({ startedAt }));
  }
  fs.writeFileSync(path.join(footage.sections457, 'beats.json'), JSON.stringify(beats));
  fs.writeFileSync(path.join(footage.sections457, 'clicks.json'), JSON.stringify(CLICKS));
}

function withDemos(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-cold-open-footage-'));
  const own = path.join(dir, 'cold-open', 'footage');
  const explainer = path.join(dir, 'explainer');
  try {
    return body({ own, explainer, take: (n) => path.join(explainer, `take-${n}`) });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('in an explainer take the cold open is cut from the take\'s own sections 4, 5, 7 recording: it is not filmed twice', () => {
  const take = path.join('x', 'take-7');
  assert.deepStrictEqual(F.takeFootage(take), {
    spec: path.join(take, 'cold-open', 'spec'),
    questions: path.join(take, 'cold-open', 'questions'),
    sections457: path.join(take, 'sections457'),
  });
});

test('on its own it is built from the newest footage there is, its own or an explainer take\'s', () => {
  withDemos(({ own, explainer, take }) => {
    film(F.ownFootage(own), '2026-12-01T00:00:00Z');
    film(F.takeFootage(take(1)), '2026-12-10T00:00:00Z');
    film(F.takeFootage(take(2)), '2026-12-05T00:00:00Z');
    const found = F.latestFootage({ own, explainer });
    assert.deepStrictEqual(found.footage, F.takeFootage(take(1)));
    assert.strictEqual(found.times.merge, 120);
    film(F.ownFootage(own), '2026-12-12T00:00:00Z');
    assert.deepStrictEqual(F.latestFootage({ own, explainer }).footage, F.ownFootage(own));
  });
});

test('footage it cannot be cut from is passed over, and with none left the error says how to film some', () => {
  withDemos(({ own, explainer, take }) => {
    film(F.ownFootage(own), '2026-12-12T00:00:00Z', { beats: { beats: [] } }); // filmed before the marks
    film(F.takeFootage(take(1)), '2026-12-10T00:00:00Z');
    assert.deepStrictEqual(F.latestFootage({ own, explainer }).footage, F.takeFootage(take(1)));
    fs.rmSync(path.join(take(1), 'cold-open'), { recursive: true });
    assert.strictEqual(F.holdsColdOpen(take(1)), false);
    assert.throws(() => F.latestFootage({ own, explainer }), /demo:cold-open-take[^]*"running-hold"/);
  });
});

test('filming: only the spec and the questions are filmed for the cold open alone, each into its folder', async () => {
  const ran = [];
  await F.filmScenes({ spec: 'S', questions: 'Q', sections457: 'X' }, { keep: true, film: async (argv) => ran.push(argv) });
  assert.deepStrictEqual(ran, [
    ['--scene', 'spec', '--record', '--out', 'S', '--keep'],
    ['--scene', 'questions', '--record', '--out', 'Q', '--keep'],
  ]);
});

test('the command: from existing footage by default, from a named take, or filmed fresh', () => {
  assert.deepStrictEqual(parseArgs([]), { record: false, keep: false, stillsOnly: false, take: undefined });
  assert.strictEqual(parseArgs(['--footage', 'docs/take-3']).take, path.resolve('docs/take-3'));
  assert.deepStrictEqual(parseArgs(['--record', '--keep']), { record: true, keep: true, stillsOnly: false, take: undefined });
  assert.throws(() => parseArgs(['--record', '--footage', 'x']), /neither/);
  assert.throws(() => parseArgs(['--wat']), /demo:cold-open-take/);
});
