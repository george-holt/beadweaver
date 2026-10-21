'use strict';
// Run: node --test scripts/sweep-temp.test.js  (bw-qtsp)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { sweep, parseArgs } = require('./sweep-temp.js');

const HOUR = 3600 * 1000;
const NOW = Date.now();

// A fake temp dir: bw-* folders whose every entry was last written `ageH` hours ago, plus things the sweep must ignore.
function fixture(fn) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sweeptest-'));
  const folder = (name, ageH, { recentFile } = {}) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'sub', 'data.bin'), Buffer.alloc(1000));
    const t = new Date(NOW - ageH * HOUR);
    fs.utimesSync(path.join(dir, 'sub', 'data.bin'), t, t);
    if (recentFile) fs.writeFileSync(path.join(dir, 'sub', 'fresh.txt'), 'x'); // written now
    fs.utimesSync(path.join(dir, 'sub'), t, t);
    fs.utimesSync(dir, t, t);
    return dir;
  };
  try {
    fn(root, folder);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('sweep lists bw-* folders older than the age with their total size, and deletes nothing without apply', () => {
  fixture((root, folder) => {
    const old1 = folder('bw-old-one', 48);
    const old2 = folder('bw-old-two', 30);
    folder('bw-recent', 2);
    folder('other-old', 48); // not bw-*
    fs.writeFileSync(path.join(root, 'bw-a-file.log'), 'x'); // not a folder
    const template = folder('bw-extest-template', 48); // the demos' storage template, kept on purpose
    const r = sweep({ root, ageMs: 24 * HOUR, now: NOW, commandLines: [] });
    assert.deepStrictEqual(r.candidates.map((c) => c.path).sort(), [old1, old2].sort());
    assert.deepStrictEqual(r.skipped.kept.map((k) => k.path), [template]);
    assert.strictEqual(r.totalBytes, 2000);
    assert.deepStrictEqual(r.deleted, []);
    assert.ok(fs.existsSync(old1) && fs.existsSync(old2));
  });
});

test('sweep --apply deletes only the old, unused folders', () => {
  fixture((root, folder) => {
    const old = folder('bw-old', 48);
    const recent = folder('bw-recent', 1);
    const r = sweep({ root, ageMs: 24 * HOUR, now: NOW, commandLines: [], apply: true });
    assert.deepStrictEqual(r.deleted, [old]);
    assert.strictEqual(fs.existsSync(old), false);
    assert.strictEqual(fs.existsSync(recent), true);
  });
});

test('sweep never deletes a folder written within the age window, even when only a file deep inside is new', () => {
  fixture((root, folder) => {
    const touched = folder('bw-old-but-touched', 48, { recentFile: true });
    const r = sweep({ root, ageMs: 24 * HOUR, now: NOW, commandLines: [], apply: true });
    assert.deepStrictEqual(r.candidates, []);
    assert.deepStrictEqual(r.skipped.recent.map((s) => s.path), [touched]);
    assert.strictEqual(fs.existsSync(touched), true);
  });
});

test('sweep never deletes a folder whose path appears in a running process\'s command line', () => {
  fixture((root, folder) => {
    const used = folder('bw-in-use', 48);
    const inner = folder('bw-in-use-inner', 48);
    const free = folder('bw-free', 48);
    // Either slash style, any case, the folder itself or a path inside it.
    const commandLines = [
      `"C:\\Program Files\\Code.exe" --user-data-dir=${used.toUpperCase()}`,
      `node x.js ${inner.replace(/\\/g, '/')}/sub/data.bin`,
    ];
    const r = sweep({ root, ageMs: 24 * HOUR, now: NOW, commandLines, apply: true });
    assert.deepStrictEqual(r.deleted, [free]);
    assert.deepStrictEqual(r.skipped.inUse.map((s) => s.path).sort(), [used, inner].sort());
    assert.ok(fs.existsSync(used) && fs.existsSync(inner));
    assert.strictEqual(fs.existsSync(free), false);
  });
});

test('a folder is not protected by a command line naming a longer sibling (bw-x vs bw-x2)', () => {
  fixture((root, folder) => {
    const a = folder('bw-x', 48);
    folder('bw-x2', 48);
    const r = sweep({ root, ageMs: 24 * HOUR, now: NOW, commandLines: [`node ${path.join(root, 'bw-x2')}`] });
    assert.deepStrictEqual(r.candidates.map((c) => c.path), [a]);
  });
});

test('the age is configurable: --age in hours, default 24', () => {
  assert.strictEqual(parseArgs([]).ageMs, 24 * HOUR);
  assert.strictEqual(parseArgs(['--age', '6']).ageMs, 6 * HOUR);
  assert.strictEqual(parseArgs(['--apply']).apply, true);
  assert.throws(() => parseArgs(['--age', 'x']));
  fixture((root, folder) => {
    const mid = folder('bw-mid', 10);
    assert.deepStrictEqual(sweep({ root, ageMs: 24 * HOUR, now: NOW, commandLines: [] }).candidates, []);
    assert.deepStrictEqual(sweep({ root, ageMs: 6 * HOUR, now: NOW, commandLines: [] }).candidates.map((c) => c.path), [mid]);
  });
});

test('the CLI lists without deleting, and deletes with --apply', () => {
  fixture((root, folder) => {
    const old = folder('bw-cli-old', 48);
    const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, 'sweep-temp.js'), '--root', root, ...a], { encoding: 'utf8' });
    const list = run();
    assert.strictEqual(list.status, 0, list.stderr);
    assert.ok(list.stdout.includes('bw-cli-old'), list.stdout);
    assert.match(list.stdout, /1 folder/);
    assert.strictEqual(fs.existsSync(old), true);
    const apply = run('--apply');
    assert.strictEqual(apply.status, 0, apply.stderr);
    assert.strictEqual(fs.existsSync(old), false);
  });
});
