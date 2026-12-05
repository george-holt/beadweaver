#!/usr/bin/env node
'use strict';

/*
 * bw-ruga: bd-claim.js refuses a task/feature/bug whose acceptance_criteria field is empty, where the
 * repo's kit config requireAcceptance asks for it; says where to put them (and, when the description
 * has an "Acceptance criteria" heading, to copy it); epics and decisions are exempt; a repo whose
 * config does not ask is untouched.
 *
 *   node kit/test/test-claim-acceptance.js
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');

const git = (args) => spawnSync('git', args, { encoding: 'utf8' });

function makeSandbox(config) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-claimac-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', dir]);
  git(['-C', dir, 'config', 'user.email', 't@example.com']);
  git(['-C', dir, 'config', 'user.name', 'T']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(['-C', dir, 'add', '.']);
  git(['-C', dir, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ca'],{ cwd: dir });
  if (config) {
    fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify(config));
  }
  return dir;
}

function create(dir, type, extra = []) {
  return JSON.parse(runBd(['create', '--title=t', `--type=${type}`, '--json', ...extra], { cwd: dir }).out).id;
}

function claim(dir, id, sid) {
  const r = spawnSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid },
  });
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}` };
}

const failures = [];
function record(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

const dirs = [];
function main() {
  const strict = makeSandbox({ requireAcceptance: ['task', 'feature', 'bug'] });
  const plain = makeSandbox(null);
  dirs.push(strict, plain);

  record('1. a task with an empty acceptance_criteria is refused, naming bd update --acceptance', () => {
    const id = create(strict, 'task');
    const r = claim(strict, id, 's1');
    assert.ok(!r.ok, 'claim should refuse');
    assert.match(r.text, /no acceptance criteria/);
    assert.match(r.text, new RegExp(`bd update ${id} --acceptance`));
    assert.ok(!/Acceptance criteria" section/.test(r.text), 'no heading, so no copy hint');
  });

  record('2. with an "Acceptance criteria" heading in the description, the message says to copy it into the field', () => {
    const id = create(strict, 'feature', ['--description', 'Why.\n\n## Acceptance criteria\n\n1. it works']);
    const r = claim(strict, id, 's2');
    assert.ok(!r.ok);
    assert.match(r.text, /"Acceptance criteria" section: copy that text/);
    assert.match(r.text, new RegExp(`bd update ${id} --acceptance`));
  });

  record('3. a bead with the field set is claimed as before', () => {
    const id = create(strict, 'task', ['--acceptance', '1. it works']);
    const r = claim(strict, id, 's3');
    assert.ok(r.ok, r.text);
    assert.match(r.text, /^Claimed /);
  });

  record('4. an epic with no criteria is claimed', () => {
    for (const type of ['epic']) {
      const r = claim(strict, create(strict, type), `s4-${type}`);
      assert.ok(r.ok, `${type}: ${r.text}`);
    }
  });

  record('5. a repo whose kit config does not ask is untouched', () => {
    const r = claim(plain, create(plain, 'task'), 's5');
    assert.ok(r.ok, r.text);
  });
}

try {
  main();
} finally {
  for (const d of dirs) {
    try { runBd(['dolt', 'stop'], { cwd: d }); } catch { /* best effort */ }
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
if (failures.length) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
