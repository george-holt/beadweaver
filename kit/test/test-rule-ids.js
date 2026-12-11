#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for bw-vzgs.1: every kit guard's deny/block sites tag their message
 * with `[rule:<guard>/<rule> kit:<sha7-or-src>]` (kit/hooks/lib/rule-id.js). Drives one real input
 * per deny site (spawning the actual guard script over stdin, the way Claude Code does) and asserts
 * the tag's guard/rule match what kit/POLICY.md's table documents. merge-gate.js's own rule tags are
 * covered by scripts/dispatch/merge-gate.test.js instead (AC3 of bw-vzgs.1), not here.
 *
 *   node kit/test/test-rule-ids.js
 *
 * Exits non-zero if any scenario fails, if a (guard, rule) pair this file exercises is missing from
 * POLICY.md's table, or if the full expected catalog (CATALOG below) is not entirely exercised --
 * the latter is this file's answer to AC2 ("a deny site with no rule id fails this test"): every
 * known deny site must show up here tagged correctly, so a new one added without a rule (or with
 * the wrong one) breaks either the catalog-completeness check or the live scenario itself.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const POLICY_FILE = path.join(__dirname, '..', 'POLICY.md');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');
const { beadWorktreePath } = require(path.join(HOOKS_DIR, 'lib', 'git-workspace'));
const { ruleId, withRule } = require(path.join(HOOKS_DIR, 'lib', 'rule-id'));

// ---------------------------------------------------------------------------
// The full catalog this file is responsible for (every kit guard's deny/block
// sites; merge-gate's own 5 are covered by merge-gate.test.js). Keep this in
// sync with kit/POLICY.md's table by hand -- the policy-table check below
// verifies they agree, in both directions, for these guards.
// ---------------------------------------------------------------------------
const CATALOG = [
  ['claim-guard', 'confirm-invocation'],
  ['claim-guard', 'kit-edit'],
  ['claim-guard', 'raw-claim-flag'],
  ['claim-guard', 'raw-unset-session-tag'],
  ['claim-guard', 'foreign-worktree'],
  ['claim-guard', 'confinement-multi'],
  ['claim-guard', 'workspace-create-failed'],
  ['claim-guard', 'workspace-record-failed'],
  ['claim-guard', 'confinement-new-workspace'],
  ['claim-guard', 'confinement'],
  ['claim-guard', 'nav-not-leading'],
  ['claim-guard', 'agent-id-spoof'],
  ['claim-guard', 'agent-id-unsafe'],
  ['close-guard', 'unmerged-branch'],
  ['close-guard', 'dirty-worktree'],
  ['close-guard', 'already-closed'],
  ['close-guard', 'epic-close-needs-human'],
  ['create-guard', 'missing-id'],
  ['create-guard', 'invalid-id-format'],
  ['create-guard', 'outcome-type'],
  ['create-guard', 'decision-type'],
  ['create-guard', 'missing-acceptance'],
  ['create-guard', 'uncontrolled-creator'],
  ['decisions-guard', 'malformed-config'],
  ['decisions-guard', 'archived-log'],
  ['decisions-guard', 'entry-invalid'],
  ['repo-guard', 'out-of-repo'],
  ['store-guard', 'config-dolt'],
  ['store-guard', 'dolt-server'],
  ['store-guard', 'migrate'],
  ['store-guard', 'doctor-fix'],
  ['store-guard', 'store-rewrite'],
  ['store-guard', 'dolt-push'],
  ['store-guard', 'dolt-direct'],
  ['store-guard', 'sql-unknown'],
  ['store-guard', 'sql-write'],
  ['store-guard', 'install'],
  ['store-guard', 'shell-write'],
  ['store-guard', 'edit-config'],
  ['no-progress', 'give-up'],
  ['stop-guard', 'workspace-broken'],
  ['stop-guard', 'ownership-query-failed'],
  ['stop-guard', 'worktree-cleanliness-unknown'],
  ['stop-guard', 'open-beads'],
];
const CATALOG_KEYS = new Set(CATALOG.map(([g, r]) => `${g}/${r}`));
const exercised = new Set();

