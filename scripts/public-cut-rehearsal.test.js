'use strict';
// Run: node --test scripts/public-cut-rehearsal.test.js
// The whole rehearsal on fixtures: a source repo, a bare scratch repo, a throwaway bd store. Never the live store or repo.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { runBd } = require('../kit/hooks/lib/bd-common');
const { initStore } = require('../kit/test/prepared-store');
const { rehearse, sameLocation, isolateStoreCopy, assertOwnPort, stopServer } =require('./public-cut-rehearsal');

const SCRIPT = path.join(__dirname, 'public-cut-rehearsal.js');
const hasFilterRepo = spawnSync('git', ['filter-repo', '--version'], { encoding: 'utf8' }).status === 0;
const skip = !hasFilterRepo && 'git filter-repo is not installed';
const SECRET_EMAIL = 'fixture.person@example.invalid';
const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rehearsal-cfg-')), 'gitconfig');
fs.writeFileSync(emptyConfig, '');
process.env.GIT_CONFIG_GLOBAL = emptyConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Fixture Person';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = SECRET_EMAIL;
if (!process.env.CLAUDE_CODE_SESSION_ID) process.env.CLAUDE_CODE_SESSION_ID = `public-cut-rehearsal-test-${process.pid}`;
const PRIV = { homeUser: 'Fixtureuser', emails: [SECRET_EMAIL], replacementEmail: 'noreply@example.invalid' };

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function write(dir, rel, content) {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

/** A source repo, an empty bare scratch repo, a private file and a store whose beads name the source's commits. */
function fixture(extra = {}) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-rehearsal-'));
  const src = path.join(root, 'source');
  fs.mkdirSync(src);
  git(src, 'init', '-q', '-b', 'main');
  const ids = [];
  const commit = (msg) => {
    git(src, 'add', '-A');
    git(src, 'commit', '-q', '-m', msg);
    ids.push(git(src, 'rev-parse', 'HEAD'));
  };
  write(src, 'src/a.ts', 'export const a = 1;\n');
  write(src, 'docs/demos/bw-xxxx/shot.png', 'png-bytes');
  commit('first');
  write(src, 'docs/notes.md', `opened C:\\Users\\Fixtureuser\\proj\nmail ${SECRET_EMAIL}\n${extra.note || ''}`);
  commit('second');
  const scratch = path.join(root, 'scratch.git');
  git(root, 'init', '-q', '--bare', scratch);
  const priv = path.join(root, 'private.json');
  fs.writeFileSync(priv, JSON.stringify(PRIV));

  const store = path.join(root, 'store');
  fs.mkdirSync(store);
  git(store, 'init', '-q', '-b', 'main');
  git(store, 'config', 'beads.role', 'contributor');
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'], { cwd: store });
  const beads = [];
  for (const commitId of ids) {
    const out = JSON.parse(runBd(['create', `bead ${commitId.slice(0, 7)}`, '--type', 'task', '--acceptance', 'x', '--json', '-C', store], { cwd: store }).out);
    const id = (Array.isArray(out) ? out[0] : out).id;
    runBd(['update', id, '--set-metadata', `merged_commit=${commitId}`, '-C', store], { cwd: store });
    beads.push(id);
  }
  try {
    runBd(['dolt', 'stop'], { cwd: store }); // a copy of a running server's files is not a store (embedded mode has none)
  } catch {
    /* no server to stop */
  }
  return { root, src, scratch, priv, store, ids, beads, report: path.join(root, 'report'), work: path.join(root, 'work') };
}

function teardown(f) {
  try {
    runBd(['dolt', 'stop'], { cwd: f.store });
  } catch {
    /* best effort */
  }
  try {
    fs.rmSync(f.root, { recursive: true, force: true });
  } catch {
    /* a just-exited dolt server can briefly hold a lock on Windows */
  }
}

const options = (f, more = {}) => ({ source: f.src, private: f.priv, scratch: f.scratch, store: f.store, report: f.report, work: f.work, verify: ['node -e "process.exit(0)"'], ...more });

