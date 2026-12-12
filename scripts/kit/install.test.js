'use strict';
// Run: node --test scripts/kit/install.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const INSTALL = path.join(__dirname, 'install.js');

function write(root, rel, text) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

// A fixture kit, so these tests do not depend on the real kit content.
function makeKit() {
  const kit = fs.mkdtempSync(path.join(os.tmpdir(), 'kitsrc-'));
  write(kit, 'POLICY.md', 'policy\n');
  write(kit, 'hooks/a.js', 'a\n');
  write(kit, 'hooks/lib/b.js', 'b\n');
  write(kit, 'commands/bead.md', 'bead cmd\n');
  write(kit, 'agents/checker.md', 'checker agent\n');
  write(kit, 'templates/decisions.md', '# Decisions template\n\n### Contract\n\n### One-way door\n\n### Outside constraint\n');
  write(kit, 'settings.fragment.json', JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/kit/hooks/a.js"', timeout: 10 }] }],
      Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/kit/hooks/b.js"', timeout: 15 }] }],
    },
  }));
  return kit;
}

function makeRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kitrepo-'));
}

function run(kit, repo, ...flags) {
  return spawnSync('node', [INSTALL, repo, '--kit', kit, ...flags], { encoding: 'utf8' });
}

// Every file under dir as relative path -> content, for byte-for-byte comparison.
function snapshot(dir) {
  const out = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p).toString('base64');
    }
  })(dir);
  return out;
}

const settingsOf = (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.claude/settings.json'), 'utf8'));
const commandsIn = (ev) => ev.flatMap((g) => g.hooks.map((h) => h.command));

test('AC1: an empty repo gets every kit file, the hook entries and the .gitignore line', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const r = run(kit, repo);
  assert.strictEqual(r.status, 0, r.stderr);
  for (const f of ['POLICY.md', 'hooks/a.js', 'hooks/lib/b.js', 'commands/bead.md', 'agents/checker.md']) {
    assert.ok(fs.existsSync(path.join(repo, '.claude/kit', f)), `.claude/kit/${f}`);
  }
  assert.strictEqual(fs.readFileSync(path.join(repo, '.claude/commands/bead.md'), 'utf8'), 'bead cmd\n');
  assert.strictEqual(fs.readFileSync(path.join(repo, '.claude/agents/checker.md'), 'utf8'), 'checker agent\n');
  const s = settingsOf(repo);
  assert.ok(commandsIn(s.hooks.PreToolUse).some((c) => c.includes('kit/hooks/a.js')));
  assert.ok(commandsIn(s.hooks.Stop).some((c) => c.includes('kit/hooks/b.js')));
  assert.ok(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8').split(/\r?\n/).includes('.claude/kit/hooks/state/'));
  assert.ok(fs.existsSync(path.join(repo, '.claude/kit/VERSION')));
});

test('AC2: a second run changes nothing, byte for byte', () => {
  const kit = makeKit();
  const repo = makeRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  const before = snapshot(repo);
  assert.strictEqual(run(kit, repo).status, 0);
  assert.deepStrictEqual(snapshot(repo), before);
});

test('AC3: an existing merge-gate hook entry survives and nothing is duplicated', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const gate = { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/dispatch/merge-gate.js"' };
  const prime = { type: 'command', command: 'bd prime --hook-json' };
  write(repo, '.claude/settings.json', JSON.stringify({
    permissions: { allow: ['Bash(ls)'] },
    hooks: {
      PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [gate] }],
      SessionStart: [{ matcher: '', hooks: [prime] }],
    },
  }));
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(run(kit, repo).status, 0);
  const s = settingsOf(repo);
  assert.deepStrictEqual(s.permissions, { allow: ['Bash(ls)'] });
  const pre = commandsIn(s.hooks.PreToolUse);
  assert.strictEqual(pre.filter((c) => c === gate.command).length, 1);
  assert.strictEqual(pre.filter((c) => c.includes('kit/hooks/a.js')).length, 1);
  assert.deepStrictEqual(commandsIn(s.hooks.SessionStart), [prime.command]);
});

