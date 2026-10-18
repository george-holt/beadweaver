'use strict';

/**
 * Promote and roll back the pinned Beadweaver tool install
 * (docs/decisions.md#tool-and-workpiece-the-running-beadweaver-is-a-pinned-install-the-repo-is-only-what-it-works-on-2026-10-14-bw-nqdy):
 * build, test and package an `origin/main` commit in a clean temporary checkout (never the
 * working tree), install the resulting VSIX, and record it in `home`'s tool.json. No `vscode`
 * import, so this runs as a plain `node` script outside the extension host.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BUFFER = 64 * 1024 * 1024;
const BEADWEAVER_PACK_NAME = 'beadweaver';

/** `BEADWEAVER_HOME`, else `~/.beadweaver` -- same convention as src/settings/projectSettings.ts. */
function defaultHome() {
  const set = process.env.BEADWEAVER_HOME;
  return set && set !== '' ? set : path.join(os.homedir(), '.beadweaver');
}

function toolJsonPath(home) {
  return path.join(home, 'tool.json');
}

/** `{}` when the file is missing or unreadable -- promoting for the first time has no previous commit. */
function readToolJson(home) {
  try {
    return JSON.parse(fs.readFileSync(toolJsonPath(home), 'utf8'));
  } catch {
    return {};
  }
}

function writeToolJson(home, data) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(toolJsonPath(home), JSON.stringify(data, null, 2));
}

function deployLogPath(home) {
  return path.join(home, 'deploys.jsonl');
}

/** Appends one line to `home`'s deploy log (src/metrics/deployLog.ts writes the same file for `activation` entries). */
function appendDeployLog(home, entry) {
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(deployLogPath(home), `${JSON.stringify(entry)}\n`);
}

function git(repoDir, args) {
  return execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8' }).trim();
}

/** Runs `command` (a full shell command line) in `cwd`; never throws for a failing command, only for one that cannot be spawned at all. */
function run(command, cwd, timeoutMs, extraEnv) {
  const env = extraEnv ? { ...process.env, ...extraEnv } : undefined;
  const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_BUFFER, env });
  if (r.error) {
    throw r.error;
  }
  return { exitCode: r.status ?? -1, output: (r.stdout || '') + (r.stderr || '') };
}

/** Throws unless `commit` resolves to a commit reachable from `origin/main`; returns its full sha. */
function requireOnOriginMain(repoDir, commit) {
  const sha = git(repoDir, ['rev-parse', commit]);
  const check = spawnSync('git', ['-C', repoDir, 'merge-base', '--is-ancestor', sha, 'origin/main'], { encoding: 'utf8' });
  if (check.status !== 0) {
    throw new Error(`${commit} (${sha}) is not on origin/main`);
  }
  return sha;
}

function makeCheckout(repoDir, sha) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-promote-'));
  git(repoDir, ['worktree', 'add', '--detach', dir, sha]);
  return dir;
}

