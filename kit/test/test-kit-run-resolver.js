#!/usr/bin/env node
'use strict';

/*
 * bw-axzc.1: the guards every session runs are main's COMMITTED kit, whatever the main checkout has checked out.
 * run.js (installed at <git-common-dir>/beadweaver/run.js) extracts main's .claude/kit to
 * <git-common-dir>/beadweaver/kit/<tree id>/ and runs the hook from there; hook state lives in
 * <git-common-dir>/beadweaver/state/. Fixture repos under the OS temp folder only.
 *
 *   node kit/test/test-kit-run-resolver.js
 */

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const KIT = path.resolve(__dirname, '..');
const FRAGMENT = JSON.parse(fs.readFileSync(path.join(KIT, 'settings.fragment.json'), 'utf8'));

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let tmp, main, gitDir, resolver;

function commitKit(version) {
  const hooks = path.join(main, '.claude', 'kit', 'hooks');
  fs.mkdirSync(path.join(hooks, 'lib'), { recursive: true });
  fs.copyFileSync(path.join(KIT, 'hooks', 'lib', 'kit-location.js'), path.join(hooks, 'lib', 'kit-location.js'));
  fs.copyFileSync(path.join(KIT, 'hooks', 'lib', 'kit-config.js'), path.join(hooks, 'lib', 'kit-config.js'));
  fs.writeFileSync(path.join(main, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat: `main-${version}` }));
  fs.writeFileSync(
    path.join(hooks, 'config-probe.js'),
    "process.stdout.write(String(require('./lib/kit-config').readKitConfig(process.cwd()).idFormat));"
  );
  fs.writeFileSync(path.join(hooks, 'guard-g.js'), `process.stdout.write(${JSON.stringify(version)});`);
  fs.writeFileSync(
    path.join(hooks, 'state-probe.js'),
    "process.stdout.write(require('./lib/kit-location').stateDir('NOT-MATERIALIZED'));"
  );
  fs.writeFileSync(path.join(hooks, 'echo.js'), "process.stdout.write(require('fs').readFileSync(0, 'utf8'));process.exit(3);");
  git(main, ['add', '-A']);
  git(main, ['commit', '-q', '-m', `kit ${version}`]);
}

function setup() {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-resolver-')));
  main = path.join(tmp, 'main').replace(/\\/g, '/');
  fs.mkdirSync(main);
  git(main, ['init', '-q', '-b', 'main']);
  git(main, ['config', 'user.email', 't@example.com']);
  git(main, ['config', 'user.name', 't']);
  fs.writeFileSync(path.join(main, 'README.md'), 'fixture\n');
  commitKit('v1');
  // One branch carrying G at v2, one with no .claude/kit at all.
  git(main, ['checkout', '-q', '-b', 'branch-v2']);
  fs.writeFileSync(path.join(main, '.claude', 'kit', 'hooks', 'guard-g.js'), "process.stdout.write('v2');");
  git(main, ['commit', '-qam', 'kit v2']);
  git(main, ['checkout', '-q', 'main']);
  git(main, ['checkout', '-q', '-b', 'branch-nokit']);
  git(main, ['rm', '-rq', '.claude']);
  git(main, ['commit', '-qm', 'no kit']);
  git(main, ['checkout', '-q', 'main']);
  gitDir = path.join(main, '.git');
  // What the installer does for the resolver (its own test covers the installer).
  resolver = path.join(gitDir, 'beadweaver', 'run.js');
  fs.mkdirSync(path.dirname(resolver), { recursive: true });
  fs.copyFileSync(path.join(KIT, 'hooks', 'run.js'), resolver);
}

function run(hook, { cwd = main, input } = {}) {
  const r = spawnSync('node', [resolver, hook], { encoding: 'utf8', input, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd } });
  return { out: r.stdout, err: r.stderr, code: r.status };
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push(true);
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