test('AC4: --check names an edited installed file and exits non-zero; zero when clean', () => {
  const kit = makeKit();
  const repo = makeRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  const clean = run(kit, repo, '--check');
  assert.strictEqual(clean.status, 0, clean.stdout + clean.stderr);

  write(repo, '.claude/kit/hooks/a.js', 'tampered\n');
  fs.rmSync(path.join(repo, '.claude/agents/checker.md'));
  const before = snapshot(repo);
  const dirty = run(kit, repo, '--check');
  assert.notStrictEqual(dirty.status, 0);
  assert.match(dirty.stdout + dirty.stderr, /\.claude[\\/]kit[\\/]hooks[\\/]a\.js/);
  assert.match(dirty.stdout + dirty.stderr, /\.claude[\\/]agents[\\/]checker\.md/);
  assert.deepStrictEqual(snapshot(repo), before, '--check must not write');
});

test('AC4b: --check reports a missing hook entry', () => {
  const kit = makeKit();
  const repo = makeRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  fs.writeFileSync(path.join(repo, '.claude/settings.json'), '{}\n');
  const r = run(kit, repo, '--check');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /settings\.json/);
});

test('AC5: nothing is written outside the target repo', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kithome-'));
  const before = { kit: snapshot(kit), home: snapshot(home) };
  const r = spawnSync('node', [INSTALL, repo, '--kit', kit], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(snapshot(kit), before.kit);
  assert.deepStrictEqual(snapshot(home), before.home);
});

test('VERSION holds the kit source commit when the kit is in a git repo', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: kit, encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x');
  const sha = git('rev-parse', 'HEAD').stdout.trim();
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(repo, '.claude/kit/VERSION'), 'utf8').trim(), sha);
});

// A repo holding its own kit under kit/, installed into itself, as this repo is.
function makeSelfHostedRepo() {
  const repo = makeRepo();
  const kit = makeKit();
  fs.cpSync(kit, path.join(repo, 'kit'), { recursive: true });
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'kit');
  return { repo, kit: path.join(repo, 'kit'), git };
}

test('bw-tktz AC1: --check passes after the install is committed and after commits outside kit/; a kit/ commit drifts the file and VERSION', () => {
  const { repo, kit, git } = makeSelfHostedRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  git('add', '-A');
  git('commit', '-qm', 'install kit');
  const afterInstall = run(kit, repo, '--check');
  assert.strictEqual(afterInstall.status, 0, afterInstall.stdout + afterInstall.stderr);

  write(repo, 'README.md', 'unrelated\n');
  git('add', '-A');
  git('commit', '-qm', 'unrelated');
  const unrelated = run(kit, repo, '--check');
  assert.strictEqual(unrelated.status, 0, unrelated.stdout + unrelated.stderr);

  write(kit, 'hooks/a.js', 'a changed\n');
  git('add', '-A');
  git('commit', '-qm', 'change kit');
  const changed = run(kit, repo, '--check');
  assert.strictEqual(changed.status, 1, changed.stdout + changed.stderr);
  assert.match(changed.stdout, /drift: \.claude[\\/]kit[\\/]hooks[\\/]a\.js/);
  assert.match(changed.stdout, /drift: \.claude[\\/]kit[\\/]VERSION/);
});

test('bw-tktz AC2: VERSION is the last commit that touched kit/, not HEAD', () => {
  const { repo, kit, git } = makeSelfHostedRepo();
  const kitCommit = git('log', '-1', '--format=%H', '--', 'kit').stdout.trim();
  write(repo, 'README.md', 'unrelated\n');
  git('add', '-A');
  git('commit', '-qm', 'unrelated');
  assert.notStrictEqual(git('rev-parse', 'HEAD').stdout.trim(), kitCommit);
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(repo, '.claude/kit/VERSION'), 'utf8').trim(), kitCommit);
});

test('VERSION is unknown when the kit is not in a git repo', () => {
  const kit = makeKit();
  const repo = makeRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(repo, '.claude/kit/VERSION'), 'utf8').trim(), 'unknown');
});

