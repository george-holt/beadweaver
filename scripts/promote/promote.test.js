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

const { defaultHome, readToolJson, promoteTo, rollback, readPackVersion, deployLogPath } = require('./lib');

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
  const repoDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-promote-fixture-'));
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
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `bw-promote-${name}-`));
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

/** A stubbed `gc` CLI (bw-hs8.11): same shape as codeStub, logging its args (`import install`) instead of installing anything. */
function gcStub(log) {
  return commandStub('gc', log);
}

/** A directory with a fixture city.toml that already imports the beadweaver pack, pinned to `initialVersion`. */
function setupCity(initialVersion) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-promote-city-'));
  fs.writeFileSync(path.join(dir, 'city.toml'), `[imports.beadweaver]\nversion = "${initialVersion}"\n`);
  return dir;
}

function setupHome() {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-promote-home-'));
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
  const log = path.join(home, 'code.log');
  try {
    // The fixture's compile script exits 2 if node_modules is missing, so this only passes if npm ci ran first.
    const record = promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) });
    assert.strictEqual(record.commit, commitA);
  } finally {
    rm(repoDir);
    rm(home);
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

test('AC2: refuses (installs nothing) when test fails', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const log = path.join(home, 'code.log');
  process.env.FIXTURE_TEST_FAIL = '1';
  try {
    assert.throws(() => promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) }), /npm run test failed/);
    assert.deepStrictEqual(readToolJson(home), {});
    assert.strictEqual(fs.existsSync(log), false);
  } finally {
    delete process.env.FIXTURE_TEST_FAIL;
    rm(repoDir);
    rm(home);
  }
});

test('AC3: on success it records the commit in tool.json and installs the packaged vsix', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const log = path.join(home, 'code.log');
  try {
    const record = promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) });
    assert.strictEqual(record.commit, commitA);
    assert.strictEqual(record.previousCommit, undefined);
    assert.deepStrictEqual(readToolJson(home), { commit: commitA });
    const installed = fs.readFileSync(log, 'utf8');
    assert.match(installed, /--install-extension/);
    assert.match(installed, /\.vsix/);
  } finally {
    rm(repoDir);
    rm(home);
  }
});

test('AC4: --rollback reinstalls and records the previous commit', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const log = path.join(home, 'code.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) });
    const commitB = addCommit(repoDir, 'second.txt');
    promoteTo(repoDir, home, commitB, { codeCommand: codeStub(log) });
    assert.deepStrictEqual(readToolJson(home), { commit: commitB, previousCommit: commitA });

    const back = rollback(repoDir, home, { codeCommand: codeStub(log) });
    assert.strictEqual(back.commit, commitA);
    assert.strictEqual(back.previousCommit, commitB);
    assert.deepStrictEqual(readToolJson(home), { commit: commitA, previousCommit: commitB });
  } finally {
    rm(repoDir);
    rm(home);
  }
});

test('bw-rnja AC3: promote and rollback append {at, commit, replaces, source} to the deploy log', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const log = path.join(home, 'code.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log) });
    let entries = readDeployLog(home);
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].commit, commitA);
    assert.strictEqual(entries[0].replaces, undefined);
    assert.strictEqual(entries[0].source, 'promote');
    assert.strictEqual(typeof entries[0].at, 'string');

    const commitB = addCommit(repoDir, 'second.txt');
    promoteTo(repoDir, home, commitB, { codeCommand: codeStub(log) });
    entries = readDeployLog(home);
    assert.strictEqual(entries.length, 2);
    assert.strictEqual(entries[1].commit, commitB);
    assert.strictEqual(entries[1].replaces, commitA);
    assert.strictEqual(entries[1].source, 'promote');

    rollback(repoDir, home, { codeCommand: codeStub(log) });
    entries = readDeployLog(home);
    assert.strictEqual(entries.length, 3);
    assert.strictEqual(entries[2].commit, commitA);
    assert.strictEqual(entries[2].replaces, commitB);
    assert.strictEqual(entries[2].source, 'rollback');
  } finally {
    rm(repoDir);
    rm(home);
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
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const gcLog = path.join(home, 'gc.log');
  try {
    const record = promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log), cityDir, gcCommand: gcStub(gcLog) });
    assert.strictEqual(record.commit, commitA);
    assert.strictEqual(readPackVersion(cityDir, 'beadweaver'), `sha:${commitA}`);
    const invoked = fs.readFileSync(gcLog, 'utf8');
    assert.match(invoked, /import install/);
  } finally {
    rm(repoDir);
    rm(home);
    rm(cityDir);
  }
});

test('bw-hs8.11: with no cityDir, promoting never touches a city.toml or invokes gc', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const gcLog = path.join(home, 'gc.log');
  try {
    promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log), gcCommand: gcStub(gcLog) });
    assert.strictEqual(readPackVersion(cityDir, 'beadweaver'), 'sha:0000000000000000000000000000000000000000');
    assert.strictEqual(fs.existsSync(gcLog), false);
  } finally {
    rm(repoDir);
    rm(home);
    rm(cityDir);
  }
});

test('bw-hs8.11: refuses (tool.json unwritten) when the city has not imported the pack', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const cityDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-promote-city-'));
  fs.writeFileSync(path.join(cityDir, 'city.toml'), '[other]\nkey = "value"\n');
  const log = path.join(home, 'code.log');
  try {
    assert.throws(
      () => promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log), cityDir }),
      /no imports\.beadweaver version pin found/,
    );
    assert.deepStrictEqual(readToolJson(home), {}, 'tool.json must stay unwritten');
  } finally {
    rm(repoDir);
    rm(home);
    rm(cityDir);
  }
});

test('bw-hs8.11: refuses (tool.json unwritten) when gc import install fails', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const failingGc = commandStub('gc', path.join(home, 'gc.log'));
  fs.writeFileSync(failingGc, process.platform === 'win32' ? '@echo off\r\nexit /b 1\r\n' : '#!/bin/sh\nexit 1\n');
  try {
    assert.throws(
      () => promoteTo(repoDir, home, commitA, { codeCommand: codeStub(log), cityDir, gcCommand: failingGc }),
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
    rm(cityDir);
  }
});

test('bw-hs8.11 AC2: --rollback restores the previous pack pin', () => {
  const { repoDir, commitA } = setupRepo();
  const home = setupHome();
  const cityDir = setupCity('sha:0000000000000000000000000000000000000000');
  const log = path.join(home, 'code.log');
  const gcLog = path.join(home, 'gc.log');
  try {
    const options = { codeCommand: codeStub(log), cityDir, gcCommand: gcStub(gcLog) };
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
    rm(cityDir);
  }
});
