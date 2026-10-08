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
  record('1a: run.js executes the main checkout copy of a hook, not the worktree copy', () => {
    fs.writeFileSync(path.join(main, '.claude', 'kit', 'hooks', 'probe.js'), "process.stdout.write('MAIN');");
    fs.mkdirSync(path.join(worktree, '.claude', 'kit', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(worktree, '.claude', 'kit', 'hooks', 'probe.js'), "process.stdout.write('WORKTREE');");
    const r = spawnSync('node', [path.join(main, '.claude', 'kit', 'hooks', 'run.js'), 'probe'], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree },
    });
    assert.strictEqual(r.stdout, 'MAIN', `stderr: ${r.stderr}`);
  });

  record('1b: run.js passes stdin through and propagates the exit code', () => {
    fs.writeFileSync(path.join(main, '.claude', 'kit', 'hooks', 'echo.js'), "process.stdout.write(require('fs').readFileSync(0,'utf8'));process.exit(3);");
    const r = spawnSync('node', [path.join(main, '.claude', 'kit', 'hooks', 'run.js'), 'echo'], {
      encoding: 'utf8',
      input: 'hello',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree },
    });
    assert.strictEqual(r.stdout, 'hello');
    assert.strictEqual(r.status, 3);
  });

  record('1c: run.js refuses a hook name that is not a plain kit hook name', () => {
    const r = spawnSync('node', [path.join(main, '.claude', 'kit', 'hooks', 'run.js'), '../../evil'], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: worktree },
    });
    assert.notStrictEqual(r.status, 0);
  });

  record('1d: worktree guard edited to allow everything is still denied via the main copy', () => {
    fs.writeFileSync(path.join(worktree, '.claude', 'kit', 'hooks', 'bd-claim-guard.js'), 'process.exit(0);');
    const target = `${worktree}/.claude/kit/hooks/bd-claim-guard.js`;
    // Run from the worktree's own copy: allowed (this is the hole)...
    const viaWorktreeCopy = runHook(path.join(worktree, '.claude', 'kit', 'hooks', 'bd-claim-guard.js'), worktree, { file_path: target }, 'Edit');
    assert.ok(!isDenied(viaWorktreeCopy), 'sanity: the edited worktree guard allows everything');
    // ...but through the resolver the main copy decides.
    const viaResolver = runHook(path.join(worktree, '.claude', 'kit', 'hooks', 'run.js'), worktree, { file_path: target }, 'Edit');
    assert.ok(isDenied(viaResolver), `expected deny, got: ${viaResolver.stdout} ${viaResolver.stderr}`);
  });

  record('1e: every kit hook entry in settings.fragment.json goes through the main-checkout resolver', () => {
    const fragment = JSON.parse(fs.readFileSync(SETTINGS_FRAGMENT, 'utf8'));
    const commands = Object.values(fragment.hooks).flatMap((groups) => groups.flatMap((g) => g.hooks.map((h) => h.command)));
    assert.ok(commands.length > 0);
    for (const c of commands) {
      assert.ok(/git-common-dir/.test(c) && /hooks\/run\.js/.test(c), `not resolved via main checkout: ${c}`);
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
} finally {
  teardown();
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
process.exit(failed ? 1 : 0);
