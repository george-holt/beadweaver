#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bd-store-guard.js (bw-qtch): agents may not
 * change the bead store's topology without a human yes. Drives the real
 * script over stdin; confirmation state goes to a throwaway file via
 * BD_STORE_GUARD_STATE so the live state is never touched.
 *
 *   node kit/test/test-store-guard.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const stateDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'store-guard-'));
const stateFile = path.join(stateDir, 'state.json');
const BASE_ENV = { ...process.env, BD_STORE_GUARD_STATE: stateFile };
delete BASE_ENV.CLAUDE_CODE_SESSION_ID;

function run(toolName, toolInput, session = 'session-A', cwd) {
  try {
    return execFileSync('node', [path.join(HOOKS_DIR, 'bd-store-guard.js')], {
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: toolName, tool_input: toolInput, session_id: session, cwd }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: BASE_ENV,
    });
  } catch (e) {
    return e.stdout || '';
  }
}
const bash = (command, session, cwd) => run('Bash', { command }, session, cwd);
const pwsh = (command, session, cwd) => run('PowerShell', { command }, session, cwd);

function denial(out) {
  assert.notStrictEqual(out, '', 'expected a denial, got none');
  const p = JSON.parse(out);
  assert.strictEqual(p.hookSpecificOutput.permissionDecision, 'deny');
  const reason = p.hookSpecificOutput.permissionDecisionReason;
  assert.ok(reason.includes('bd-store-guard-confirm.js'), `reason must name the confirm command: ${reason}`);
  return reason;
}
function allowed(out, why) {
  assert.strictEqual(out, '', `expected allow (${why}), got: ${out}`);
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

const home = os.homedir().replace(/\\/g, '/');

// --- criterion 1: each listed action is denied -----------------------------
const DENIED_COMMANDS = [
  ['bd config set dolt.shared-server true', 'bd config set dolt.*'],
  ['bd config set dolt.port 3308', 'bd config set dolt.* (other key)'],
  ['bd dolt set host x', 'bd dolt set'],
  ['bd dolt stop', 'bd dolt stop'],
  ['bd dolt killall', 'bd dolt killall'],
  ['bd migrate', 'bd migrate'],
  ['bd migrate --force', 'bd migrate --force'],
  ['bd migrate hooks', 'bd migrate subcommand'],
  ['bd doctor --fix', 'bd doctor --fix'],
  ['bd doctor --fix --yes', 'bd doctor --fix --yes'],
  ['bd bootstrap', 'bd bootstrap'],
  ['bd init', 'bd init'],
  ['bd.exe dolt stop', 'bd.exe form'],
  ['bd --json dolt stop', 'global flag before subcommand'],
  ['dolt sql -q "UPDATE issues SET status=\'closed\'"', 'dolt sql UPDATE'],
  ['dolt sql -q "DROP TABLE issues"', 'dolt sql DROP'],
  ['dolt sql -q "INSERT INTO issues VALUES (1)"', 'dolt sql INSERT'],
  ['dolt sql', 'dolt sql with no query (cannot tell, fail safe)'],
  ['winget install DoltHub.Dolt', 'winget install dolt'],
  ['winget upgrade --id DoltHub.Dolt', 'winget upgrade dolt'],
  ['npm install -g @beads/bd', 'npm install -g @beads/bd'],
  ['npm i -g @beads/bd@latest', 'npm i -g @beads/bd@latest'],
  ['npm update -g @beads/bd', 'npm update -g @beads/bd'],
  ['FOO=1 bd dolt stop', 'env prefix'],
  ['bash -c "bd dolt stop"', 'wrapped in bash -c'],
  ['wsl bd dolt stop', 'wsl prefix'],
  ['git status && bd dolt stop', 'later segment'],
  ['command bd dolt stop', 'command prefix'],
  ['env FOO=1 bd dolt stop', 'env prefix with program'],
  ['sudo bd dolt stop', 'sudo prefix'],
  ['nohup bd dolt stop', 'nohup prefix'],
  ['time bd dolt stop', 'time prefix'],
  ['exec bd dolt stop', 'exec prefix'],
  ['npx bd dolt stop', 'npx prefix'],
  ['npx -y @beads/bd@latest init', 'npx -y @beads/bd init'],
  ['(bd dolt stop)', 'subshell'],
  ['{ bd dolt stop; }', 'brace group'],
  ['echo $(bd dolt stop)', 'command substitution'],
  ['echo `bd dolt stop`', 'backtick substitution'],
  ['if true; then bd dolt stop; fi', 'if/then'],
  ['eval "bd dolt stop"', 'eval'],
  ['sleep 1 & bd dolt stop', 'single & separator'],
  ['bash -lc "bd dolt stop"', 'bash -lc'],
  ["bash -c 'cd x && bd dolt stop'", 'bash -c with inner cd'],
  ['BD DOLT STOP', 'uppercase'],
  ['bd DOLT stop', 'mixed case'],
  ['bd --db x dolt stop', 'global flag with a value'],
  ['bd doctor -f', 'bd doctor -f'],
  ['bd dolt start', 'bd dolt start'],
  ['bd dolt commit', 'bd dolt commit'],
  ['bd dolt remote add x y', 'bd dolt remote'],
  ['bd dolt clean', 'bd dolt clean'],
  ['bd import', 'bd import'],
  ['bd restore', 'bd restore'],
  ['bd admin reset', 'bd admin'],
  ['bd purge', 'bd purge'],
  ['bd rename-prefix x', 'bd rename-prefix'],
  ['dolt --data-dir x sql -q "DELETE FROM issues"', 'dolt global flag before sql'],
  ['dolt -C x sql -q "drop table x"', 'dolt -C before sql'],
  ['dolt gc', 'dolt gc'],
  ['dolt push', 'dolt push'],
  ['dolt reset --hard', 'dolt reset'],
  ['dolt checkout x', 'dolt checkout'],
  ['dolt commit -m x', 'dolt commit'],
  ['sed -i s/a/b/ .beads/config.yaml', 'shell sed -i of store config'],
  ['echo x > .beads/metadata.json', 'shell redirect to store config'],
  ['cp x ~/.beads/config.yaml', 'shell cp onto store config'],
  ['rm -rf .beads/dolt', 'rm of the dolt data dir'],
  ['bd close bw-1 --reason done > .beads/config.yaml', 'unquoted redirect to store config, after an unrelated bd command'],
  // bw-skdg: a 2>&1 dup or a quoted span must not hide a real write.
  ['cat x 2>&1 > .beads/metadata.json', 'redirect to store config after a 2>&1'],
  ['bd list 2>&1 | tee .beads/metadata.json', 'tee onto store config after a 2>&1'],
  ['sed -n -i s/a/b/ .beads/config.yaml', 'sed -n -i of store config'],
  ['echo "a && b" > .beads/metadata.json', 'redirect after a quoted operator'],
  ["cat <<'EOF' > .beads/metadata.json\n{}\nEOF", 'heredoc redirected onto store config'],
  ['echo "<<EOF"\necho x > .beads/config.yaml\nEOF', 'a quoted <<EOF is not a heredoc and hides nothing'],
  ["cat <<'EOF'\nx\nEOF\necho x > .beads/config.yaml", 'a write after a real heredoc body'],
];
for (const [cmd, label] of DENIED_COMMANDS) {
  record(`denied (Bash): ${label}`, () => denial(bash(cmd)));
}

record('denied (PowerShell): bd dolt stop', () => denial(pwsh('bd dolt stop')));
record('denied (PowerShell): call operator & bd migrate', () => denial(pwsh('& bd migrate --force')));
record('denied (PowerShell): bd.exe doctor --fix', () => denial(pwsh('bd.exe doctor --fix')));
record('denied (PowerShell): winget upgrade dolt', () => denial(pwsh('winget upgrade --id DoltHub.Dolt')));
record('denied (PowerShell): Set-Location x; bd dolt killall', () =>
  denial(pwsh('Set-Location C:\\some\\repo; bd dolt killall')));
// The target is this repo's own root, not a hardcoded user path: a path that does not exist on the machine running
// the test resolves to an unprotected ancestor (the home dir) and is correctly not denied (bw-cnsw).
const CD_FORM_REPO = path.resolve(__dirname, '..', '..');
record('denied (Bash): leading cd <path> && form', () =>
  denial(bash(`cd ${CD_FORM_REPO.replace(/\\/g, '/')} && bd migrate --force`)));
record('denied (PowerShell): leading cd <path> && form', () =>
  denial(pwsh(`cd ${CD_FORM_REPO} && bd dolt stop`)));

record('denied (Edit): ~/.beads/config.yaml', () =>
  denial(run('Edit', { file_path: `${home}/.beads/config.yaml` })));
record('denied (Write): <repo>/.beads/config.yaml', () =>
  denial(run('Write', { file_path: 'C:/some/repo/.beads/config.yaml' })));
record('denied (Edit): <repo>/.beads/metadata.json, backslash form', () =>
  denial(run('Edit', { file_path: 'C:\\some\\repo\\.beads\\metadata.json' })));

// --- criterion 3: read-only stays allowed ----------------------------------
const ALLOWED_COMMANDS = [
  'bd list', 'bd show bw-qtch', 'bd ready --exclude-type=epic,decision', 'bd doctor', 'bd doctor --check=conventions',
  'bd dolt status', 'bd dolt show', 'bd config get dolt.shared-server', 'bd config set validation.on-create warn',
  'bd update bw-1 --notes x', 'bd close bw-1', 'bd dolt push', 'bd dolt pull',
  'dolt sql -q "SELECT * FROM issues"', 'dolt sql -q "SHOW TABLES"',
  'cat .beads/config.yaml', 'grep dolt .beads/config.yaml', 'bd dolt status --json', 'dolt sql -q "SELECT 1"', 'dolt status', 'dolt log',
  'npm install', 'npm install -g typescript', 'winget install Git.Git',
  'git commit -m "document bd migrate and bd dolt stop"', 'echo bd migrate', 'node hooks/bd-claim.js bw-1',
  'bd close bw-1 --reason "fixed by rewording ~/.beads/config.yaml -> plain text, no path"',
  // bw-skdg: reads with a 2>&1 dup, sed -n, and store paths inside quoted/heredoc text.
  'cat .beads/metadata.json 2>&1 | head', 'sed -n 1,3p .beads/metadata.json', 'ls .beads/dolt 2>&1',
  'bd update bw-1 --notes "ran: cat .beads/metadata.json 2>&1 | head; echo x > .beads/config.yaml"',
  "bd create --id bw-abcd --title x --description \"$(cat <<'EOF'\nIt ran cat .beads/metadata.json 2>&1 | head\nand it's > .beads/config.yaml, it said\nEOF\n)\"",
];
for (const cmd of ALLOWED_COMMANDS) {
  record(`allowed: ${cmd}`, () => allowed(bash(cmd), 'read-only/unrelated'));
}
// bw-tbvr: a gated verb's help page mints and changes nothing; a quoted `--help` is still an argument.
for (const cmd of ['bd init --help', 'bd init -h', 'bd migrate --help', 'bd import --help', 'bd bootstrap -h',
  'bd dolt stop --help', 'bd doctor --fix --help', 'bd config set dolt.port --help']) {
  record(`allowed (help only): ${cmd}`, () => allowed(bash(cmd), 'help'));
}
record('allowed (help only, PowerShell): bd migrate --help', () => allowed(pwsh('bd migrate --help'), 'help'));
record('denied: a help segment does not exempt the next segment', () => denial(bash('bd init --help && bd init')));
record('denied: a quoted --help is an argument, not the help flag', () => denial(bash('bd import "--help"')));
record('allowed: PowerShell bd list', () => allowed(pwsh('bd list --json'), 'read-only'));
record('allowed: Edit of an unrelated file', () => allowed(run('Edit', { file_path: 'C:/some/repo/src/a.ts' }), 'unrelated'));
record('allowed: Edit of .beads/issues.jsonl', () =>
  allowed(run('Edit', { file_path: 'C:/some/repo/.beads/issues.jsonl' }), 'not store config'));
record('allowed: Read tool is never evaluated', () =>
  allowed(run('Read', { file_path: `${home}/.beads/config.yaml` }), 'Read'));

// --- criterion 2: confirm allows this session only --------------------------
function confirm(label, session) {
  return execFileSync('node', [path.join(HOOKS_DIR, 'bd-store-guard-confirm.js'), label], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...BASE_ENV, CLAUDE_CODE_SESSION_ID: session },
  });
}
function labelFrom(reason) {
  const m = /bd-store-guard-confirm\.js "([^"]+)"/.exec(reason);
  assert.ok(m, `no quoted label in: ${reason}`);
  return m[1];
}