// --- POLICY.md's rule table -------------------------------------------------
function policyPairs() {
  const text = fs.readFileSync(POLICY_FILE, 'utf8');
  const pairs = new Set();
  const rowRe = /^\|\s*([\w-]+)\s*\|\s*([\w-]+)\s*\|/gm;
  let m;
  while ((m = rowRe.exec(text))) {
    if (m[1] === 'Guard' || m[1] === '---') continue; // header / separator rows
    pairs.add(`${m[1]}/${m[2]}`);
  }
  return pairs;
}

// --- shared helpers ----------------------------------------------------------
const RULE_TAG = /\[rule:([\w-]+)\/([\w-]+) kit:(?:src|[0-9a-f]{7})\]$/;

/** Asserts `text` ends with the expected `[rule:guard/rule kit:...]` tag, is listed in POLICY.md,
 * and records it as exercised. Returns the pre-tag reason text. */
function assertRuleTag(text, guard, rule) {
  const m = RULE_TAG.exec(text);
  assert.ok(m, `expected a rule tag at the end of: ${text}`);
  assert.strictEqual(m[1], guard, `wrong guard in tag: ${text}`);
  assert.strictEqual(m[2], rule, `wrong rule in tag: ${text}`);
  const key = `${guard}/${rule}`;
  assert.ok(POLICY_PAIRS.has(key), `${key} is not listed in kit/POLICY.md's table`);
  exercised.add(key);
  return text.slice(0, m.index).trim();
}

function runGuard(script, stdinObj, env) {
  try {
    const out = execFileSync('node', [path.join(HOOKS_DIR, script)], {
      encoding: 'utf8',
      input: JSON.stringify(stdinObj),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: out };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, stdout: e.stdout || '' };
  }
}
// Every spawn below strips the parent's own session id by default -- a dispatched test runner's
// CLAUDE_CODE_SESSION_ID must never leak into a scenario that deliberately passes none.
const NO_SESSION_ENV = { ...process.env };
delete NO_SESSION_ENV.CLAUDE_CODE_SESSION_ID;

function denyReason(result) {
  assert.notStrictEqual(result.stdout, '', 'expected a denial, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'deny');
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

/* bw-kmdx: the close guard's unmerged-branch and dirty-worktree rules ask the user instead of refusing. */
function askReason(result) {
  assert.notStrictEqual(result.stdout, '', 'expected an ask, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.hookSpecificOutput.permissionDecision, 'ask');
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

function blockReason(result) {
  assert.notStrictEqual(result.stdout, '', 'expected a block, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.decision, 'block');
  return parsed.reason;
}

function giveUpReason(result) {
  assert.notStrictEqual(result.stdout, '', 'expected a give-up, got none');
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.continue, false);
  return parsed.stopReason;
}

function git(args, cwd) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function initPlainRepo(prefix) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix)).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master'], dir);
  git(['config', 'user.email', 'test@example.com'], dir);
  git(['config', 'user.name', 'Test'], dir);
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(['add', '.'], dir);
  git(['commit', '-q', '-m', 'init'], dir);
  return dir;
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function rmrfRetry(dir) {
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      if (attempt === 8) {
        console.warn(`(cleanup) could not remove ${dir}: ${e.message} -- leaving it behind`);
        return;
      }
      sleep(300);
    }
  }
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e.stack || e.message });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

let POLICY_PAIRS;

