'use strict';
/**
 * What the UI-review server checks before it starts a window, and how it says which checkout it serves (bw-bknu).
 *
 * A missing build or a failed VS Code download used to surface as a bare "Cannot find module '…/cdp.js'" or the
 * library's "Failed to download and unzip VS Code": true, but not telling the reviewer what to run. Each check here
 * names the cause and the fix.
 */
const fs = require('node:fs');
const path = require('node:path');

/** Build output the window needs, with the npm command that produces it. */
const BUILD_OUTPUT = [
  { file: path.join('dist', 'extension.js'), command: 'npm run compile' },
  { file: path.join('out', 'test', 'demo', 'cdp.js'), command: 'npm run compile:tests' },
  { file: path.join('out', 'test', 'demo', 'index.js'), command: 'npm run compile:tests' },
];

/** The missing build output of `root`: `[{ file, command }]`, empty when it is all there. */
function missingBuild(root, exists = fs.existsSync) {
  return BUILD_OUTPUT.filter((b) => !exists(path.join(root, b.file)));
}

/** Throws, naming each missing file and the command to run in `root`, unless the build output is complete. */
function assertBuilt(root, exists = fs.existsSync) {
  const missing = missingBuild(root, exists);
  if (!missing.length) return;
  const commands = [...new Set(missing.map((m) => m.command))];
  throw new Error(
    `the UI-review server's build output is missing in ${root}: ${missing.map((m) => m.file.replace(/\\/g, '/')).join(', ')}. ` +
      `Build it, then call again: run ${commands.map((c) => `\`${c}\``).join(' and ')} in that folder.`,
  );
}

/** True when `root` is a bead worktree (a folder under `.beads/worktrees`). */
function isBeadWorktree(root) {
  return /(^|\/)\.beads\/worktrees\/[^/]+/i.test(path.resolve(root).replace(/\\/g, '/'));
}

/** One line saying which checkout the server serves, and warning when it is a bead worktree. */
function describeCheckout(root) {
  const where = path.resolve(root);
  if (!isBeadWorktree(root)) return `serving the checkout ${where}`;
  return (
    `serving the checkout ${where}, which is a bead worktree under .beads/worktrees, not the main checkout: ` +
    'what is reviewed is that bead branch\'s build. Run `npm run ui-review:install` from the main checkout to serve it instead.'
  );
}

/**
 * The build the window would load from `root` (bw-vddq): the newest mtime across the build output files, each file's
 * mtime, and the checkout's commit (best effort; undefined outside git). The window loads the extension once, at
 * launch, so a stamp taken then is "the running build" and one taken later is "what is on disk now".
 */
function buildStamp(root, { statMtime = (p) => fs.statSync(p).mtimeMs, gitHead } = {}) {
  const files = [];
  for (const b of BUILD_OUTPUT) {
    try { files.push({ file: b.file.replace(/\\/g, '/'), mtimeMs: statMtime(path.join(root, b.file)) }); } catch { /* missing: assertBuilt's job */ }
  }
  let commit;
  try {
    commit = (gitHead ?? (() => require('node:child_process').execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()))() || undefined;
  } catch { /* not a git checkout */ }
  return { root: path.resolve(root), commit, mtimeMs: files.reduce((m, f) => Math.max(m, f.mtimeMs), 0), files };
}

/** One line saying which build a stamp is: output time and commit. */
function describeBuild(stamp) {
  const when = stamp.mtimeMs ? new Date(stamp.mtimeMs).toISOString() : 'unknown time';
  return `build: dist/ and out/ compiled ${when}${stamp.commit ? `, checkout commit ${stamp.commit}` : ''}, from ${stamp.root}`;
}

/** A warning when the output on disk (`current`) is newer than the build the window loaded (`running`), else undefined. */
function staleBuildWarning(running, current) {
  if (!(current.mtimeMs > running.mtimeMs)) return undefined;
  const newer = current.files.filter((f) => { const was = running.files.find((r) => r.file === f.file); return !was || f.mtimeMs > was.mtimeMs; }).map((f) => f.file);
  return (
    `WARNING: the window is running an older build than ${current.root} now holds (running ${new Date(running.mtimeMs).toISOString()}, ` +
    `on disk ${new Date(current.mtimeMs).toISOString()}${newer.length ? `; newer: ${newer.join(', ')}` : ''}). ` +
    'What you see is the old code with the current fixtures. Restart the server to load the new build (turn beadweaver-ui-review off and on in ' +
    'Claude Desktop, Settings > Developer, or restart Claude Desktop); do not reload the window, which hangs every later call (bw-bskj).'
  );
}

/** Throws unless `cachePath` can hold the VS Code download: not a file, and its nearest existing folder is writable. */
function assertCacheUsable(cachePath, fsApi = fs) {
  let at = path.resolve(cachePath);
  if (fsApi.existsSync(at) && !fsApi.statSync(at).isDirectory()) {
    throw new Error(`the VS Code cache ${at} is a file, not a folder: remove it so the download can create the folder.`);
  }
  while (!fsApi.existsSync(at)) {
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  try {
    fsApi.accessSync(at, fs.constants.W_OK);
  } catch {
    throw new Error(`the VS Code cache ${path.resolve(cachePath)} cannot be written (${at} is read-only): set BW_VSCODE_TEST_CACHE to a writable folder.`);
  }
}

const NETWORK = /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|did not finish within|getaddrinfo|certificate/i;
const CACHE = /EACCES|EPERM|ENOSPC|EROFS|EBUSY|EMFILE|ENOENT|EEXIST|EISDIR|ENOTDIR/;
const UNZIP = /unzip|extract|central directory|invalid (zip|archive)|corrupt|bad (zip|archive)|end of data/i;

/** Which part of the download failed: 'network' | 'cache' | 'unzip' | 'unknown'. */
function classifyDownloadError(err) {
  const text = `${err?.code ?? ''} ${err?.message ?? err} ${err?.cause?.code ?? ''} ${err?.cause?.message ?? ''}`;
  // The library words every failure "Failed to download and unzip", so judge by the system code under it first.
  if (NETWORK.test(text)) return 'network';
  if (CACHE.test(text)) return 'cache';
  if (UNZIP.test(text.replace(/Failed to download and unzip VS Code/gi, ''))) return 'unzip';
  return 'unknown';
}

/** Wraps a failed VS Code download with the cause (network, cache or unzip) and what to do about it. */
function explainDownloadError(err, cachePath) {
  const kind = classifyDownloadError(err);
  const detail = String(err?.message ?? err);
  const cache = path.resolve(cachePath);
  const advice = {
    network: `the network failed: check the connection (and any proxy) and call again; or reuse a downloaded VS Code by setting BW_VSCODE_TEST_CACHE to a folder that has one (cache: ${cache}).`,
    cache: `the cache folder failed: ${cache} cannot be written or is full. Free space or fix its permissions, or set BW_VSCODE_TEST_CACHE to another folder.`,
    unzip: `unpacking the download failed, so the cache holds a partial copy: delete ${cache} and call again.`,
    unknown: `the cause is not clear from the error; the cache is ${cache}. Retry, and if it repeats delete that folder and retry.`,
  }[kind];
  const e = new Error(`could not get VS Code (${kind}): ${advice} Original error: ${detail}`);
  e.cause = err;
  e.kind = kind;
  return e;
}

module.exports = { BUILD_OUTPUT, missingBuild, assertBuilt, isBeadWorktree, describeCheckout, buildStamp, describeBuild, staleBuildWarning, assertCacheUsable, classifyDownloadError, explainDownloadError };