setup();
try {
  // Criterion 1.
  for (const [label, checkout] of [
    ['main', ['checkout', '-q', 'main']],
    ['a branch carrying G at v2', ['checkout', '-q', 'branch-v2']],
    ['a branch with no .claude/kit', ['checkout', '-q', 'branch-nokit']],
    ['detached HEAD', ['checkout', '-q', '--detach', 'branch-v2']],
  ]) {
    record(`1: with the main checkout on ${label}, the installed hook command runs v1`, () => {
      git(main, checkout);
      const r = run('guard-g');
      assert.strictEqual(r.out, 'v1', `stdout ${JSON.stringify(r.out)} stderr ${r.err}`);
      assert.strictEqual(r.code, 0);
    });
  }

  record('1: a bead worktree on a branch with its own G sees main\'s v1 too', () => {
    git(main, ['checkout', '-q', 'main']);
    const wt = path.join(tmp, 'wt').replace(/\\/g, '/');
    git(main, ['worktree', 'add', '-q', '--detach', wt, 'branch-v2']);
    assert.strictEqual(run('guard-g', { cwd: wt }).out, 'v1');
  });

  // bw-ktag: the resolver inlines lib/main-branch.js's order (it is installed alone); both must name the same branch.
  record('1: run.js and lib/main-branch.js pick the same branch: a master-only repo, a repo with both, and an origin/HEAD that names master', () => {
    const { resolveMainBranch } = require(path.join(KIT, 'hooks', 'lib', 'main-branch.js'));
    const runIn = (dir) => {
      const r = spawnSync('node', [path.join(dir, '.git', 'beadweaver', 'run.js'), 'guard-g'], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
      return r.stdout;
    };
    const fixture = (name, branches, originHead) => {
      const dir = path.join(tmp, name).replace(/\\/g, '/');
      fs.mkdirSync(dir);
      git(dir, ['init', '-q', '-b', branches[0]]);
      git(dir, ['config', 'user.email', 't@example.com']);
      git(dir, ['config', 'user.name', 't']);
      branches.forEach((b, i) => {
        if (i > 0) git(dir, ['checkout', '-q', '-b', b, branches[0]]);
        fs.mkdirSync(path.join(dir, '.claude', 'kit', 'hooks'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'kit', 'hooks', 'guard-g.js'), `process.stdout.write(${JSON.stringify(b)});`);
        git(dir, ['add', '-A']);
        git(dir, ['commit', '-q', '-m', b]);
      });
      if (originHead) {
        git(dir, ['update-ref', `refs/remotes/origin/${originHead}`, originHead]);
        git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${originHead}`]);
      }
      fs.mkdirSync(path.join(dir, '.git', 'beadweaver'), { recursive: true });
      fs.copyFileSync(path.join(KIT, 'hooks', 'run.js'), path.join(dir, '.git', 'beadweaver', 'run.js'));
      return dir;
    };
    for (const [name, branches, originHead, want] of [
      ['rr-master', ['master'], undefined, 'master'],
      ['rr-both', ['master', 'main'], undefined, 'main'],
      ['rr-both-originhead', ['main', 'master'], 'master', 'master'],
    ]) {
      const dir = fixture(name, branches, originHead);
      assert.strictEqual(resolveMainBranch(dir), want, `lib resolver in ${name}`);
      assert.strictEqual(runIn(dir), want, `run.js in ${name}`);
    }
  });

  record("1: the config a guard reads is main's committed one, not the checked-out branch's or an uncommitted edit's", () => {
    git(main, ['checkout', '-q', 'branch-v2']);
    fs.writeFileSync(path.join(main, '.claude', 'kit', 'config.json'), '{"idFormat":"checked-out"}');
    assert.strictEqual(run('config-probe').out, 'main-v1');
    git(main, ['checkout', '-q', '--', '.claude/kit/config.json']);
    git(main, ['checkout', '-q', 'main']);
  });

  record('1: stdin and the exit code pass through; a name that is not a plain hook name is refused', () => {
    const r = run('echo', { input: 'hello' });
    assert.strictEqual(r.out, 'hello');
    assert.strictEqual(r.code, 3);
    assert.notStrictEqual(run('../../evil').code, 0);
  });

  record('1: every kit hook command in the fragment runs the resolver installed outside the working tree', () => {
    const commands = Object.values(FRAGMENT.hooks).flatMap((groups) => groups.flatMap((g) => g.hooks.map((h) => h.command)));
    assert.ok(commands.length > 0);
    for (const c of commands) {
      assert.ok(/--git-common-dir\)\/beadweaver\/run\.js"/.test(c), `not the outside-tree resolver: ${c}`);
      assert.ok(!/\.claude\/kit/.test(c), `names a working-tree path: ${c}`);
    }
  });

  record('1: no .claude/kit committed on main, or not a git repo: exit 0 with a note, nothing run', () => {
    const bare = path.join(tmp, 'plain');
    fs.mkdirSync(bare);
    const r = run('guard-g', { cwd: bare });
    assert.strictEqual(r.code, 0);
    assert.ok(/not inside a git repository/.test(r.err), r.err);
  });

  // Criterion 3 first (state written before the kit change), then criterion 2 (main moves).
  let stateDirBefore;
  record('3: a state file written before a kit change and a branch switch is still read after both', () => {
    git(main, ['checkout', '-q', 'main']);
    stateDirBefore = run('state-probe').out;
    assert.strictEqual(stateDirBefore, path.join(gitDir, 'beadweaver', 'state'));
    fs.mkdirSync(stateDirBefore, { recursive: true });
    fs.writeFileSync(path.join(stateDirBefore, 'confirmed.json'), '{"session":"s1"}');
    commitKit('v3'); // main moves: a new tree id
    git(main, ['checkout', '-q', 'branch-nokit']);
    const after = run('state-probe').out;
    assert.strictEqual(after, stateDirBefore, 'the state directory moved with the kit');
    assert.strictEqual(fs.readFileSync(path.join(after, 'confirmed.json'), 'utf8'), '{"session":"s1"}');
  });

  record('2: after main moves to a commit with G at v3, the next hook run runs v3, on any branch, with no install step', () => {
    for (const checkout of [['checkout', '-q', 'branch-nokit'], ['checkout', '-q', 'branch-v2'], ['checkout', '-q', 'main']]) {
      git(main, checkout);
      assert.strictEqual(run('guard-g').out, 'v3');
    }
    const kits = fs.readdirSync(path.join(gitDir, 'beadweaver', 'kit')).filter((d) => !d.startsWith('.'));
    assert.ok(kits.length >= 2, `expected a copy per kit tree id, got ${kits}`);
  });

  record('2: a half-extracted copy (no .complete marker) is replaced, not run', () => {
    const id = git(main, ['rev-parse', 'main:.claude/kit']).trim();
    const dir = path.join(gitDir, 'beadweaver', 'kit', id);
    fs.writeFileSync(path.join(dir, 'hooks', 'guard-g.js'), "process.stdout.write('TAMPERED');");
    fs.unlinkSync(path.join(dir, '.complete'));
    assert.strictEqual(run('guard-g').out, 'v3');
  });

  // bw-ktzf: a repo whose installed .claude/kit is untracked (gitignored, written by the installer on each machine).
  let untrackedN = 0;
  const untracked = () => {
    const repo = path.join(tmp, `untracked${untrackedN++}`).replace(/\\/g, '/');
    fs.mkdirSync(repo);
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['config', 'user.email', 't@example.com']);
    git(repo, ['config', 'user.name', 't']);
    fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/kit/\n');
    fs.writeFileSync(path.join(repo, 'README.md'), 'fixture\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'init']);
    fs.mkdirSync(path.join(repo, '.claude', 'kit', 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.claude', 'kit', 'hooks', 'state'), { recursive: true });
    const resolverFile = path.join(repo, '.git', 'beadweaver', 'run.js');
    fs.mkdirSync(path.dirname(resolverFile), { recursive: true });
    fs.copyFileSync(path.join(KIT, 'hooks', 'run.js'), resolverFile);
    return { repo, resolverFile };
  };
  const runIn = (resolverFile, cwd, hook) => {
    const r = spawnSync('node', [resolverFile, hook], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: cwd } });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };

  record('4: with no .claude/kit committed on main, the untracked installed copy in the main checkout governs, from a bead worktree too', () => {
    const { repo, resolverFile } = untracked();
    fs.writeFileSync(path.join(repo, '.claude', 'kit', 'hooks', 'guard-g.js'), "process.stdout.write('installed-1');");
    fs.writeFileSync(path.join(repo, '.claude', 'kit', 'hooks', 'state', 'noise.json'), '{}');
    assert.strictEqual(runIn(resolverFile, repo, 'guard-g').out, 'installed-1');
    const wt = path.join(tmp, 'untracked-wt').replace(/\\/g, '/');
    git(repo, ['worktree', 'add', '-q', '--detach', wt, 'main']);
    assert.ok(!fs.existsSync(path.join(wt, '.claude', 'kit')), 'the worktree must not carry the install');
    assert.strictEqual(runIn(resolverFile, wt, 'guard-g').out, 'installed-1');
    // A reinstall (new content) takes effect on the next hook run; the copy is never the worktree's.
    fs.writeFileSync(path.join(repo, '.claude', 'kit', 'hooks', 'guard-g.js'), "process.stdout.write('installed-2');");
    assert.strictEqual(runIn(resolverFile, wt, 'guard-g').out, 'installed-2');
  });

  record('4: no committed and no installed kit: exit 0 with a note, nothing run', () => {
    const { repo, resolverFile } = untracked();
    fs.rmSync(path.join(repo, '.claude'), { recursive: true, force: true });
    const r = runIn(resolverFile, repo, 'guard-g');
    assert.strictEqual(r.code, 0);
    assert.ok(/no \.claude\/kit/.test(r.err), r.err);
  });
} finally {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
process.exit(failed ? 1 : 0);
