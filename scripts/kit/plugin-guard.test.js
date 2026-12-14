'use strict';
// Run: node --test scripts/kit/plugin-guard.test.js
//
// bw-thax.4: the guard runner the shipped plugin registers every safety guard through (scripts/kit/plugin-guard.js,
// shipped as plugin/hooks/guard.js). The plugin is built from the repo's real kit/; the repos are fixtures under the
// OS temp folder, and BEADWEAVER_HOME points into it, so nothing here reads or writes a real repo or ~/.beadweaver.
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPlugin, requireClosure, GUARDS } = require('./build-plugin.js');
const { inRepoKitGoverns, registersHook, mainBranch } = require('./plugin-guard.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const KIT = path.join(REPO_ROOT, 'kit');
const FRAGMENT = fs.readFileSync(path.join(KIT, 'settings.fragment.json'), 'utf8');
const GUARD = 'process-kill-guard';
// A by-name kill of node: the process-kill guard refuses it wherever it runs, with no bead store or claim needed.
const MUST_DENY = 'taskkill /F /IM node.exe';

// bw-qapj: the guards run bd in the fixture repos; bd's detached `bd send-metrics` would keep a repo as its cwd and fail
// the rmSync below with EBUSY on Windows. DO_NOT_TRACK=1 (bd reads '' as ON) turns the flusher off for every child.
process.env.DO_NOT_TRACK = '1';
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-pluginguard-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const plugin = path.join(tmp, 'plugin');
buildPlugin(KIT, plugin, path.join(REPO_ROOT, 'scripts', 'dispatch'));
const RUNNER = path.join(plugin, 'hooks', 'guard.js');

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function makeRepo(name, branch = 'main') {
  const repo = path.join(tmp, name).replace(/\\/g, '/');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', branch]);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'user.name', 't']);
  fs.writeFileSync(path.join(repo, 'README.md'), 'fixture\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'first']);
  return repo;
}

/** What scripts/kit/install.js leaves in a repo, for one guard: the committed kit copy, the registration and the resolver. */
function installKit(repo) {
  const kitHooks = path.join(KIT, 'hooks');
  for (const file of requireClosure(path.join(kitHooks, `${GUARD}.js`), kitHooks)) {
    const dest = path.join(repo, '.claude', 'kit', 'hooks', path.relative(kitHooks, file));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
  }
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), FRAGMENT);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'kit']);
  const resolver = path.join(repo, '.git', 'beadweaver', 'run.js');
  fs.mkdirSync(path.dirname(resolver), { recursive: true });
  fs.copyFileSync(path.join(kitHooks, 'run.js'), resolver);
  return resolver;
}

const env = (projectDir) => ({ ...process.env, CLAUDE_PROJECT_DIR: projectDir, BEADWEAVER_HOME: path.join(tmp, 'home') });

function hookInput(projectDir, tool, toolInput) {
  return JSON.stringify({ session_id: 'plugin-guard-test', hook_event_name: 'PreToolUse', cwd: projectDir, tool_name: tool, tool_input: toolInput });
}

function run(script, args, projectDir, input) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input, cwd: projectDir, env: env(projectDir) });
  return { out: r.stdout, err: r.stderr, code: r.status };
}

const denied = (r) => /"permissionDecision"\s*:\s*"deny"/.test(r.out) || r.code === 2;

test('registersHook: reads the in-repo kit registration out of a settings file, by exact guard name', () => {
  for (const g of GUARDS) assert.strictEqual(registersHook(FRAGMENT, g.name), true, g.name);
  assert.strictEqual(registersHook(FRAGMENT, 'bd-claim'), false, 'a prefix of a registered name is not that guard');
  assert.strictEqual(registersHook(FRAGMENT, 'no-such-guard'), false);
  assert.strictEqual(registersHook('{"hooks":{}}', GUARD), false);
  assert.strictEqual(registersHook('not json', GUARD), false);
  assert.strictEqual(registersHook(FRAGMENT, 'x|bd-claim-guard'), false, 'a name that is not a hook name never matches');
});

