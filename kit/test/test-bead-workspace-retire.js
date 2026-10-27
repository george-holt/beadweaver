#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for the Bead-owned Git workspace mechanism's core retirement rules
 * (lib/git-workspace's retireWorkspaces): closed + merged + clean is retired; dirt, an unmerged
 * branch or an open bead refuses it; a closed bead's stale session tag does not. Split out of
 * test-bead-workspace.js (bw-jkmb), then split again three ways (bw-cbqz.1) with
 * test-bead-workspace-retire-edges.js (ghost ids, squash merges, the caller's own worktree,
 * junctions) and test-bead-workspace-placement.js (bd-claim.js's own sweep, placement and
 * confinement), so the three run as independent processes -- and so in parallel -- instead of one
 * long serial suite. Every scenario here creates and uses only its own beads (via
 * claimCommitMerge). Builds its own throwaway git+bd sandbox, runs every scenario against the real
 * scripts (not mocks), and tears the sandbox down afterward. Re-runnable at any time:
 *
 *   node kit/test/test-bead-workspace-retire.js
 *
 * Exits non-zero if any scenario fails.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const H = require('./bead-workspace-helpers');
const { HOOKS_DIR, git, makeRecorder } = H;
const { retireWorkspaces } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));

let sandbox;
const claimCommitMerge = (sessionId, title, opts) => H.claimCommitMerge(sandbox, sessionId, title, opts);
const release = (id, sessionId) => H.release(sandbox, id, sessionId);
const close = (id) => H.close(sandbox, id);
const discard = (worktreePath, branch) => H.discardWorkspace(sandbox, worktreePath, branch);

const { record, results } = makeRecorder();

function main() {
  sandbox = H.setup('bd-ws-retire-test-');
  try {
    record('12. retirement: closed + merged + clean + released is retired', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R1', 'Retire me');
      release(id, 'session-R1');
      close(id);

      const result = retireWorkspaces(sandbox, { execute: true });
      const retired = result.retired.find((r) => r.beadId === id);
      assert.ok(retired, `expected ${id} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
      assert.strictEqual(retired.ancestorOf, 'master');
      assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
      assert.strictEqual(
        git(['-C', sandbox, 'branch', '--list', branch]).trim(),
        '',
        'branch should be deleted'
      );
    });

    record('13. sabotage: dirty worktree refuses retirement', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R2', 'Dirty worktree');
      release(id, 'session-R2');
      close(id);
      fs.writeFileSync(path.join(worktreePath, 'untracked.txt'), 'leftover\n');

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the dirty workspace to be skipped, not retired');
      assert.ok(skipped.reason.includes('uncommitted or untracked'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath), 'dirty worktree must survive the sweep');
      assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '');

      // Clean up so it doesn't linger as unexplained state for later scenarios. Discarded
      // directly (not re-swept) since nothing asserts on the sweep's own behavior here.
      fs.unlinkSync(path.join(worktreePath, 'untracked.txt'));
      discard(worktreePath, branch);
    });

    record(
      '13b. bw-ftbk: a local, uncommitted edit confined to .codex/config.toml does not refuse retirement, unlike real dirt',
      () => {
        // .codex/config.toml must already be TRACKED (on master, before the claim) for a local
        // rewrite of it to show up as a plain modification (` M`), the one porcelain shape
        // isWorktreeClean()'s allow-list tolerates -- a brand-new untracked file at the same path
        // would still refuse retirement, same as scenario 13.
        fs.mkdirSync(path.join(sandbox, '.codex'), { recursive: true });
        fs.writeFileSync(path.join(sandbox, '.codex', 'config.toml'), '[features]\nhooks = true\n');
        git(['-C', sandbox, 'add', '.codex/config.toml']);
        git(['-C', sandbox, 'commit', '-q', '-m', 'add .codex/config.toml']);

        const { id, branch, worktreePath } = claimCommitMerge('session-R2b', 'Tool-config drift');
        release(id, 'session-R2b');
        close(id);
        fs.writeFileSync(path.join(worktreePath, '.codex', 'config.toml'), '[features]\nhooks = true\n\n[shell_environment_policy]\ninherit = "core"\n');

        const result = retireWorkspaces(sandbox, { execute: true });
        const retired = result.retired.find((r) => r.beadId === id);
        assert.ok(retired, `expected ${id} to be retired despite the tool-config edit; skipped: ${JSON.stringify(result.skipped)}`);
        assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
        assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch should be deleted');
      }
    );

    record('14. sabotage: unmerged branch refuses retirement', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R3', 'Unmerged branch', { skipMerge: true });
      release(id, 'session-R3');
      close(id);

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the unmerged workspace to be skipped, not retired');
      assert.ok(skipped.reason.includes('not an ancestor'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));
      assert.notStrictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '');

      // retireWorkspaces() will never retire this (unmerged forever) -- discard it directly so it
      // doesn't linger as a candidate every later scenario's claim-triggered sweep has to re-walk.
      discard(worktreePath, branch);
    });

    record('15. sabotage: open (unclosed) bead refuses retirement', () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R4', 'Still open');
      release(id, 'session-R4');
      // Deliberately not closed.

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the still-open bead to be skipped, not retired');
      assert.ok(skipped.reason.includes('is not closed'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      close(id); // leave it closed for good hygiene; branch is merged so this is a legitimate close
      // Discarded directly -- nothing asserts on the sweep's own behavior here.
      discard(worktreePath, branch);
    });

    record("16. bw-mkhm: a CLOSED bead's stale tag from a DIFFERENT session no longer refuses retirement", () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R5', 'Never released');
      close(id); // closed while session-R5 still "owns" it -- claude_session_id was never cleared
      // Swept by a different session: closed, merged and clean is enough (bw-mkhm reverses the
      // old skip, which kept such worktrees forever).

      const result = retireWorkspaces(sandbox, { execute: true });
      const retired = result.retired.find((r) => r.beadId === id);
      assert.ok(retired, `expected ${id} to be retired; skipped: ${JSON.stringify(result.skipped)}`);
      assert.ok(!fs.existsSync(worktreePath), 'worktree directory should be gone');
      assert.strictEqual(git(['-C', sandbox, 'branch', '--list', branch]).trim(), '', 'branch should be deleted');
    });

    record("16e. bw-mkhm: an OPEN bead carrying a different session's tag is still skipped", () => {
      const { id, branch, worktreePath } = claimCommitMerge('session-R5b', 'Open, still owned');

      const result = retireWorkspaces(sandbox, { execute: true });
      const skipped = result.skipped.find((s) => s.beadId === id);
      assert.ok(skipped, 'expected the open, tagged bead to be skipped, not retired');
      assert.ok(skipped.reason.includes('is not closed'), skipped.reason);
      assert.ok(fs.existsSync(worktreePath));

      close(id);
      discard(worktreePath, branch);
    });
  } finally {
    H.teardown(sandbox);
  }

  process.exit(H.finish(results));
}

main();
