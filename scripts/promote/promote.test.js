'use strict';
// Run: node --test scripts/promote/promote.test.js
// Builds a throwaway git repo per docs/testing.md ("never against bw-demo, a real repo, or the live
// bead store"), with a stubbed `code` CLI (a script that just logs its arguments) and a fixture
// BEADWEAVER_HOME, and runs the real promote/rollback logic end to end against it.

const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { defaultHome, readToolJson, promoteTo, rollback, readPackVersion, deployLogPath, extensionId } = require('./lib');
const { tempWorkspace } = require('../temp-workspace.js');

// bw-qtsp: every fixture folder is removed when this file's process exits, also when run directly (outside the sealed
// `npm run test:scripts` temp) -- the code/gc stub folders were never removed and were the largest %TEMP% leak.
const tmpDir = (prefix) => tempWorkspace(prefix, { root: fs.realpathSync(os.tmpdir()) });

/** Every parsed line of `home`'s deploy log, in order; `[]` if the file does not exist. */
function readDeployLog(home) {
  if (!fs.existsSync(deployLogPath(home))) {
    return [];
  }
  return fs
    .readFileSync(deployLogPath(home), 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l));
}

function git(args, cwd) {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
}

// A `file:` dependency so `npm ci` has something real to install (a symlink/junction into fixture-dep/) without
// any network access, letting the compile fixture below detect whether `npm ci` ran (bw-qsvx AC1).
const FIXTURE_PACKAGE_JSON = JSON.stringify(
  {
    name: 'fixture',
    version: '0.0.1',
    publisher: 'fixture-pub',
    dependencies: { 'fixture-dep': 'file:./fixture-dep' },
    scripts: {
      // Exit 2 (distinct from the FIXTURE_COMPILE_FAIL case) if npm ci's install is missing, so a promoteTo
      // that skipped `npm ci` fails here instead of silently passing.
      compile: `node -e "process.exit(process.env.FIXTURE_COMPILE_FAIL === '1' ? 1 : (require('fs').existsSync('node_modules/fixture-dep/package.json') ? 0 : 2))"`,
      test: `node -e "process.exit(process.env.FIXTURE_TEST_FAIL === '1' ? 1 : 0)"`,
      package: `node -e "require('fs').writeFileSync('fixture-0.0.1.vsix', 'stub')"`,
    },
  },
  null,
  2,
);

const FIXTURE_DEP_PACKAGE_JSON = JSON.stringify({ name: 'fixture-dep', version: '1.0.0' }, null, 2);

/** A repo with one commit on `main`, `origin/main` pointing at it (no real remote needed). Returns { repoDir, commitA }. */
function setupRepo({ lockfile = true } = {}) {
  const repoDir = tmpDir('bw-promote-fixture-');
  git(['init', '-q', '-b', 'main'], repoDir);
  fs.writeFileSync(path.join(repoDir, 'package.json'), FIXTURE_PACKAGE_JSON);
  fs.mkdirSync(path.join(repoDir, 'fixture-dep'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'fixture-dep', 'package.json'), FIXTURE_DEP_PACKAGE_JSON);
  if (lockfile) {
    // Generated for real (offline: the only dependency is the local fixture-dep/ path), not hand-authored, so it
    // always matches the package.json above.
    execFileSync('npm', ['install', '--package-lock-only'], { cwd: repoDir, encoding: 'utf8', shell: true });
  }
  git(['add', '.'], repoDir);
  git(['commit', '-q', '-m', 'init'], repoDir);
  const commitA = git(['rev-parse', 'HEAD'], repoDir);
  git(['update-ref', 'refs/remotes/origin/main', commitA], repoDir);
  return { repoDir, commitA };
}

/** A second commit on `main`, with `origin/main` moved up to it. */
function addCommit(repoDir, name) {
  fs.writeFileSync(path.join(repoDir, name), name);
  git(['add', '.'], repoDir);
  git(['commit', '-q', '-m', name], repoDir);
  const sha = git(['rev-parse', 'HEAD'], repoDir);
  git(['update-ref', 'refs/remotes/origin/main', sha], repoDir);
  return sha;
}