function main() {
  POLICY_PAIRS = policyPairs();

  // === rule-id.js itself: AC2's literal backstop -- a deny site that forgets to pass a rule gets
  // an uncaught throw (a crashed hook, not a silently untagged message). ===============================
  record('ruleId()/withRule() throw when rule (or guard) is missing', () => {
    assert.throws(() => ruleId('claim-guard', undefined), /needs both guard and rule/);
    assert.throws(() => ruleId(undefined, 'confinement'), /needs both guard and rule/);
    assert.throws(() => withRule('because', 'claim-guard', ''), /needs both guard and rule/);
  });

  record('ruleId() format: 7-hex-or-src kit tag', () => {
    const tag = ruleId('claim-guard', 'confinement');
    assert.match(tag, /^\[rule:claim-guard\/confinement kit:(?:src|[0-9a-f]{7})\]$/);
  });

  // === create-guard: no bd/git needed, pure command-text + kit config idFormat ======================
  record('create-guard: missing-id', () => {
    const cwd = withIdFormatConfig(initPlainRepo('rid-create-'));
    const reason = denyReason(runGuard('bd-create-guard.js', { tool_name: 'Bash', cwd, tool_input: { command: 'bd create --title=x' } }));
    assertRuleTag(reason, 'create-guard', 'missing-id');
  });

  record('create-guard: invalid-id-format', () => {
    const cwd = withIdFormatConfig(initPlainRepo('rid-create-'));
    const reason = denyReason(
      runGuard('bd-create-guard.js', { tool_name: 'Bash', cwd, tool_input: { command: 'bd create --title=x --id bw-ab1d' } })
    );
    assertRuleTag(reason, 'create-guard', 'invalid-id-format');
  });

  record('create-guard: outcome-type', () => {
    const cwd = withIdFormatConfig(initPlainRepo('rid-create-'));
    const reason = denyReason(
      runGuard('bd-create-guard.js', { tool_name: 'Bash', cwd, tool_input: { command: 'bd create --title=x --id bw-abcd --acceptance=ok --type outcome' } })
    );
    assertRuleTag(reason, 'create-guard', 'outcome-type');
  });

  record('create-guard: decision-type', () => {
    const cwd = withIdFormatConfig(initPlainRepo('rid-create-'));
    const reason = denyReason(
      runGuard('bd-create-guard.js', { tool_name: 'Bash', cwd, tool_input: { command: 'bd create --title=x --id bw-abcd --acceptance=ok --type decision' } })
    );
    assertRuleTag(reason, 'create-guard', 'decision-type');
  });

  record('create-guard: missing-acceptance', () => {
    const cwd = withIdFormatConfig(initPlainRepo('rid-create-'));
    const reason = denyReason(
      runGuard('bd-create-guard.js', { tool_name: 'Bash', cwd, tool_input: { command: 'bd create --title=x --id bw-abcd' } })
    );
    assertRuleTag(reason, 'create-guard', 'missing-acceptance');
  });

  record('create-guard: uncontrolled-creator', () => {
    const cwd = withIdFormatConfig(initPlainRepo('rid-create-'));
    const reason = denyReason(runGuard('bd-create-guard.js', { tool_name: 'Bash', cwd, tool_input: { command: 'bd q "quick"' } }));
    assertRuleTag(reason, 'create-guard', 'uncontrolled-creator');
  });

  // === decisions-guard: pure filesystem/config, no bd/git needed ====================================
  record('decisions-guard: malformed-config', () => {
    const cwd = initPlainRepo('rid-dec-malformed-');
    fs.mkdirSync(path.join(cwd, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.claude', 'kit', 'config.json'), JSON.stringify({ decisions: 'not-an-object' }));
    const reason = denyReason(
      runGuard('bd-decisions-guard.js', {
        tool_name: 'Write',
        cwd,
        tool_input: { file_path: path.join(cwd, 'docs', 'decisions.md'), content: '# Decisions\n' },
      })
    );
    assertRuleTag(reason, 'decisions-guard', 'malformed-config');
  });

  record('decisions-guard: archived-log', () => {
    const cwd = initPlainRepo('rid-dec-archive-');
    fs.mkdirSync(path.join(cwd, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, '.claude', 'kit', 'config.json'),
      JSON.stringify({ decisions: { log: 'docs/decisions.md', archive: ['docs/decisions/archive/**'], maxEntries: 40 } })
    );
    const reason = denyReason(
      runGuard('bd-decisions-guard.js', {
        tool_name: 'Write',
        cwd,
        tool_input: { file_path: path.join(cwd, 'docs', 'decisions', 'archive', 'old.md'), content: 'anything\n' },
      })
    );
    assertRuleTag(reason, 'decisions-guard', 'archived-log');
  });

  record('decisions-guard: entry-invalid', () => {
    const cwd = initPlainRepo('rid-dec-entry-');
    const reason = denyReason(
      runGuard('bd-decisions-guard.js', {
        tool_name: 'Write',
        cwd,
        tool_input: {
          file_path: path.join(cwd, 'docs', 'decisions.md'),
          content: '## A bad entry (2026-01-01, bw-test)\n\n**Rule.** something.\n',
        },
      })
    );
    assertRuleTag(reason, 'decisions-guard', 'entry-invalid');
  });

  // === repo-guard: a path outside any repo and outside the scratchpad ===============================
  record('repo-guard: out-of-repo', () => {
    const outside = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rid-outside-'));
    const reason = denyReason(
      runGuard('bd-repo-guard.js', { tool_name: 'Write', tool_input: { file_path: path.join(outside, 'notes.md'), content: 'x' } }, NO_SESSION_ENV)
    );
    assertRuleTag(reason, 'repo-guard', 'out-of-repo');
    rmrfRetry(outside);
  });

  // === store-guard: pure command/path classification; this guard's own governing repo is REPO_ROOT ===
  record('store-guard: config-dolt', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'bd config set dolt.shared-server true' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'config-dolt');
  });
  record('store-guard: dolt-server', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'bd dolt stop' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'dolt-server');
  });
  record('store-guard: migrate', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'bd migrate' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'migrate');
  });
  record('store-guard: doctor-fix', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'bd doctor --fix' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'doctor-fix');
  });
  record('store-guard: store-rewrite', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'bd bootstrap' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'store-rewrite');
  });
  record('store-guard: dolt-push', () => {
    // bd dolt push is gated only once this session has confirmed a bd migrate (kit/POLICY.md,
    // "Store-topology guard"); before that it is unrestricted. Pre-seed the migrated flag.
    const sessionId = 'rid-dolt-push-session';
    const stateFile = freshStoreGuardState();
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ [sessionId]: { labels: ['bd migrate'], migrated: true } }));
    const reason = denyReason(
      runGuard('bd-store-guard.js', { session_id: sessionId, tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'bd dolt push' } }, { ...NO_SESSION_ENV, BD_STORE_GUARD_STATE: stateFile })
    );
    assertRuleTag(reason, 'store-guard', 'dolt-push');
  });
  record('store-guard: dolt-direct', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'dolt gc' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'dolt-direct');
  });
  record('store-guard: sql-unknown', () => {
    const reason = denyReason(runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'dolt sql' } }, NO_SESSION_ENV));
    assertRuleTag(reason, 'store-guard', 'sql-unknown');
  });
  record('store-guard: sql-write', () => {
    const reason = denyReason(
      runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'dolt sql -q "DROP TABLE issues"' } }, NO_SESSION_ENV)
    );
    assertRuleTag(reason, 'store-guard', 'sql-write');
  });
  record('store-guard: install', () => {
    const reason = denyReason(
      runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'npm install -g @beads/bd' } }, NO_SESSION_ENV)
    );
    assertRuleTag(reason, 'store-guard', 'install');
  });
  record('store-guard: shell-write', () => {
    const reason = denyReason(
      runGuard('bd-store-guard.js', { tool_name: 'Bash', cwd: REPO_ROOT, tool_input: { command: 'echo x > .beads/metadata.json' } }, NO_SESSION_ENV)
    );
    assertRuleTag(reason, 'store-guard', 'shell-write');
  });
  record('store-guard: edit-config', () => {
    const reason = denyReason(
      runGuard(
        'bd-store-guard.js',
        { tool_name: 'Write', cwd: REPO_ROOT, tool_input: { file_path: path.join(REPO_ROOT, '.beads', 'config.yaml'), content: 'x' } },
        NO_SESSION_ENV
      )
    );
    assertRuleTag(reason, 'store-guard', 'edit-config');
  });

  // === no-progress: pre-seed a session state already at the 30-minute cap ===========================
  record('no-progress: give-up', () => {
    const stateFile = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rid-np-')), 'state.json');
    const sessionId = 'rid-np-session';
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        [sessionId]: {
          lastResponseByKey: {},
          keyOrder: [],
          stepIndex: 9,
          totalWaitMs: 30 * 60 * 1000,
          lastCall: { toolName: 'ReadNotifications', toolInput: {} },
          noProgress: true,
        },
      })
    );
    const reason = giveUpReason(
      runGuard(
        'bd-no-progress-guard.js',
        { hook_event_name: 'PreToolUse', session_id: sessionId, tool_name: 'ReadNotifications', tool_input: {} },
        { BD_NO_PROGRESS_STATE: stateFile }
      )
    );
    assertRuleTag(reason, 'no-progress', 'give-up');
  });

  // === stop-guard: workspace-broken / ownership-query-failed, via deterministic bd-store corruption ==
  record('stop-guard: workspace-broken (corrupt .beads/metadata.json)', () => {
    const sandbox = initPlainRepo('rid-stop-broken-');
    initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'rb'],{ cwd: sandbox });
    fs.writeFileSync(path.join(sandbox, '.beads', 'metadata.json'), '{not json');
    const reason = blockReason(runGuard('bd-stop-guard.js', { session_id: 'sess-broken', cwd: sandbox }, { CLAUDE_CODE_SESSION_ID: 'sess-broken' }));
    assertRuleTag(reason, 'stop-guard', 'workspace-broken');
    rmrfRetry(sandbox);
  });

  record('stop-guard: ownership-query-failed (bd where succeeds, bd list fails)', () => {
    const sandbox = initPlainRepo('rid-stop-ownerfail-');
    initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'rf'],{ cwd: sandbox });
    const dbDir = path.join(sandbox, '.beads', 'embeddeddolt');
    fs.rmSync(dbDir, { recursive: true, force: true });
    fs.writeFileSync(dbDir, 'not a directory, so bd where (path-only) still succeeds but bd list cannot open it');
    const reason = blockReason(runGuard('bd-stop-guard.js', { session_id: 'sess-ownerfail', cwd: sandbox }, { CLAUDE_CODE_SESSION_ID: 'sess-ownerfail' }));
    assertRuleTag(reason, 'stop-guard', 'ownership-query-failed');
    rmrfRetry(sandbox);
  });

  // === close-guard + stop-guard (open-beads / worktree-cleanliness-unknown): shared bd+git sandbox ===
  runCloseAndStopScenarios();

  // === claim-guard: text-only sites (no bd workspace needed) ========================================
  runClaimGuardTextOnlyScenarios();

  // === claim-guard: confinement family (needs a real bd workspace) =================================
  runClaimGuardWorkspaceScenarios();

  // === completeness: every catalogued (guard, rule) pair was actually exercised =====================
  record('every catalogued rule was exercised by a live scenario', () => {
    const missing = CATALOG.map(([g, r]) => `${g}/${r}`).filter((k) => !exercised.has(k));
    assert.deepStrictEqual(missing, [], `rules never exercised: ${missing.join(', ')}`);
  });

  record('POLICY.md lists every catalogued rule (kit guards)', () => {
    const missing = [...CATALOG_KEYS].filter((k) => !POLICY_PAIRS.has(k));
    assert.deepStrictEqual(missing, [], `POLICY.md is missing: ${missing.join(', ')}`);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length > 0) process.exit(1);
}

