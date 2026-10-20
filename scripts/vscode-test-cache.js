'use strict';
/**
 * Where `npm test` keeps its VS Code download, and how long that download may take (bw-yjqx).
 *
 * @vscode/test-electron defaults its cache to `<cwd>/.vscode-test`, so every bead worktree's first `npm test`
 * downloaded ~340 MB afresh, and a download that stalled mid-connection hung forever: its own `timeout` is an
 * idle timeout per chunk, which a connection that stays open but sends nothing never trips. So the cache
 * defaults to the main checkout's `.vscode-test` (found through `git rev-parse --git-common-dir`, shared by all
 * linked worktrees), and the whole download gets a hard deadline that fails loudly.
 */
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** Generous for a cold ~340 MB download on a slow line, far short of "forever". */
const DEFAULT_DOWNLOAD_DEADLINE_MS = 15 * 60_000;

/**
 * `BW_VSCODE_TEST_CACHE` when set (scripts/promote/lib.js, verifyWorkspace.ts); otherwise the main checkout's
 * `.vscode-test`; otherwise (no git, or a bare common dir) `repoRoot`'s own `.vscode-test`.
 */
function resolveVscodeTestCache({ repoRoot, env = process.env }) {
  if (env.BW_VSCODE_TEST_CACHE) return env.BW_VSCODE_TEST_CACHE;
  const own = path.join(repoRoot, '.vscode-test');
  let commonDir;
  try {
    commonDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, ...env },
    }).trim();
  } catch {
    return own;
  }
  if (path.basename(commonDir) !== '.git') return own;
  return path.join(path.dirname(commonDir), '.vscode-test');
}

/** `BW_VSCODE_DOWNLOAD_DEADLINE_MS` when it is a positive number, else the default. */
function downloadDeadlineMs(env = process.env) {
  const n = Number(env.BW_VSCODE_DOWNLOAD_DEADLINE_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DOWNLOAD_DEADLINE_MS;
}

/** Settles like `promise`, or rejects with a clear error once `ms` pass; the timer is cleared as soon as either settles. */
function withDeadline(promise, ms, label) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `${label} did not finish within ${ms / 1000}s: likely a stalled connection to the VS Code CDN. ` +
              'Retry, or raise the limit with BW_VSCODE_DOWNLOAD_DEADLINE_MS.',
          ),
        ),
      ms,
    );
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

module.exports = { resolveVscodeTestCache, downloadDeadlineMs, withDeadline, DEFAULT_DOWNLOAD_DEADLINE_MS };
