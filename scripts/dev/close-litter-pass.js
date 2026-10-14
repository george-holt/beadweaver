#!/usr/bin/env node
'use strict';

/*
 * One-off litter pass (bw-wcph) for what the kit's sweep (kit/hooks/bd-retire-workspaces.js) does not cover:
 *   - dispatch-* labels (except dispatch-cleanup-pending) still on closed beads;
 *   - stray non-directory files under .beads/worktrees;
 *   - bw-verify-* checkouts left in the OS temp dir by a host that died mid-verify, then `git worktree prune`;
 *   - claude_session_id left on already-closed beads (bw-caxe): bd-close-cleanup.js only clears it for a
 *     close this session's own Bash tool runs, and bdBackend.close() only clears it for a close the
 *     dispatcher itself makes from here on -- this is the backfill for whatever was already stuck before
 *     that fix landed. Safe unconditionally: once a bead is closed, the work the tag named is over, so the
 *     usual "is some other session still active in this worktree" concern (kit/hooks/lib/git-workspace.js's
 *     retireWorkspaces) does not apply -- there is nothing left to still be doing.
 * Dry run unless --execute. Run from inside the repo (a bead worktree is fine). Run the kit sweep too:
 *   node kit/hooks/bd-retire-workspaces.js --execute
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const execute = process.argv.includes('--execute');
const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
// maxBuffer: this repo's closed-bead list (verbose descriptions/notes included) exceeds the
// default 1MB and overflows the pipe cmd.exe spawns through on Windows (ENOBUFS) without it.
const bd = (args) => execFileSync('bd', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: true, maxBuffer: 64 * 1024 * 1024 });
const say = (verb, what) => console.log(`${execute ? verb : 'WOULD ' + verb}: ${what}`);

const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
const repoRoot = path.dirname(common);

// 1. labels on closed beads
const closed = JSON.parse(bd(['list', '--status', 'closed', '-n', '0', '--json']) || '[]');
let labelled = 0;
for (const b of closed) {
  const stale = (b.labels || []).filter((l) => l.startsWith('dispatch-') && l !== 'dispatch-cleanup-pending');
  if (stale.length === 0) continue;
  labelled++;
  say('STRIP', `${b.id}: ${stale.join(', ')}`);
  if (execute) bd(['update', b.id, ...stale.flatMap((l) => ['--remove-label', l])]);
}

// 2. stray files under .beads/worktrees
const wtDir = path.join(repoRoot, '.beads', 'worktrees');
let strays = 0;
for (const ent of fs.readdirSync(wtDir, { withFileTypes: true })) {
  if (ent.isDirectory()) continue;
  strays++;
  say('REMOVE', path.join(wtDir, ent.name));
  if (execute) fs.rmSync(path.join(wtDir, ent.name), { force: true });
}

// 3. dead bw-verify-* checkouts. Only ones older than a day, links unlinked first, never followed.
let temps = 0;
const tmp = os.tmpdir();
for (const name of fs.readdirSync(tmp).filter((n) => n.startsWith('bw-verify-'))) {
  const dir = path.join(tmp, name);
  let st;
  try {
    st = fs.statSync(dir);
  } catch {
    continue;
  }
  if (!st.isDirectory() || Date.now() - st.mtimeMs < 24 * 60 * 60 * 1000) continue;
  temps++;
  say('REMOVE', dir);
  if (execute) {
    try {
      fs.rmdirSync(path.join(dir, 'node_modules')); // a junction; throws harmlessly otherwise
    } catch {
      // not a link
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
if (execute) git(['-C', repoRoot, 'worktree', 'prune']);

// 4. claude_session_id left on closed beads -- see the docstring above for why this is safe
// unconditionally, not just for a session this script can confirm is dead.
let tagged = 0;
for (const b of closed) {
  if (!b.metadata || b.metadata.claude_session_id === undefined) continue;
  tagged++;
  say('UNTAG', `${b.id}: claude_session_id=${b.metadata.claude_session_id}`);
  if (execute) bd(['update', b.id, '--unset-metadata', 'claude_session_id']);
}

console.log(`\n${labelled} closed bead(s) with stale dispatch labels, ${strays} stray file(s), ${temps} temp checkout(s), ${tagged} closed bead(s) with a stale claude_session_id${execute ? ' handled' : ' (dry run; --execute to apply)'}.`);