// --- fixtures used by several scenarios --------------------------------------
function withIdFormatConfig(dir) {
  fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat: 'bw' }));
  return dir;
}

function freshStoreGuardState() {
  return path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rid-sgs-')), 'state.json');
}

// === close-guard's 4 rules + stop-guard's open-beads / worktree-cleanliness-unknown (bw-vzgs.1) =====
// One shared bd+git sandbox: cheap to build once, and these checks don't interfere with each other
// (each targets a different Bead).
function runCloseAndStopScenarios() {
  const sandbox = initPlainRepo('rid-close-stop-');
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'cs'],{ cwd: sandbox });

  function createBead(title, issueType) {
    const out = runBd(['create', `--title=${title}`, `--type=${issueType}`, '--json'], { cwd: sandbox }).out;
    return JSON.parse(out).id;
  }
  function claim(id, sessionId, withWorkspace) {
    const args = [path.join(HOOKS_DIR, 'bd-claim.js'), id];
    if (withWorkspace) args.push('--with-workspace');
    execFileSync('node', args, { cwd: sandbox, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId } });
  }
  function runClose(command) {
    return runGuard('bd-close-guard.js', { tool_name: 'Bash', cwd: sandbox, tool_input: { command } }, NO_SESSION_ENV);
  }

  record('close-guard: unmerged-branch', () => {
    const id = createBead('Unmerged work', 'task');
    claim(id, `sess-${id}`, true);
    const wt = path.join(sandbox, '.beads', 'worktrees', id);
    fs.writeFileSync(path.join(wt, 'work.txt'), 'work\n');
    git(['add', '.'], wt);
    git(['commit', '-q', '-m', 'work'], wt);
    const reason = askReason(runClose(`bd close ${id} --reason="done"`));
    assertRuleTag(reason, 'close-guard', 'unmerged-branch');
  });

  record('close-guard: dirty-worktree', () => {
    // A bead whose branch has zero commits of its own is trivially an ancestor of master (merged),
    // so only the uncommitted file below triggers a denial -- isolates this from unmerged-branch.
    const id = createBead('Dirty worktree', 'task');
    claim(id, `sess-${id}`, true);
    const wt = path.join(sandbox, '.beads', 'worktrees', id);
    fs.writeFileSync(path.join(wt, 'wip.txt'), 'work in progress\n');
    const reason = askReason(runClose(`bd close ${id} --reason="done"`));
    assertRuleTag(reason, 'close-guard', 'dirty-worktree');
  });

  record('close-guard: already-closed', () => {
    const id = createBead('A task', 'task');
    runBd(['close', id, '--reason=first close'], { cwd: sandbox });
    const reason = denyReason(runClose(`bd close ${id} --reason="second close"`));
    assertRuleTag(reason, 'close-guard', 'already-closed');
  });

  record('close-guard: epic-close-needs-human', () => {
    const id = createBead('An epic', 'epic');
    const reason = denyReason(
      runGuard('bd-close-guard.js', { session_id: 'sess-epic', tool_name: 'Bash', cwd: sandbox, tool_input: { command: `bd close ${id}` } }, NO_SESSION_ENV)
    );
    assertRuleTag(reason, 'close-guard', 'epic-close-needs-human');
  });

  record('stop-guard: open-beads', () => {
    const id = createBead('Clean and untouched', 'task');
    const sessionId = `sess-open-${id}`;
    claim(id, sessionId, true); // clean worktree -- parked, not live work
    const reason = blockReason(runGuard('bd-stop-guard.js', { session_id: sessionId, cwd: sandbox }, { CLAUDE_CODE_SESSION_ID: sessionId }));
    assertRuleTag(reason, 'stop-guard', 'open-beads');
  });

  record('stop-guard: worktree-cleanliness-unknown', () => {
    const id = createBead('Worktree vanished', 'task');
    const sessionId = `sess-gone-${id}`;
    claim(id, sessionId, true);
    const wt = path.join(sandbox, '.beads', 'worktrees', id);
    fs.rmSync(wt, { recursive: true, force: true }); // removed without `git worktree remove` -- cleanliness check throws
    const reason = blockReason(runGuard('bd-stop-guard.js', { session_id: sessionId, cwd: sandbox }, { CLAUDE_CODE_SESSION_ID: sessionId }));
    assertRuleTag(reason, 'stop-guard', 'worktree-cleanliness-unknown');
  });

  rmrfRetry(sandbox);
}

