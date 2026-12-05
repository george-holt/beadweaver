#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the multi-repo generalization
 * (machineTranslate-0pdg.19): a single Bead's worktree isolation is no
 * longer bound to one hardcoded repo. One Beads-tracked sandbox (`sandboxA`,
 * where the Bead is created/claimed and where `bd` queries always run) plus
 * a second, ordinary git repo with no Beads project of its own (`sandboxB`,
 * standing in for e.g. jastudy's second content-workspace repo, or
 * ~/.claude) -- confinement, exclusion, and the close-guard's branch/dirty
 * checks must all apply to sandboxB too, once the Bead declares it
 * (git_declared_repos). Since bw-hvct a repo the Bead does NOT declare
 * (`sandboxC` with a Beads store of its own, like bw-demo; `sandboxD`, a
 * plain repo) is outside confinement entirely: scenario 7.
 *
 *   node kit/test/test-multi-repo-workspace.js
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
const { beadBranch, beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function runScriptStdin(script, stdinObj, env) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, script)], {
      encoding: 'utf8',
      input: JSON.stringify(stdinObj),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}

function assertAllowed(result, why) {
  assert.strictEqual(result.stdout, '', `expected no denial (${why}), got: ${result.stdout}`);
}

function assertDenied(result, decision = 'deny') {
  assert.notStrictEqual(result.stdout, '', `expected ${decision}, got none`);
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, decision);
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

// bw-kmdx: the close guard asks the user (rather than refusing) when a close leaves work behind.
function assertAsked(result) {
  return assertDenied(result, 'ask');
}

function createBead(title, issueType) {
  const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandboxA }).out;
  return JSON.parse(out).id;
}

function showBead(id) {
  const out = runBd(['show', id, '--json'], { cwd: sandboxA }).out;
  return JSON.parse(out)[0];
}

function declareRepos(id, repos) {
  runBd(['update', id, '--set-metadata', `git_declared_repos=${JSON.stringify(repos)}`], { cwd: sandboxA });
}

function claim(id, sessionId, opts = []) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, ...opts], {
    cwd: sandboxA,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
  });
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

let sandboxA, sandboxB, sandboxC, sandboxD;

function initPlainRepo(name) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), name)).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', dir]);
  git(['-C', dir, 'config', 'user.email', 'test@example.com']);
  git(['-C', dir, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'sandbox\n');
  git(['-C', dir, 'add', '.']);
  git(['-C', dir, 'commit', '-q', '-m', 'init']);
  return dir;
}

function setup() {
  sandboxA = initPlainRepo('bd-multirepo-A-');
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'mra'],{ cwd: sandboxA });
  sandboxB = initPlainRepo('bd-multirepo-B-'); // no bd project here -- an ordinary second repo
  sandboxC = initPlainRepo('bd-multirepo-C-'); // another Beads project, like bw-demo (bw-hvct)
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'mrc'],{ cwd: sandboxC });
  sandboxD = initPlainRepo('bd-multirepo-D-'); // an undeclared plain repo (bw-hvct)
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function teardown() {
  for (const dir of [sandboxA, sandboxB, sandboxC, sandboxD]) {
    try {
      git(['-C', dir, 'worktree', 'prune']);
    } catch {
      /* best effort */
    }
  }
  for (const dir of [sandboxA, sandboxC]) {
    try {
      runBd(['dolt', 'stop'], { cwd: dir });
    } catch {
      /* best effort */
    }
  }
  sleep(750);
  for (const dir of [sandboxA, sandboxB, sandboxC, sandboxD]) {
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 8) {
          console.warn(`(cleanup) could not remove ${dir}: ${e.message} -- leaving it behind`);
          break;
        }
        sleep(500);
      }
    }
  }
}

