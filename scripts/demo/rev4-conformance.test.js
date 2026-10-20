'use strict';
// Run: node --test scripts/demo/rev4-conformance.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SURFACES, THEMES, shotName, expectedShots, missingShots, epicBaseRef, walkthrough } = require('./rev4-conformance');

test('the demo covers the decision screen, the Ask form, the bead panel and Focus/Matrix/Dependencies, in Light and Dark Modern', () => {
  assert.deepStrictEqual(SURFACES.map((s) => s.key).sort(), ['ask-form', 'bead-panel', 'decision', 'dependencies', 'focus', 'matrix']);
  assert.deepStrictEqual(THEMES.map((t) => t.name), ['Light Modern', 'Dark Modern']);
});

test('shot names pair before with after by surface and theme, numbered in capture order', () => {
  assert.strictEqual(shotName('decision', 'light', 'before'), '01-decision-light-before.png');
  assert.strictEqual(shotName('decision', 'light', 'after'), '01-decision-light-after.png');
  assert.throws(() => shotName('graph', 'light', 'after'), /unknown surface/);
  const all = expectedShots();
  assert.strictEqual(all.length, SURFACES.length * THEMES.length * 2);
  assert.strictEqual(new Set(all).size, all.length, 'no two shots share a name');
  for (const f of expectedShots(['before'])) {
    assert.ok(all.includes(f.replace(/-before\.png$/, '-after.png')), `${f} has an after pair`);
  }
});

test('missingShots names every absent or empty screenshot, and nothing once all are there', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rev4-test-'));
  try {
    assert.strictEqual(missingShots(dir).length, expectedShots().length);
    for (const f of expectedShots()) fs.writeFileSync(path.join(dir, f), 'png');
    fs.writeFileSync(path.join(dir, shotName('matrix', 'dark', 'after')), '');
    assert.deepStrictEqual(missingShots(dir), [shotName('matrix', 'dark', 'after')]);
    fs.writeFileSync(path.join(dir, shotName('matrix', 'dark', 'after')), 'png');
    assert.deepStrictEqual(missingShots(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('before is the parent of the oldest commit naming a child of the epic', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[0] === 'log') {
      return ['aaa Something earlier (bw-qqqq.1)', 'bbb Times to the minute (bw-ypkh.4)', 'ccc Unrelated (bw-zanh)', 'ddd Decision screen (bw-ypkh.2)', ''].join('\n');
    }
    assert.deepStrictEqual(args, ['rev-parse', 'bbb^']);
    return 'base123\n';
  };
  assert.strictEqual(epicBaseRef(git), 'base123');
  assert.deepStrictEqual(calls[0], ['log', '--reverse', '--format=%H %s', 'HEAD']);
  assert.throws(() => epicBaseRef(() => 'aaa Only (bw-ypkhx.1)\n'), /no commit on HEAD names a child of bw-ypkh/);
});

test('the walkthrough pairs every shot as an image and states both commits and what to judge', () => {
  const md = walkthrough({ before: 'd5bcc6556d8f', after: '95f4071aaaaa' });
  for (const f of expectedShots()) assert.ok(md.includes(`(screenshots/${f})`), `${f} is linked`);
  assert.match(md, /`d5bcc65`/);
  assert.match(md, /`95f4071`/);
  assert.match(md, /Merge reads as the primary action/);
  assert.doesNotMatch(md, /Read off the decision screen/, 'no observations table without observations');
});

test('the walkthrough tabulates what was read off each build\'s decision screen', () => {
  const md = walkthrough(
    { before: 'a', after: 'b' },
    {
      before: { mergeClass: '', otherButtonClasses: ['', ''], rawLabelShown: true },
      after: { mergeClass: 'btn btn-primary', otherButtonClasses: ['btn btn-secondary', 'btn btn-secondary'], rawLabelShown: false },
    },
  );
  assert.match(md, /\| Merge button's classes \| `\(none\)` \| `btn btn-primary` \|/);
  assert.match(md, /\| A raw `dispatch-\*` label id on screen \| yes \| no \|/);
});
