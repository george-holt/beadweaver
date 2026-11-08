#!/usr/bin/env node
'use strict';

/*
 * bw-mjzh.4 (was bw-vftd): a new bead branch is cut from the integration ref refs/beadweaver/<base>, not from a
 * local main that lags it, and no fetch ever runs. Real git (a bare origin), real bd-claim.js. Re-runnable at any time:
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
const { resolveStartPoint } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

const { record, results } = makeRecorder();

function claim(sandbox, id) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: `claim-base-${process.pid}` },
  });
}

/* Gives the sandbox a bare origin with master pushed. */
function withOrigin(sandbox) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-claim-base-origin-'));
  const remote = path.join(root, 'remote.git').replace(/\\/g, '/');
  git(['init', '-q', '--bare', remote]);
  git(['-C', sandbox, 'remote', 'add', 'origin', remote]);
  git(['-C', sandbox, 'push', '-q', 'origin', 'master']);
  return { remote, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/* Puts refs/beadweaver/master `n` commits ahead of local master, without moving local master. Returns the ref's tip. */
function refAhead(sandbox, n) {
  const here = git(['-C', sandbox, 'rev-parse', 'master']).trim();
  git(['-C', sandbox, 'checkout', '-q', '--detach', 'master']);
  for (let i = 0; i < n; i++) {
    fs.writeFileSync(path.join(sandbox, `landed${i}.txt`), String(i));
    git(['-C', sandbox, 'add', '.']);
    git(['-C', sandbox, 'commit', '-q', '-m', `landed ${i}`]);
  }
  const tip = git(['-C', sandbox, 'rev-parse', 'HEAD']).trim();
  git(['-C', sandbox, 'update-ref', 'refs/beadweaver/master', tip]);
  git(['-C', sandbox, 'checkout', '-q', 'master']);
  assert.strictEqual(git(['-C', sandbox, 'rev-parse', 'master']).trim(), here, 'setup: local master did not move');
  return tip;
}

const fetchHead = (sandbox) => path.join(sandbox, '.git', 'FETCH_HEAD');

function main() {
  const sandbox = H.setup('bd-claim-base-test-');
  try {
    record('AC2: resolveStartPoint cuts from refs/beadweaver/master when present, and no fetch runs', () => {
      const o = withOrigin(sandbox);
      const tip = refAhead(sandbox, 3);
      const start = resolveStartPoint(sandbox);
      assert.strictEqual(start.ref, tip);
      assert.match(start.note, /cut from refs\/beadweaver\/master/);
      assert.ok(!fs.existsSync(fetchHead(sandbox)), 'a fetch ran (FETCH_HEAD exists)');
      git(['-C', sandbox, 'update-ref', '-d', 'refs/beadweaver/master']);
      git(['-C', sandbox, 'remote', 'remove', 'origin']);
      o.cleanup();
    });

    record('bw-fegj AC1: resolveStartPoint cuts from local master when it descends from a stale ref', () => {
      const stale = git(['-C', sandbox, 'rev-parse', 'HEAD']).trim();
      git(['-C', sandbox, 'update-ref', 'refs/beadweaver/master', stale]);
      fs.writeFileSync(path.join(sandbox, 'newer.txt'), 'x');
      git(['-C', sandbox, 'add', '.']);
      git(['-C', sandbox, 'commit', '-q', '-m', 'merged outside the queue']);
      const start = resolveStartPoint(sandbox);
      assert.strictEqual(start.ref, 'master');
      git(['-C', sandbox, 'update-ref', '-d', 'refs/beadweaver/master']);
    });

    record('AC2: resolveStartPoint cuts from local master with a note when the ref is absent and there is an origin; no fetch', () => {
      const o = withOrigin(sandbox);
      const start = resolveStartPoint(sandbox);
      assert.strictEqual(start.ref, 'master');
      assert.match(start.note, /refs\/beadweaver\/master does not exist/);
      assert.ok(!fs.existsSync(fetchHead(sandbox)), 'a fetch ran (FETCH_HEAD exists)');
      git(['-C', sandbox, 'remote', 'remove', 'origin']);
      o.cleanup();
    });

    record('AC2: no origin and no ref -> local master, no note', () => {
      assert.deepStrictEqual(resolveStartPoint(sandbox), { ref: 'master', note: null });
    });

    record('bd-claim cuts bead/<id> at the ref when local master is behind it', () => {
      const tip = refAhead(sandbox, 2);
      const id = createBead(sandbox, 'Claim from a lagging main', 'task');
      const out = claim(sandbox, id);
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      assert.strictEqual(git(['-C', wt, 'rev-parse', 'HEAD']).trim(), tip, out);
      assert.ok(fs.existsSync(path.join(wt, 'landed1.txt')));
      assert.ok(/Base: cut from refs\/beadweaver\/master/.test(out), `claim output should say where it cut from; got: ${out}`);
      H.discardWorkspace(sandbox, wt, `bead/${id}`);
      git(['-C', sandbox, 'update-ref', '-d', 'refs/beadweaver/master']);
    });

    record('bd-claim with no origin and no ref cuts from local master, no base note', () => {
      const id = createBead(sandbox, 'Claim with no origin', 'task');
      const out = claim(sandbox, id);
      const wt = showBead(sandbox, id).metadata.git_worktree_path;
      assert.strictEqual(git(['-C', wt, 'rev-parse', 'HEAD']).trim(), git(['-C', sandbox, 'rev-parse', 'master']).trim());
      assert.ok(!/Base:/.test(out), out);
      H.discardWorkspace(sandbox, wt, `bead/${id}`);
    });
  } finally {
    H.teardown(sandbox);
  }
  process.exit(H.finish(results));
}

main();