test('mainBranch: main when it exists, else master (the order kit/hooks/run.js uses)', () => {
  assert.strictEqual(mainBranch(path.join(makeRepo('branch-main'), '.git')), 'main');
  assert.strictEqual(mainBranch(path.join(makeRepo('branch-master', 'master'), '.git')), 'master');
});

test('AC2: in a repo that also has the in-repo kit, a refused command is refused once, with one message', () => {
  const repo = makeRepo('with-kit');
  const resolver = installKit(repo);
  const input = hookInput(repo, 'Bash', { command: MUST_DENY });

  const inRepo = run(resolver, [GUARD], repo, input);
  const shipped = run(RUNNER, [GUARD], repo, input);

  assert.ok(denied(inRepo), `the repo's own kit refuses it: ${inRepo.out} ${inRepo.err}`);
  assert.match(inRepo.out, /Killing processes by name is denied/);
  assert.strictEqual(inRepoKitGoverns(repo, GUARD), true);
  assert.strictEqual(shipped.out, '', 'the plugin copy says nothing: the one message is the in-repo one');
  assert.strictEqual(shipped.code, 0);
});

test('AC2: a bead worktree of that repo is guarded the same way, once', () => {
  const repo = makeRepo('with-kit-worktree');
  const resolver = installKit(repo);
  const worktree = path.join(tmp, 'wt-bead').replace(/\\/g, '/');
  git(repo, ['worktree', 'add', '-q', '-b', 'bead/x', worktree]);
  const input = hookInput(worktree, 'Bash', { command: MUST_DENY });

  assert.ok(denied(run(resolver, [GUARD], worktree, input)));
  const shipped = run(RUNNER, [GUARD], worktree, input);
  assert.strictEqual(shipped.out, '');
  assert.strictEqual(shipped.code, 0);
});

test('a repo with nothing of Beadweaver installed is refused by the plugin copy', () => {
  const repo = makeRepo('no-kit');
  const shipped = run(RUNNER, [GUARD], repo, hookInput(repo, 'Bash', { command: MUST_DENY }));
  assert.strictEqual(inRepoKitGoverns(repo, GUARD), false);
  assert.ok(denied(shipped), `${shipped.out} ${shipped.err}`);
  assert.match(shipped.out, /Killing processes by name is denied/);
});

test('the plugin copy never stands down unless the in-repo guard really runs', async (t) => {
  await t.test('a registration left behind after main dropped its kit', () => {
    const repo = makeRepo('kit-removed');
    installKit(repo);
    git(repo, ['rm', '-rq', '.claude/kit']);
    git(repo, ['commit', '-q', '-m', 'kit removed, settings.json and the resolver left behind']);
    assert.strictEqual(inRepoKitGoverns(repo, GUARD), false);
    assert.ok(denied(run(RUNNER, [GUARD], repo, hookInput(repo, 'Bash', { command: MUST_DENY }))));
  });
  await t.test('a kit on main with no resolver installed', () => {
    const repo = makeRepo('no-resolver');
    fs.rmSync(installKit(repo));
    assert.strictEqual(inRepoKitGoverns(repo, GUARD), false);
    assert.ok(denied(run(RUNNER, [GUARD], repo, hookInput(repo, 'Bash', { command: MUST_DENY }))));
  });
  await t.test('a kit on main that the session settings do not register', () => {
    const repo = makeRepo('not-registered');
    installKit(repo);
    fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), '{"hooks":{}}');
    assert.strictEqual(inRepoKitGoverns(repo, GUARD), false);
    assert.ok(denied(run(RUNNER, [GUARD], repo, hookInput(repo, 'Bash', { command: MUST_DENY }))));
  });
  await t.test('a folder that is not a git repository', () => {
    const dir = path.join(tmp, 'not-a-repo');
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), FRAGMENT);
    assert.strictEqual(inRepoKitGoverns(dir, GUARD), false);
    assert.ok(denied(run(RUNNER, [GUARD], dir, hookInput(dir, 'Bash', { command: MUST_DENY }))));
  });
});