/** A directory holding a stubbed CLI named `name` that appends its arguments to `log` and exits 0. Returns its absolute path. */
function commandStub(name, log) {
  const dir = tmpDir(`bw-promote-${name}-`);
  if (process.platform === 'win32') {
    const file = path.join(dir, `${name}.cmd`);
    fs.writeFileSync(file, `@echo off\r\necho %* >> "${log}"\r\n`);
    return file;
  }
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> "${log}"\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

function codeStub(log) {
  return commandStub('code', log);
}

/**
 * A `code` stub that, unlike {@link codeStub}, actually simulates an install: besides logging its
 * arguments, it reads the package.json in its cwd (promoteTo always runs the install command with
 * cwd set to the build checkout, which by then has the stamped `beadweaverBuildCommit`) and copies
 * it to `<extensionsDir>/<publisher>.<name>-<version>/package.json`, exactly what `verifyInstalled`
 * reads back -- first removing any other `<publisher>.<name>-*` directory already there, the way a
 * real `code --install-extension --force` replaces an older installed version (bw-tmhq AC6). Used
 * by tests exercising the success path; {@link codeStub} alone (installs nothing) is what exercises
 * the bw-hcrk bug's silent-skip case.
 */
function installingCodeStub(log, extensionsDir) {
  const dir = tmpDir('bw-promote-code-install-');
  const helper = path.join(dir, 'install.js');
  fs.writeFileSync(
    helper,
    [
      "const fs = require('fs');",
      "const path = require('path');",
      "const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));",
      'const prefix = `${pkg.publisher}.${pkg.name}-`;',
      'const extensionsDir = process.argv[2];',
      'for (const name of fs.readdirSync(extensionsDir).filter((n) => n.startsWith(prefix))) {',
      '  fs.rmSync(path.join(extensionsDir, name), { recursive: true, force: true });',
      '}',
      'const dest = path.join(extensionsDir, prefix + pkg.version);',
      'fs.mkdirSync(dest, { recursive: true });',
      "fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify(pkg));",
    ].join('\n'),
  );
  if (process.platform === 'win32') {
    const file = path.join(dir, 'code.cmd');
    fs.writeFileSync(file, `@echo off\r\necho %* >> "${log}"\r\nnode "${helper}" "${extensionsDir}"\r\n`);
    return file;
  }
  const file = path.join(dir, 'code');
  fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> "${log}"\nnode "${helper}" "${extensionsDir}"\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

/** A stubbed `gc` CLI (bw-hs8.11): same shape as codeStub, logging its args (`import install`) instead of installing anything. */
function gcStub(log) {
  return commandStub('gc', log);
}

/** A directory with a fixture city.toml that already imports the beadweaver pack, pinned to `initialVersion`. */
function setupCity(initialVersion) {
  const dir = tmpDir('bw-promote-city-');
  fs.writeFileSync(path.join(dir, 'city.toml'), `[imports.beadweaver]\nversion = "${initialVersion}"\n`);
  return dir;
}

function setupHome() {
  return tmpDir('bw-promote-home-');
}

/** A fixture `~/.vscode/extensions`-shaped directory, empty until a stub `code` "installs" into it. */
function setupExtensionsDir() {
  return tmpDir('bw-promote-extensions-');
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

test('defaultHome follows BEADWEAVER_HOME, else ~/.beadweaver', () => {
  const previous = process.env.BEADWEAVER_HOME;
  try {
    process.env.BEADWEAVER_HOME = '/tmp/fixture-home';
    assert.strictEqual(defaultHome(), '/tmp/fixture-home');
    delete process.env.BEADWEAVER_HOME;
    assert.strictEqual(defaultHome(), path.join(os.homedir(), '.beadweaver'));
  } finally {
    if (previous === undefined) delete process.env.BEADWEAVER_HOME;
    else process.env.BEADWEAVER_HOME = previous;
  }
});

test('AC1: refuses a commit that is not on origin/main', () => {
  const { repoDir } = setupRepo();
  const home = setupHome();
  const log = path.join(home, 'code.log');
  try {
    // A commit on a branch never merged into origin/main.
    git(['checkout', '-q', '-b', 'other'], repoDir);
    fs.writeFileSync(path.join(repoDir, 'off-main.txt'), 'x');
    git(['add', '.'], repoDir);
    git(['commit', '-q', '-m', 'off main'], repoDir);
    const offMain = git(['rev-parse', 'HEAD'], repoDir);
    git(['checkout', '-q', 'main'], repoDir);

    assert.throws(() => promoteTo(repoDir, home, offMain, { codeCommand: codeStub(log) }), /not on origin\/main/);
    assert.deepStrictEqual(readToolJson(home), {}, 'tool.json must stay unwritten');
    assert.strictEqual(fs.existsSync(log), false, 'code must never be invoked');
  } finally {
    rm(repoDir);
    rm(home);
  }
});

test('bw-qsvx AC1: refuses (installs nothing) when npm ci fails', () => {
  const { repoDir, commitA } = setupRepo({ lockfile: false });
  const home = setupHome();
  const log = path.join(home, 'code.log');
  try {
    // No package-lock.json: `npm ci` refuses outright, offline and deterministically.
    assert.throws(() => promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) }), /npm ci failed/);
    assert.deepStrictEqual(readToolJson(home), {}, 'tool.json must stay unwritten');
    assert.strictEqual(fs.existsSync(log), false, 'code must never be invoked');
  } finally {
    rm(repoDir);
    rm(home);
  }
});

