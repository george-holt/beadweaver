#!/usr/bin/env node
'use strict';

/*
 * Where a bead's demo output goes (bw-vbsy.1): `.beads/bw-media/<bead-id>/` in the MAIN checkout, one folder shared by
 * every worktree, ignored by git and excluded from search. Nothing of a bead's demo is committed, so none of it enters
 * the repo's history, and it is still there for the decision screen after the bead's worktree is removed.
 * A session resolves it from inside its worktree the way the kit finds the shared bead store: through git's common dir.
 * Reader: src/dispatch/demoMedia.ts (the same layout, resolved by path since the extension host spawns nothing).
 *
 *   node scripts/demo/media-dir.js <bead-id>      creates the folder and prints its absolute path
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BW_MEDIA_DIR = '.beads/bw-media';

/** The main checkout `cwd` is in (or is): the parent of git's common dir, correct from any linked worktree. */
function mainCheckout(cwd) {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`not inside a git checkout: ${cwd} (${(r.stderr || '').trim()})`);
  return path.dirname(r.stdout.trim());
}

/** Bead `id`'s shared demo folder as an absolute path (not created). */
function mediaDir(id, cwd = process.cwd()) {
  if (!/^[A-Za-z0-9._-]+$/.test(id || '')) throw new Error(`not a bead id: ${id}`);
  return path.join(mainCheckout(cwd), ...BW_MEDIA_DIR.split('/'), id);
}

/** {@link mediaDir}, created. */
function ensureMediaDir(id, cwd) {
  const dir = mediaDir(id, cwd);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

if (require.main === module) {
  try {
    process.stdout.write(`${ensureMediaDir(process.argv[2])}\n`);
  } catch (e) {
    process.stderr.write(`${e.message}\nUsage: node scripts/demo/media-dir.js <bead-id>\n`);
    process.exit(2);
  }
}

module.exports = { BW_MEDIA_DIR, mainCheckout, mediaDir, ensureMediaDir };
