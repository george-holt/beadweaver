'use strict';

/*
 * Where the running kit copy lives and where its state goes (bw-axzc.1).
 *
 * The governing kit is main's committed .claude/kit, materialized by hooks/run.js under
 * <git-common-dir>/beadweaver/kit/<tree id>/, outside every working tree. Hook state lives beside it,
 * in <git-common-dir>/beadweaver/state/, so it survives a kit change (a new tree id) and a branch switch.
 *
 * A copy that is not under such a path (a fixture, a hook run by hand from .claude/kit/hooks) keeps the
 * older layout: state in its own hooks/state/, the governing repo found by asking git from the file.
 */

const path = require('path');

/** The <git-common-dir>/beadweaver directory `dir` sits in as kit/<tree id>/..., or null. */
function beadweaverDir(dir = __dirname) {
  const parts = path.resolve(dir).split(path.sep);
  for (let i = parts.length - 1; i > 0; i -= 1) {
    // kit/<tree id>/hooks: a checkout whose folder is named "beadweaver" (CI's /work/beadweaver/beadweaver/kit/hooks)
    // also has beadweaver/kit, but its hooks folder sits right under kit, with no tree id between.
    if (parts[i] === 'kit' && parts[i - 1] === 'beadweaver' && parts[i + 2] === 'hooks') return parts.slice(0, i).join(path.sep);
  }
  return null;
}

/** The materialized kit copy this file belongs to (<git-common-dir>/beadweaver/kit/<tree id>), or null. */
function materializedKitDir() {
  const base = beadweaverDir();
  if (!base) return null;
  const rest = path.resolve(__dirname).slice(base.length + 1).split(path.sep); // ['kit', '<tree id>', 'hooks', 'lib']
  return path.join(base, rest[0], rest[1]);
}

/** The directory hook state lives in: the fixed one beside a materialized kit, else `fallback`. */
function stateDir(fallback) {
  const base = beadweaverDir();
  return base ? path.join(base, 'state') : fallback;
}

/** The repo root a materialized kit governs (the parent of its git common dir), or null for any other copy. */
function materializedRepoRoot() {
  const base = beadweaverDir();
  return base ? path.dirname(path.dirname(base)) : null;
}

module.exports = { beadweaverDir, materializedKitDir, stateDir, materializedRepoRoot };
