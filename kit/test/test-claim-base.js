#!/usr/bin/env node
'use strict';

/*
 * bw-vftd: a new bead branch is cut from origin's freshly fetched main, not from a local main that lags it.
 * Real git (a bare origin plus a second clone that advances it), real bd-claim.js. Re-runnable at any time:
 *
 *   node kit/test/test-claim-base.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const H = require('./bead-workspace-helpers');
const { HOOKS_DIR, git, createBead, showBead, makeRecorder } = H;

const { record, results } = makeRecorder();

function claim(sandbox, id) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: `claim-base-${process.pid}` },
  });
}

/* Gives the sandbox a bare origin, pushes master, and lands `n` commits on origin/master through a second clone. */
function originAhead(sandbox, n) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-claim-base-origin-'));
  const remote = path.join(root, 'remote.git').replace(/\\/g, '/');
  git(['init', '-q', '--bare', remote]);
  git(['-C', sandbox, 'remote', 'add', 'origin', remote]);
  git(['-C', sandbox, 'push', '-q', 'origin', 'master']);
  const other = path.join(root, 'other').replace(/\\/g, '/');
  git(['clone', '-q', remote, other]);
  git(['-C', other, 'config', 'user.email', 'test@example.com']);
  git(['-C', other, 'config', 'user.name', 'Test']);
  for (let i = 0; i < n; i++) {
    fs.writeFileSync(path.join(other, `new${i}.txt`), String(i));
    git(['-C', other, 'add', '.']);
    git(['-C', other, 'commit', '-q', '-m', `origin commit ${i}`]);
  }
  git(['-C', other, 'push', '-q', 'origin', 'master']);
  return { remote, tip: git(['-C', other, 'rev-parse', 'HEAD']).trim(), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function main() {
  const sandbox = H.setup('bd-claim-base-test-');
  try {
    record('AC1: bd-claim cuts bead/<id> at origin main when local main is behind', () => {
      const o = originAhead(sandbox, 3);
      const id = createBead(sandbox, 'Claim from a lagging main', 'task');
      const out = claim(sandbox, id);
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      assert.strictEqual(git(['-C', wt, 'rev-parse', 'HEAD']).trim(), o.tip, out);
      assert.ok(fs.existsSync(path.join(wt, 'new2.txt')));
      assert.ok(/Base: cut from origin\/master/.test(out), `claim output should say where it cut from; got: ${out}`);
      H.discardWorkspace(sandbox, wt, `bead/${id}`);
      git(['-C', sandbox, 'remote', 'remove', 'origin']);
      o.cleanup();
    });

    record('AC3: no origin -> cut from local main, no base note', () => {
      const id = createBead(sandbox, 'Claim with no origin', 'task');
      const out = claim(sandbox, id);
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      assert.strictEqual(git(['-C', wt, 'rev-parse', 'HEAD']).trim(), git(['-C', sandbox, 'rev-parse', 'master']).trim());
      assert.ok(!/Base:/.test(out), out);
      H.discardWorkspace(sandbox, wt, `bead/${id}`);
    });

    record('AC4: fetch failure -> falls back to local main, reports it, claim succeeds', () => {
      const o = originAhead(sandbox, 2);
      git(['-C', sandbox, 'remote', 'set-url', 'origin', path.join(o.remote, 'does-not-exist').replace(/\\/g, '/')]);
      const id = createBead(sandbox, 'Claim with an unreachable origin', 'task');
      const out = claim(sandbox, id);
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      assert.strictEqual(git(['-C', wt, 'rev-parse', 'HEAD']).trim(), git(['-C', sandbox, 'rev-parse', 'master']).trim());
      assert.ok(/could not fetch origin master/.test(out), `claim output should report the fallback; got: ${out}`);
      H.discardWorkspace(sandbox, wt, `bead/${id}`);
      git(['-C', sandbox, 'remote', 'remove', 'origin']);
      o.cleanup();
    });
  } finally {
    H.teardown(sandbox);
  }
  process.exit(H.finish(results));
}

main();