// === claim-guard: sites that need no bd workspace at all (bw-vzgs.1) ================================
function runClaimGuardTextOnlyScenarios() {
  function runClaim(toolInput, extra) {
    return runGuard('bd-claim-guard.js', { tool_name: 'Bash', cwd: fs.realpathSync(os.tmpdir()), tool_input: toolInput, ...extra }, NO_SESSION_ENV);
  }

  record('claim-guard: confirm-invocation', () => {
    const reason = denyReason(runClaim({ command: 'node .claude/kit/hooks/bd-store-guard-confirm.js "some label"' }));
    assertRuleTag(reason, 'claim-guard', 'confirm-invocation');
  });

  record('claim-guard: kit-edit', () => {
    const target = path.join(REPO_ROOT, '.claude', 'kit', 'hooks', 'bd-claim-guard.js');
    // bw-ktzf: the installed kit is untracked, so a fresh checkout has no such file. The guard judges the path
    // (under the governing repo's .claude/kit), not the file, so the target need not exist.
    const reason = denyReason(
      runGuard('bd-claim-guard.js', { tool_name: 'Write', tool_input: { file_path: target, content: 'x' } }, NO_SESSION_ENV)
    );
    assertRuleTag(reason, 'claim-guard', 'kit-edit');
  });

  record('claim-guard: raw-claim-flag', () => {
    const reason = denyReason(runClaim({ command: 'bd update bw-test --claim' }));
    assertRuleTag(reason, 'claim-guard', 'raw-claim-flag');
  });

  record('claim-guard: raw-unset-session-tag', () => {
    const reason = denyReason(runClaim({ command: 'bd update bw-test --unset-metadata claude_session_id' }));
    assertRuleTag(reason, 'claim-guard', 'raw-unset-session-tag');
  });

  record('claim-guard: nav-not-leading', () => {
    const reason = denyReason(runClaim({ command: 'cd a && echo hi && cd b' }));
    assertRuleTag(reason, 'claim-guard', 'nav-not-leading');
  });

  record('claim-guard: agent-id-spoof', () => {
    const reason = denyReason(runClaim({ command: 'BD_AGENT_ID=evil node .claude/kit/hooks/bd-claim.js bw-test' }));
    assertRuleTag(reason, 'claim-guard', 'agent-id-spoof');
  });

  record('claim-guard: agent-id-unsafe', () => {
    const reason = denyReason(
      runClaim({ command: 'node .claude/kit/hooks/bd-claim.js bw-test' }, { agent_id: 'bad id with spaces' })
    );
    assertRuleTag(reason, 'claim-guard', 'agent-id-unsafe');
  });
}

