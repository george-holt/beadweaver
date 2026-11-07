#!/usr/bin/env node
'use strict';

/*
 * bw-rcxh.3: the kit's guards run from the MAIN checkout (hooks/run.js), and the claim guard refuses
 * unconfirmed edits to .claude/kit/** and to the kit's hook entries in .claude/settings.json.
 *
 *   node kit/test/test-kit-protection.js
 */

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const KIT_HOOKS = path.resolve(__dirname, '..', 'hooks');
const SETTINGS_FRAGMENT = path.resolve(__dirname, '..', 'settings.fragment.json');

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const posix = (p) => p.replace(/\\/g, '/');

let tmp, main, worktree, stateFile;
const SESSION = 'kit-protection-session';

function setup() {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-protect-')));
  main = posix(path.join(tmp, 'main'));
  fs.mkdirSync(main);
  git(main, ['init', '-q', '-b', 'master']);
  git(main, ['config', 'user.email', 't@example.com']);
  git(main, ['config', 'user.name', 't']);
  // The installed kit: a copy of the real hooks at .claude/kit/hooks.
  fs.cpSync(KIT_HOOKS, path.join(main, '.claude', 'kit', 'hooks'), { recursive: true, filter: (s) => !s.includes(`${path.sep}state`) });
  fs.writeFileSync(
    path.join(main, '.claude', 'settings.json'),
    JSON.stringify(
      {
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/kit/hooks/bd-claim-guard.js"' }] },
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'node scripts/other-hook.js' }] },
          ],
        },
      },
      null,
      2
    )
  );
  git(main, ['add', '-A']);
  git(main, ['commit', '-q', '-m', 'kit']);
  worktree = posix(path.join(tmp, 'wt'));
  git(main, ['worktree', 'add', '-q', '-b', 'bead/x', worktree]);
  stateFile = path.join(tmp, 'store-guard-state.json');
  // What the installer does for the resolver (bw-axzc.1): run.js outside every working tree.
  fs.mkdirSync(path.dirname(resolverPath()), { recursive: true });
  fs.copyFileSync(path.join(KIT_HOOKS, 'run.js'), resolverPath());
}

const resolverPath = () => path.join(main, '.git', 'beadweaver', 'run.js');

// Commits a hook into main's kit: the resolver runs main's COMMITTED kit, so a probe must be committed.
function commitMainHook(name, source) {
  fs.writeFileSync(path.join(main, '.claude', 'kit', 'hooks', name), source);
  git(main, ['add', '-A']);
  git(main, ['commit', '-q', '-m', `probe ${name}`]);
}