record('confirm: same action allowed afterwards for that session only', () => {
  const label = labelFrom(denial(bash('bd dolt stop', 'session-C')));
  confirm(label, 'session-C');
  allowed(bash('bd dolt stop', 'session-C'), 'confirmed session');
  denial(bash('bd dolt stop', 'session-D'));
});
record('confirm: is scoped to the action category, not everything', () => {
  denial(bash('bd migrate --force', 'session-C'));
  denial(bash('bd doctor --fix', 'session-C'));
});
record('confirm: bd dolt stop and bd dolt killall are separate labels', () => {
  const stopLabel = labelFrom(denial(bash('bd dolt stop', 'session-E')));
  const killLabel = labelFrom(denial(bash('bd dolt killall', 'session-E')));
  assert.notStrictEqual(stopLabel, killLabel);
});
record('confirm: Edit of a store file, per path, this session only', () => {
  const f = `${home}/.beads/config.yaml`;
  const label = labelFrom(denial(run('Edit', { file_path: f }, 'session-F')));
  confirm(label, 'session-F');
  allowed(run('Edit', { file_path: f }, 'session-F'), 'confirmed');
  denial(run('Edit', { file_path: f }, 'session-G'));
  denial(run('Edit', { file_path: 'C:/some/repo/.beads/config.yaml' }, 'session-F'));
});
record('confirm: bd dolt push is allowed until this session confirms a migrate, then denied', () => {
  allowed(bash('bd dolt push', 'session-H'), 'no migration yet');
  confirm(labelFrom(denial(bash('bd migrate', 'session-H'))), 'session-H');
  allowed(bash('bd migrate', 'session-H'), 'migrate confirmed');
  const pushLabel = labelFrom(denial(bash('bd dolt push', 'session-H')));
  confirm(pushLabel, 'session-H');
  allowed(bash('bd dolt push', 'session-H'), 'push confirmed');
  allowed(bash('bd dolt push', 'session-I'), 'other session never migrated');
});
record('confirm: refuses a missing label', () => {
  assert.throws(() => confirm('', 'session-J'));
});

