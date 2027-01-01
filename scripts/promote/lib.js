'use strict';

/**
 * Promote and roll back the pinned Beadweaver tool install
 * (docs/decisions.md#tool-and-workpiece-the-running-beadweaver-is-a-pinned-install-the-repo-is-only-what-it-works-on-2026-10-14-bw-nqdy):
 * build and package an `origin/main` commit in a clean temporary checkout (never the
 * working tree), install the resulting VSIX, and record it in `home`'s tool.json. No `vscode`
 * import, so this runs as a plain `node` script outside the extension host.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { resolveMainBranch } = require('../../kit/hooks/lib/main-branch.js');
const { recordingWrites } = require('../../kit/hooks/lib/outside-changes.js');
const { tempWorkspace, removeTempWorkspace, keepTemp } = require('../temp-workspace.js');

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

/** `origin/<the repo's main branch>` (kit/hooks/lib/main-branch.js; `main` when the repo has none): what a commit must be on to be promoted. */
function defaultCommit(repoDir) {
  return `origin/${resolveMainBranch(repoDir) ?? 'main'}`;
}

/** Throws unless `commit` resolves to a commit reachable from `origin/<main branch>`; returns its full sha. */
function requireOnOriginMain(repoDir, commit) {
  const sha = git(repoDir, ['rev-parse', commit]);
  const originMain = defaultCommit(repoDir);
  const check = spawnSync('git', ['-C', repoDir, 'merge-base', '--is-ancestor', sha, originMain], { encoding: 'utf8' });
  if (check.status !== 0) {
    throw new Error(`${commit} (${sha}) is not on ${originMain}`);
  }
  return sha;
}

function makeCheckout(repoDir, sha) {
  const dir = tempWorkspace('bw-promote-');
  git(repoDir, ['worktree', 'add', '--detach', dir, sha]);
  return dir;
}

