'use strict';
// Run: node --test scripts/temp-workspace.test.js  (bw-qtsp)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HELPER = path.join(__dirname, 'temp-workspace.js');
const { tempWorkspace, removeTempWorkspace } = require(HELPER);

// A node child whose temp dir is `root`: it makes one temp workspace, prints its path, then runs `tail`.
function child(root, tail, env = {}) {
  const code = `const { tempWorkspace } = require(${JSON.stringify(HELPER)});
    const d = tempWorkspace('bw-tw-');
    require('fs').writeFileSync(require('path').join(d, 'f.txt'), 'x');
    console.log(d);
    ${tail}`;
  const base = { ...process.env };
  delete base.BW_KEEP_TEMP;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...base, TEMP: root, TMP: root, TMPDIR: root, ...env } });
  return { status: r.status, dir: r.stdout.trim().split(/\r?\n/)[0], stderr: r.stderr };
}

function withRoot(fn) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'twtest-'));
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('temp workspace: removed when the process finishes normally', () => {
  withRoot((root) => {
    const r = child(root, '');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.dir.startsWith(root), r.dir);
    assert.strictEqual(fs.existsSync(r.dir), false);
  });
});

test('temp workspace: removed when the process fails with an uncaught exception', () => {
  withRoot((root) => {
    const r = child(root, "throw new Error('boom');");
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /boom/);
    assert.strictEqual(fs.existsSync(r.dir), false);
  });
});

test('temp workspace: removed on process.exit(1)', () => {
  withRoot((root) => {
    const r = child(root, 'process.exit(1);');
    assert.strictEqual(r.status, 1);
    assert.strictEqual(fs.existsSync(r.dir), false);
  });
});

test('temp workspace: removed after an async failure (rejected promise)', () => {
  withRoot((root) => {
    const r = child(root, "setTimeout(() => Promise.reject(new Error('later')), 10);");
    assert.notStrictEqual(r.status, 0);
    assert.strictEqual(fs.existsSync(r.dir), false);
  });
});

test('temp workspace: BW_KEEP_TEMP=1 keeps it and prints the path', () => {
  withRoot((root) => {
    const r = child(root, "throw new Error('boom');", { BW_KEEP_TEMP: '1' });
    assert.strictEqual(fs.existsSync(path.join(r.dir, 'f.txt')), true);
    assert.ok(r.stderr.includes(r.dir), r.stderr);
  });
});

// Every runner (non-test script under scripts/) makes its bw-* temp folders through tempWorkspace, so the rules above
// apply to all of them: demos, the clean-install harness, check:package-activation, promote, the spikes.
// "no runner script creates a bw-* temp folder with a bare mkdtemp" moved to scripts/repo-rules.test.js, a unit file (bw-fmsy).

// macOS's os.tmpdir() is a link (/var -> /private/var), so a caller that resolved the path names it differently.
for (const [form, name] of [['plain', (d) => d], ['resolved', (d) => fs.realpathSync.native(d)]]) {
  test(`temp workspace: under a linked root, removeTempWorkspace takes the ${form} path`, () => {
    withRoot((root) => {
      const real = path.join(root, 'real');
      const link = path.join(root, 'link');
      fs.mkdirSync(real);
      fs.symlinkSync(real, link, 'junction'); // the type is ignored off Windows
      const dir = tempWorkspace('bw-tw-', { root: link });
      removeTempWorkspace(name(dir));
      assert.deepStrictEqual(fs.readdirSync(real), []);
    });
  });
}

test('temp workspace: removeTempWorkspace says so for a folder it does not own, not for one already removed', (t) => {
  withRoot((root) => {
    const said = t.mock.method(console, 'error', () => {});
    const dir = tempWorkspace('bw-tw-', { root });
    removeTempWorkspace(dir);
    removeTempWorkspace(dir);
    assert.strictEqual(said.mock.callCount(), 0);
    removeTempWorkspace(root);
    assert.strictEqual(said.mock.callCount(), 1);
    assert.ok(said.mock.calls[0].arguments[0].includes(root));
    assert.strictEqual(fs.existsSync(root), true);
  });
});

test('temp workspace: removeTempWorkspace removes it before exit', () => {
  withRoot((root) => {
    const r = child(root, `require(${JSON.stringify(HELPER)}).removeTempWorkspace(d); console.log(require('fs').existsSync(d));`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.existsSync(r.dir), false);
  });
});
