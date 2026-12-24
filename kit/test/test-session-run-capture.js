#!/usr/bin/env node
'use strict';

/*
 * bw-mzwa AC1, AC2, AC4: the hook that runs an agent's check commands through the session wrapper.
 * Drives the real hook (hooks/session-run-capture.js) over stdin in a throwaway git repo on a bead branch, then
 * runs the command it answers with in a real shell, and reads back the record and log the wrapper kept.
 *
 *   node kit/test/test-session-run-capture.js
 *
 * The stand-in check is `node t.js`: it prints 41 lines, fails one, and exits 3 (as in the bw-yqdj spike), declared
 * as a check in the sandbox's kit config. The PowerShell cases are skipped when pwsh is not installed.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.resolve(__dirname, '..', 'hooks', 'session-run-capture.js');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-run-'));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-session-run-home-'));
const git = (...args) => {
  const r = spawnSync('git', ['-C', SANDBOX, ...args], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

git('init', '-q', '-b', 'main');
git('config', 'user.email', 't@example.com');
git('config', 'user.name', 'T');
fs.mkdirSync(path.join(SANDBOX, '.claude', 'kit'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.claude', 'kit', 'config.json'), JSON.stringify({ checkPatterns: ['node t.js', 'node scripts/check-*.js'] }));
const lines = Array.from({ length: 41 }, (_, i) => (i === 20 ? 'not ok 21 - the failing one' : `ok ${i + 1} - fine`));
fs.writeFileSync(path.join(SANDBOX, 't.js'), `console.log(${JSON.stringify(lines.join('\n'))});\nprocess.exit(3);\n`);
fs.writeFileSync(path.join(SANDBOX, 'ok.test.js'), "console.log('ok 1 - fine');\n");
git('add', '-A');
git('commit', '-q', '-m', 'init');
git('checkout', '-q', '-b', 'bead/bw-test');
const RUNS = path.join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'beadweaver', 'runs');
const ENV = { ...process.env, BEADWEAVER_HOME: HOME };
delete ENV.BW_SESSION_RUNS;

function hook(toolName, command, extra = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    encoding: 'utf8',
    env: ENV,
    input: JSON.stringify({ tool_name: toolName, tool_input: { command, run_in_background: false }, cwd: SANDBOX, session_id: 's-1', ...extra }),
  });
  assert.strictEqual(r.status, 0, `hook exit ${r.status}: ${r.stderr}`);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.strictEqual(out.hookEventName, 'PreToolUse');
  assert.strictEqual(out.permissionDecision, 'allow');
  return out.updatedInput;
}

const records = () => (fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(RUNS, f), 'utf8'))) : []);
const clear = () => fs.rmSync(RUNS, { recursive: true, force: true });

// The bash an agent's Bash tool runs. On Windows that is Git's: a bare `bash` outside a Git Bash shell, as in
// Beadweaver's verify, is System32's WSL launcher (bw-ylpcq).
function gitBash() {
  if (process.platform !== 'win32') return 'bash';
  const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const found = path.resolve(execPath, '..', '..', '..', 'bin', 'bash.exe');
  return fs.existsSync(found) ? found : 'bash';
}
const BASH = gitBash();
function bash(command) {
  return spawnSync(BASH, ['-c', command], { cwd: SANDBOX, encoding: 'utf8', env: ENV });
}
const hasPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0;

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.stack || e.message}`);
  }
}

record('AC1: a declared pattern is recorded, marked as run by the agent, with the full log', () => {
  clear();
  const input = hook('Bash', 'node t.js');
  assert.ok(input, 'rewritten');
  assert.notStrictEqual(input.command, 'node t.js');
  assert.strictEqual(input.run_in_background, false, 'the rest of the tool input is kept');
  const r = bash(input.command);
  const [rec] = records();
  assert.ok(rec, 'a record was kept');
  assert.strictEqual(rec.agent, true);
  assert.strictEqual(rec.source, 'agent');
  assert.deepStrictEqual(rec.beads, ['bw-test']);
  assert.strictEqual(rec.recognisedAs, 'declared');
  assert.strictEqual(rec.session, 's-1');
  assert.strictEqual(rec.commit, git('rev-parse', 'HEAD'));
  const log = fs.readFileSync(rec.log, 'utf8');
  for (const l of lines) assert.ok(log.includes(l), `the log holds "${l}"`);
  assert.ok(r.stdout.includes(rec.log), 'the agent is told where the log is');
});

record('AC1: a recognised test runner is recorded (node --test <file>)', () => {
  clear();
  const input = hook('Bash', 'node --test ok.test.js');
  assert.ok(input);
  bash(input.command);
  assert.strictEqual(records().length, 1);
  assert.strictEqual(records()[0].recognisedAs, 'runner');
});

record('AC1: a configured check command (project gateCommands) is recorded, demo or not', () => {
  clear();
  assert.strictEqual(hook('Bash', 'npm run demo:capture'), null, 'a demo command is not a check until declared');
  // The project key hashes the main checkout's path, and the hook resolves it through git (the real path): on macOS
  // os.tmpdir() is /var/..., a symlink to /private/var/..., so key the settings file by the real one (bw-fuyk).
  const main = fs.realpathSync(SANDBOX);
  const { projectKey, projectSettingsFile } = require('../hooks/lib/project-key');
  const file = projectSettingsFile(HOME, projectKey(main));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ gateCommands: ['npm run demo:capture'] }));
  const input = hook('Bash', 'npm run demo:capture');
  assert.ok(input, 'configured as a check, so recorded');
  assert.match(input.command, /node ".*session-run\.js" bash/);
  fs.rmSync(file);
});

record('AC1+AC2: piped through a filter, the log is unfiltered and the record holds the command\'s own exit code', () => {
  clear();
  const input = hook('Bash', 'node t.js 2>&1 | tail -n 3');
  assert.ok(input.command.endsWith('| tail -n 3'), `the agent's own filter stays: ${input.command}`);
  const r = bash(input.command);
  assert.strictEqual(r.status, 0, "the tool's code is the agent's own pipeline's (tail), unchanged");
  const [rec] = records();
  assert.strictEqual(rec.commands[0].exitCode, 3, "the record holds node's 3, not tail's 0");
  assert.strictEqual(rec.state, 'failed');
  assert.strictEqual(fs.readFileSync(rec.log, 'utf8').split('\n').filter((l) => /^(ok|not ok) /.test(l)).length, 41, 'every line, not the last three');
  assert.match(r.stdout, /full log:/, 'tail -n 3 of the summary still ends with the log path');
});

record('AC1+AC2: run in the background, the record still lands with the true exit code', () => {
  clear();
  const input = hook('Bash', 'node t.js &');
  assert.ok(input.command.endsWith(' &'), input.command);
  const r = bash(`${input.command}\nwait`);
  const [rec] = records();
  assert.strictEqual(rec.commands[0].exitCode, 3);
  assert.match(r.stdout, /exit 3/);
});

record('AC2: an unpiped command\'s exit code is unchanged', () => {
  clear();
  assert.strictEqual(bash(hook('Bash', 'node t.js').command).status, 3);
  assert.strictEqual(bash(hook('Bash', 'node --test ok.test.js').command).status, 0);
});

if (!hasPwsh) console.log('SKIP: PowerShell cases (pwsh is not installed)');
if (hasPwsh) {
  record('AC1+AC2: PowerShell foreground, piped through Select-Object', () => {
    clear();
    const input = hook('PowerShell', 'node t.js 2>&1 | Select-Object -Last 3');
    assert.ok(input);
    spawnSync('pwsh', ['-NoProfile', '-Command', input.command], { cwd: SANDBOX, encoding: 'utf8', env: ENV });
    const [rec] = records();
    assert.strictEqual(rec.commands[0].exitCode, 3);
    assert.strictEqual(fs.readFileSync(rec.log, 'utf8').split('\n').filter((l) => /^(ok|not ok) /.test(l)).length, 41);
  });
  record('AC1+AC2: PowerShell unpiped reports the command\'s own exit code', () => {
    clear();
    const r = spawnSync('pwsh', ['-NoProfile', '-Command', `${hook('PowerShell', 'node t.js').command}; exit $LASTEXITCODE`], { cwd: SANDBOX, encoding: 'utf8', env: ENV });
    assert.strictEqual(r.status, 3);
    assert.strictEqual(records()[0].agent, true);
  });
}

record('AC4: git, bd, ls and other commands leave no record and are not rewritten', () => {
  clear();
  for (const c of ['git status', 'git log --oneline -3', 'bd show bw-test', 'ls -la', 'echo hi', 'cat package.json', 'node build.js']) {
    assert.strictEqual(hook('Bash', c), null, c);
  }
  assert.strictEqual(hook('PowerShell', 'Get-ChildItem'), null);
  assert.strictEqual(records().length, 0);
  assert.ok(!fs.existsSync(RUNS), 'not even the runs folder');
});

record('AC4: a demo command not declared as a check leaves no record', () => {
  clear();
  for (const c of ['npm run demo:capture', 'npm run demo:verify-graph', 'npm run compile:demo']) assert.strictEqual(hook('Bash', c), null, c);
  assert.strictEqual(records().length, 0);
});

record('fails open: a stage that is not a check or a read-only companion leaves the command alone', () => {
  for (const c of ['npm test && rm -rf build', 'node t.js; git push', 'node t.js $(whoami)', 'node t.js > out.txt', 'bash -c "node t.js"']) {
    assert.strictEqual(hook('Bash', c), null, c);
  }
});

record('only a bead session is recorded, and BW_SESSION_RUNS=off turns it off', () => {
  assert.ok(hook('Bash', 'node t.js'));
  const off = spawnSync(process.execPath, [HOOK], {
    encoding: 'utf8',
    env: { ...ENV, BW_SESSION_RUNS: 'off' },
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'node t.js' }, cwd: SANDBOX }),
  });
  assert.strictEqual(off.stdout, '');
  git('checkout', '-q', 'main');
  assert.strictEqual(hook('Bash', 'node t.js'), null, 'on main, no bead to attribute the run to');
  git('checkout', '-q', 'bead/bw-test');
});

record('nothing is added to the working tree (records live under the git dir)', () => {
  clear();
  bash(hook('Bash', 'node t.js').command);
  assert.strictEqual(git('status', '--porcelain'), '');
  assert.ok(RUNS.includes('.git'), RUNS);
});

fs.rmSync(SANDBOX, { recursive: true, force: true });
fs.rmSync(HOME, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