function removeCheckout(repoDir, dir) {
  if (keepTemp()) {
    removeTempWorkspace(dir); // BW_KEEP_TEMP=1 (bw-qtsp): prints the path; `git worktree remove` it by hand
    return;
  }
  try {
    spawnSync('git', ['-C', repoDir, 'worktree', 'remove', '--force', dir], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    removeTempWorkspace(dir);
    spawnSync('git', ['-C', repoDir, 'worktree', 'prune'], { encoding: 'utf8' });
  }
}

/** The one `.vsix` file `npm run package` produced directly in `dir`. */
function findVsix(dir) {
  const hit = fs.readdirSync(dir).find((n) => n.endsWith('.vsix'));
  return hit ? path.join(dir, hit) : undefined;
}

function packageJsonPath(dir) {
  return path.join(dir, 'package.json');
}

/**
 * The build's version string: MAJOR.MINOR from `dir`'s *committed* package.json (the human bumps
 * these by hand at milestones), patch replaced with `N` = `git rev-list --count <sha>` --
 * deterministic, monotonic, and never resets on a minor bump (docs/decisions.md "versioning
 * scheme", bw-tmhq).
 */
function computeBuildVersion(dir, sha) {
  const committed = JSON.parse(fs.readFileSync(packageJsonPath(dir), 'utf8'));
  const [major, minor] = String(committed.version).split('.');
  const count = git(dir, ['rev-list', '--count', sha]);
  return `${major}.${minor}.${count}`;
}

/** Rewrites `dir`'s (throwaway checkout, never committed) package.json with the build `version`
 * ({@link computeBuildVersion}) and stamps `sha` into it as `beadweaverBuildCommit`, before
 * packaging, so the built VSIX -- and the extension installed from it -- carries both. Returns
 * the updated (parsed) manifest. */
function stampBuildCommit(dir, version, sha) {
  const pkgPath = packageJsonPath(dir);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = version;
  pkg.beadweaverBuildCommit = sha;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
  return pkg;
}

function extensionId(pkg) {
  return `${pkg.publisher}.${pkg.name}-${pkg.version}`;
}

/** `BEADWEAVER_EXTENSIONS_DIR`, else `~/.vscode/extensions` -- where `code --install-extension` unpacks to. */
function defaultExtensionsDir() {
  const set = process.env.BEADWEAVER_EXTENSIONS_DIR;
  return set && set !== '' ? set : path.join(os.homedir(), '.vscode', 'extensions');
}

/**
 * The VS Code CLI. On Windows a bare `code` resolves to the install root's GUI `Code.exe`, which PATH
 * lists ahead of `bin\code.cmd`: it exits 0 having installed nothing (under the ELECTRON_RUN_AS_NODE=1
 * a VS Code-hosted terminal inherits, it is plain node and `--install-extension` is just an ignored
 * argument). So on Windows this is the absolute path of the first `code.cmd` on PATH -- absolute
 * because code.cmd finds Code.exe via `%~dp0`, which cmd.exe resolves against the cwd, not the
 * script's own dir, when a batch file is started by a bare name (bw-hcrk). Falls back to `code`.
 */
function defaultCodeCommand() {
  if (process.platform !== 'win32') {
    return 'code';
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir.replace(/^"|"$/g, ''), 'code.cmd');
    if (dir !== '' && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'code';
}

/** Blocks the current thread for `ms` -- a synchronous sleep, for polling inside promoteTo's otherwise-synchronous flow. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Throws unless the extension installed at `extensionsDir`'s `<publisher>.<name>-<version>` carries
 * `beadweaverBuildCommit === sha` -- i.e. unless `--install-extension` actually replaced the installed
 * bits with this build. VS Code's CLI exits 0 both on a real install and on a same-version no-op skip
 * (the bw-hcrk bug), so a 0 exit code alone never proves anything changed; a distinct `version` per
 * build ({@link computeBuildVersion}) also means a no-op skip would leave this exact `<version>`
 * directory missing outright, not merely stale. It polls for up to `timeoutMs` (default 20s) rather
 * than checking once, in case the files land after the CLI returns.
 */
function verifyInstalled(extensionsDir, pkg, sha, { timeoutMs = 20_000, pollMs = 500 } = {}) {
  const id = extensionId(pkg);
  const installedPath = path.join(extensionsDir, id, 'package.json');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let installed;
    let readErr;
    try {
      installed = JSON.parse(fs.readFileSync(installedPath, 'utf8'));
    } catch (err) {
      readErr = err;
    }
    if (installed && installed.beadweaverBuildCommit === sha) {
      return;
    }
    if (Date.now() >= deadline) {
      if (readErr) {
        throw new Error(`install did not produce a readable ${installedPath} (${readErr.message}); the installed extension was not replaced`);
      }
      throw new Error(
        `installed extension at ${installedPath} is built from ${installed.beadweaverBuildCommit ?? '(unstamped)'}, not ${sha}; the install silently skipped`,
      );
    }
    sleepSync(pollMs);
  }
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
 * Installs the kit of the promoted checkout `dir` into `repoDir` (`scripts/kit/install.js <repo> --kit
 * <dir>/kit`, so the files and the VERSION stamp come from the promoted commit, not the working tree).
 * Never throws: returns `{ok, ...}` for tool.json. A commit with no kit installer or no kit/ is `skipped`
 * (an older commit, or a fixture), which counts as ok. What the installer writes is noted under `home`, so no
 * running bead is held for it (bw-hsaj); its own `--check` names the files beforehand.
 */
function installKitFrom(dir, repoDir, timeoutMs, home = defaultHome()) {
  const installer = path.join(dir, 'scripts', 'kit', 'install.js');
  const kitDir = path.join(dir, 'kit');
  if (!fs.existsSync(installer) || !fs.existsSync(kitDir)) {
    return { ok: true, skipped: 'this commit has no kit/ or scripts/kit/install.js' };
  }
  const install = `"${process.execPath}" "${installer}" "${repoDir}" --kit "${kitDir}"`;
  const files = [...run(`${install} --check`, dir, timeoutMs).output.matchAll(/^drift: (.+?)\r?$/gm)].map((m) => path.resolve(repoDir, m[1]));
  const r = recordingWrites({ beadweaverHome: home, files, checkout: repoDir }, () => run(install, dir, timeoutMs));
  if (r.exitCode !== 0) {
    return { ok: false, exit: r.exitCode, error: r.output.trim() };
  }
  return { ok: true, exit: 0 };
}

/**
 * Builds and packages `commit` (must be on `origin/main`) in a clean temporary checkout of
 * `repoDir`. Before packaging, rewrites the checkout's (never committed) package.json version to
 * `MAJOR.MINOR.N` ({@link computeBuildVersion}) and stamps the sha itself as `beadweaverBuildCommit`
 * (docs/decisions.md "versioning scheme", bw-tmhq). Installs the resulting VSIX with
 * `codeCommand --force` (without `--force`, an already-installed version is silently skipped --
 * the bw-hcrk bug), then refuses to record anything unless
 * `<extensionsDir>/<publisher>.<name>-<version>/package.json` carries that same
 * `beadweaverBuildCommit` -- the only proof the install actually happened, since VS Code's CLI
 * exits 0 just as readily on a same-version no-op skip as on a real install. On success records
 * the commit in `home`'s tool.json (and the built `version`) as the current commit -- the commit
 * it replaces (if any) becomes `previousCommit`. When `cityDir` is given, also bumps its
 * `city.toml` `imports.beadweaver` pin to this commit's sha and runs `gcCommand import install`,
 * so one promote updates the Gas City backend's pack pin along with the Lite VSIX. Throws,
 * installing nothing, if the commit is off `origin/main` or any step (compile, package,
 * install, install verification, pack pin) fails; the temporary checkout is always removed. On
 * success also appends a `{at, commit, replaces, source}` line to `home`'s deploy log (bw-rnja,
 * docs/design/delivery-metrics.md#deploy) -- `source` is `'rollback'` when called through
 * {@link rollback}, `'promote'` otherwise.
 */
function promoteTo(
  repoDir,
  home,
  commit,
  {
    codeCommand = defaultCodeCommand(),
    gcCommand = 'gc',
    cityDir,
    extensionsDir = defaultExtensionsDir(),
    verifyTimeoutMs = 20_000,
    verifyPollMs = 500,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    source = 'promote',
  } = {},
) {
  const sha = requireOnOriginMain(repoDir, commit);
  const dir = makeCheckout(repoDir, sha);
  try {
    // A worktree checkout shares no node_modules with repoDir, so dependencies must be installed here first.
    // Stamping the version/sha below happens only after this succeeds, so npm ci validates the lockfile
    // against the committed package.json it actually matches, not the build's rewritten one.
    const ci = run('npm ci', dir, timeoutMs);
    if (ci.exitCode !== 0) {
      throw new Error(`npm ci failed (exit ${ci.exitCode}) in the clean checkout of ${sha}:\n${ci.output}`);
    }
    // Stamped before `package` runs, so the built vsix -- and the extension installed from it -- carries them.
    const version = computeBuildVersion(dir, sha);
    const pkg = stampBuildCommit(dir, version, sha);
    // No `test` step (bw-wxax): the merge queue already verified this commit, so re-running the
    // extension-host suite here added minutes and disk cost without new signal.
    for (const script of ['compile', 'package']) {
      const r = run(`npm run ${script}`, dir, timeoutMs);
      if (r.exitCode !== 0) {
        throw new Error(`npm run ${script} failed (exit ${r.exitCode}) in the clean checkout of ${sha}:\n${r.output}`);
      }
    }
    const vsix = findVsix(dir);
    if (!vsix) {
      throw new Error(`npm run package produced no .vsix file in ${dir}`);
    }
    // --force: without it `code --install-extension` silently skips an already-installed version and exits 0
    // (bw-hcrk), and --rollback installs a lower version, which needs --force too.
    const install = run(`"${codeCommand}" --install-extension "${vsix}" --force`, dir, timeoutMs);
    if (install.exitCode !== 0) {
      throw new Error(`${codeCommand} --install-extension failed (exit ${install.exitCode}):\n${install.output}`);
    }
    verifyInstalled(extensionsDir, pkg, sha, { timeoutMs: verifyTimeoutMs, pollMs: verifyPollMs });
    // bw-pqyd: the kit in `repoDir` follows the same commit, so a guard or policy change takes effect on promote.
    const kit = installKitFrom(dir, repoDir, timeoutMs, home);
    if (cityDir) {
      pinPack(cityDir, sha, { gcCommand, timeoutMs });
    }
    const previousCommit = readToolJson(home).commit;
    // Both installs are recorded, so a failed kit install is visible next to the extension that did install.
    // sourceRepo (bw-ywkp): the checkout the tool-version gap reads origin/main from, whatever workspace is open.
    const record = { commit: sha, previousCommit, version, sourceRepo: path.resolve(repoDir), extension: { ok: true, version }, kit };
    writeToolJson(home, record);
    appendDeployLog(home, { at: new Date().toISOString(), commit: sha, replaces: previousCommit, source });
    if (!kit.ok) {
      throw new Error(`the extension was installed, but the kit install into ${repoDir} failed (exit ${kit.exit}):\n${kit.error}`);
    }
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
  defaultExtensionsDir,
  defaultCodeCommand,
  toolJsonPath,
  readToolJson,
  writeToolJson,
  deployLogPath,
  requireOnOriginMain,
  defaultCommit,
  computeBuildVersion,
  extensionId,
  promoteTo,
  installKitFrom,
  rollback,
  findVsix,
  cityTomlPath,
  readPackVersion,
  writePackVersion,
};
