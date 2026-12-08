#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-claim-guard.js's per-session cache
 * (machineTranslate-0pdg.11, lib/guard-cache.js). Complements
 * test-bead-workspace.js's scenario 19 (which already re-verifies, against
 * the cached code path, that every EXCLUSION/CONFINEMENT decision row is
 * unchanged) with the acceptance criteria specific to caching itself: warm
 * calls are fast, invalidation is immediate (not TTL-dependent) for both
 * this session's own claim/release/abandon and another session's, and a
 * corrupt cache file degrades to a live query rather than throwing.
 *
 *   node kit/test/test-claim-guard-cache.js
 *
 * Exits non-zero if any scenario fails.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');
const guardCache = require(path.join(HOOKS_DIR, 'lib', 'guard-cache'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runGuard(sessionId, cwd, filePath) {
  const start = Date.now();
  const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim-guard.js')], {
    encoding: 'utf8',
    input: JSON.stringify({
      tool_name: 'Edit',
      session_id: sessionId,
      cwd,
      tool_input: { file_path: filePath },
    }),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
  const elapsedMs = Date.now() - start;
  return { stdout: out, elapsedMs };
}

function isDenied(result) {
  return result.stdout.trim() !== '' && JSON.parse(result.stdout).hookSpecificOutput.permissionDecision === 'deny';
}

function denyReason(result) {
  return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason;
}

function createBead(sandbox, title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out).id;
}

function claim(sandbox, id, sessionId, { withWorkspace = false } = {}) {
  const args = [path.join(HOOKS_DIR, 'bd-claim.js'), id];
  if (withWorkspace) args.push('--with-workspace');
  return execFileSync('node', args, {
    cwd: sandbox,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
}

function release(sandbox, id, sessionId) {
  return execFileSync(
    'node',
    [
      path.join(HOOKS_DIR, 'bd-session-release.js'),
      id,
      '--done=x',
      '--remaining=y',
      '--verification=z',
      '--blocker=w',
    ],
    { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId } }
  );
}

function showBead(sandbox, id) {
  const out = runBd(['show', id, '--json'], { cwd: sandbox }).out;
  return JSON.parse(out)[0];
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e.stack || e.message });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

let sandbox;

function setup() {
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-guard-cache-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'gc'],{ cwd: sandbox });
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function teardown() {
  try {
    const workspaceDir = resolveWorkspaceDir(sandbox);
    for (const f of [
      guardCache.cwdCacheFile(sandbox),
      guardCache.stampFile(workspaceDir),
      guardCache.dataCacheFile(workspaceDir),
    ]) {
      fs.rmSync(f, { force: true });
    }
  } catch {
    /* best effort -- these are outside the sandbox and never load-bearing for other tests */
  }
  try {
    git(['-C', sandbox, 'worktree', 'prune']);
  } catch {
    /* best effort */
  }
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750);
  } catch {
    /* best effort */
  }
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
      return;
    } catch (e) {
      if (attempt === 8) {
        console.warn(`(cleanup) could not remove sandbox ${sandbox}: ${e.message} -- leaving it behind`);
        return;
      }
      sleep(500);
    }
  }
}

function resolveWorkspaceDir(cwd) {
  const { out } = runBd(['where', '-C', cwd]);
  return (out || '').split(/\r?\n/)[0].trim();
}