const configOf = (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.claude/kit/config.json'), 'utf8'));

test('bw-tvqe.4: a fresh repo gets docs/decisions.md from the template and the decisions keys plus an empty components list', () => {
  const kit = makeKit();
  const repo = makeRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(repo, 'docs/decisions.md'), 'utf8'), fs.readFileSync(path.join(kit, 'templates/decisions.md'), 'utf8'));
  const config = configOf(repo);
  assert.deepStrictEqual(config.decisions, { log: 'docs/decisions.md', archive: [], maxEntries: 40 });
  assert.deepStrictEqual(config.components, []);
});

test('bw-tvqe.4: a repo with an existing docs/decisions.md keeps it byte-identical', () => {
  const kit = makeKit();
  const repo = makeRepo();
  write(repo, 'docs/decisions.md', 'already here, hands off\n');
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(repo, 'docs/decisions.md'), 'utf8'), 'already here, hands off\n');
});

test('bw-tvqe.4: existing decisions or components config keys are kept unchanged, even if partial or at a different log path', () => {
  const kit = makeKit();
  const repo = makeRepo();
  fs.mkdirSync(path.join(repo, '.claude/kit'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude/kit/config.json'), JSON.stringify({ decisions: { log: 'notes/decisions.md' }, components: [{ name: 'x', spec: 'x.md', paths: [] }] }));
  assert.strictEqual(run(kit, repo).status, 0);
  const config = configOf(repo);
  assert.deepStrictEqual(config.decisions, { log: 'notes/decisions.md' });
  assert.deepStrictEqual(config.components, [{ name: 'x', spec: 'x.md', paths: [] }]);
  // The configured (non-default) log path is still the one that gets seeded from the template.
  assert.strictEqual(fs.readFileSync(path.join(repo, 'notes/decisions.md'), 'utf8'), fs.readFileSync(path.join(kit, 'templates/decisions.md'), 'utf8'));
  assert.ok(!fs.existsSync(path.join(repo, 'docs/decisions.md')));
});

test('bw-tvqe.4: --check exits 1 and names the missing log when docs/decisions.md is absent; writes nothing', () => {
  const kit = makeKit();
  const repo = makeRepo();
  assert.strictEqual(run(kit, repo).status, 0);
  fs.rmSync(path.join(repo, 'docs/decisions.md'));
  const before = snapshot(repo);
  const r = run(kit, repo, '--check');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /docs[\\/]decisions\.md/);
  assert.deepStrictEqual(snapshot(repo), before, '--check must not write');
});

test('bw-tvqe.4: a fresh install explains in its output that components should be filled in', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const first = run(kit, repo);
  assert.match(first.stdout, /components is empty/i);
});

test('the real kit fragment only references hook scripts that exist in kit/hooks', () => {
  const kit = path.join(__dirname, '..', '..', 'kit');
  const fragment = JSON.parse(fs.readFileSync(path.join(kit, 'settings.fragment.json'), 'utf8'));
  const cmds = Object.values(fragment.hooks).flatMap(commandsIn);
  assert.ok(cmds.length >= 9, `expected the kit's hook entries, got ${cmds.length}`);
  for (const c of cmds) {
    // bw-axzc.1: every command runs the resolver installed outside the working tree, naming the hook it resolves.
    const m = /--git-common-dir\)\/beadweaver\/run\.js" ([\w-]+)$/.exec(c);
    assert.ok(m, `command does not run <git-common-dir>/beadweaver/run.js: ${c}`);
    assert.ok(fs.existsSync(path.join(kit, 'hooks', `${m[1]}.js`)), `missing hooks/${m[1]}.js`);
  }
});

test('bw-axzc.1: the installer puts the resolver at <git-common-dir>/beadweaver/run.js; --check reports it missing', () => {
  const kit = makeKit();
  write(kit, 'hooks/run.js', '// resolver\n');
  const repo = makeRepo();
  assert.strictEqual(spawnSync('git', ['-C', repo, 'init', '-q'], { encoding: 'utf8' }).status, 0);
  const target = path.join(repo, '.git', 'beadweaver', 'run.js');
  const check = run(kit, repo, '--check');
  assert.match(check.stdout, /drift: \.git[\\/]beadweaver[\\/]run\.js/);
  assert.ok(!fs.existsSync(target), '--check must not write');
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), '// resolver\n');
  write(kit, 'hooks/run.js', '// resolver v2\n');
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), '// resolver v2\n', 'a newer resolver replaces the installed one');
});

