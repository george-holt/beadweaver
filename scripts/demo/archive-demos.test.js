'use strict';
// Run: node --test scripts/demo/archive-demos.test.js  (bw-vbsy.5)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { classify, copyAndVerify } = require('./archive-demos.js');

test('a bead folder and a named epic folder go; the two top pages and the film scripts stay', () => {
  assert.strictEqual(classify('bw-abcd/walkthrough.md'), 'archive');
  assert.strictEqual(classify('bw-abcd/screenshots/01.png'), 'archive');
  assert.strictEqual(classify('capacity/recording.mp4'), 'archive');
  assert.strictEqual(classify('README.md'), 'keep');
  assert.strictEqual(classify('narration-directing.md'), 'keep');
  assert.strictEqual(classify('flagship/script.md'), 'keep');
  assert.strictEqual(classify('explainer/slides/01-opening-title.png'), 'keep');
  assert.strictEqual(classify('cold-open/stills/shot1-small-spec.png'), 'keep');
});

test('a film folder keeps its sources but not its generated narration or video', () => {
  assert.strictEqual(classify('flagship-dale/narration/01-cold-open.wav'), 'archive');
  assert.strictEqual(classify('flagship/take-8/recording.mp4'), 'archive');
  assert.strictEqual(classify('cold-open/film.mp4'), 'archive');
  assert.strictEqual(classify('flagship/take-8/recording.srt'), 'keep');
  assert.strictEqual(classify('explainer/narration/manifest.json'), 'keep');
});

test('make-tests-pass keeps its script and archives its takes; the own-voice clips are not generated', () => {
  assert.strictEqual(classify('make-tests-pass/script.md'), 'keep');
  assert.strictEqual(classify('make-tests-pass/take-3-end.png'), 'archive');
  assert.strictEqual(classify('logo/recording.mp4'), 'archive');
});

test('capacity-overrides is an input the tests read, so it stays whole', () => {
  assert.strictEqual(classify('capacity-overrides/dale-ending.json'), 'keep');
  assert.strictEqual(classify('capacity-overrides/window-running-out.json'), 'keep');
});

function scratch() {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-archive-demos-'));
}

test('copyAndVerify copies each file under the same relative path and reports what it read back', () => {
  const repo = scratch();
  const dest = scratch();
  try {
    fs.mkdirSync(path.join(repo, 'docs', 'demos', 'bw-x', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'demos', 'bw-x', 'walkthrough.md'), 'hello');
    fs.writeFileSync(path.join(repo, 'docs', 'demos', 'bw-x', 'screenshots', '01.png'), Buffer.from([1, 2, 3, 4]));
    const r = copyAndVerify(repo, ['bw-x/walkthrough.md', 'bw-x/screenshots/01.png'], dest);
    assert.deepStrictEqual(r, { files: 2, bytes: 9 });
    assert.strictEqual(fs.readFileSync(path.join(dest, 'bw-x', 'walkthrough.md'), 'utf8'), 'hello');
    assert.deepStrictEqual([...fs.readFileSync(path.join(dest, 'bw-x', 'screenshots', '01.png'))], [1, 2, 3, 4]);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
  }
});

test('copyAndVerify refuses a file it cannot read: nothing may be removed after that', () => {
  const repo = scratch();
  const dest = scratch();
  try {
    assert.throws(() => copyAndVerify(repo, ['bw-gone/a.png'], dest), /ENOENT/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
  }
});