// --- bw-wxbb: a target proven to be outside every protected root is exempt ---
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const scratchDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'store-guard-scratch-'));

record('allowed: bd init with a leading cd into a scratch dir outside every protected root', () =>
  allowed(bash(`cd ${scratchDir} && bd init`, 'session-K'), 'scratch cd target'));
record('allowed: bd dolt remote add with a leading cd into a scratch dir', () =>
  allowed(bash(`cd ${scratchDir} && bd dolt remote add origin file:///x`, 'session-K'), 'scratch cd target'));
record('allowed: bd dolt stop with -C pointing at a scratch dir', () =>
  allowed(bash(`bd -C ${scratchDir} dolt stop`, 'session-K'), 'scratch -C target'));
record('allowed: dolt push with a leading cd into a scratch dir', () =>
  allowed(bash(`cd ${scratchDir} && dolt push origin main`, 'session-K'), 'scratch cd target'));
record("allowed: shell rm of a scratch rig's own .beads dir", () =>
  allowed(bash(`rm -rf ${scratchDir}/.beads`, 'session-K'), 'scratch target, resolved file token'));
record('allowed: Edit of a scratch rig\'s own .beads/config.yaml', () =>
  allowed(run('Edit', { file_path: `${scratchDir}/.beads/config.yaml` }, 'session-K'), 'scratch target'));

