#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the unpushed-integration-branch trust-base
 * warning in bd-session-recover.js (machineTranslate-qrp6.4): checkRemotes()
 * only asks whether a git remote is *configured*, not whether the
 * integration branch (master/main) has actually reached it. This exercises
 * checkUnpushedIntegrationBranch(), which compares local master against the
 * cached refs/remotes/origin/master tracking ref -- a local-only proxy, no
 * network call. Builds a throwaway sandbox with a real bare "origin", drives
 * the real script over stdin the way Claude Code does, and tears the
 * sandbox down. Re-runnable:
 *
 *   node kit/test/test-session-recover-unpushed.js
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

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runRecover(cwd, sessionId) {
  const out = execFileSync('node', [path.join(HOOKS_DIR, 'bd-session-recover.js')], {
    encoding: 'utf8',
    input: JSON.stringify({ session_id: sessionId, cwd }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return out;
}

function additionalContext(stdout) {
  if (stdout === '') return '';
  return JSON.parse(stdout).hookSpecificOutput.additionalContext;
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

let root, bareOrigin, sandbox;

function commit(cwd, filename, contents, epochSeconds) {
  fs.writeFileSync(path.join(cwd, filename), contents);
  git(['-C', cwd, 'add', filename]);
  const env = { ...process.env };
  if (epochSeconds) {
    const iso = new Date(epochSeconds * 1000).toISOString();
    env.GIT_AUTHOR_DATE = iso;
    env.GIT_COMMITTER_DATE = iso;
  }
  git(['-C', cwd, 'commit', '-q', '-m', `commit ${filename}`], { env });
}

function setup() {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-recover-unpushed-test-')).replace(/\\/g, '/');
  bareOrigin = path.join(root, 'origin.git');
  sandbox = path.join(root, 'work');

  git(['init', '-q', '--bare', '-b', 'master', bareOrigin]);
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  git(['-C', sandbox, 'remote', 'add', 'origin', bareOrigin]);

  commit(sandbox, 'README.md', 'sandbox\n');

  // bd init commits .beads/ into git, so it must land -- and be pushed --
  // before any test does a hard reset to origin/master; otherwise the reset
  // would revert the working tree to before .beads existed and wipe the
  // Dolt database out from under the later scenarios.
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'sr'],{ cwd: sandbox });
  // Keep checkRemotes()'s unrelated Dolt-remote-presence warning out of these
  // scenarios so only the unpushed-branch check under test is asserted on.
  runBd(['dolt', 'remote', 'add', 'origin', 'https://example.invalid/dolt'], { cwd: sandbox });

  git(['-C', sandbox, 'push', '-q', 'origin', 'master']);
}

function teardown() {
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
  } catch {
    /* best effort */
  }
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      return;
    } catch (e) {
      if (attempt === 8) {
        console.warn(`(cleanup) could not remove sandbox ${root}: ${e.message} -- leaving it behind`);
        return;
      }
      execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 500)']);
    }
  }
}

function main() {
  setup();
  try {
    record('1. local master matches pushed origin/master: no warning', () => {
      const out = runRecover(sandbox, 'session-none');
      assert.strictEqual(out, '', 'up to date with origin -- hook must be silent');
    });

    record('2. unpushed commit younger than the grace window: no warning yet', () => {
      commit(sandbox, 'recent.txt', 'fresh work\n'); // no explicit date -- "now"
      const out = runRecover(sandbox, 'session-none');
      assert.strictEqual(out, '', 'unpushed commit is brand new -- must not fire immediately');
    });

    record('3. oldest unpushed commit older than 24h: warning names branch, count, hours, repair', () => {
      // Replace the recent commit with one explicitly backdated 30h, so its
      // age crosses STALE_UNPUSHED_MS deterministically instead of racing
      // real wall-clock time against the 24h threshold.
      git(['-C', sandbox, 'reset', '-q', '--hard', 'origin/master']);
      const thirtyHoursAgo = Math.floor(Date.now() / 1000) - 30 * 60 * 60;
      commit(sandbox, 'stale.txt', 'stale unpushed work\n', thirtyHoursAgo);

      const out = runRecover(sandbox, 'session-none');
      const ctx = additionalContext(out);
      assert.ok(ctx.includes('Trust-base warning'), 'must be flagged as a trust-base warning');
      assert.ok(ctx.includes('local master is 1 commit(s) ahead of refs/remotes/origin/master'), `unexpected context: ${ctx}`);
      assert.ok(ctx.includes('oldest unpushed for 30h') || ctx.includes('oldest unpushed for 29h'), `unexpected context: ${ctx}`);
      assert.ok(ctx.includes('git push origin master'), 'must name the repair command');
    });

    record('4. pushing clears the warning', () => {
      git(['-C', sandbox, 'push', '-q', 'origin', 'master']);
      const out = runRecover(sandbox, 'session-none');
      assert.strictEqual(out, '', 'after push, local matches the tracking ref again -- must be silent');
    });

    record('5. no origin remote at all: fails open, no warning from this check', () => {
      git(['-C', sandbox, 'remote', 'remove', 'origin']);
      const thirtyHoursAgo = Math.floor(Date.now() / 1000) - 30 * 60 * 60;
      commit(sandbox, 'orphan.txt', 'no remote to compare against\n', thirtyHoursAgo);
      const out = runRecover(sandbox, 'session-none');
      const ctx = additionalContext(out);
      // checkRemotes() will legitimately warn about the missing git remote;
      // the unpushed-branch check specifically must have nothing to say
      // since there is no tracking ref to compare against.
      assert.ok(!ctx.includes('commit(s) ahead of refs/remotes/origin'), `unpushed-branch check must fail open: ${ctx}`);
    });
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