test('bw-qsvx AC1: npm ci installs dependencies before compile runs', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    // The fixture's compile script exits 2 if node_modules is missing, so this only passes if npm ci ran first.
    const record = promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    assert.strictEqual(record.commit, commitA);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('AC2: refuses (installs nothing) when compile fails', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const log = path.join(home, 'code.log');
  process.env.FIXTURE_COMPILE_FAIL = '1';
  try {
    assert.throws(() => promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) }), /npm run compile failed/);
    assert.deepStrictEqual(readToolJson(home), {});
    assert.strictEqual(fs.existsSync(log), false);
  } finally {
    delete process.env.FIXTURE_COMPILE_FAIL;
    rm(repoDir);
    rm(home);
  }
});

test('bw-wxax AC2: a failing test script does NOT block promote (the merge queue already verified the commit)', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  process.env.FIXTURE_TEST_FAIL = '1';
  try {
    assert.doesNotThrow(() =>
      promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir }),
    );
    assert.strictEqual(readToolJson(home).commit, commitA);
  } finally {
    delete process.env.FIXTURE_TEST_FAIL;
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('AC3: on success it records the commit in tool.json and installs the packaged vsix', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    const record = promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    assert.strictEqual(record.commit, commitA);
    assert.strictEqual(record.previousCommit, undefined);
    assert.deepStrictEqual(readToolJson(home), { commit: commitA, version: record.version, sourceRepo: path.resolve(repoDir), extension: { ok: true, version: record.version }, kit: record.kit });
    const installed = fs.readFileSync(log, 'utf8');
    assert.match(installed, /--install-extension/);
    assert.match(installed, /\.vsix/);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('bw-hcrk AC1: the install invocation always carries --force', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    const record = promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    assert.strictEqual(record.commit, commitA);
    const invoked = fs.readFileSync(log, 'utf8');
    assert.match(invoked, /--install-extension/);
    assert.match(invoked, /--force/);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('bw-hcrk AC3/AC4: a same-version install that replaces nothing makes promoteTo throw, leaving tool.json and the deploy log unchanged', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    // A real first promote, so there is existing good state the failed one below must not disturb.
    promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    const toolBefore = readToolJson(home);
    const logBefore = readDeployLog(home);

    const commitB = addCommit(repoDir, 'second.txt');
    // codeStub (not installingCodeStub): exits 0 but writes nothing under extensionsDir -- exactly
    // VS Code's same-version no-op skip (bw-hcrk), or a build whose installed package.json otherwise
    // never carries the sha just built (bw-tmhq AC3).
    assert.throws(
      () => promoteTo(repoDir, home, commitB, { codeCommand: codeStub(log), extensionsDir, verifyTimeoutMs: 200, verifyPollMs: 20 }),
      /was not replaced|silently skipped/,
    );
    assert.deepStrictEqual(readToolJson(home), toolBefore, 'tool.json must be left exactly as before');
    assert.deepStrictEqual(readDeployLog(home), logBefore, 'the deploy log must be left exactly as before');
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

// On Windows, VS Code's install root (holding the GUI `Code.exe`) sits on PATH ahead of `bin\` (holding the
// `code.cmd` CLI wrapper), so a bare `code` runs Code.exe: it exits 0 and installs nothing -- or, under the
// ELECTRON_RUN_AS_NODE=1 every VS Code-hosted terminal inherits, runs as plain node. Modelled here by a
// non-installing `code.bat` (PATHEXT finds .BAT before .CMD) in a PATH dir ahead of the installing `code.cmd`.
test('bw-hcrk: with no codeCommand, the install reaches the code.cmd CLI even when another `code` is earlier on PATH', { skip: process.platform !== 'win32' }, () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  const decoyDir = tmpDir('bw-promote-code-gui-');
  fs.writeFileSync(path.join(decoyDir, 'code.bat'), `@echo off\r\necho decoy %* >> "${log}"\r\n`);
  const cliDir = path.dirname(installingCodeStub(log, extensionsDir));
  // Like VS Code's real bin\code.cmd, find its own files via %~dp0 -- which cmd.exe resolves against the cwd,
  // not the script's dir, when a batch file is started by a bare (quoted) name found on PATH.
  fs.writeFileSync(path.join(cliDir, 'code.cmd'), `@echo off\r\necho %* >> "${log}"\r\nnode "%~dp0install.js" "${extensionsDir}"\r\n`);
  const savedPath = process.env.PATH;
  process.env.PATH = [decoyDir, cliDir, savedPath].join(path.delimiter);
  try {
    const record = promoteTo(repoDir, home, commitA, { extensionsDir, verifyTimeoutMs: 200, verifyPollMs: 20 });
    assert.strictEqual(record.commit, commitA);
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /decoy/);
  } finally {
    process.env.PATH = savedPath;
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
    rm(decoyDir);
    rm(cliDir);
  }
});

test('AC4: --rollback reinstalls and records the previous commit', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    const commitB = addCommit(repoDir, 'second.txt');
    const second = promoteTo(repoDir, home, commitB, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    assert.deepStrictEqual(readToolJson(home), { commit: commitB, previousCommit: commitA, version: second.version, sourceRepo: path.resolve(repoDir), extension: { ok: true, version: second.version }, kit: second.kit });

    const back = rollback(repoDir, home, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    assert.strictEqual(back.commit, commitA);
    assert.strictEqual(back.previousCommit, commitB);
    assert.deepStrictEqual(readToolJson(home), { commit: commitA, previousCommit: commitB, version: back.version, sourceRepo: path.resolve(repoDir), extension: { ok: true, version: back.version }, kit: back.kit });
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('bw-hcrk AC2: rollback reinstalls with --force too', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    const commitB = addCommit(repoDir, 'second.txt');
    promoteTo(repoDir, home, commitB, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    fs.writeFileSync(log, ''); // clear the promotes' own invocations so only the rollback's remains below

    rollback(repoDir, home, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    const invoked = fs.readFileSync(log, 'utf8');
    assert.match(invoked, /--install-extension/);
    assert.match(invoked, /--force/);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('bw-rnja AC3: promote and rollback append {at, commit, replaces, source} to the deploy log', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    let entries = readDeployLog(home);
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].commit, commitA);
    assert.strictEqual(entries[0].replaces, undefined);
    assert.strictEqual(entries[0].source, 'promote');
    assert.strictEqual(typeof entries[0].at, 'string');

    const commitB = addCommit(repoDir, 'second.txt');
    promoteTo(repoDir, home, commitB, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    entries = readDeployLog(home);
    assert.strictEqual(entries.length, 2);
    assert.strictEqual(entries[1].commit, commitB);
    assert.strictEqual(entries[1].replaces, commitA);
    assert.strictEqual(entries[1].source, 'promote');

    rollback(repoDir, home, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    entries = readDeployLog(home);
    assert.strictEqual(entries.length, 3);
    assert.strictEqual(entries[2].commit, commitA);
    assert.strictEqual(entries[2].replaces, commitB);
    assert.strictEqual(entries[2].source, 'rollback');
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('rollback refuses when tool.json has no previous commit', () => {
  const home = setupHome();
  try {
    assert.throws(() => rollback('irrelevant', home), /no previous commit recorded/);
  } finally {
    rm(home);
  }
});

test('bw-hs8.11 AC1: a cityDir gets imports.beadweaver pinned to the promoted sha and a stubbed gc import install runs', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const gcLog = path.join(home, 'gc.log');
  try {
    const record = promoteTo(repoDir, home, commitA, {
      codeCommand: installingCodeStub(log, extensionsDir),
      extensionsDir,
      cityDir,
      gcCommand: gcStub(gcLog),
    });
    assert.strictEqual(record.commit, commitA);
    assert.strictEqual(readPackVersion(cityDir, 'beadweaver'), `sha:${commitA}`);
    const invoked = fs.readFileSync(gcLog, 'utf8');
    assert.match(invoked, /import install/);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
    rm(cityDir);
  }
});

test('bw-hs8.11: with no cityDir, promoting never touches a city.toml or invokes gc', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const gcLog = path.join(home, 'gc.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir, gcCommand: gcStub(gcLog) });
    assert.strictEqual(readPackVersion(cityDir, 'beadweaver'), 'sha:0000000000000000000000000000000000000000');
    assert.strictEqual(fs.existsSync(gcLog), false);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
    rm(cityDir);
  }
});

test('bw-hs8.11: refuses (tool.json unwritten) when the city has not imported the pack', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const cityDir = tmpDir('bw-promote-city-');
  fs.writeFileSync(path.join(cityDir, 'city.toml'), '[other]\nkey = "value"\n');
  const log = path.join(home, 'code.log');
  try {
    assert.throws(
      () => promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir, cityDir }),
      /no imports\.beadweaver version pin found/,
    );
    assert.deepStrictEqual(readToolJson(home), {}, 'tool.json must stay unwritten');
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
    rm(cityDir);
  }
});

test('bw-hs8.11: refuses (tool.json unwritten) when gc import install fails', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const failingGc = commandStub('gc', path.join(home, 'gc.log'));
  fs.writeFileSync(failingGc, process.platform === 'win32' ? '@echo off\r\nexit /b 1\r\n' : '#!/bin/sh\nexit 1\n');
  try {
    assert.throws(
      () =>
        promoteTo(repoDir, home, commitA, {
          codeCommand: installingCodeStub(log, extensionsDir),
          extensionsDir,
          cityDir,
          gcCommand: failingGc,
        }),
      /import install failed/,
    );
    assert.deepStrictEqual(readToolJson(home), {}, 'tool.json must stay unwritten');
    assert.strictEqual(
      readPackVersion(cityDir, 'beadweaver'),
      'sha:0000000000000000000000000000000000000000',
      'a failed gc import install must revert the pin, not leave it pointing at a sha that was never applied',
    );
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
    rm(cityDir);
  }
});

test('bw-hs8.11 AC2: --rollback restores the previous pack pin', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const gcLog = path.join(home, 'gc.log');
  try {
    const options = { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir, cityDir, gcCommand: gcStub(gcLog) };
    promoteTo(repoDir, home, commitA, options);
    const commitB = addCommit(repoDir, 'second.txt');
    promoteTo(repoDir, home, commitB, options);
    assert.strictEqual(readPackVersion(cityDir, 'beadweaver'), `sha:${commitB}`);

    const back = rollback(repoDir, home, options);
    assert.strictEqual(back.commit, commitA);
    assert.strictEqual(readPackVersion(cityDir, 'beadweaver'), `sha:${commitA}`);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
    rm(cityDir);
  }
});

test('bw-tmhq AC1: packages with version MAJOR.MINOR.N (N = rev-list count of the sha) and stamps the sha; the committed package.json is untouched', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    const commitB = addCommit(repoDir, 'second.txt');
    const count = git(['rev-list', '--count', commitB], repoDir);
    const record = promoteTo(repoDir, home, commitB, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });

    const expectedVersion = `0.0.${count}`;
    assert.strictEqual(record.version, expectedVersion);
    const installedDir = path.join(extensionsDir, extensionId({ publisher: 'fixture-pub', name: 'fixture', version: expectedVersion }));
    const installed = JSON.parse(fs.readFileSync(path.join(installedDir, 'package.json'), 'utf8'));
    assert.strictEqual(installed.version, expectedVersion);
    assert.strictEqual(installed.beadweaverBuildCommit, commitB);

    const committed = JSON.parse(git(['show', `${commitB}:package.json`], repoDir));
    assert.strictEqual(committed.version, '0.0.1', 'the committed package.json keeps its MAJOR.MINOR.0 version');
    assert.strictEqual(committed.beadweaverBuildCommit, undefined, 'the sha is never stamped into the committed package.json');
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

test('bw-tmhq AC6: re-running promote over an existing install replaces it (new version and sha, old install directory gone)', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    const first = promoteTo(repoDir, home, commitA, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    const dirA = path.join(extensionsDir, extensionId({ publisher: 'fixture-pub', name: 'fixture', version: first.version }));
    assert.ok(fs.existsSync(dirA), 'the first promote installed its version directory');

    const commitB = addCommit(repoDir, 'second.txt');
    const second = promoteTo(repoDir, home, commitB, { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir });
    assert.notStrictEqual(second.version, first.version, 'each build gets a distinct version (N = rev-list count)');
    const dirB = path.join(extensionsDir, extensionId({ publisher: 'fixture-pub', name: 'fixture', version: second.version }));

    assert.strictEqual(fs.existsSync(dirA), false, 'the earlier version directory is replaced, not left behind');
    const installed = JSON.parse(fs.readFileSync(path.join(dirB, 'package.json'), 'utf8'));
    assert.strictEqual(installed.version, second.version);
    assert.strictEqual(installed.beadweaverBuildCommit, commitB);
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
});

// bw-pqyd: promoting also installs the kit of the promoted commit into the checkout it promotes from.
const REAL_INSTALLER = path.join(__dirname, '..', 'kit', 'install.js');
const REAL_RULE_ID = path.join(__dirname, '..', '..', 'kit', 'hooks', 'lib', 'rule-id.js');

/** A commit on `main` (origin/main moved up) that adds kit/ (one real guard-stamp module plus `marker`) and an installer. */
function addKitCommit(repoDir, marker, installerSource = fs.readFileSync(REAL_INSTALLER, 'utf8')) {
  fs.mkdirSync(path.join(repoDir, 'kit', 'hooks', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, 'scripts', 'kit'), { recursive: true });
  fs.copyFileSync(REAL_RULE_ID, path.join(repoDir, 'kit', 'hooks', 'lib', 'rule-id.js'));
  fs.writeFileSync(path.join(repoDir, 'kit', 'marker.txt'), marker);
  fs.writeFileSync(path.join(repoDir, 'scripts', 'kit', 'install.js'), installerSource);
  git(['add', '.'], repoDir);
  git(['commit', '-q', '-m', `kit ${marker}`], repoDir);
  const sha = git(['rev-parse', 'HEAD'], repoDir);
  git(['update-ref', 'refs/remotes/origin/main', sha], repoDir);
  return sha;
}

function withKitFixture(fn) {
  const { repoDir } = setupRepo();
  const home = setupHome();
  const extensionsDir = setupExtensionsDir();
  const log = path.join(home, 'code.log');
  try {
    fn({ repoDir, home, extensionsDir, options: { codeCommand: installingCodeStub(log, extensionsDir), extensionsDir } });
  } finally {
    rm(repoDir);
    rm(home);
    rm(extensionsDir);
  }
}

test('bw-pqyd AC1: after promote, .claude/kit/ matches kit/ at the promoted commit, including the version stamp', () => {
  withKitFixture(({ repoDir, home, options }) => {
    addKitCommit(repoDir, 'old');
    const first = promoteTo(repoDir, home, 'origin/main', options);
    assert.strictEqual(fs.readFileSync(path.join(repoDir, '.claude', 'kit', 'marker.txt'), 'utf8'), 'old');
    assert.strictEqual(first.kit.ok, true);

    const changed = addKitCommit(repoDir, 'new');
    promoteTo(repoDir, home, changed, options);
    for (const rel of ['marker.txt', 'hooks/lib/rule-id.js']) {
      const text = (p) => fs.readFileSync(p, 'utf8').split('\r\n').join('\n'); // the checkout may convert line endings
      assert.strictEqual(
        text(path.join(repoDir, '.claude', 'kit', rel)),
        text(path.join(repoDir, 'kit', rel)),
        `.claude/kit/${rel} must equal kit/${rel} at the promoted commit`,
      );
    }
    assert.strictEqual(fs.readFileSync(path.join(repoDir, '.claude', 'kit', 'VERSION'), 'utf8').trim(), changed);
  });
});

test('bw-pqyd AC2: a failing kit install is reported (non-zero), and tool.json records both installs', () => {
  withKitFixture(({ repoDir, home, options }) => {
    const sha = addKitCommit(repoDir, 'x', 'console.error("boom"); process.exit(3);');
    assert.throws(() => promoteTo(repoDir, home, sha, options), /kit install .* failed \(exit 3\)[\s\S]*boom/);
    const tool = readToolJson(home);
    assert.strictEqual(tool.commit, sha, 'the extension did install, so it is recorded');
    assert.strictEqual(tool.extension.ok, true);
    assert.strictEqual(tool.kit.ok, false);
    assert.strictEqual(tool.kit.exit, 3);
    assert.match(tool.kit.error, /boom/);
  });
});

test('bw-pqyd AC2: a successful promote records the extension and the kit result in tool.json', () => {
  withKitFixture(({ repoDir, home, options }) => {
    const sha = addKitCommit(repoDir, 'x');
    const record = promoteTo(repoDir, home, sha, options);
    assert.deepStrictEqual(readToolJson(home), { commit: sha, version: record.version, sourceRepo: path.resolve(repoDir), extension: { ok: true, version: record.version }, kit: { ok: true, exit: 0 } });
  });
});

test('bw-pqyd AC2: a promote.js run exits non-zero when the kit install fails', () => {
  withKitFixture(({ repoDir, home, options }) => {
    const sha = addKitCommit(repoDir, 'x', 'process.exit(3);');
    const script = `const { promoteTo } = require(${JSON.stringify(path.join(__dirname, 'lib.js'))});
try { promoteTo(process.cwd(), ${JSON.stringify(home)}, ${JSON.stringify(sha)}, ${JSON.stringify(options)}); } catch (e) { console.error(e.message); process.exitCode = 1; }`;
    const r = require('child_process').spawnSync(process.execPath, ['-e', script], { cwd: repoDir, encoding: 'utf8' });
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /kit install .* failed/);
  });
});

test('bw-pqyd AC3: a guard run from the installed kit carries the promoted commit\'s kit stamp', () => {
  withKitFixture(({ repoDir, home, options }) => {
    const sha = addKitCommit(repoDir, 'x');
    promoteTo(repoDir, home, sha, options);
    const guard = path.join(repoDir, '.claude', 'kit', 'hooks', 'lib', 'rule-id.js');
    const out = execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(guard)}).ruleId('g', 'r'))`], { encoding: 'utf8' });
    assert.strictEqual(out, `[rule:g/r kit:${sha.slice(0, 7)}]`);
  });
});

/** A repo with one commit on `master`, `origin/master` pointing at it and no `main` anywhere (bw-ktag). */
function setupMasterRepo() {
  const repoDir = tmpDir('bw-promote-master-');
  git(['init', '-q', '-b', 'master'], repoDir);
  fs.writeFileSync(path.join(repoDir, 'a.txt'), 'a');
  git(['add', '.'], repoDir);
  git(['commit', '-q', '-m', 'init'], repoDir);
  const sha = git(['rev-parse', 'HEAD'], repoDir);
  git(['update-ref', 'refs/remotes/origin/master', sha], repoDir);
  return { repoDir, sha };
}

test('bw-ktag AC5: on a master-default repo a commit on origin/master is accepted and one off it names origin/master', () => {
  const { requireOnOriginMain } = require('./lib');
  const { repoDir, sha } = setupMasterRepo();
  try {
    assert.strictEqual(requireOnOriginMain(repoDir, sha), sha);
    git(['checkout', '-q', '-b', 'other'], repoDir);
    fs.writeFileSync(path.join(repoDir, 'off.txt'), 'x');
    git(['add', '.'], repoDir);
    git(['commit', '-q', '-m', 'off'], repoDir);
    assert.throws(() => requireOnOriginMain(repoDir, 'HEAD'), /not on origin\/master/);
  } finally {
    rm(repoDir);
  }
});

test('bw-ktag AC5: the commit promote.js promotes by default is origin/<the repo\'s main branch>', () => {
  const { defaultCommit } = require('./lib');
  const master = setupMasterRepo();
  const main = setupRepo({ lockfile: false });
  try {
    assert.strictEqual(defaultCommit(master.repoDir), 'origin/master');
    assert.strictEqual(defaultCommit(main.repoDir), 'origin/main');
  } finally {
    rm(master.repoDir);
    rm(main.repoDir);
  }
});
