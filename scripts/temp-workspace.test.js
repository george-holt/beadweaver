'use strict';
// Run: node --test scripts/temp-workspace.test.js  (bw-qtsp)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HELPER = path.join(__dirname, 'temp-workspace.js');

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
test('temp workspace: no runner script creates a bw-* temp folder with a bare mkdtemp', () => {
  const find = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : find(p);
    return e.name.endsWith('.js') && !e.name.endsWith('.test.js') && p !== HELPER ? [p] : [];
  });
  const bare = [];
  for (const file of find(__dirname)) {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/mkdtemp(Sync)?\(.*['"`]bw-/.test(line)) bare.push(`${path.relative(__dirname, file)}:${i + 1}`);
    });
  }
  assert.deepStrictEqual(bare, [], 'use tempWorkspace() from scripts/temp-workspace.js');
});

test('temp workspace: removeTempWorkspace removes it before exit', () => {
  withRoot((root) => {
    const r = child(root, `require(${JSON.stringify(HELPER)}).removeTempWorkspace(d); console.log(require('fs').existsSync(d));`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.existsSync(r.dir), false);
  });
});
