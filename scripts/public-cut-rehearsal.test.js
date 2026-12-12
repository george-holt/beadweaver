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
const { stateDir } = require('../kit/hooks/lib/kit-location');
const { rehearse, sameLocation, isolateStoreCopy, assertOwnPort, stopServer, checkRunbook, assertNoStoreRefs, storeRefsOn, RUNBOOK } = require('./public-cut-rehearsal');

const SCRIPT = path.join(__dirname, 'public-cut-rehearsal.js');
const hasFilterRepo = spawnSync('git', ['filter-repo', '--version'], { encoding: 'utf8' }).status === 0;
const skip = !hasFilterRepo && 'git filter-repo is not installed';
const SECRET_EMAIL = 'fixture.person@example.invalid';
const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rehearsal-cfg-')), 'gitconfig');
// core.longpaths: bd's git-remote cache nests a 64-hex dir, a uuid ref and a store path, past 260 characters under a sealed temp dir
fs.writeFileSync(emptyConfig, '[core]\n\tlongpaths = true\n');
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
    assert.deepStrictEqual(report.steps.map((s) => s.step), ['runbook', 'rewrite', 'scan', 'push', 'clone', 'after-checks', 'remap', 'verify']);
    assert.deepStrictEqual(Object.keys(report.steps[0].runbookSteps).sort(), ['no-store-refs-on-public', 'store-backup-at-archive', 'store-sync-removed']);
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
    assert.deepStrictEqual(report.steps.map((s) => [s.step, s.ok]), [['runbook', true], ['rewrite', true], ['scan', false]]);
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

test('AC2: the after-check fails on a repo that holds the bead store and passes on one that does not', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-rehearsal-refs-'));
  try {
    const clean = path.join(root, 'clean.git');
    const leaked = path.join(root, 'leaked.git');
    for (const r of [clean, leaked]) git(root, 'init', '-q', '--bare', '-b', 'main', r);
    const work = path.join(root, 'work');
    fs.mkdirSync(work);
    git(work, 'init', '-q', '-b', 'main');
    git(work, 'commit', '--allow-empty', '-qm', 'one');
    git(work, 'push', '-q', clean, 'main');
    git(work, 'push', '-q', leaked, 'main', 'HEAD:refs/dolt/data');
    assert.deepStrictEqual(assertNoStoreRefs(clean), { storeRefs: 0 });
    assert.throws(() => assertNoStoreRefs(leaked), /holds the bead store \(refs\/dolt\/data\)/);
    git(work, 'push', '-q', clean, 'HEAD:refs/heads/__dolt_remote_info__');
    assert.throws(() => assertNoStoreRefs(clean), /__dolt_remote_info__/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AC3: the runbook has a step for each store requirement, and the check names it; a runbook missing one is refused', () => {
  const found = checkRunbook(fs.readFileSync(RUNBOOK, 'utf8'));
  assert.deepStrictEqual(Object.keys(found).sort(), ['no-store-refs-on-public', 'store-backup-at-archive', 'store-sync-removed']);
  const backup = fs.readFileSync(RUNBOOK, 'utf8').split('\n').find((l) => l.startsWith(`| ${found['store-backup-at-archive']} |`));
  assert.match(backup, /git ls-remote <archive url> refs\/dolt\/data/, 'the step says how to confirm the backup');
  assert.ok(found['store-sync-removed'] < found['store-backup-at-archive'], 'the sync is removed before the backup is pointed at the archive');
  assert.throws(() => checkRunbook('| 1 | **Drain.** | USER | x | y |\n'), /no step for: store-sync-removed, store-backup-at-archive, no-store-refs-on-public/);
});

/** A store as the cut finds it: git origin and the Dolt remote both the code repo; optionally the runbook's store steps applied. */
function storeFixture({ runbookSteps }) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-ss-'));
  const seed = path.join(root, 'seed');
  fs.mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'commit', '--allow-empty', '-qm', 'seed');
  const bare = (name) => {
    const dir = path.join(root, `${name}.git`);
    git(root, 'init', '-q', '--bare', '-b', 'main', dir);
    git(seed, 'push', '-q', dir, 'main');
    return dir;
  };
  const code = bare('code'); // the public repo, which the cut gives the old name
  const archive = bare('archive'); // the private archive repo
  const url = (dir) => `git+file:///${dir.replace(/\\/g, '/')}`;
  const store = path.join(root, 'store');
  fs.mkdirSync(store);
  git(store, 'init', '-q', '-b', 'main');
  git(store, 'config', 'beads.role', 'contributor');
  git(store, 'remote', 'add', 'origin', code);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ws'], { cwd: store });
  // bd warns twice when .beads is 0755 (macOS creates it that way), and the hook keeps only the first 600 characters of
  // stderr, so the warnings pushed "will not adopt one without consent" out of last_error (bw-fuyk).
  if (process.platform !== 'win32') fs.chmodSync(path.join(store, '.beads'), 0o700);
  const bd = (...args) => runBd([...args, '-C', store], { cwd: store }).out;
  bd('config', 'set', 'sync.remote', url(code));
  bd('dolt', 'remote', 'add', 'origin', url(code));
  if (runbookSteps) {
    bd('dolt', 'remote', 'remove', 'origin'); // untrack-bead-store.md step 3 / public-cut.md step 2
    if (/sync\.remote.*not set/.test(bd('config', 'get', 'sync.remote')) === false) bd('config', 'unset', 'sync.remote');
  }
  return { root, store, code, archive, url, bd };
}

