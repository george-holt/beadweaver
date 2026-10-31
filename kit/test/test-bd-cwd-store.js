#!/usr/bin/env node
'use strict';

/*
 * An in-process bd call that names a workspace with `-C <dir>` must answer from THAT workspace's
 * store, whatever directory the calling process happens to be standing in (bw-cbqz.2).
 *
 * Found while chasing the retire suite's stalls: run from a bead worktree (a git worktree whose
 * .beads/redirect points at the main checkout's store), `bd show <id> -C <sandbox>` answers
 * "Issue <id> not found" for a bead that exists in <sandbox>, because bd resolves the store from
 * the process cwd's repo, not from -C. The kit's bd wrappers (lib/bd-common.js, lib/git-workspace.js)
 * passed -C and nothing else, so every one of them, run from a bead worktree, read the wrong store:
 * the retirement sweep saw no bead for an open workspace and RETIRED it on ancestry alone
 * (test-bead-workspace-retire.js scenarios 15 and 16e failed only when run from a bead worktree).
 *
 * Builds a "store repo" with a bd store and a bead worktree of it redirecting there, a separate
 * sandbox with its own bd store and one bead, chdirs this process into the bead worktree, and asks
 * each wrapper about the sandbox. Run: node kit/test/test-bd-cwd-store.js
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const H = require('./bead-workspace-helpers');
const { HOOKS_DIR, git, makeRecorder } = H;
const bdCommon = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const gitWorkspace = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

const { record, results } = makeRecorder();

function main() {
  const sandbox = H.setup('bd-cwd-sandbox-');
  const storeRepo = H.setup('bd-cwd-store-');
  const originalCwd = process.cwd();
  try {
    const id = H.createBead(sandbox, 'Lives in the sandbox', 'task');

    // A bead worktree of storeRepo: inside storeRepo/.beads/worktrees, redirect to storeRepo's store.
    git(['-C', storeRepo, 'commit', '-q', '--allow-empty', '-m', 'second']);
    const wt = path.join(storeRepo, '.beads', 'worktrees', 'bw-fake').replace(/\\/g, '/');
    git(['-C', storeRepo, 'worktree', 'add', '-q', '-b', 'bead/bw-fake', wt]);
    fs.mkdirSync(path.join(wt, '.beads'), { recursive: true });
    fs.writeFileSync(path.join(wt, '.beads', 'redirect'), `${storeRepo}/.beads\n`);
    // The trigger (bisected, bw-cbqz.2): the worktree's tracked .beads/metadata.json names a
    // dolt_database ("beadweaver" in this repo). bd applies it to a -C target whose database has a
    // different name, so the lookup misses. Without dolt_database the same call works.
    fs.writeFileSync(
      path.join(wt, '.beads', 'metadata.json'),
      JSON.stringify({ database: 'dolt', backend: 'dolt', dolt_mode: 'server', dolt_database: 'beadweaver' })
    );

    process.chdir(wt);

    record('1. showBead(id, sandbox) from a bead worktree finds the sandbox bead', () => {
      assert.strictEqual(bdCommon.showBead(id, sandbox).id, id);
    });

    record('2. issuesWithMetadataKey(key, sandbox) from a bead worktree reads the sandbox store', () => {
      H.runBd(['update', id, '--set-metadata', 'probe_key=1'], { cwd: sandbox });
      const found = bdCommon.issuesWithMetadataKey('probe_key', sandbox).map((b) => b.id);
      assert.deepStrictEqual(found, [id]);
    });

    record('3. ownedIssues(session, sandbox) from a bead worktree reads the sandbox store', () => {
      H.runBd(['update', id, '--set-metadata', 'claude_session_id=cwd-probe'], { cwd: sandbox });
      assert.deepStrictEqual(bdCommon.ownedIssues('cwd-probe', sandbox).map((b) => b.id), [id]);
    });

    record('4. retireWorkspaces(sandbox) from a bead worktree skips an OPEN bead instead of retiring it', () => {
      const wsRoot = sandbox;
      const created = gitWorkspace.createWorkspace(gitWorkspace.locateWorkspace(id, wsRoot));
      const result = gitWorkspace.retireWorkspaces(sandbox, { execute: true });
      assert.ok(!result.retired.some((r) => r.beadId === id), `open bead was retired: ${JSON.stringify(result.retired)}`);
      assert.ok(result.skipped.some((s) => s.beadId === id && /is not closed/.test(s.reason)), JSON.stringify(result.skipped));
      assert.ok(fs.existsSync(created.worktreePath), 'worktree of an open bead must survive the sweep');
    });
  } finally {
    process.chdir(originalCwd);
    H.teardown(storeRepo);
    H.teardown(sandbox);
  }
  process.exit(H.finish(results));
}

main();