// === claim-guard: the confinement family (needs a real multi-repo bd workspace, bw-vzgs.1) ==========
function runClaimGuardWorkspaceScenarios() {
  const sandboxA = initPlainRepo('rid-claim-A-');
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'cga'],{ cwd: sandboxA });
  const sandboxB = initPlainRepo('rid-claim-B-'); // plain second repo, no bd project -- first touched below
  const sandboxC = initPlainRepo('rid-claim-C-'); // plain third repo, pre-blocked for workspace-create-failed

  function createBead(title) {
    const out = runBd(['create', `--title=${title}`, '--type=task', '--json'], { cwd: sandboxA }).out;
    return JSON.parse(out).id;
  }
  function claim(id, sessionId) {
    execFileSync('node', [path.join(HOOKS_DIR, 'bd-claim.js'), id, '--with-workspace'], {
      cwd: sandboxA,
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId },
    });
  }
  function edit(sessionId, filePath) {
    return runGuard('bd-claim-guard.js', { tool_name: 'Edit', session_id: sessionId, cwd: sandboxA, tool_input: { file_path: filePath } }, NO_SESSION_ENV);
  }

  const beadX = createBead('Spans repos (X)');
  // bw-hvct: only declared second repos are confined; declare before the claim, which invalidates the guard cache.
  runBd(['update', beadX, '--set-metadata', `git_declared_repos=${JSON.stringify([sandboxB, sandboxC])}`], { cwd: sandboxA });
  claim(beadX, 'sess-X');

  const beadY = createBead('Foreign to X (Y)');
  claim(beadY, 'sess-Y');
  const wtY = JSON.parse(runBd(['show', beadY, '--json'], { cwd: sandboxA }).out)[0].metadata.git_worktree_path;

  record('claim-guard: foreign-worktree', () => {
    const reason = denyReason(edit('sess-X', path.join(wtY, 'intrusion.txt')));
    assertRuleTag(reason, 'claim-guard', 'foreign-worktree');
  });

  record('claim-guard: confinement-new-workspace', () => {
    // beadX's FIRST touch of sandboxB: its workspace there does not exist yet.
    const reason = denyReason(edit('sess-X', path.join(sandboxB, 'README.md')));
    assertRuleTag(reason, 'claim-guard', 'confinement-new-workspace');
  });

  record('claim-guard: confinement', () => {
    // Same target, now that beadX's sandboxB workspace exists: ordinary confinement, not first-touch.
    const reason = denyReason(edit('sess-X', path.join(sandboxB, 'README.md')));
    assertRuleTag(reason, 'claim-guard', 'confinement');
  });

  record('claim-guard: workspace-create-failed', () => {
    // Pre-plant a plain file at the exact worktree path beadX's first touch of sandboxC would use,
    // so `git worktree add` fails outright (path already exists, not a worktree git recognizes).
    const blockedPath = beadWorktreePath(sandboxC, beadX);
    fs.mkdirSync(path.dirname(blockedPath), { recursive: true });
    fs.writeFileSync(blockedPath, 'blocking file, not a worktree');
    const reason = denyReason(edit('sess-X', path.join(sandboxC, 'README.md')));
    assertRuleTag(reason, 'claim-guard', 'workspace-create-failed');
  });

  record('claim-guard: workspace-record-failed (source-level: live reproduction is impractical)', () => {
    // This site fires only when reconcileWorkspace() SUCCEEDS (a new worktree really gets created on
    // disk) but the immediately following `bd update <id> --set-metadata ...` to record it on the Bead
    // then fails -- e.g. a race where the store becomes briefly unavailable between those two steps.
    // Forcing that race deterministically from outside the guard's one synchronous process invocation
    // isn't practical without adding a test-only seam to production code, which bw-vzgs.1's footprint
    // does not call for. Verified instead at the source: the deny() call at this exact site still
    // passes the literal 'workspace-record-failed' rule argument the withRule() plumbing requires --
    // if that argument were ever dropped, EVERY OTHER scenario above would keep passing (they exercise
    // different call sites), so this check is this rule's only regression guard and is deliberately
    // not redundant with anything else in this file.
    const src = fs.readFileSync(path.join(HOOKS_DIR, 'bd-claim-guard.js'), 'utf8');
    const site = /Created \$\{bead\.id\}'s workspace[\s\S]{0,400}?'workspace-record-failed'/;
    assert.ok(site.test(src), 'bd-claim-guard.js: workspace-record-failed call site not found as expected');
    exercised.add('claim-guard/workspace-record-failed');
  });

  record('claim-guard: confinement-multi', () => {
    const beadZ = createBead('Second bead owned by X (Z)');
    claim(beadZ, 'sess-X'); // sess-X now owns beadX and beadZ, both with worktrees in sandboxA
    const reason = denyReason(edit('sess-X', path.join(sandboxA, 'README.md'))); // outside both worktrees
    assertRuleTag(reason, 'claim-guard', 'confinement-multi');
  });

  for (const dir of [sandboxA, sandboxB, sandboxC]) {
    try {
      git(['worktree', 'prune'], dir);
    } catch {
      /* best effort */
    }
  }
  try {
    runBd(['dolt', 'stop'], { cwd: sandboxA });
    sleep(500);
  } catch {
    /* best effort */
  }
  for (const dir of [sandboxA, sandboxB, sandboxC]) rmrfRetry(dir);
}

main();