function removeCheckout(repoDir, dir) {
  try {
    spawnSync('git', ['-C', repoDir, 'worktree', 'remove', '--force', dir], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    spawnSync('git', ['-C', repoDir, 'worktree', 'prune'], { encoding: 'utf8' });
  }
}

/** The one `.vsix` file `npm run package` produced directly in `dir`. */
function findVsix(dir) {
  const hit = fs.readdirSync(dir).find((n) => n.endsWith('.vsix'));
  return hit ? path.join(dir, hit) : undefined;
}

function cityTomlPath(cityDir) {
  return path.join(cityDir, 'city.toml');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches `city.toml`'s `imports.<packName>` table however deep its dotted path (bare
 * `[imports.beadweaver]` or nested, e.g. `[defaults.rig.imports.beadweaver]`, the shape seen for
 * the gastown pack in docs/spikes/gas-install-findings.md), capturing its `version = "..."` value.
 */
function packVersionRegex(packName) {
  return new RegExp(`(\\[[\\w.]*imports\\.${escapeRegExp(packName)}\\][^[]*?version\\s*=\\s*")([^"]*)(")`);
}

/** The pinned `version` of `<cityDir>/city.toml`'s `imports.<packName>` table. Throws if the file
 * or that table/field is missing -- a city that has never imported the pack has nothing to pin. */
function readPackVersion(cityDir, packName) {
  const file = cityTomlPath(cityDir);
  const text = fs.readFileSync(file, 'utf8');
  const match = packVersionRegex(packName).exec(text);
  if (!match) {
    throw new Error(`no imports.${packName} version pin found in ${file}`);
  }
  return match[2];
}

function writePackVersion(cityDir, packName, version) {
  const file = cityTomlPath(cityDir);
  const text = fs.readFileSync(file, 'utf8');
  const regex = packVersionRegex(packName);
  if (!regex.test(text)) {
    throw new Error(`no imports.${packName} version pin found in ${file}`);
  }
  fs.writeFileSync(file, text.replace(regex, (_m, pre, _old, post) => `${pre}${version}${post}`));
}

/**
 * Pins `cityDir`'s `imports.beadweaver` to `sha:<sha>` and re-applies it with `gc import install`.
 * Reverts the pin to what it was if `gc import install` fails, so a failed apply never leaves
 * city.toml pointing at a pin that was never actually installed.
 */
function pinPack(cityDir, sha, { gcCommand = 'gc', timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const previous = readPackVersion(cityDir, BEADWEAVER_PACK_NAME);
  writePackVersion(cityDir, BEADWEAVER_PACK_NAME, `sha:${sha}`);
  const r = run(`"${gcCommand}" import install`, cityDir, timeoutMs);
  if (r.exitCode !== 0) {
    writePackVersion(cityDir, BEADWEAVER_PACK_NAME, previous);
    throw new Error(`${gcCommand} import install failed (exit ${r.exitCode}) in ${cityDir}:\n${r.output}`);
  }
}

/**
 * Builds, tests and packages `commit` (must be on `origin/main`) in a clean temporary checkout of
 * `repoDir`, installs the resulting VSIX with `codeCommand`, and records it in `home`'s tool.json
 * as the current commit -- the commit it replaces (if any) becomes `previousCommit`. When
 * `cityDir` is given, also bumps its `city.toml` `imports.beadweaver` pin to this commit's sha and
 * runs `gcCommand import install`, so one promote updates the Gas City backend's pack pin along
 * with the Lite VSIX. Throws, installing nothing, if the commit is off `origin/main` or any step
 * (compile, test, package, install, pack pin) fails; the temporary checkout is always removed.
 * On success also appends a `{at, commit, replaces, source}` line to `home`'s deploy log
 * (bw-rnja, docs/design/delivery-metrics.md#deploy) -- `source` is `'rollback'` when called
 * through {@link rollback}, `'promote'` otherwise.
 */
function promoteTo(repoDir, home, commit, { codeCommand = 'code', gcCommand = 'gc', cityDir, timeoutMs = DEFAULT_TIMEOUT_MS, source = 'promote' } = {}) {
  const sha = requireOnOriginMain(repoDir, commit);
  const dir = makeCheckout(repoDir, sha);
  try {
    // A worktree checkout shares no node_modules with repoDir, so dependencies must be installed here first.
    const ci = run('npm ci', dir, timeoutMs);
    if (ci.exitCode !== 0) {
      throw new Error(`npm ci failed (exit ${ci.exitCode}) in the clean checkout of ${sha}:\n${ci.output}`);
    }
    for (const script of ['compile', 'test', 'package']) {
      // bw-qsvx: runTest.ts's VS Code test download defaults to cwd/.vscode-test, which would otherwise be
      // downloaded fresh into every throwaway checkout and then deleted with it.
      const extraEnv = script === 'test' ? { BW_VSCODE_TEST_CACHE: path.join(home, 'vscode-test-cache') } : undefined;
      const r = run(`npm run ${script}`, dir, timeoutMs, extraEnv);
      if (r.exitCode !== 0) {
        throw new Error(`npm run ${script} failed (exit ${r.exitCode}) in the clean checkout of ${sha}:\n${r.output}`);
      }
    }
    const vsix = findVsix(dir);
    if (!vsix) {
      throw new Error(`npm run package produced no .vsix file in ${dir}`);
    }
    const install = run(`"${codeCommand}" --install-extension "${vsix}"`, dir, timeoutMs);
    if (install.exitCode !== 0) {
      throw new Error(`${codeCommand} --install-extension failed (exit ${install.exitCode}):\n${install.output}`);
    }
    if (cityDir) {
      pinPack(cityDir, sha, { gcCommand, timeoutMs });
    }
    const previousCommit = readToolJson(home).commit;
    const record = { commit: sha, previousCommit };
    writeToolJson(home, record);
    appendDeployLog(home, { at: new Date().toISOString(), commit: sha, replaces: previousCommit, source });
    return record;
  } finally {
    removeCheckout(repoDir, dir);
  }
}

/** Reinstalls `home`'s tool.json `previousCommit`, swapping it with the current commit. Throws if none is recorded. */
function rollback(repoDir, home, options) {
  const tool = readToolJson(home);
  if (!tool.previousCommit) {
    throw new Error(`no previous commit recorded in ${toolJsonPath(home)}; nothing to roll back to`);
  }
  return promoteTo(repoDir, home, tool.previousCommit, { ...options, source: 'rollback' });
}

module.exports = {
  defaultHome,
  toolJsonPath,
  readToolJson,
  writeToolJson,
  deployLogPath,
  requireOnOriginMain,
  promoteTo,
  rollback,
  findVsix,
  cityTomlPath,
  readPackVersion,
  writePackVersion,
};
