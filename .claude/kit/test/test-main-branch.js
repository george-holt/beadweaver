#!/usr/bin/env node
'use strict';

/*
 * INTEGRATION tier (real git): the reader behind pickMainBranch (the decision table is test-pick-main-branch.js). The resolver (kit/hooks/lib/main-branch.js, bw-ktag): origin/HEAD target first, then local
 * main, then local master, else null. Real git, throwaway repos.
 *
 *   node kit/test/test-main-branch.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const { resolveMainBranch } = require(path.resolve(__dirname, '..', 'hooks', 'lib', 'main-branch.js'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-main-branch-'));
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** A repo whose only commit is on `branch`. */
function repoOn(name, branch) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  git(dir, ['init', '-q', '-b', branch]);
  git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init']);
  return dir;
}

/** A clone of `upstream` whose origin/HEAD points at `head` (set explicitly, as `git remote set-head` does). */
function cloneWithOriginHead(name, upstream, head) {
  const dir = path.join(root, name);
  git(root, ['clone', '-q', upstream, dir]);
  git(dir, ['remote', 'set-head', 'origin', head]);
  return dir;
}

let failed = 0;
function scenario(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

try {
  scenario('a repo with only main resolves main', () => {
    assert.strictEqual(resolveMainBranch(repoOn('only-main', 'main')), 'main');
  });

  scenario('a repo with only master resolves master', () => {
    assert.strictEqual(resolveMainBranch(repoOn('only-master', 'master')), 'master');
  });

  scenario('a repo with no origin/HEAD and neither main nor master resolves null', () => {
    assert.strictEqual(resolveMainBranch(repoOn('trunk', 'trunk')), null);
  });

  scenario('a directory that is not a repo resolves null', () => {
    const dir = path.join(root, 'plain');
    fs.mkdirSync(dir);
    assert.strictEqual(resolveMainBranch(dir), null);
  });

  scenario('origin/HEAD wins over the local probe: a clone of a master-default origin that also has a local main', () => {
    const up = repoOn('up-master', 'master');
    const clone = cloneWithOriginHead('clone-master', up, 'master');
    git(clone, ['branch', 'main']);
    assert.strictEqual(resolveMainBranch(clone), 'master');
  });

  scenario('origin/HEAD names a branch with a non-standard name', () => {
    const up = repoOn('up-trunk', 'trunk');
    const clone = cloneWithOriginHead('clone-trunk', up, 'trunk');
    assert.strictEqual(resolveMainBranch(clone), 'trunk');
  });

  scenario('a repo with both main and master and no origin/HEAD picks main (the same in every caller)', () => {
    const dir = repoOn('both', 'master');
    git(dir, ['branch', 'main']);
    assert.strictEqual(resolveMainBranch(dir), 'main');
  });

  scenario('the kit git-workspace helpers agree with the resolver on a repo with both branches (AC6)', () => {
    const { resolveBaseRef, resolveIntegrationBranch } = require(path.resolve(__dirname, '..', 'hooks', 'lib', 'git-workspace.js'));
    const dir = repoOn('both-ws', 'master');
    git(dir, ['branch', 'main']);
    assert.strictEqual(resolveIntegrationBranch(dir), 'main');
    assert.strictEqual(resolveBaseRef(dir), 'main');
    const up = repoOn('up-both', 'master');
    const clone = cloneWithOriginHead('clone-both', up, 'master');
    git(clone, ['branch', 'main']);
    assert.strictEqual(resolveIntegrationBranch(clone), 'master', 'origin/HEAD first, in the hooks as in the resolver');
    assert.strictEqual(resolveBaseRef(clone), 'master');
  });

  scenario('origin/HEAD pointing at a branch that exists nowhere falls back to the local probe', () => {
    const up = repoOn('up-main', 'main');
    const clone = cloneWithOriginHead('clone-main', up, 'main');
    git(clone, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gone']);
    assert.strictEqual(resolveMainBranch(clone), 'main');
  });

  scenario('a bead worktree resolves the same branch as its main checkout', () => {
    const up = repoOn('up-master2', 'master');
    const clone = cloneWithOriginHead('clone-master2', up, 'master');
    const wt = path.join(root, 'wt');
    git(clone, ['worktree', 'add', '-q', '-b', 'bead/x', wt]);
    assert.strictEqual(resolveMainBranch(wt), 'master');
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

if (failed > 0) {
  console.log(`${failed} scenario(s) failed`);
  process.exit(1);
}
console.log('all scenarios passed');