/** One Stop of a session: the kit's autopush hook, run the way Claude Code runs it, waited for until it records an outcome. */
function stopSession(store) {
  const hook = path.join(__dirname, '..', 'kit', 'hooks', 'bd-dolt-autopush.js');
  const workspace = runBd(['where', '-C', store], { cwd: store }).out.split(/\r?\n/)[0].trim();
  const key = require('crypto').createHash('sha1').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
  // Ask the hook's own resolver where its state goes: a checkout whose path holds `beadweaver/kit` (CI's
  // /home/runner/work/beadweaver/beadweaver/kit) reads as a materialized kit, and state lands in <checkout>/state (bw-ajrp).
  const stateFile = path.join(stateDir(path.join(path.dirname(hook), 'state')), `dolt-push-${key}.json`);
  fs.rmSync(stateFile, { force: true });
  try {
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: 'rehearsal-test', cwd: store }), encoding: 'utf8', env: { ...process.env, BD_DOLT_AUTOPUSH_DEBOUNCE_MS: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
    const deadline = Date.now() + 120000;
    for (;;) {
      let s = {};
      try {
        s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      } catch {
        /* not written yet */
      }
      if (s.finished_at && s.last_result !== 'running') return s;
      assert.ok(Date.now() < deadline, 'the autopush worker did not finish');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  } finally {
    fs.rmSync(stateFile, { force: true });
  }
}

const storeRefs = (url) => storeRefsOn(url);

test('AC1 control: without the runbook\'s store steps a bd write and a session stop push the store to the code remote', { timeout: 300000 }, () => {
  const f = storeFixture({ runbookSteps: false });
  try {
    f.bd('create', 'a bead', '--type', 'task', '--acceptance', 'x', '--json');
    const state = stopSession(f.store);
    assert.strictEqual(state.last_result, 'ok', JSON.stringify(state));
    assert.ok(storeRefs(f.code).includes('refs/dolt/data'), 'the leak this bead closes is real, and the test can see it');
  } finally {
    teardownStore(f);
  }
});

test('AC1: after the runbook\'s store steps a bd write and a session stop push nothing to the code remote, and a backup remote at the archive gets the store', { timeout: 300000 }, () => {
  const f = storeFixture({ runbookSteps: true });
  try {
    assert.match(f.bd('dolt', 'remote', 'list'), /No remotes configured/);
    assert.ok(!/^\s*remote:/m.test(fs.readFileSync(path.join(f.store, '.beads', 'config.yaml'), 'utf8')), 'config.yaml carries no active sync.remote');
    f.bd('create', 'a bead', '--type', 'task', '--acceptance', 'x', '--json');
    // bd finds the code repo as the git origin and offers to adopt it: the hook's push has no consent, so it refuses
    // (an error in the hook's state, until step 6 gives the store its archive remote) and pushes nothing
    const state = stopSession(f.store);
    assert.strictEqual(state.last_result, 'error', JSON.stringify(state));
    assert.match(state.last_error, /will not adopt one without consent/);
    assert.deepStrictEqual(storeRefs(f.code), [], 'the code remote holds no bead store');

    // a stale sync.remote with no Dolt remote (the key carried to a new checkout) must not rebuild one either
    f.bd('config', 'set', 'sync.remote', f.url(f.code));
    f.bd('create', 'another', '--type', 'task', '--acceptance', 'x', '--json');
    assert.strictEqual(stopSession(f.store).last_result, 'error');
    assert.deepStrictEqual(storeRefs(f.code), [], 'the key alone does not rebuild a remote');
    assert.match(f.bd('dolt', 'remote', 'list'), /No remotes configured/);
    f.bd('config', 'unset', 'sync.remote');

    // step 6: the archive is the one remote, and the same stop now pushes there only
    f.bd('dolt', 'remote', 'add', 'origin', f.url(f.archive));
    assert.match(f.bd('dolt', 'remote', 'list'), /archive\.git/);
    f.bd('create', 'third', '--type', 'task', '--acceptance', 'x', '--json');
    assert.strictEqual(stopSession(f.store).last_result, 'ok');
    assert.ok(storeRefs(f.archive).includes('refs/dolt/data'), 'the archive holds the store');
    assert.deepStrictEqual(storeRefs(f.code), [], 'the code remote still holds nothing');
  } finally {
    teardownStore(f);
  }
});

function teardownStore(f) {
  try {
    runBd(['dolt', 'stop', '-C', f.store], { cwd: f.store });
  } catch {
    /* embedded mode has no server */
  }
  try {
    fs.rmSync(f.root, { recursive: true, force: true });
  } catch {
    /* a just-exited dolt server can briefly hold a lock on Windows */
  }
}

test('sameLocation compares paths and urls alike', () => {
  assert.strictEqual(sameLocation('https://github.com/a/b.git', 'https://github.com/a/b'), true);
  assert.strictEqual(sameLocation('https://github.com/a/b', 'https://github.com/a/c'), false);
});
