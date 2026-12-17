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

/** A bench run that has not finished in this long is hung (it takes about a minute on Linux); see {@link withRunDeadline}. */
const DEFAULT_RUN_DEADLINE_MS = 5 * 60_000;

/** `BW_BENCH_RUN_DEADLINE_MS` when it is a positive number, else the default. */
function runDeadlineMs(env = process.env) {
  const n = Number(env.BW_BENCH_RUN_DEADLINE_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RUN_DEADLINE_MS;
}

/**
 * Settles like `promise`, or rejects once `ms` pass with `describeHang()`'s text (bw-gtwj). The hosted macOS runner starts
 * VS Code and then goes silent until the CI step's own timeout kills the whole process: the `finally` that keeps VS Code's
 * logs never runs and the step's retry never starts. Rejecting here, well before that timeout, lets both happen.
 */
function withRunDeadline(promise, ms, describeHang) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`VS Code ran for ${ms / 1000}s without finishing the bench. ${describeHang()}`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * The last timestamped line of the newest `exthost.log` under `logsDir`, to name where a hung host stopped. '' when none.
 */
function lastExtensionHostLine(logsDir, fsImpl = require('node:fs'), pathImpl = require('node:path')) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fsImpl.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = pathImpl.join(dir, e.name);
      if (e.isDirectory() && depth < 6) walk(p, depth + 1);
      else if (e.isFile() && e.name === 'exthost.log') found.push(p);
    }
  };
  walk(logsDir, 0);
  let best;
  let bestTime = -1;
  for (const f of found) {
    const t = fsImpl.statSync(f).mtimeMs;
    if (t > bestTime) {
      best = f;
      bestTime = t;
    }
  }
  if (!best) return '';
  // Only lines that start with a log timestamp: a warning's stack trace (run 49173411687) otherwise ends the file.
  const lines = fsImpl.readFileSync(best, 'utf8').split(/\r?\n/).filter((l) => /^\d{4}-\d{2}-\d{2} /.test(l));
  return lines.length ? `Last extension host log line: ${lines[lines.length - 1]}` : '';
}

/**
 * The VS Code executable test-electron returned, or on macOS the real one when VS Code renamed its binary (bw-fuyk:
 * on 1.150.0 `Visual Studio Code.app/Contents/MacOS/Electron` was not there, so every macOS host test died with ENOENT).
 * It looks in the app bundle beside the path (the one `*.app` of the install folder) and takes `Electron`, `Code` or
 * the bundle's only file; when nothing matches the error lists what is there, so the next rename is a one-line read.
 */
function resolveExecutable(executablePath, { platform = process.platform, fsImpl = require('node:fs'), pathImpl = require('node:path') } = {}) {
  if (fsImpl.existsSync(executablePath) || platform !== 'darwin') return executablePath;
  const marker = '.app';
  const cut = executablePath.indexOf(marker);
  const installDir = pathImpl.dirname(cut >= 0 ? executablePath.slice(0, cut + marker.length) : executablePath);
  const apps = fsImpl.existsSync(installDir) ? fsImpl.readdirSync(installDir).filter((n) => n.endsWith(marker)) : [];
  for (const app of apps) {
    const macos = pathImpl.join(installDir, app, 'Contents', 'MacOS');
    if (!fsImpl.existsSync(macos)) continue;
    const files = fsImpl.readdirSync(macos);
    const pick = ['Electron', 'Code', 'Visual Studio Code'].find((n) => files.includes(n)) ?? (files.length === 1 ? files[0] : undefined);
    if (pick) return pathImpl.join(macos, pick);
  }
  const listing = fsImpl.existsSync(installDir) ? fsImpl.readdirSync(installDir).join(', ') : '(folder missing)';
  throw new Error(`VS Code executable not found at ${executablePath}; ${installDir} holds: ${listing}`);
}

module.exports = {
  resolveExecutable,
  resolveVscodeTestCache,
  downloadDeadlineMs,
  withDeadline,
  runDeadlineMs,
  withRunDeadline,
  lastExtensionHostLine,
  DEFAULT_DOWNLOAD_DEADLINE_MS,
  DEFAULT_RUN_DEADLINE_MS,
};
