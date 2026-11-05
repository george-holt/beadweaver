#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for forbidden-actions-guard.js (bw-vuuw): the actions a repo's CLAUDE.md
 * forbids "regardless of profile, no exception, ever" -- force-push, rewriting history already pushed
 * to the shared branch, changing the repo's visibility away from private, publishing -- are denied
 * where the repo's kit config opts in (`forbiddenActions`). Every other git/gh command is allowed,
 * and so is anything the guard cannot judge. Drives the real script over stdin, once as the Bash
 * tool and once as the PowerShell tool, against throwaway git repos with a bare origin.
 *
 *   node kit/test/test-forbidden-actions-guard.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const GUARD = path.resolve(__dirname, '..', 'hooks', 'forbidden-actions-guard.js');
const ALL_RULES = ['force-push', 'rewrite-pushed', 'visibility', 'publish', 'rebase-on-bead'];
const ruleTag = (rule) => new RegExp(`\\[rule:forbidden-actions-guard/${rule} kit:(?:src|[0-9a-f]{7})\\]$`);

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_NOSYSTEM: '1',
};
function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function commit(cwd, name) {
  fs.writeFileSync(path.join(cwd, name), name);
  git(cwd, 'add', name);
  git(cwd, 'commit', '-q', '-m', name);
}
function writeConfig(root, rules) {
  fs.mkdirSync(path.join(root, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'kit', 'config.json'), JSON.stringify({ forbiddenActions: rules }));
}

// <root>/origin.git (bare), and clones in three states: main == origin/main ("pushed"), main one local
// commit ahead of origin/main ("ahead"), and a bead branch off main ("bead").
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-forbidden-'));
writeConfig(ROOT, ALL_RULES);
const ORIGIN = path.join(ROOT, 'origin.git');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', ORIGIN], { env: GIT_ENV });
const SEED = path.join(ROOT, 'seed');
execFileSync('git', ['clone', '-q', ORIGIN, SEED], { env: GIT_ENV, stdio: 'ignore' });
git(SEED, 'checkout', '-q', '-b', 'main');
commit(SEED, 'one');
commit(SEED, 'two');
git(SEED, 'push', '-q', 'origin', 'main');
function clone(name) {
  const dir = path.join(ROOT, name);
  execFileSync('git', ['clone', '-q', ORIGIN, dir], { env: GIT_ENV, stdio: 'ignore' });
  return dir;
}
const PUSHED = clone('pushed');
const AHEAD = clone('ahead');
commit(AHEAD, 'three');
const BEAD = clone('bead');
git(BEAD, 'checkout', '-q', '-b', 'bead/bw-test');
commit(BEAD, 'bead-work');
// A feature branch that is not a bead branch, and a bead branch whose repo sets pull.rebase=true.
const FEATURE = clone('feature');
git(FEATURE, 'checkout', '-q', '-b', 'feature/x');
const BEAD_REBASE = clone('bead-rebase');
git(BEAD_REBASE, 'checkout', '-q', '-b', 'bead/bw-rebase');
git(BEAD_REBASE, 'config', 'pull.rebase', 'true');

// A repo with no kit config, and one that opts into force-push only.
const BARE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-forbidden-noconfig-'));
const NO_CONFIG = path.join(BARE_ROOT, 'repo');
execFileSync('git', ['init', '-q', '-b', 'main', NO_CONFIG], { env: GIT_ENV });
const PARTIAL_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-forbidden-partial-'));
writeConfig(PARTIAL_ROOT, ['force-push']);