record('denied: bd init with a leading cd into this repo', () =>
  denial(bash(`cd ${REPO_ROOT} && bd init`, 'session-L')));
record('denied: bd init with a leading cd into ~/.claude', () =>
  denial(bash(`cd ${home}/.claude && bd init`, 'session-L')));
record('denied: bd init, no cd at all (bare cwd defaults to process.cwd(), inside this repo)', () =>
  denial(bash('bd init', 'session-L')));
record('denied: bd dolt remote with -C pointing back inside this repo', () =>
  denial(bash(`bd -C ${REPO_ROOT} dolt remote add origin file:///x`, 'session-L')));
record('denied: bd init with an unresolvable cd target (env var), fail-safe', () =>
  denial(bash('cd "$SOME_VAR" && bd init', 'session-L')));
record('denied: bd init with a leading cd into a nonexistent, unverifiable path, fail-safe', () =>
  denial(bash('cd C:\\nonexistent\\made\\up\\path && bd init', 'session-L')));
record('denied: shell rm of .beads resolved inside this repo via a leading cd', () =>
  denial(bash(`cd ${REPO_ROOT} && rm -rf .beads/dolt`, 'session-L')));
record('denied: bd dolt stop after a cd into a scratch dir, then crossing a wsl boundary', () =>
  denial(bash(`cd ${scratchDir} && wsl -- bd dolt stop`, 'session-L')));

fs.rmSync(scratchDir, { recursive: true, force: true });

fs.rmSync(stateDir, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
if (failed.length > 0) process.exit(1);