test('AC: the whole cut rehearsed on a scratch repo passes; the report shows clone size, zero undecided findings and the remapped bead count', { skip }, () => {
  const f = fixture();
  try {
    const cli = spawnSync(process.execPath, [SCRIPT, '--source', f.src, '--private', f.priv, '--scratch', f.scratch, '--store', f.store, '--report', f.report, '--work', f.work, '--verify', 'node -e "process.exit(0)"'], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stdout + cli.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(f.report, 'report.json'), 'utf8'));
    assert.strictEqual(report.passed, true);
    assert.deepStrictEqual(report.steps.map((s) => s.step), ['rewrite', 'scan', 'push', 'clone', 'remap', 'verify']);
    assert.ok(report.cloneSize.packKib >= 0 && report.cloneSize.trackedBytes > 0, 'clone size is measured');
    assert.strictEqual(report.undecidedFindings, 0);
    assert.strictEqual(report.remappedBeads, 2);
    const md = fs.readFileSync(path.join(f.report, 'report.md'), 'utf8');
    assert.match(md, /PASSED/);
    assert.match(md, /Remapped beads: 2/);
    assert.ok(!md.includes('Fixtureuser') && !md.includes(SECRET_EMAIL) && !fs.readFileSync(path.join(f.report, 'report.json'), 'utf8').includes(SECRET_EMAIL), 'the report holds no private string');
    // the scratch repo holds the rewritten main, and the live store was not touched
    assert.strictEqual(git(f.scratch, 'rev-list', '--count', 'main'), '2');
    const live = JSON.parse(runBd(['show', f.beads[0], '--json', '-C', f.store], { cwd: f.store }).out);
    assert.strictEqual((Array.isArray(live) ? live[0] : live).metadata.merged_commit, f.ids[0]);
  } finally {
    teardown(f);
  }
});

test('a finding with no decision stops the rehearsal before anything is pushed, and the exit is 1', { skip }, () => {
  const f = fixture({ note: 'token = "' + 'aB3dE5gH7jK9mN1pQ3sT5vX7zC9' + '"\n' });
  try {
    const cli = spawnSync(process.execPath, [SCRIPT, '--source', f.src, '--private', f.priv, '--scratch', f.scratch, '--report', f.report, '--work', f.work, '--verify', 'node -e "process.exit(0)"'], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 1, cli.stdout + cli.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(f.report, 'report.json'), 'utf8'));
    assert.strictEqual(report.passed, false);
    assert.deepStrictEqual(report.steps.map((s) => [s.step, s.ok]), [['rewrite', true], ['scan', false]]);
    assert.ok(report.undecidedFindings >= 1);
    assert.strictEqual(git(f.scratch, 'for-each-ref'), '', 'nothing was pushed');
  } finally {
    teardown(f);
  }
});

test('a scratch repo that already has a branch, or is the source, is refused: no force, no second way to publish', { skip }, () => {
  const f = fixture();
  try {
    assert.throws(() => rehearse(options(f, { scratch: f.src })), /same repository as --source/);
    git(f.src, 'push', f.scratch, 'main:refs/heads/main');
    const r = rehearse(options(f));
    assert.strictEqual(r.passed, false);
    assert.match(r.steps.at(-1).error, /already has branches/);
    assert.strictEqual(git(f.scratch, 'rev-parse', 'main'), f.ids.at(-1), 'the existing branch is untouched');
  } finally {
    teardown(f);
  }
});

test('a failing verify command in the clone fails the rehearsal', { skip }, () => {
  const f = fixture();
  try {
    const r = rehearse(options(f, { verify: ['node -e "process.exit(3)"'] }));
    assert.strictEqual(r.passed, false);
    assert.strictEqual(r.steps.at(-1).step, 'verify');
    assert.match(r.steps.at(-1).error, /exited 3/);
  } finally {
    teardown(f);
  }
});

test('a store copy loses the files that name the live server, and a copy that still shares its port is refused before any write', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rehearsal-iso-'));
  try {
    const live = path.join(root, 'live', '.beads');
    const copy = path.join(root, 'copy', '.beads');
    for (const d of [live, copy]) {
      fs.mkdirSync(d, { recursive: true });
      for (const f of ['dolt-server.port', 'dolt-server.pid', 'dolt-server-config.yaml', 'dolt.gate.lock', 'redirect', 'metadata.json']) fs.writeFileSync(path.join(d, f), '58837');
    }
    isolateStoreCopy(copy);
    assert.deepStrictEqual(fs.readdirSync(copy), ['metadata.json']);
    assert.strictEqual(fs.readdirSync(live).length, 6, 'the live store is not touched');
    // the same port in both: refused (portOf reads the files); stopServer then does nothing and does not throw
    fs.writeFileSync(path.join(copy, 'dolt-server.port'), '58837');
    assert.throws(() => assertOwnPort(copy, live), /uses the live store's server \(port 58837\)/);
    fs.writeFileSync(path.join(copy, 'dolt-server.port'), '56879');
    assert.doesNotThrow(() => assertOwnPort(copy, live));
    fs.writeFileSync(path.join(copy, 'dolt-server.port'), '58837');
    stopServer(path.join(root, 'copy'), live);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sameLocation compares paths and urls alike', () => {
  assert.strictEqual(sameLocation('https://github.com/a/b.git', 'https://github.com/a/b'), true);
  assert.strictEqual(sameLocation('https://github.com/a/b', 'https://github.com/a/c'), false);
});