test('bw-axzc.1: a hook command that ran the old working-tree resolver is moved to the new one, timeout kept, never duplicated', () => {
  const kit = makeKit();
  const cmd = (resolver, hook) =>
    `node "$(git -C "$CLAUDE_PROJECT_DIR" rev-parse --path-format=absolute --git-common-dir)${resolver}" ${hook}`;
  const oldCmd = cmd('/../.claude/kit/hooks/run.js', 'bd-claim-guard');
  const newCmd = cmd('/beadweaver/run.js', 'bd-claim-guard');
  write(kit, 'settings.fragment.json', JSON.stringify({
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: newCmd, timeout: 10 }] }] },
  }));
  const repo = makeRepo();
  write(repo, '.claude/settings.json', JSON.stringify({
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: oldCmd, timeout: 77 }] }] },
  }));
  assert.notStrictEqual(run(kit, repo, '--check').status, 0, 'the old form is drift');
  assert.strictEqual(run(kit, repo).status, 0);
  const hooks = settingsOf(repo).hooks.PreToolUse.flatMap((g) => g.hooks);
  assert.deepStrictEqual(hooks, [{ type: 'command', command: newCmd, timeout: 77 }]);
  assert.strictEqual(run(kit, repo, '--check').status, 0);
});

test('bw-rcxh.11: a kit hook under an old matcher is moved to the fragment matcher; --check reports it; non-kit groups are untouched', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const kitCmd = 'node "$CLAUDE_PROJECT_DIR/.claude/kit/hooks/a.js"';
  const other = { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/other.js"' };
  const otherGroup = { matcher: 'Read', hooks: [other] };
  const sharedOther = { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/shared.js"' };
  write(repo, '.claude/settings.json', JSON.stringify({
    hooks: {
      PreToolUse: [
        otherGroup,
        { matcher: 'Bash', hooks: [{ type: 'command', command: kitCmd, timeout: 10 }, sharedOther] },
      ],
    },
  }));
  const before = fs.readFileSync(path.join(repo, '.claude/settings.json'), 'utf8');
  const check = run(kit, repo, '--check');
  assert.notStrictEqual(check.status, 0);
  assert.match(check.stdout + check.stderr, /settings\.json/);
  assert.strictEqual(fs.readFileSync(path.join(repo, '.claude/settings.json'), 'utf8'), before, '--check must not write');

  assert.strictEqual(run(kit, repo).status, 0);
  const pre = settingsOf(repo).hooks.PreToolUse;
  assert.deepStrictEqual(pre[0], otherGroup);
  const kitGroups = pre.filter((g) => g.hooks.some((h) => h.command === kitCmd));
  assert.strictEqual(kitGroups.length, 1);
  assert.strictEqual(kitGroups[0].matcher, 'Bash|PowerShell');
  assert.deepStrictEqual(pre.find((g) => g.matcher === 'Bash').hooks, [sharedOther]);
  assert.strictEqual(run(kit, repo, '--check').status, 0);
});

test('bw-ktzf: a tracked .claude/kit-config.json is the repo config source: the install copies it to .claude/kit/config.json; --check reports drift; a second run changes nothing', () => {
  const kit = makeKit();
  const repo = makeRepo();
  const config = { idFormat: 'bw', decisions: { log: 'docs/decisions.md', archive: [], maxEntries: 40 }, components: [] };
  write(repo, '.claude/kit-config.json', JSON.stringify(config));
  assert.strictEqual(run(kit, repo).status, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(repo, '.claude/kit/config.json'), 'utf8')), config);
  const before = snapshot(repo);
  assert.strictEqual(run(kit, repo).status, 0);
  assert.deepStrictEqual(snapshot(repo), before);
  write(repo, '.claude/kit/config.json', '{"idFormat":"edited"}');
  const check = run(kit, repo, '--check');
  assert.strictEqual(check.status, 1);
  assert.match(check.stdout, /drift: .*config\.json/);
  assert.strictEqual(run(kit, repo).status, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(repo, '.claude/kit/config.json'), 'utf8')).idFormat, 'bw');
});