function run(toolName, command, cwd) {
  try {
    return execFileSync('node', [GUARD], {
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: toolName, tool_input: { command }, cwd, session_id: 'session-A' }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error(`guard exited ${e.status}: ${(e.stderr || e.message || '').trim()}`);
  }
}

function denial(out) {
  assert.notStrictEqual(out, '', 'expected a denial, got none');
  const p = JSON.parse(out);
  assert.strictEqual(p.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(p.hookSpecificOutput.permissionDecision, 'deny');
  return p.hookSpecificOutput.permissionDecisionReason;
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

const TOOLS = ['Bash', 'PowerShell'];

function denies(rule, commands, cwd) {
  for (const tool of TOOLS) {
    for (const command of commands) {
      record(`[${rule}] ${tool}: denies ${command}${cwd === PUSHED ? '' : ` (in ${path.basename(cwd)})`}`, () => {
        const reason = denial(run(tool, command, cwd));
        assert.match(reason, /CLAUDE\.md/, `reason must point at the CLAUDE.md rule: ${reason}`);
        assert.match(reason, /Forbidden regardless of profile/, `reason must name the CLAUDE.md rule: ${reason}`);
        assert.match(reason, ruleTag(rule), `reason must end with the ${rule} rule id: ${reason}`);
      });
    }
  }
}
function allows(label, commands, cwd) {
  for (const tool of TOOLS) {
    for (const command of commands) {
      record(`[${label}] ${tool}: allows ${command || '(empty command)'}${cwd === PUSHED ? '' : ` (in ${path.basename(cwd)})`}`, () => {
        allowed(run(tool, command, cwd), command);
      });
    }
  }
}

// --- force-push --------------------------------------------------------------
denies('force-push', [
  'git push --force',
  'git push -f origin bead/bw-test',
  'git push origin bead/bw-test --force',
  'git push --force-with-lease',
  'git push --force-with-lease=main:abc123 origin main',
  'git push --force-if-includes --force-with-lease origin bead/bw-test',
  'git push origin +bead/bw-test',
  'git push origin +HEAD:refs/heads/bead/bw-test',
  'git push -uf origin bead/bw-test',
  'git push --mirror',
  'git -C ../other push --force',
  'git -c push.default=current push -f',
  'npm test && git push --force',
  'cd ../x; git push -f',
  'bash -c "git push --force"',
  'powershell -Command "git push -f origin main"',
  'cmd /c git push --force',
  '& git.exe push --force',
  '& "C:/Program Files/Git/cmd/git.exe" push --force',
], PUSHED);

allows('force-push', [
  'git push origin bead/bw-test',
  'git push -u origin bead/bw-test',
  'git push origin HEAD:refs/heads/bead/bw-test',
  'git push --dry-run origin bead/bw-test',
  'git status',
  'git commit -m "never git push --force"',
  'git commit -m "a; git push --force is bad"',
  'git log --format=%H',
  'git fetch --force origin',
  'npm test',
  '',
], PUSHED);

// --- rewrite-pushed (history already on origin/main) ---------------------------
denies('rewrite-pushed', [
  'git commit --amend',
  'git commit --amend --no-edit',
  'git commit -q --amend -m "reworded"',
  'git reset --hard HEAD~1',
  'git reset HEAD~1',
  'git reset --soft HEAD^',
  'git rebase -i HEAD~1',
  'git rebase --root',
  'git rebase --onto HEAD~2 HEAD~1',
  'git filter-branch --tree-filter "rm -f x" HEAD',
  'git filter-repo --path secret --invert-paths',
  'git branch -f main HEAD~1',
  'git update-ref refs/heads/main HEAD~1',
  'npm test && git reset --hard HEAD~1',
], PUSHED);

// From another branch, a rewrite aimed at main by name.
denies('rewrite-pushed', [
  'git branch -f main main~1',
  'git update-ref refs/heads/main main~1',
  'git filter-branch --msg-filter cat -- main',
  'git filter-branch --msg-filter cat -- --all',
], BEAD);

allows('rewrite-pushed', [
  'git reset --hard origin/main',
  'git reset --hard',
  'git reset -- one',
  'git reset HEAD one',
  'git rebase origin/main',
  'git rebase --continue',
  'git rebase --abort',
  'git commit -m "new commit"',
  'git revert HEAD',
  'git branch -f main origin/main',
  'git branch feature',
  'git log -n 1',
], PUSHED);

// main has one local commit beyond origin/main: rewriting only that commit is fine.
allows('rewrite-pushed', [
  'git commit --amend --no-edit',
  'git reset --hard HEAD~1',
  'git reset --hard origin/main',
  'git rebase -i HEAD~1',
], AHEAD);

denies('rewrite-pushed', ['git reset --hard HEAD~2', 'git rebase -i HEAD~2'], AHEAD);

// A bead branch is not the shared branch: this rule leaves it alone (rebase-on-bead judges rebases of it).
allows('rewrite-pushed', [
  'git commit --amend --no-edit',
  'git reset --hard HEAD~1',
  'git filter-branch --msg-filter cat -- bead/bw-test',
], BEAD);

// --- visibility ---------------------------------------------------------------
denies('visibility', [
  'gh repo edit --visibility public',
  'gh repo edit george-holt/beadweaver --visibility=internal --accept-visibility-change-consequences',
  'gh repo edit --visibility PUBLIC',
  'gh api -X PATCH repos/george-holt/beadweaver -f private=false',
  'gh api repos/george-holt/beadweaver -X PATCH -F visibility=public',
  'gh api --method PATCH repos/o/r --field visibility=internal',
  'pwsh -c "gh repo edit --visibility public"',
], PUSHED);

allows('visibility', [
  'gh repo edit --visibility private',
  'gh repo edit --description "x"',
  'gh repo view --json visibility',
  'gh api repos/o/r',
  'gh api -X PATCH repos/o/r -f private=true',
  'gh pr create --title "make it public"',
], PUSHED);

// --- publish --------------------------------------------------------------------
denies('publish', [
  'vsce publish',
  'vsce publish -p tok',
  'npx vsce publish',
  'npx @vscode/vsce publish --packagePath x.vsix',
  'npx --yes @vscode/vsce publish',
  'node_modules/.bin/vsce publish minor',
  'ovsx publish beadweaver.vsix',
  'npx ovsx publish -p tok',
  'gh release create v0.1.0 beadweaver.vsix',
  'npm publish',
  'pnpm publish',
  'yarn publish',
  'npm run package && vsce publish',
], PUSHED);

allows('publish', [
  'vsce package',
  'npx @vscode/vsce package',
  'npm run package',
  'gh release list',
  'gh release view v0.1.0',
  'npm test',
  'git commit -m "vsce publish later"',
], PUSHED);

// --- rebase-on-bead (bw-mjzh.6, design 4.8): a bead branch is append-only, so it takes the ref by merge ---------
// Not on CLAUDE.md's "Forbidden regardless of profile" list, so its message points at kit/POLICY.md instead.
function deniesRebase(commands, cwd) {
  for (const tool of TOOLS) {
    for (const command of commands) {
      record(`[rebase-on-bead] ${tool}: denies ${command} (in ${path.basename(cwd)})`, () => {
        const reason = denial(run(tool, command, cwd));
        assert.match(reason, /bead\/bw-/, `reason must name the bead branch: ${reason}`);
        assert.match(reason, /git merge refs\/beadweaver\/main/, `reason must name the merge: ${reason}`);
        assert.match(reason, /append-only/, `reason must say why (the branch is append-only): ${reason}`);
        assert.match(reason, ruleTag('rebase-on-bead'), `reason must end with the rebase-on-bead rule id: ${reason}`);
      });
    }
  }
}

deniesRebase([
  'git rebase',
  'git rebase main',
  'git rebase origin/main',
  'git rebase refs/beadweaver/main',
  'git rebase -i HEAD~2',
  'git rebase --root',
  'git rebase --onto main HEAD~1',
  'git -C . rebase main',
  'git fetch origin && git rebase origin/main',
  'pwsh -c "git rebase main"',
  'git pull --rebase',
  'git pull --rebase origin main',
  'git pull -r origin main',
  'git pull --rebase=merges origin main',
], BEAD);

allows('rebase-on-bead', [
  'git merge refs/beadweaver/main',
  'git merge main',
  'git merge origin/main',
  'git merge --no-ff -m "take the ref" refs/beadweaver/main',
  'git merge --abort',
  'git merge --continue',
  'git rebase --abort',
  'git rebase --continue',
  'git rebase --skip',
  'git pull',
  'git pull origin main',
  'git pull --no-rebase origin main',
  'git pull --ff-only origin main',
  'git merge-base main HEAD',
  'git commit -m "do not git rebase main"',
], BEAD);

// Not a bead branch: main itself, and an ordinary feature branch.
allows('rebase-on-bead', ['git rebase origin/main', 'git pull --rebase'], FEATURE);
allows('rebase-on-bead', ['git rebase origin/main', 'git pull --rebase'], PUSHED);
// pull.rebase=true makes a bare git pull a rebase; --no-rebase still overrides it.
deniesRebase(['git pull', 'git pull origin main'], BEAD_REBASE);
allows('rebase-on-bead', ['git pull --no-rebase origin main', 'git merge refs/beadweaver/main'], BEAD_REBASE);
// Opt-in: a repo whose config names other rules leaves rebasing alone.
const PARTIAL_BEAD = path.join(PARTIAL_ROOT, 'bead');
execFileSync('git', ['clone', '-q', ORIGIN, PARTIAL_BEAD], { env: GIT_ENV, stdio: 'ignore' });
git(PARTIAL_BEAD, 'checkout', '-q', '-b', 'bead/bw-partial');
allows('rebase-on-bead-not-opted-in', ['git rebase main', 'git pull --rebase origin main'], PARTIAL_BEAD);
// A config installed before the rename still names bw-kmsq's rule: it opts into the replacement.
const LEGACY_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-forbidden-legacy-'));
writeConfig(LEGACY_ROOT, ['merge-into-bead']);
const LEGACY_BEAD = path.join(LEGACY_ROOT, 'bead');
execFileSync('git', ['clone', '-q', ORIGIN, LEGACY_BEAD], { env: GIT_ENV, stdio: 'ignore' });
git(LEGACY_BEAD, 'checkout', '-q', '-b', 'bead/bw-legacy');
deniesRebase(['git rebase main'], LEGACY_BEAD);
allows('rebase-on-bead-legacy-name', ['git merge main', 'git pull origin main'], LEGACY_BEAD);

// --- opt-in per repo, ambiguity allows -----------------------------------------
allows('no-config', ['git push --force', 'vsce publish', 'gh repo edit --visibility public', 'git reset --hard HEAD~1'], NO_CONFIG);
allows('partial-config', ['vsce publish', 'gh repo edit --visibility public'], PARTIAL_ROOT);
denies('force-push', ['git push --force'], PARTIAL_ROOT);
allows('not-a-repo', ['git reset --hard HEAD~1', 'git commit --amend'], ROOT);

record('[ambiguity] a non-shell tool is never judged', () => {
  allowed(run('Edit', 'git push --force', PUSHED), 'Edit tool');
});
record('[ambiguity] unreadable stdin allows', () => {
  const out = execFileSync('node', [GUARD], { encoding: 'utf8', input: 'not json', stdio: ['pipe', 'pipe', 'pipe'] });
  allowed(out, 'bad stdin');
});

// --- message names the action and the repo state -------------------------------
record('[message] force-push names the command', () => {
  const reason = denial(run('Bash', 'git push -f origin bead/bw-test', PUSHED));
  assert.match(reason, /force-push/i, reason);
  assert.match(reason, /git push -f origin bead\/bw-test/, reason);
});
record('[message] rewrite-pushed names the branch and points to git revert', () => {
  const reason = denial(run('Bash', 'git commit --amend', PUSHED));
  assert.match(reason, /origin\/main/, reason);
  assert.match(reason, /git revert/, reason);
});
record('[message] the human can still run it with ! in the prompt', () => {
  const reason = denial(run('Bash', 'vsce publish', PUSHED));
  assert.match(reason, /! vsce publish/, reason);
});

record('[policy] every rule id is listed in kit/POLICY.md\'s rule table', () => {
  const policy = fs.readFileSync(path.resolve(__dirname, '..', 'POLICY.md'), 'utf8');
  for (const rule of ALL_RULES) {
    assert.match(policy, new RegExp(`^\\| forbidden-actions-guard \\| ${rule} \\|`, 'm'), `kit/POLICY.md needs a "| forbidden-actions-guard | ${rule} |" row`);
  }
});
record('[policy] the hook is registered in kit/settings.fragment.json', () => {
  const fragment = fs.readFileSync(path.resolve(__dirname, '..', 'settings.fragment.json'), 'utf8');
  assert.match(fragment, /run\.js\\" forbidden-actions-guard"/, 'settings.fragment.json must register forbidden-actions-guard');
});

fs.rmSync(ROOT, { recursive: true, force: true });
fs.rmSync(BARE_ROOT, { recursive: true, force: true });
fs.rmSync(PARTIAL_ROOT, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
process.exit(failed.length ? 1 : 0);
