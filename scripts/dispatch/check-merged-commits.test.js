'use strict';
// Run: node --test scripts/dispatch/check-merged-commits.test.js
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'check-merged-commits.js');

/** A scratch repo whose only branch is `branch`. */
function repoOn(branch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-cmc-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '-q', '-b', branch);
  git('commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

test('bw-ktag AC5: with no --main, the integration ref is named for the repo\'s own default branch (master)', () => {
  const dir = repoOn('master');
  try {
    const r = spawnSync(process.execPath, [SCRIPT, '--repo', dir], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, /refs\/beadweaver\/master does not exist/);
    assert.doesNotMatch(r.stderr, /refs\/beadweaver\/main\b/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an explicit --main still wins over the repo\'s default branch', () => {
  const dir = repoOn('master');
  try {
    const r = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--main', 'trunk'], { encoding: 'utf8' });
    assert.match(r.stderr, /refs\/beadweaver\/trunk does not exist/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