function main() {
  setup();
  try {
    let bead1, bead1Wt;

    record('1. cold call succeeds and produces the correct decision', () => {
      bead1 = createBead(sandbox, 'Cache bead one', 'task');
      claim(sandbox, bead1, 'session-owner', { withWorkspace: true });
      bead1Wt = showBead(sandbox, bead1).metadata.git_worktree_path;

      // Foreign session, no ownership at all -> denied, naming bead1.
      const result = runGuard('session-stranger', sandbox, path.join(bead1Wt, 'foo.txt'));
      assert.ok(isDenied(result), 'expected a deny on the cold call');
      assert.ok(denyReason(result).includes(bead1), 'deny reason must name the worktree-owning bead');
    });

    record('2. warm call (same session, same workspace) is fast and gives the same decision', () => {
      const result = runGuard('session-stranger', sandbox, path.join(bead1Wt, 'foo.txt'));
      assert.ok(isDenied(result), 'warm call must still deny');
      assert.ok(denyReason(result).includes(bead1), 'warm deny reason must still name the bead');
      assert.ok(
        result.elapsedMs < 200,
        `warm call should be well under the 1.2s cold baseline (machineTranslate-0pdg.11 AC1: <200ms), got ${result.elapsedMs}ms`
      );
    });

    record('3. confinement decision (owner editing own worktree) is also cached and correct', () => {
      const inside = runGuard('session-owner', sandbox, path.join(bead1Wt, 'work.txt'));
      assert.strictEqual(inside.stdout, '', 'owner editing inside their own worktree must be allowed');

      const outside = runGuard('session-owner', sandbox, path.join(sandbox, 'README.md'));
      assert.ok(isDenied(outside), 'owner editing the main checkout outside their worktree must be denied');
      assert.ok(denyReason(outside).includes(bead1));

      // Repeat both -- warm path must agree.
      const insideWarm = runGuard('session-owner', sandbox, path.join(bead1Wt, 'work.txt'));
      assert.strictEqual(insideWarm.stdout, '');
      const outsideWarm = runGuard('session-owner', sandbox, path.join(sandbox, 'README.md'));
      assert.ok(isDenied(outsideWarm));
    });

    record('4. release invalidates immediately -- next call re-evaluates, not stale-allowed', () => {
      // Warm the cache for session-owner first.
      runGuard('session-owner', sandbox, path.join(bead1Wt, 'work.txt'));

      release(sandbox, bead1, 'session-owner');

      // Immediately after release, session-owner no longer owns bead1, but
      // bead1's worktree metadata is untouched -- editing inside it must now
      // be the EXCLUSION case (foreign worktree), not a stale ALLOW from the
      // pre-release cache.
      const result = runGuard('session-owner', sandbox, path.join(bead1Wt, 'work.txt'));
      assert.ok(isDenied(result), 'edit inside a just-released bead worktree must be denied, not stale-allowed');
      assert.ok(denyReason(result).includes(bead1));
      assert.ok(denyReason(result).includes('This session owns no Bead'), denyReason(result));
    });

    record('5. re-claim invalidates immediately -- confinement resumes without a stale ALLOW window', () => {
      claim(sandbox, bead1, 'session-owner-2');

      // A DIFFERENT bystander session, warmed against the pre-reclaim state
      // (bead1 unowned) in scenario 4, must not still see bead1 as
      // unowned/uninteresting now that session-owner-2 owns it again.
      const foreign = runGuard('session-stranger', sandbox, path.join(bead1Wt, 'foo.txt'));
      assert.ok(isDenied(foreign));
      assert.ok(denyReason(foreign).includes(bead1));
    });

    record(
      "5b. a SECOND session's fresh claim is picked up immediately by a session that already had a warm cache (AC5)",
      () => {
        // session-bystander warms its cache against the CURRENT state (no
        // bead2 yet) by making an unrelated, allowed edit first.
        const warmup = runGuard('session-bystander', sandbox, path.join(sandbox, 'README.md'));
        assert.strictEqual(warmup.stdout, '', 'sanity: bystander starts with nothing owned, main checkout allowed');

        // A different session now claims an entirely new Bead with its own
        // worktree -- this must bump the SHARED invalidation stamp, not just
        // something scoped to session-owner-3's own process.
        const bead2 = createBead(sandbox, 'Cache bead two', 'task');
        claim(sandbox, bead2, 'session-owner-3', { withWorkspace: true });
        const bead2Wt = showBead(sandbox, bead2).metadata.git_worktree_path;

        // session-bystander, still on its old warm cache, must NOT be
        // allowed to edit inside bead2's brand-new worktree -- a stale
        // worktree index would show no candidates yet and wrongly allow it.
        const result = runGuard('session-bystander', sandbox, path.join(bead2Wt, 'newfile.txt'));
        assert.ok(isDenied(result), 'a second session claiming a new bead must be visible on the very next call');
        assert.ok(denyReason(result).includes(bead2));
      }
    );

    record('6. corrupt cache file degrades to a live query instead of throwing', () => {
      const workspaceDir = resolveWorkspaceDir(sandbox);
      const dataFile = guardCache.dataCacheFile(workspaceDir);
      assert.ok(fs.existsSync(dataFile), 'sanity: a guard-data cache file should exist by now');
      fs.writeFileSync(dataFile, '{not valid json, truncated');

      // Must still produce a correct decision, not crash / hang / mis-deny.
      const result = runGuard('session-owner-2', sandbox, path.join(sandbox, 'README.md'));
      assert.ok(isDenied(result), 'confinement must still be enforced after a corrupt cache file');
      assert.ok(denyReason(result).includes(bead1));

      // And the cache file must have been rewritten as valid JSON by the
      // live-query fallback, not left corrupt.
      assert.doesNotThrow(
        () => JSON.parse(fs.readFileSync(dataFile, 'utf8')),
        `${dataFile} should be valid JSON again`
      );
    });

    record('7. unrelated edits stay uncached-relevant and always allowed (no regression from caching)', () => {
      const outside = fs.realpathSync(os.tmpdir());
      const result = runGuard('session-owner-2', sandbox, path.join(outside, 'nothing-to-do-with-this.txt'));
      assert.strictEqual(result.stdout, '');
    });

    record(
      '8. a release run from a SEPARATE physical copy of the hooks (a bead worktree\'s own ' +
        '.claude/kit, a different __dirname) still invalidates the cache the primary copy reads ' +
        'immediately, not after the TTL (bw-jyfg)',
      () => {
        // session-owner-2 owns bead1 since scenario 5; warm its cache first.
        runGuard('session-owner-2', sandbox, path.join(bead1Wt, 'work.txt'));

        // A second, independent checkout of hooks/ -- stands in for a bead
        // worktree's own copy of .claude/kit/hooks, which has a different
        // __dirname from HOOKS_DIR but resolves the exact same workspaceDir.
        const secondCopy = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-guard-cache-copy-'));
        try {
          fs.cpSync(HOOKS_DIR, secondCopy, { recursive: true });

          // Release from that SECOND copy -- exactly what bd-session-release.js
          // run with cwd inside a bead worktree does.
          execFileSync(
            'node',
            [
              path.join(secondCopy, 'bd-session-release.js'),
              bead1,
              '--done=x',
              '--remaining=y',
              '--verification=z',
              '--blocker=w',
            ],
            { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-owner-2' } }
          );

          // The PRIMARY copy's guard (HOOKS_DIR) must see the invalidation on
          // its very next call -- not a stale ALLOW/deny-as-owner carried over
          // from before the release, and not dependent on DATA_TTL_MS expiring.
          const result = runGuard('session-owner-2', sandbox, path.join(bead1Wt, 'work.txt'));
          assert.ok(
            isDenied(result),
            'a release from a second physical copy of the hooks must invalidate the cache the primary copy reads immediately'
          );
          assert.ok(denyReason(result).includes(bead1));
          assert.ok(denyReason(result).includes('This session owns no Bead'), denyReason(result));
        } finally {
          fs.rmSync(secondCopy, { recursive: true, force: true });
        }
      }
    );

    record(
      '9. release, deny (caches owned=[]), then bd-claim.js --force: the very next Edit in the worktree is allowed (bw-mpen AC1)',
      () => {
        // Scenario 8 left bead1 released by session-owner-2; its worktree is untouched.
        const denied = runGuard('session-owner-2', sandbox, path.join(bead1Wt, 'work.txt'));
        assert.ok(isDenied(denied), 'sanity: a released bead worktree is denied');
        assert.ok(denyReason(denied).includes('This session owns no Bead'), denyReason(denied));

        execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), bead1, '--force'], {
          cwd: sandbox,
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'session-owner-2' },
        });
        assert.strictEqual(showBead(sandbox, bead1).metadata.claude_session_id, 'session-owner-2');

        const allowed = runGuard('session-owner-2', sandbox, path.join(bead1Wt, 'work.txt'));
        assert.strictEqual(
          allowed.stdout,
          '',
          'after a --force re-claim the guard must allow the owner: ' + (allowed.stdout && denyReason(allowed))
        );
      }
    );

    record(
      '10. the claim bumps the stamp under the key the guard reads, whatever the case and slash spelling of the repo path (bw-mpen AC2)',
      () => {
        const workspaceDir = resolveWorkspaceDir(sandbox);
        // Case and backslash spellings name the same directory only where the filesystem folds them (Windows).
        // On Linux a backslash is a filename character and /TMP is another directory, so there is no variant to test.
        const variants =
          process.platform === 'win32'
            ? [
                workspaceDir.replace(/\//g, '\\'),
                workspaceDir.replace(/\\/g, '/').toUpperCase(),
                workspaceDir.replace(/\\/g, '/').toLowerCase(),
              ]
            : [workspaceDir];
        for (const v of variants) {
          assert.strictEqual(
            guardCache.stampFile(v),
            guardCache.stampFile(workspaceDir),
            `stampFile(${v}) must resolve to the same file as stampFile(${workspaceDir})`
          );
          assert.strictEqual(guardCache.dataCacheFile(v), guardCache.dataCacheFile(workspaceDir));
        }
        // Bumping through any spelling is visible through every other spelling.
        const before = guardCache.currentStamp(workspaceDir);
        sleep(30);
        guardCache.bumpInvalidation(variants[0]);
        for (const v of [workspaceDir, ...variants]) {
          assert.notStrictEqual(guardCache.currentStamp(v), before, `currentStamp(${v}) must see the bump`);
        }
      }
    );
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();