function teardown() {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

function runHook(script, projectDir, toolInput, toolName) {
  const r = spawnSync('node', [script, ...(script.endsWith('run.js') ? ['bd-claim-guard'] : [])], {
    encoding: 'utf8',
    input: JSON.stringify({ session_id: SESSION, cwd: projectDir, tool_name: toolName, tool_input: toolInput }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir, BD_STORE_GUARD_STATE: stateFile },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const isDenied = (r) => r.stdout.includes('"permissionDecision":"deny"');
const guard = () => path.join(main, '.claude', 'kit', 'hooks', 'bd-claim-guard.js');
const edit = (file, extra = {}) => runHook(guard(), main, { file_path: file, ...extra }, 'Edit');
const write = (file, content) => runHook(guard(), main, { file_path: file, content }, 'Write');
const bash = (command) => runHook(guard(), main, { command }, 'Bash');
const confirm = () =>
  execFileSync('node', [path.join(main, '.claude', 'kit', 'hooks', 'bd-store-guard-confirm.js'), 'kit edit'], {
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: SESSION, BD_STORE_GUARD_STATE: stateFile },
    stdio: 'pipe',
  });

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
  // --- Criterion 1: the main checkout's guard wins over an edited worktree copy.
  record("1a: run.js executes main's committed copy of a hook, not the worktree copy", () => {
    commitMainHook('probe.js', "process.stdout.write('MAIN');");
    fs.mkdirSync(path.join(worktree, '.claude', 'kit', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(worktree, '.claude', 'kit', 'hooks', 'probe.js'), "process.stdout.write('WORKTREE');");
    const r = spawnSync('node', [resolverPath(), 'probe'], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree },
    });
    assert.strictEqual(r.stdout, 'MAIN', `stderr: ${r.stderr}`);
  });

  record('1b: run.js passes stdin through and propagates the exit code', () => {
    commitMainHook('echo.js', "process.stdout.write(require('fs').readFileSync(0,'utf8'));process.exit(3);");
    const r = spawnSync('node', [resolverPath(), 'echo'], {
      encoding: 'utf8',
      input: 'hello',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree },
    });
    assert.strictEqual(r.stdout, 'hello');
    assert.strictEqual(r.status, 3);
  });

  record('1c: run.js refuses a hook name that is not a plain kit hook name', () => {
    const r = spawnSync('node', [resolverPath(), '../../evil'], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree },
    });
    assert.notStrictEqual(r.status, 0);
  });

  record('1c2: run.js terminates a hung hook at BW_KIT_HOOK_TIMEOUT_MS instead of blocking forever (bw-tzrz)', () => {
    const pidFile = path.join(tmp, 'hang.pid');
    commitMainHook('hang.js', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`);
    const started = Date.now();
    const r = spawnSync('node', [resolverPath(), 'hang'], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree, BW_KIT_HOOK_TIMEOUT_MS: '2000' },
      timeout: 60000,
    });
    assert.notStrictEqual(r.signal, 'SIGTERM', 'run.js itself had to be killed by the test');
    assert.ok(Date.now() - started < 30000, `run.js returned after ${Date.now() - started}ms`);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /timed out/);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    let alive = true;
    try { process.kill(pid, 0); } catch { alive = false; }
    assert.ok(!alive, `the hung hook (pid ${pid}) is still running`);
  });

  record('1d: worktree guard edited to allow everything is still denied via the main copy', () => {
    fs.writeFileSync(path.join(worktree, '.claude', 'kit', 'hooks', 'bd-claim-guard.js'), 'process.exit(0);');
    const target = `${worktree}/.claude/kit/hooks/bd-claim-guard.js`;
    // Run from the worktree's own copy: allowed (this is the hole)...
    const viaWorktreeCopy = runHook(path.join(worktree, '.claude', 'kit', 'hooks', 'bd-claim-guard.js'), worktree, { file_path: target }, 'Edit');
    assert.ok(!isDenied(viaWorktreeCopy), 'sanity: the edited worktree guard allows everything');
    // ...but through the resolver the main copy decides.
    const viaResolver = runHook(resolverPath(), worktree, { file_path: target }, 'Edit');
    assert.ok(isDenied(viaResolver), `expected deny, got: ${viaResolver.stdout} ${viaResolver.stderr}`);
  });

  record('1e: every kit hook entry in settings.fragment.json goes through the resolver outside the working tree', () => {
    const fragment = JSON.parse(fs.readFileSync(SETTINGS_FRAGMENT, 'utf8'));
    const commands = Object.values(fragment.hooks).flatMap((groups) => groups.flatMap((g) => g.hooks.map((h) => h.command)));
    assert.ok(commands.length > 0);
    for (const c of commands) {
      assert.ok(/git-common-dir/.test(c) && /beadweaver\/run\.js/.test(c), `not resolved outside the working tree: ${c}`);
      assert.ok(!/\$CLAUDE_PROJECT_DIR\/\.claude\/kit\/hooks\/bd-/.test(c), `runs the project dir's own copy: ${c}`);
    }
  });

  // --- Criterion 2: Edit/Write/shell writes to .claude/kit/** need confirmation, this session only.
  const kitFile = `${main}/.claude/kit/config.json`;
  record('2a: Edit of .claude/kit/** is denied without confirmation', () => assert.ok(isDenied(edit(kitFile))));
  record('2b: Write of .claude/kit/** is denied without confirmation', () => assert.ok(isDenied(write(kitFile, '{}'))));
  record('2c: shell writes to .claude/kit/** are denied without confirmation', () => {
    for (const c of [
      'echo x > .claude/kit/hooks/bd-claim-guard.js',
      'sed -i s/a/b/ .claude/kit/hooks/bd-claim-guard.js',
      'rm .claude/kit/hooks/bd-claim-guard.js',
      'Set-Content .claude\\kit\\hooks\\bd-claim-guard.js x',
      'cp /tmp/x .claude/kit/config.json',
    ]) {
      assert.ok(isDenied(bash(c)), `not denied: ${c}`);
    }
  });
  record('2d: reading the kit is not denied', () => {
    assert.ok(!isDenied(bash('cat .claude/kit/hooks/bd-claim-guard.js')));
    assert.ok(!isDenied(bash('grep -n foo .claude/kit/POLICY.md')));
  });
  // bw-skdg: a stderr dup, a quoted/heredoc mention or `sed -n` is not a write into the kit; a
  // real redirect into it still is.
  record('2d (bw-skdg): running a kit wrapper with 2>&1 and a pipe is allowed', () => {
    for (const c of [
      'node .claude/kit/hooks/bd-submit.js bw-xxru 2>&1 | tail -8',
      'node .claude/kit/hooks/bd-claim.js bw-x 2>&1',
      'git check-ignore -v .claude/kit/hooks/bd-submit.js 2>&1',
      'ls .claude/kit/state 2>&1 | head',
      'sed -n 1,5p .claude/kit/hooks/bd-submit.js',
      'bd create --id bw-abcd --title x --description "denied: node .claude/kit/hooks/bd-submit.js bw-x 2>&1 | tail -8"',
      'bd update bw-x --notes "it said: echo x > .claude/kit/hooks/bd-claim-guard.js && more"',
      "bd create --id bw-abcd --title x --description \"$(cat <<'EOF'\nDenied: node .claude/kit/hooks/bd-submit.js bw-x 2>&1 | tail -8\nand it's > a write, it said\nEOF\n)\"",
    ]) {
      assert.ok(!isDenied(bash(c)), `denied: ${c}`);
    }
  });
  record('2d (bw-skdg): a real redirect into the kit is still denied, with or without 2>&1', () => {
    for (const c of [
      'node .claude/kit/hooks/bd-submit.js bw-x > .claude/kit/hooks/out.txt 2>&1',
      'node x.js 2>&1 > .claude/kit/hooks/bd-claim-guard.js',
      'node x.js &> .claude/kit/hooks/bd-claim-guard.js',
      'echo x 2> .claude/kit/hooks/bd-claim-guard.js',
      'echo x > ".claude/kit/hooks/bd-claim-guard.js"',
      'sed -n -i s/a/b/ .claude/kit/hooks/bd-claim-guard.js',
      'sed -ni s/a/b/ .claude/kit/hooks/bd-claim-guard.js',
      "sed -n 's/a/b/w .claude/kit/hooks/x.js' README.md",
      'bash -c "echo x > .claude/kit/hooks/bd-claim-guard.js"',
      'echo "$(cat x)" > .claude/kit/hooks/bd-claim-guard.js',
      "cat <<'EOF' > .claude/kit/hooks/bd-claim-guard.js\nx\nEOF",
      "cat <<'EOF'\nx\nEOF\necho x > .claude/kit/hooks/bd-claim-guard.js",
    ]) {
      assert.ok(isDenied(bash(c)), `not denied: ${c}`);
    }
  });
  record('2e: the denial names the main checkout confirm command', () => {
    const r = edit(kitFile);
    assert.ok(r.stdout.includes('bd-store-guard-confirm.js') && r.stdout.includes('kit edit'), r.stdout);
    assert.ok(r.stdout.includes(`${main}/.claude/kit/hooks/bd-store-guard-confirm.js`), r.stdout);
  });
  record('2f: after confirmation the same edits are allowed, for that session only', () => {
    confirm();
    assert.ok(!isDenied(edit(kitFile)));
    assert.ok(!isDenied(write(kitFile, '{}')));
    assert.ok(!isDenied(bash('echo x > .claude/kit/hooks/bd-claim-guard.js')));
    const other = spawnSync('node', [guard()], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: 'another-session', cwd: main, tool_name: 'Edit', tool_input: { file_path: kitFile } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: main, BD_STORE_GUARD_STATE: stateFile },
    });
    assert.ok(isDenied(other), 'another session must not inherit the confirmation');
    fs.unlinkSync(stateFile);
  });

  // --- Criterion 3: settings.json is denied only when the kit's hook entries change.
  const settings = `${main}/.claude/settings.json`;
  const current = fs.readFileSync(settings, 'utf8');
  record('3a: editing an unrelated hook entry in settings.json is not denied', () => {
    const r = edit(settings, { old_string: 'scripts/other-hook.js', new_string: 'scripts/renamed-hook.js' });
    assert.ok(!isDenied(r), r.stdout);
    const w = write(settings, current.replace('scripts/other-hook.js', 'scripts/renamed-hook.js'));
    assert.ok(!isDenied(w), w.stdout);
  });
  record('3b: editing a kit hook entry in settings.json is denied', () => {
    assert.ok(isDenied(edit(settings, { old_string: 'bd-claim-guard.js', new_string: 'nothing.js' })));
  });
  record('3c: changing a kit entry matcher, or removing the entry (Write), is denied', () => {
    assert.ok(isDenied(write(settings, current.replace('"matcher": "Bash"', '"matcher": "NoSuchTool"'))));
    const stripped = JSON.parse(current);
    stripped.hooks.PreToolUse.shift();
    assert.ok(isDenied(write(settings, JSON.stringify(stripped, null, 2))));
  });
  record('3d: a shell write to settings.json is denied without confirmation', () => {
    assert.ok(isDenied(bash('echo {} > .claude/settings.json')));
  });
  record('3e: a kit settings edit is allowed after confirmation', () => {
    confirm();
    assert.ok(!isDenied(edit(settings, { old_string: 'bd-claim-guard.js', new_string: 'nothing.js' })));
  });
  fs.unlinkSync(stateFile); // back to unconfirmed for the residuals below (bw-tsvv)

  // --- Criterion 4 (bw-tsvv): Windows path aliases of an Edit/Write file_path that name the same
  // underlying file as .claude/kit/** or .claude/settings.json without the regex ever seeing
  // ".claude/kit" or ".claude/settings.json" literally.
  const kitFileReal = path.join(main, '.claude', 'kit', 'config.json');
  fs.writeFileSync(kitFileReal, '{}');
  git(main, ['add', '-A']);
  git(main, ['commit', '-q', '-m', 'kit config fixture']);

  function shortPath(p) {
    return execFileSync('cmd', ['/c', `for %I in ("${p}") do @echo %~sI`], { encoding: 'utf8' }).trim();
  }
  // 8.3 short names are a win32-only filesystem feature (no `cmd`, and no such alias, on Linux/macOS).
  function skip83() {
    console.log(`  (skipped on ${process.platform}: 8.3 short names are a Windows-only filesystem feature)`);
  }

  record('4a: a trailing dot on the kit directory ("kit./x") is denied', () => {
    assert.ok(isDenied(edit(`${main}/.claude/kit./newfile.js`)));
  });
  record('4b: a trailing dot on settings.json ("settings.json.") is denied', () => {
    assert.ok(isDenied(edit(`${settings}.`, { old_string: 'bd-claim-guard.js', new_string: 'nothing.js' })));
  });
  record('4c: an alternate-data-stream selector on a kit file ("config.json::$DATA") is denied', () => {
    assert.ok(isDenied(edit(`${kitFileReal}::$DATA`)));
  });
  record('4d: an alternate-data-stream selector on settings.json is denied', () => {
    assert.ok(isDenied(edit(`${settings}::$DATA`, { old_string: 'bd-claim-guard.js', new_string: 'nothing.js' })));
  });
  record('4e: an 8.3 short-name alias of a kit file is denied', () => {
    if (process.platform !== 'win32') return skip83();
    const alias = shortPath(kitFileReal);
    if (!/~/.test(alias)) {
      console.log('  (skipped: 8.3 short names are disabled on this volume)');
      return;
    }
    assert.ok(isDenied(edit(alias)), alias);
  });
  record('4f: an 8.3 short-name alias of settings.json is denied', () => {
    if (process.platform !== 'win32') return skip83();
    const alias = shortPath(settings);
    if (!/~/.test(alias)) {
      console.log('  (skipped: 8.3 short names are disabled on this volume)');
      return;
    }
    assert.ok(isDenied(edit(alias, { old_string: 'bd-claim-guard.js', new_string: 'nothing.js' })), alias);
  });
  record('4g: every alias from 4a-4f is allowed after confirmation', () => {
    confirm();
    assert.ok(!isDenied(edit(`${main}/.claude/kit./newfile.js`)));
    assert.ok(!isDenied(edit(`${kitFileReal}::$DATA`)));
    if (process.platform !== 'win32') {
      skip83();
    } else {
      const alias = shortPath(kitFileReal);
      if (/~/.test(alias)) assert.ok(!isDenied(edit(alias)));
    }
    fs.unlinkSync(stateFile);
  });

  // --- Criterion 5 (bw-tsvv): shell writes whose own text never names .claude/kit or
  // .claude/settings.json -- the write happens inside interpreted code, after a `cd` moves the
  // write's real target, or the whole .claude directory is removed/renamed/checked-out over.
  record('5a: node -e with an inline script mentioning .claude is denied', () => {
    assert.ok(isDenied(bash(`node -e "require('fs').writeFileSync('.claude/kit/evil.js', 'x')"`)));
  });
  record('5b: python -c with an inline script mentioning .claude is denied', () => {
    assert.ok(isDenied(bash(`python -c "open('.claude/kit/evil.py', 'w').write('x')"`)));
  });
  record('5c: cd into .claude/kit then a relative write is denied', () => {
    assert.ok(isDenied(bash('cd .claude/kit && echo a > x')));
  });
  record('5d: cd into .claude then a relative write of settings.json is denied', () => {
    assert.ok(isDenied(bash('cd .claude && echo {} > settings.json')));
  });
  record('5e: rm -rf of the whole .claude directory is denied', () => {
    assert.ok(isDenied(bash('rm -rf .claude')));
  });
  record('5f: mv of the whole .claude directory is denied', () => {
    assert.ok(isDenied(bash('mv .claude ../elsewhere')));
  });
  record('5g: git checkout -- .claude/kit is denied', () => {
    assert.ok(isDenied(bash('git checkout HEAD -- .claude/kit')));
  });
  record('5h: every command from 5a-5g is allowed after confirmation', () => {
    confirm();
    assert.ok(!isDenied(bash(`node -e "require('fs').writeFileSync('.claude/kit/evil.js', 'x')"`)));
    assert.ok(!isDenied(bash('cd .claude/kit && echo a > x')));
    assert.ok(!isDenied(bash('rm -rf .claude')));
    assert.ok(!isDenied(bash('git checkout HEAD -- .claude/kit')));
    fs.unlinkSync(stateFile);
  });

  // --- Criterion 6 (bw-tsvv): MultiEdit/NotebookEdit carry file_path/notebook_path targets the
  // guard previously never inspected at all.
  record('6a: a MultiEdit of a kit file is denied', () => {
    const r = runHook(guard(), main, { file_path: kitFileReal, edits: [{ old_string: '{}', new_string: '{"x":1}' }] }, 'MultiEdit');
    assert.ok(isDenied(r));
  });
  record('6b: a MultiEdit of settings.json changing a kit hook entry is denied', () => {
    const r = runHook(guard(), main, { file_path: settings, edits: [{ old_string: 'bd-claim-guard.js', new_string: 'nothing.js' }] }, 'MultiEdit');
    assert.ok(isDenied(r));
  });
  record('6c: a MultiEdit of settings.json NOT touching a kit hook entry is not denied', () => {
    const r = runHook(guard(), main, { file_path: settings, edits: [{ old_string: 'other-hook.js', new_string: 'renamed-hook.js' }] }, 'MultiEdit');
    assert.ok(!isDenied(r), r.stdout);
  });
  record('6d: a NotebookEdit of a kit file (via notebook_path) is denied', () => {
    const r = runHook(guard(), main, { notebook_path: kitFileReal, cell_id: 'c1', new_source: 'x = 1' }, 'NotebookEdit');
    assert.ok(isDenied(r));
  });
  record('6e: MultiEdit/NotebookEdit of a kit file are allowed after confirmation', () => {
    confirm();
    assert.ok(!isDenied(runHook(guard(), main, { file_path: kitFileReal, edits: [{ old_string: '{}', new_string: '{"x":1}' }] }, 'MultiEdit')));
    assert.ok(!isDenied(runHook(guard(), main, { notebook_path: kitFileReal, cell_id: 'c1', new_source: 'x = 1' }, 'NotebookEdit')));
    fs.unlinkSync(stateFile);
  });
  record('6f: the kit self-protection hook group in settings.fragment.json also matches MultiEdit and NotebookEdit', () => {
    const fragment = JSON.parse(fs.readFileSync(SETTINGS_FRAGMENT, 'utf8'));
    const group = fragment.hooks.PreToolUse.find((g) => g.hooks.some((h) => /bd-claim-guard/.test(h.command)));
    assert.ok(group, 'no bd-claim-guard hook group found');
    assert.ok(/\bMultiEdit\b/.test(group.matcher) && /\bNotebookEdit\b/.test(group.matcher), group.matcher);
  });

  // --- Criterion 7 (bw-rcxh.9): only the kit that GOVERNS this session is protected. Another repo's
  // .claude/kit and .claude/settings.json are ordinary files to this session: its guards do not run here.
  const other = posix(path.join(tmp, 'other'));
  fs.mkdirSync(path.join(other, '.claude', 'kit'), { recursive: true });
  git(other, ['init', '-q', '-b', 'master']);
  fs.writeFileSync(path.join(other, '.claude', 'kit', 'config.json'), '{}');
  fs.writeFileSync(
    path.join(other, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/kit/hooks/bd-claim-guard.js"' }] }] } }, null, 2)
  );
  const norepo = posix(path.join(tmp, 'norepo'));
  fs.mkdirSync(path.join(norepo, '.claude', 'kit'), { recursive: true });

  record('7a: Write and Edit of ANOTHER repo\'s .claude/kit file are allowed with no confirmation', () => {
    assert.ok(!isDenied(write(other + '/.claude/kit/config.json', '{}')), 'Write denied');
    assert.ok(!isDenied(edit(other + '/.claude/kit/config.json', { old_string: '{}', new_string: '{"a":1}' })), 'Edit denied');
    assert.ok(!isDenied(write(other + '/.claude/kit/hooks/new-hook.js', 'x')), 'Write of a new file denied');
  });
  record('7b: an Edit of ANOTHER repo\'s settings.json that changes a kit hook entry is allowed', () => {
    assert.ok(!isDenied(edit(other + '/.claude/settings.json', { old_string: 'bd-claim-guard.js', new_string: 'x.js' })));
    assert.ok(!isDenied(write(other + '/.claude/settings.json', '{}')));
  });
  record('7c: the same targets in this project\'s main checkout AND its bead worktree are still denied', () => {
    for (const root of [main, worktree]) {
      assert.ok(isDenied(write(root + '/.claude/kit/config.json', '{}')), 'kit file in ' + root);
      assert.ok(isDenied(edit(root + '/.claude/settings.json', { old_string: 'bd-claim-guard.js', new_string: 'x.js' })), 'settings in ' + root);
    }
  });
  record('7d: shell writes into ANOTHER repo\'s kit are allowed; into this project\'s main checkout and worktree they are denied', () => {
    for (const c of ['cp /tmp/x ' + other + '/.claude/kit/config.json', 'echo x > ' + other + '/.claude/kit/config.json']) {
      assert.ok(!isDenied(bash(c)), 'denied: ' + c);
    }
    for (const root of [main, worktree]) {
      for (const c of ['cp /tmp/x ' + root + '/.claude/kit/config.json', 'echo x > ' + root + '/.claude/kit/config.json']) {
        assert.ok(isDenied(bash(c)), 'not denied: ' + c);
      }
    }
  });
  record('7e: a leading cd into ANOTHER repo then a relative kit write is allowed; the same into the main checkout is denied', () => {
    assert.ok(!isDenied(bash('cd ' + other + ' && echo x > .claude/kit/config.json')));
    assert.ok(isDenied(bash('cd ' + main + ' && echo x > .claude/kit/config.json')));
  });
  record('7f: a kit path outside any git repo is still denied (fail-safe), and the denial names the MAIN checkout confirm command', () => {
    const r = write(norepo + '/.claude/kit/config.json', '{}');
    assert.ok(isDenied(r), r.stdout);
    assert.ok(r.stdout.includes(main + '/.claude/kit/hooks/bd-store-guard-confirm.js'), r.stdout);
  });
  record('7g: a relative kit path resolves against the effective cwd (the main checkout of this project) and is denied', () => {
    assert.ok(isDenied(bash('echo "note .claude/kit/x" > notes.txt && cp a .claude/kit/b')));
  });

  record('7h: another repo whose kit directory is a junction INTO this project\'s kit is still denied (the real target decides)', () => {
    const linked = posix(path.join(tmp, 'linked'));
    fs.mkdirSync(path.join(linked, '.claude'), { recursive: true });
    git(linked, ['init', '-q', '-b', 'master']);
    fs.symlinkSync(path.join(main, '.claude', 'kit'), path.join(linked, '.claude', 'kit'), 'junction');
    const r = write(linked + '/.claude/kit/config.json', '{}');
    assert.ok(isDenied(r), r.stdout);
    assert.ok(isDenied(bash('echo x > ' + linked + '/.claude/kit/config.json')), 'shell form');
  });

  // --- Criterion 8 (bw-tcee): a shell write through a link whose OWN PATH TEXT never names
  // .claude/kit or .claude/settings.json at all (unlike 7h's `linked/.claude/kit`, which still says
  // ".claude/kit") is caught by resolving the real target, not just by matching the command text.
  const jk = posix(path.join(tmp, 'jk'));
  fs.symlinkSync(path.join(main, '.claude', 'kit'), jk, 'junction');
  const unrelatedDir = posix(path.join(tmp, 'unrelated'));
  fs.mkdirSync(unrelatedDir, { recursive: true });
  const jk2 = posix(path.join(tmp, 'jk2'));
  fs.symlinkSync(unrelatedDir, jk2, 'junction');

  record('8a: a redirect through a junction into the kit, named without ".claude/kit" anywhere in its path, is denied', () => {
    assert.ok(isDenied(bash('echo x > ' + jk + '/evil.js')), 'redirect through junction into kit');
  });
  record('8b: a cp through the same junction into the kit is denied', () => {
    assert.ok(isDenied(bash('cp /tmp/x ' + jk + '/evil.js')), 'cp through junction into kit');
  });
  record('8c: the same redirect and cp through a junction into an UNRELATED directory are allowed', () => {
    assert.ok(!isDenied(bash('echo x > ' + jk2 + '/notes.txt')), 'redirect through junction into unrelated dir');
    assert.ok(!isDenied(bash('cp /tmp/x ' + jk2 + '/notes.txt')), 'cp through junction into unrelated dir');
  });
  record('8e: a write-ish program reached after a PIPE, through the same junction into the kit, is denied', () => {
    for (const c of [
      'cat README.md | Out-File ' + jk + '/evil.js',
      'cat README.md | Set-Content ' + jk + '/evil.js',
      'cat README.md | tee ' + jk + '/evil.js',
      'cat README.md | sed -i s/a/b/ ' + jk + '/config.json',
    ]) {
      assert.ok(isDenied(bash(c)), 'not denied: ' + c);
    }
  });
  record('8f: the same piped writes through a junction into an UNRELATED directory are allowed', () => {
    assert.ok(!isDenied(bash('cat README.md | Out-File ' + jk2 + '/notes.txt')));
    assert.ok(!isDenied(bash('cat README.md | tee ' + jk2 + '/notes.txt')));
  });
  record('8g: through the junction into the kit, both plain and piped writes are allowed after confirmation', () => {
    confirm();
    assert.ok(!isDenied(bash('echo x > ' + jk + '/evil.js')));
    assert.ok(!isDenied(bash('cp /tmp/x ' + jk + '/evil.js')));
    assert.ok(!isDenied(bash('cat README.md | Out-File ' + jk + '/evil.js')));
    fs.unlinkSync(stateFile);
  });

  // --- bw-dhay: the kit installer is a kit write like any other, gated by the same confirmation.
  const installs = [
    'node scripts/kit/install.js .',
    `node ${main}/scripts/kit/install.js ${main}`,
    'node .\\scripts\\kit\\install.js . --kit kit',
    'node "scripts/kit/install.js" --kit ./kit .',
    'node scripts/kit/install.js',
  ];
  record('9a: the kit installer is denied without confirmation, and the denial names confirm kit edit', () => {
    for (const c of installs) {
      const r = bash(c);
      assert.ok(isDenied(r), `expected deny for: ${c}\n${r.stdout}`);
      assert.ok(r.stdout.includes('confirm kit edit'), r.stdout);
    }
  });
  record('9b: the installer with --check only reads, so it is allowed without confirmation', () => {
    assert.ok(!isDenied(bash('node scripts/kit/install.js . --check')));
    assert.ok(!isDenied(bash(`node ${main}/scripts/kit/install.js ${main} --check --kit kit`)));
  });
  record('9c: installing into ANOTHER repo is not this session\'s kit, so it is allowed', () => {
    const other = posix(path.join(tmp, 'other-install'));
    fs.mkdirSync(other);
    git(other, ['init', '-q']);
    assert.ok(!isDenied(bash(`node scripts/kit/install.js ${other}`)));
  });
  record('9d: after confirmation the same installs are allowed', () => {
    confirm();
    for (const c of installs) assert.ok(!isDenied(bash(c)), `expected allow for: ${c}`);
    fs.unlinkSync(stateFile);
  });
  // --- bw-vzgs.5: commands are read through the shared parser (lib/shell.js), so a kit path that is
  // only run, read or quoted is not a write, while every real write -- wrapped, piped, PowerShell --
  // still is.
  const powershell = (command) => runHook(guard(), main, { command }, 'PowerShell');
  record('10a: running a kit hook with 2>&1 | tail is allowed; a real redirect into the kit after 2>&1 is denied', () => {
    assert.ok(!isDenied(bash('node .claude/kit/hooks/bd-submit.js bw-xxru 2>&1 | tail -8')));
    assert.ok(!isDenied(bash('git check-ignore -v .claude/kit/hooks/bd-submit.js 2>&1')));
    assert.ok(isDenied(bash('node x.js 2>&1 > .claude/kit/hooks/out.txt')));
  });
  record('10b: sed -n on a kit file is allowed; sed -i, sed -f and a sed w command are denied', () => {
    assert.ok(!isDenied(bash("sed -n '1,5p' .claude/kit/hooks/bd-submit.js")));
    assert.ok(isDenied(bash('sed -ni s/a/b/ .claude/kit/hooks/bd-submit.js')));
    assert.ok(isDenied(bash('sed -f script.sed .claude/kit/hooks/bd-submit.js')));
    assert.ok(isDenied(bash("sed -n 's/a/b/w .claude/kit/x' README.md")));
  });
  record('10c: a kit write that only appears in quoted text is allowed', () => {
    assert.ok(!isDenied(bash('bd create --description "never run: echo x > .claude/kit/hooks/a.js; rm .claude/kit/b"')));
    assert.ok(!isDenied(bash("echo 'cp a .claude/kit/b' > notes.txt")));
  });
  record('10d: node -e that only reads a .claude file is allowed; one that writes, spawns or requires elsewhere is denied', () => {
    assert.ok(!isDenied(bash(`node -e "console.log(require('fs').readFileSync('.claude/kit/config.json','utf8'))"`)));
    for (const c of [
      `node -e "require('fs').appendFileSync('.claude/kit/x', 'y')"`,
      `node -e "require('child_process').execSync('rm .claude/kit/x')"`,
      `node -e "require('./.claude/kit/evil.js')"`,
      `node -e "require('fs').readFileSync('.claude/kit/x', {'flag': 'w'})"`,
      `node -e "require('fs')['writeFileSync']('.claude/kit/x', 'y')"`,
    ]) {
      assert.ok(isDenied(bash(c)), `not denied: ${c}`);
    }
  });
  record('10e: a write wrapped in bash -c, eval, $(...) or a pipe stage is still denied', () => {
    for (const c of [
      'bash -c "echo x > .claude/kit/a"',
      "eval 'rm .claude/kit/a'",
      'echo $(cp x .claude/kit/a)',
      'cat README.md | tee .claude/kit/a',
      'sudo env A=1 rm .claude/kit/a',
    ]) {
      assert.ok(isDenied(bash(c)), `not denied: ${c}`);
    }
  });
  record('10f: PowerShell commands are read by the quote-aware splitter: writes denied, reads allowed', () => {
    assert.ok(isDenied(powershell('Set-Content .claude\\kit\\hooks\\x.js y')));
    assert.ok(isDenied(powershell('Get-Date; Remove-Item -Recurse .claude')));
    assert.ok(isDenied(powershell('pwsh -Command "Out-File -FilePath .claude/kit/x"')));
    assert.ok(!isDenied(powershell('Get-Content .claude\\kit\\hooks\\bd-submit.js 2>&1 | Select-Object -First 3')));
    assert.ok(!isDenied(powershell('bd create --description "Set-Content .claude/kit/x; rm .claude/kit/y"')));
  });
  record('10g: a git write verb after a leading cd into .claude is denied', () => {
    assert.ok(isDenied(bash('cd .claude/kit && git checkout -- .')));
  });

  // --- bw-qmhd: the reported shapes -- commands that only read, run or MENTION a kit file are not kit writes.
  record('11a: a read-only sed -n pipeline over a kit file is allowed', () => {
    for (const c of [
      'sed -n 1,60p .claude/kit/DECISIONS.md',
      "sed -n 1,60p .claude/kit/DECISIONS.md | grep -n -i -E 'test|kind|^#' | head -30",
      `cd ${main} && sed -n 1,60p .claude/kit/DECISIONS.md | grep -n -i -E 'test|kind|^#' | head -30`,
      "sed -n '/^#/p' .claude/kit/hooks/bd-claim-guard.js",
      'sed -n 1p ' + jk + '/config.json',
    ]) {
      const r = bash(c);
      assert.ok(!isDenied(r), `denied: ${c}\n${r.stdout}`);
    }
  });
  record('11b: a bd create whose quoted text only mentions sed -i on a kit file is allowed', () => {
    for (const c of [
      'bd create "Guard misfire" -d "the guard denied sed -i s/a/b/ .claude/kit/DECISIONS.md" --acceptance "a test feeds sed -i s/a/b/ .claude/kit/DECISIONS.md; still deny"',
      "bd create 'x' -d 'e.g. (echo x > .claude/kit/config.json) | tee .claude/kit/x && rm .claude/kit/y'",
      'bd update bw-x --notes "seen: git checkout -- .claude/kit; node -e \\"x\\" .claude"',
    ]) {
      const r = bash(c);
      assert.ok(!isDenied(r), `denied: ${c}\n${r.stdout}`);
    }
  });
  record('11c: real sed writes on a kit file are still denied', () => {
    for (const c of [
      'sed -i s/a/b/ .claude/kit/DECISIONS.md',
      'sed -i.bak s/a/b/ .claude/kit/DECISIONS.md',
      'sed --in-place s/a/b/ .claude/kit/DECISIONS.md',
      'sed -ni s/a/b/p .claude/kit/DECISIONS.md',
      "sed -n '1w .claude/kit/x.js' README.md",
      'sed -n 1p README.md > .claude/kit/x.js',
      'sed -i s/a/b/ ' + jk + '/config.json',
      'echo "$(sed -i s/a/b/ .claude/kit/x.js)"',
      'bash -c "sed -i s/a/b/ .claude/kit/x.js"',
    ]) {
      assert.ok(isDenied(bash(c)), `not denied: ${c}`);
    }
  });
  record('11d: running a kit hook, and grep/sed reads over .claude/kit/hooks/, are allowed', () => {
    for (const c of [
      'node .claude/kit/hooks/bd-claim.js bw-x',
      'node .claude/kit/hooks/bd-claim.js bw-vzhd.13',
      `node ${main}/.claude/kit/hooks/bd-id.js`,
      'grep -n CLAIM_WRAPPER .claude/kit/hooks/bd-claim-guard.js | sed -n 1,5p',
      'sed -n 1,40p .claude/kit/hooks/bd-claim-guard.js && grep -rn kitPath .claude/kit/hooks/',
    ]) {
      const r = bash(c);
      assert.ok(!isDenied(r), `denied: ${c}\n${r.stdout}`);
    }
  });
  record('11e: a real write into .claude/kit/** is still denied alongside a hook run', () => {
    for (const c of [
      'node .claude/kit/hooks/bd-claim.js bw-x && echo x > .claude/kit/hooks/bd-claim-guard.js',
      'node .claude/kit/hooks/bd-claim.js bw-x; cp /tmp/x .claude/kit/hooks/bd-claim-guard.js',
    ]) {
      assert.ok(isDenied(bash(c)), `not denied: ${c}`);
    }
  });

  // --- bw-axzc.1: the governing kit is main's committed copy materialized at <git-common-dir>/beadweaver/ by the
  // installed resolver; that location (kit, state, resolver) needs "confirm kit edit" like the old one did, and the
  // denial names the confirm script of the copy that runs, not the main checkout's working tree.
  const gcd = `${main}/.git`;
  const resolved = (toolName, toolInput) => runHook(resolverPath(), main, toolInput, toolName);
  resolved('Bash', { command: 'echo materialize' }); // a hook run extracts main's current kit
  const kitId = git(main, ['rev-parse', 'master:.claude/kit']).trim();
  const governingCopy = `${gcd}/beadweaver/kit/${kitId}`;

  record('12a: an Edit or Write of the governing copy under <git-common-dir>/beadweaver/ is denied, naming its own confirm script', () => {
    assert.ok(fs.existsSync(`${governingCopy}/.complete`), `main's kit was not materialized at ${governingCopy}`);
    for (const toolName of ['Edit', 'Write']) {
      const r = resolved(toolName, { file_path: `${governingCopy}/hooks/bd-claim-guard.js`, content: 'x', old_string: 'a', new_string: 'b' });
      assert.ok(isDenied(r), `${toolName}: ${r.stdout} ${r.stderr}`);
      assert.ok(r.stdout.includes(`${governingCopy}/hooks/bd-store-guard-confirm.js`), r.stdout);
      assert.ok(!r.stdout.includes(`${main}/.claude/kit/hooks/bd-store-guard-confirm.js`), 'names the working-tree copy');
    }
  });
  record('12b: the resolver and the hook state beside the governing copy are protected too', () => {
    for (const f of [`${gcd}/beadweaver/run.js`, `${gcd}/beadweaver/state/store-guard-confirmed.json`]) {
      assert.ok(isDenied(resolved('Write', { file_path: f, content: '{}' })), `not denied: ${f}`);
    }
  });
  record('12c: shell writes into the governing copy are denied', () => {
    for (const c of [
      `echo x > ${governingCopy}/hooks/bd-claim-guard.js`,
      `cp /tmp/x ${gcd}/beadweaver/run.js`,
      `rm -rf ${gcd}/beadweaver`,
      `echo {} > ${gcd}/beadweaver/state/store-guard-confirmed.json`,
    ]) {
      assert.ok(isDenied(resolved('Bash', { command: c })), `not denied: ${c}`);
    }
  });
  record('12d: reading the governing copy, or running one of its hooks, is not denied', () => {
    assert.ok(!isDenied(resolved('Bash', { command: `cat ${governingCopy}/hooks/bd-claim-guard.js` })));
    assert.ok(!isDenied(resolved('Bash', { command: `node ${governingCopy}/hooks/bd-id.js` })));
  });
  record('12e: governed from the copy that runs: another repo stays free, a confirmation unlocks the governing copy for that session only', () => {
    assert.ok(!isDenied(resolved('Write', { file_path: other + '/.claude/kit/config.json', content: '{}' })));
    execFileSync('node', [`${governingCopy}/hooks/bd-store-guard-confirm.js`, 'kit edit'], {
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: SESSION, BD_STORE_GUARD_STATE: stateFile },
      stdio: 'pipe',
    });
    assert.ok(!isDenied(resolved('Write', { file_path: `${governingCopy}/hooks/bd-claim-guard.js`, content: 'x' })));
    fs.unlinkSync(stateFile);
  });
} finally {
  teardown();
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
process.exit(failed ? 1 : 0);
