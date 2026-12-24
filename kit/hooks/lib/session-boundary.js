'use strict';

/*
 * The OS boundary of this session, as Beadweaver recorded it at launch (bw-dhns.8). Under one, the guards that refuse a
 * command for how it looks stand down, except for the places the boundary itself leaves open that hold the main
 * checkout or the bead store: the main .git, the store folder and the worktree's .git pointer.
 *
 * A record alone switches nothing off: the OS must also refuse this process a write into the main .git. A session
 * that writes the record itself, in any spelling, is not refused there, so it gains nothing. The hooks run inside both
 * boundaries (the Low integrity process on Windows, the outer git seal on Linux).
 *
 * The record counts only on a bead dispatched to this very session. Anything that cannot be worked out means no
 * boundary: the rules stay on. `linux-unsealed` (the main .git could not be locked) is not a boundary here.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { issuesWithMetadataKey, resolveWorkspace } = require('./bd-common');
const { parseWorkspaceEntries, isPathInside } = require('./git-workspace');

const BOUNDARIES = new Set(['windows', 'linux']);

/** `p` with the links of its nearest existing ancestor followed. */
function real(p) {
  const full = path.resolve(p);
  let dir = full;
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  try {
    return path.join(fs.realpathSync.native(dir), path.relative(dir, full));
  } catch {
    return full;
  }
}

/**
 * Whether the OS boundary is real for this process. Windows: it runs at Low integrity (a refused write proves nothing
 * there, one `icacls /deny` gives it). Elsewhere: `dir` is on a read-only mount (EROFS, which a chmod does not give).
 * Leaves nothing behind.
 */
function confinedByOs(dir) {
  if (process.platform === 'win32') {
    const whoami = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    try {
      return execFileSync(whoami, ['/groups', '/fo', 'csv', '/nh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).includes(
        '"S-1-16-4096"'
      );
    } catch {
      return false;
    }
  }
  // A random name, not the process id: this file holds no lock, and the repo's check for process-id lock files
  // (bw-scfe) reads a create-only-if-absent file in a source that names a process id as one (bw-ylpcq).
  const probe = path.join(dir, `beadweaver-boundary-probe-${crypto.randomBytes(8).toString('hex')}`);
  try {
    fs.closeSync(fs.openSync(probe, 'wx'));
  } catch (e) {
    return e.code === 'EROFS';
  }
  fs.rmSync(probe, { force: true });
  return false;
}

// What makes a target's place unknowable from the command: a directory change anywhere but in front, or a new link.
const MOVES_OR_LINKS = /(?<![\w.\/-])(cd|chdir|pushd|popd|sl|set-location|push-location|pop-location|ln|mklink)(?![\w.\/-])|symboliclink|junction|hardlink/i;

/** Whether the guards may judge this command's targets one by one. Quotes and escapes are removed first: `\cd`, `"cd"`. */
function plainCommand(command) {
  const rest = String(command).replace(/^\s*cd\s+[^;&|()<>{}`$]+&&/, '');
  return !MOVES_OR_LINKS.test(rest.replace(/["'\\`^]/g, ''));
}

/**
 * Null for a session with no boundary, else { inWorktree(path), guarded(path), noDotFolder(path) } over absolute paths. Asks bd, so call
 * it only once a rule is about to refuse.
 */
function sessionBoundary(sessionId, cwd) {
  if (!sessionId) return null;
  try {
    const bead = issuesWithMetadataKey('session_boundary', cwd).find(
      (b) => b.metadata && b.metadata.dispatch_session === sessionId && BOUNDARIES.has(b.metadata.session_boundary)
    );
    if (!bead) return null;
    const worktrees = parseWorkspaceEntries(bead)
      .map((e) => e.worktreePath)
      .filter((p) => p && fs.existsSync(p))
      .map(real);
    const where = resolveWorkspace(cwd);
    if (worktrees.length === 0 || where.status !== 'workspace') return null;
    const gitDirs = worktrees.map((w) =>
      real(
        execFileSync('git', ['-C', w, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        }).trim()
      )
    );
    if (!gitDirs.every(confinedByOs)) return null;
    const places = [...gitDirs, real(where.workspaceDir)];
    const inWorktree = (p) => worktrees.some((w) => isPathInside(w, real(p)));
    const guarded = (p) => {
      const abs = real(p);
      if (worktrees.some((w) => isPathInside(path.join(w, '.git'), abs))) return true;
      // In an open place, or holding one: removing a parent folder takes it along.
      return !inWorktree(abs) && places.some((place) => isPathInside(place, abs) || isPathInside(abs, place));
    };
    // A wildcard is safe to judge only where no dot folder can be what it matches.
    const noDotFolder = (p) =>
      worktrees.some((w) => isPathInside(w, real(p)) && !path.relative(w, real(p)).split(/[\\/]/).some((part) => part.startsWith('.')));
    return { inWorktree, guarded, noDotFolder };
  } catch {
    return null;
  }
}

module.exports = { sessionBoundary, confinedByOs, plainCommand };