// bw-ktzf: a repo that does not commit its installed kit (this one): the install is untracked, in the main checkout only.
/** installKit's files, but written untracked (gitignored) and only the registration committed. */
function installKitUntracked(repo) {
  fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/kit/\n');
  const kitHooks = path.join(KIT, 'hooks');
  for (const file of requireClosure(path.join(kitHooks, `${GUARD}.js`), kitHooks)) {
    const dest = path.join(repo, '.claude', 'kit', 'hooks', path.relative(kitHooks, file));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
  }
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), FRAGMENT);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'registration only']);
  const resolver = path.join(repo, '.git', 'beadweaver', 'run.js');
  fs.mkdirSync(path.dirname(resolver), { recursive: true });
  fs.copyFileSync(path.join(kitHooks, 'run.js'), resolver);
  return resolver;
}

test('bw-ktzf: with the kit installed untracked in the main checkout, a refused command is refused once, in the main checkout and in a bead worktree', () => {
  const repo = makeRepo('untracked-kit');
  const resolver = installKitUntracked(repo);
  const worktree = path.join(tmp, 'wt-untracked').replace(/\\/g, '/');
  git(repo, ['worktree', 'add', '-q', '-b', 'bead/y', worktree]);
  for (const dir of [repo, worktree]) {
    const input = hookInput(dir, 'Bash', { command: MUST_DENY });
    assert.strictEqual(inRepoKitGoverns(dir, GUARD), true, dir);
    assert.ok(denied(run(resolver, [GUARD], dir, input)), `the installed kit refuses it in ${dir}`);
    const shipped = run(RUNNER, [GUARD], dir, input);
    assert.strictEqual(shipped.out, '', `the plugin copy stays silent in ${dir}`);
    assert.strictEqual(shipped.code, 0);
  }
});

test('bw-ktzf: an untracked install that is gone, or lacks the guard, does not make the plugin copy stand down', () => {
  const repo = makeRepo('untracked-kit-gone');
  installKitUntracked(repo);
  fs.unlinkSync(path.join(repo, '.claude', 'kit', 'hooks', `${GUARD}.js`));
  assert.strictEqual(inRepoKitGoverns(repo, GUARD), false);
  assert.ok(denied(run(RUNNER, [GUARD], repo, hookInput(repo, 'Bash', { command: MUST_DENY }))));
});

test('every shipped guard starts from the plugin and allows an ordinary command and an ordinary edit in a repo with nothing installed', () => {
  const repo = makeRepo('ordinary');
  const calls = [
    ['Bash', { command: 'git status' }],
    ['Edit', { file_path: path.join(repo, 'README.md'), old_string: 'fixture', new_string: 'changed' }],
  ];
  for (const g of GUARDS) {
    for (const [tool, toolInput] of calls) {
      const r = run(RUNNER, [g.name], repo, hookInput(repo, tool, toolInput));
      assert.ok(!denied(r), `${g.name} refused an ordinary ${tool}: ${r.out} ${r.err}`);
      assert.doesNotMatch(r.err, /Cannot find module|SyntaxError|ReferenceError/, `${g.name} did not start from the plugin: ${r.err}`);
      assert.strictEqual(r.code, 0, `${g.name} on ${tool}: exit ${r.code} ${r.err}`);
    }
  }
});

test('an unknown guard name runs nothing and refuses nothing', () => {
  const repo = makeRepo('unknown');
  const r = run(RUNNER, ['no-such-guard'], repo, hookInput(repo, 'Bash', { command: MUST_DENY }));
  assert.strictEqual(r.out, '');
  assert.strictEqual(r.code, 0);
  assert.match(r.err, /does not exist, guard not run/);
});