function main() {
  setup();
  try {
    let beadX, beadY, wtA, wtB;

    record('1. claim in sandboxA, then a first edit in DECLARED sandboxB creates ITS OWN worktree there', () => {
      beadX = createBead('Spans two repos', 'task');
      declareRepos(beadX, [sandboxB]); // before the claim: the claim invalidates the guard's ownership cache
      claim(beadX, 'session-X', ['--with-workspace']);
      wtA = showBead(beadX).metadata.git_worktree_path;
      assert.ok(fs.existsSync(wtA), 'sandboxA workspace should exist from --with-workspace');

      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-X',
          cwd: sandboxA, // bd queries always go through the Beads-tracked repo
          tool_input: { file_path: path.join(sandboxB, 'README.md') },
        })
      );
      assert.ok(denied.includes(beadX), 'denial must name the Bead');

      const bead = showBead(beadX);
      const entries = JSON.parse(bead.metadata.git_workspaces);
      const entryB = entries.find((e) => path.resolve(e.repoRoot).replace(/\\/g, '/').toLowerCase() === sandboxB.toLowerCase());
      assert.ok(entryB, `expected a git_workspaces entry for sandboxB; got: ${bead.metadata.git_workspaces}`);
      wtB = entryB.worktreePath;
      assert.ok(fs.existsSync(wtB), 'sandboxB worktree should now exist on disk');
      assert.strictEqual(wtB, beadWorktreePath(sandboxB, beadX));
      assert.strictEqual(entryB.branch, beadBranch(beadX));

      // sandboxA's original entry (legacy singular keys) must be untouched.
      assert.strictEqual(bead.metadata.git_worktree_path, wtA, 'sandboxA workspace must be unaffected');
    });

    record('2. confinement holds independently in sandboxB: main checkout denied, worktree allowed', () => {
      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-X',
          cwd: sandboxA,
          tool_input: { file_path: path.join(sandboxB, 'README.md') },
        })
      );
      assert.ok(denied.includes(wtB), 'denial must point at sandboxB\'s own worktree');

      assertAllowed(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-X',
          cwd: sandboxA,
          tool_input: { file_path: path.join(wtB, 'README.md') },
        }),
        'edit inside sandboxB\'s own worktree'
      );

      // sandboxA's confinement (already covered by test-bead-workspace.js)
      // still holds too -- spanning a second repo must not loosen the first.
      const deniedA = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-X',
          cwd: sandboxA,
          tool_input: { file_path: path.join(sandboxA, 'README.md') },
        })
      );
      assert.ok(deniedA.includes(wtA));
    });

    record('2b. confinement covers a not-yet-existing subdirectory of a main checkout (beadweaver-6wh)', () => {
      // A missing parent directory must still resolve to its repo; otherwise
      // the edit looks repo-less and confinement is skipped entirely.
      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Write',
          session_id: 'session-X',
          cwd: sandboxA,
          tool_input: { file_path: path.join(sandboxB, 'new-dir', 'deeper', 'file.txt') },
        })
      );
      assert.ok(denied.includes(wtB), 'denial must point at sandboxB\'s own worktree');
    });

    record('3. EXCLUSION generalizes to sandboxB: a session owning a different Bead is denied there', () => {
      beadY = createBead('A different Bead', 'task');
      claim(beadY, 'session-Y', ['--with-workspace']);

      const denied = assertDenied(
        runScriptStdin('bd-claim-guard.js', {
          tool_name: 'Edit',
          session_id: 'session-Y',
          cwd: sandboxA,
          tool_input: { file_path: path.join(wtB, 'foo.txt') },
        })
      );
      assert.ok(denied.includes(beadX), 'must name the Bead that actually owns this sandboxB worktree');
      assert.ok(denied.includes(beadY), 'must name the Bead this session actually owns');
    });

    record('4. close-guard: unmerged sandboxB branch blocks close even though sandboxA IS merged', () => {
      // A worktree with no commits of its own is trivially "merged" (its
      // branch tip IS master's tip) -- put a real commit on sandboxB's
      // branch first so it genuinely diverges, the same way
      // test-close-guard.js's commitOnBeadBranch does for the single-repo case.
      fs.writeFileSync(path.join(wtB, 'work.txt'), 'sandboxB work\n');
      git(['-C', wtB, 'add', '.']);
      git(['-C', wtB, 'commit', '-q', '-m', 'work in sandboxB']);

      // Merge sandboxA's branch so only sandboxB remains unmerged.
      git(['-C', sandboxA, 'checkout', '-q', 'master']);
      git(['-C', sandboxA, 'merge', '-q', '--ff-only', beadBranch(beadX)]);

      const denied = assertAsked(
        runScriptStdin('bd-close-guard.js', {
          tool_name: 'Bash',
          cwd: sandboxA,
          tool_input: { command: `bd close ${beadX} --reason="done"` },
        })
      );
      assert.ok(denied.includes(sandboxB), 'ask reason must name sandboxB as the unmerged repo');
      assert.ok(denied.includes(beadBranch(beadX)));
    });

    record('5. close-guard: dirty sandboxB worktree also blocks close', () => {
      // Merge sandboxB's branch first so the dirty-worktree check is the ONLY thing left blocking.
      git(['-C', sandboxB, 'checkout', '-q', 'master']);
      git(['-C', sandboxB, 'merge', '-q', '--ff-only', beadBranch(beadX)]);
      fs.writeFileSync(path.join(wtB, 'uncommitted.txt'), 'wip\n');

      const denied = assertAsked(
        runScriptStdin('bd-close-guard.js', {
          tool_name: 'Bash',
          cwd: sandboxA,
          tool_input: { command: `bd close ${beadX} --reason="done"` },
        })
      );
      assert.ok(denied.includes(wtB), 'ask reason must name the dirty sandboxB worktree');

      fs.unlinkSync(path.join(wtB, 'uncommitted.txt'));
    });

    record('6. close-guard: allows the close once both repos are merged and clean', () => {
      assertAllowed(
        runScriptStdin('bd-close-guard.js', {
          tool_name: 'Bash',
          cwd: sandboxA,
          tool_input: { command: `bd close ${beadX} --reason="done"` },
        }),
        'both repos merged and clean'
      );
    });

    let beadZ, wtZ;
    const guardAs = (session, tool, toolInput) =>
      runScriptStdin('bd-claim-guard.js', { tool_name: tool, session_id: session, cwd: sandboxA, tool_input: toolInput });

    record('7. an UNDECLARED repo (own Beads store, or none) is outside confinement: commands and edits allowed, no worktree (bw-hvct)', () => {
      beadZ = createBead('Drives a test workspace', 'task');
      claim(beadZ, 'session-Z', ['--with-workspace']);
      wtZ = showBead(beadZ).metadata.git_worktree_path;

      for (const repo of [sandboxC, sandboxD]) {
        assertAllowed(guardAs('session-Z', 'Bash', { command: `cd ${repo} && git status` }), `read in ${repo}`);
        assertAllowed(guardAs('session-Z', 'Bash', { command: `cd ${repo} && echo x > run.txt` }), `run that writes in ${repo}`);
        assertAllowed(guardAs('session-Z', 'Edit', { file_path: path.join(repo, 'README.md') }), `Edit in ${repo}`);
        assertAllowed(guardAs('session-Z', 'Write', { file_path: path.join(repo, 'new-dir', 'x.txt') }), `Write in ${repo}`);

        const worktrees = git(['-C', repo, 'worktree', 'list']).trim().split(/\r?\n/);
        assert.strictEqual(worktrees.length, 1, `no worktree may be created in ${repo}; got:\n${worktrees.join('\n')}`);
        assert.ok(!fs.existsSync(beadWorktreePath(repo, beadZ)), `no lazy workspace folder in ${repo}`);
      }
      const recorded = (showBead(beadZ).metadata.git_workspaces || '[]').toLowerCase();
      for (const repo of [sandboxC, sandboxD]) {
        assert.ok(!recorded.includes(path.basename(repo).toLowerCase()), `${repo} recorded on the bead: ${recorded}`);
      }
    });

    record("8. the Bead's own repo stays confined, and EXCLUSION still denies another Bead's worktree (bw-hvct)", () => {
      const deniedBash = assertDenied(guardAs('session-Z', 'Bash', { command: 'echo x > f.txt' }));
      assert.ok(deniedBash.includes(wtZ), 'own-repo command denial must point at the Bead\'s worktree');
      const deniedEdit = assertDenied(guardAs('session-Z', 'Edit', { file_path: path.join(sandboxA, 'README.md') }));
      assert.ok(deniedEdit.includes(wtZ), 'own-repo edit denial must point at the Bead\'s worktree');
      assertAllowed(guardAs('session-Z', 'Edit', { file_path: path.join(wtZ, 'README.md') }), 'edit inside the Bead\'s own worktree');

      const wtA = showBead(beadX).metadata.git_worktree_path;
      const foreign = assertDenied(guardAs('session-Z', 'Edit', { file_path: path.join(wtA, 'README.md') }));
      assert.ok(foreign.includes(beadX), 'EXCLUSION must name the Bead that owns the worktree');
      // ...including one in a repo that is undeclared for THIS session's Bead (sandboxB is beadX's, not beadZ's).
      const foreignB = assertDenied(guardAs('session-Z', 'Edit', { file_path: path.join(wtB, 'README.md') }));
      assert.ok(foreignB.includes(beadX), 'EXCLUSION in an undeclared repo must name the owning Bead');
    });
  } finally {
    teardown();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) process.exit(1);
}

main();
