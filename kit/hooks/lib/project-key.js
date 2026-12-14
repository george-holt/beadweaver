'use strict';
/**
 * The one place a project's local-settings folder is named (bw-egej.5). Node builtins only and no git process, so the
 * kit's resolver (main-branch.js) and the extension (src/settings/projectSettings.ts, which requires this file) agree.
 *
 * A project is its MAIN checkout (a bead worktree resolves back to it). Its key is `<folder name>-<code>`, where the code
 * is the first six hex digits of a hash of the main checkout's full path, so two clones in folders of the same name get
 * different keys. Its local settings are `<home>/projects/<key>/settings.json`.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

/** `BEADWEAVER_HOME`, else `~/.beadweaver`. */
function beadweaverHome() {
  const set = process.env.BEADWEAVER_HOME;
  return set && set !== '' ? set : path.join(os.homedir(), '.beadweaver');
}

/**
 * The main checkout's root for any path inside a repo or one of its linked worktrees, or null when no `.git` is found above it.
 * File reads only: a `.git` directory is the main checkout; a `.git` file (`gitdir: <main>/.git/worktrees/<id>`) leads back to it.
 */
function mainCheckoutOf(repoRoot) {
  let dir = path.resolve(repoRoot);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    try {
      const stat = fs.statSync(dotGit);
      if (stat.isDirectory()) return dir;
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      const gitdir = m ? path.resolve(dir, m[1]) : null;
      const linked = gitdir === null ? null : /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(gitdir);
      return linked ? path.resolve(linked[1]) : dir; // a submodule or an odd layout: the folder that holds the .git file
    } catch {
      // no .git here: look one level up
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The path the code is made from: absolute, forward slashes, no trailing slash, and lower-cased where the file system ignores case. */
function normalizedPath(p) {
  const s = path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s;
}

/** Six hex digits identifying `mainRoot`. */
function projectCode(mainRoot) {
  return crypto.createHash('sha1').update(normalizedPath(mainRoot)).digest('hex').slice(0, 6);
}

/**
 * The project key for `repoRoot` (the main checkout, or any worktree or folder inside it). A path under no git repo is
 * treated as its own main checkout, so a fixture folder still gets a stable key.
 */
function projectKey(repoRoot) {
  const found = mainCheckoutOf(repoRoot) ?? path.resolve(repoRoot);
  // bw-bygh: a worktree's `.git` file names the main checkout by its real path, which on macOS is /private/var/... where the
  // caller may hold /var/... (a temp folder), so the two routes hashed differently. macOS only: on Windows realpath can turn a
  // mapped drive into a share path and change every existing key.
  let main = found;
  if (process.platform === 'darwin') {
    try {
      main = fs.realpathSync.native(found);
    } catch {
      // not on disk: the path as given
    }
  }
  return `${path.basename(main)}-${projectCode(main)}`;
}

/** The project folder under `home` for a key. */
function projectDir(home, key) {
  return path.join(home, 'projects', key);
}

/** THE settings path: `<home>/projects/<key>/settings.json`. Every reader and writer of a project's local file goes through here. */
function projectSettingsFile(home, key) {
  return path.join(projectDir(home, key), 'settings.json');
}

/** The pre-bw-egej.5 file, `<home>/projects/<folder name>.json`; read only to move it once. */
function legacyProjectFile(home, folderName) {
  return path.join(home, 'projects', `${folderName}.json`);
}

module.exports = { beadweaverHome, mainCheckoutOf, normalizedPath, projectCode, projectKey, projectDir, projectSettingsFile, legacyProjectFile };
