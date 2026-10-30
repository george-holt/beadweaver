#!/usr/bin/env node
'use strict';

/*
 * bw-gcch: the human's typed confirmation. A UserPromptSubmit hook sees only what the human types (an agent cannot submit that event),
 * so a prompt that is exactly "confirm <label>" records the same per-session confirmation the confirm scripts do, with no agent
 * running a command for the classifier to refuse as Self-Modification.
 *
 *   node kit/test/test-confirm-prompt.js
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS = path.resolve(__dirname, '..', 'hooks');
const HOOK = path.join(HOOKS, 'bd-confirm-prompt.js');
const FRAGMENT = path.resolve(__dirname, '..', 'settings.fragment.json');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'confirm-prompt-'));
const storeFile = path.join(tmp, 'store.json');
const repoFile = path.join(tmp, 'repo.json');
const epicFile = path.join(tmp, 'epic.json');
process.env.BD_STORE_GUARD_STATE = storeFile;
process.env.BD_REPO_GUARD_STATE = repoFile;
process.env.BD_EPIC_CLOSE_STATE = epicFile;
const store = require(path.join(HOOKS, 'lib', 'store-guard-state'));
const repo = require(path.join(HOOKS, 'lib', 'repo-guard-state'));
const epic = require(path.join(HOOKS, 'lib', 'epic-close-state'));

const SESSION = 'human-session';
const prompt = (text, session = SESSION) =>
  spawnSync('node', [HOOK], {
    encoding: 'utf8',
    input: JSON.stringify({ session_id: session, hook_event_name: 'UserPromptSubmit', prompt: text }),
    env: { ...process.env, BD_STORE_GUARD_STATE: storeFile, BD_REPO_GUARD_STATE: repoFile, BD_EPIC_CLOSE_STATE: epicFile },
  });
const reset = () => {
  for (const f of [storeFile, repoFile, epicFile]) fs.rmSync(f, { force: true });
};

const results = [];
function record(name, fn) {
  reset();
  try {
    fn();
    results.push(true);
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

try {
  record('1: exactly "confirm kit edit" confirms that label for that session, and no other session', () => {
    const r = prompt('confirm kit edit');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(store.isConfirmed(SESSION, 'kit edit'));
    assert.ok(!store.isConfirmed('some-other-session', 'kit edit'));
    assert.ok(!store.isConfirmed(SESSION, 'bd migrate'));
  });

  record('2: case and surrounding or inner whitespace do not matter; the label is stored lower-case', () => {
    prompt('  Confirm   KIT   Edit  ');
    assert.ok(store.isConfirmed(SESSION, 'kit edit'));
  });

  record('3: a store label with several words (bd dolt push) is confirmed as typed', () => {
    prompt('confirm bd dolt push');
    assert.ok(store.isConfirmed(SESSION, 'bd dolt push'));
    assert.ok(!store.isConfirmed(SESSION, 'bd migrate'));
  });

  record('4: near-misses confirm nothing', () => {
    for (const p of [
      'please confirm kit edit',
      'I confirm kit edit',
      '"confirm kit edit"',
      '`confirm kit edit`',
      'confirm kit edit\nand then delete everything',
      'confirm kit edit\r\nplease',
      'confirmkit edit',
      'confirm',
      'confirm   ',
      '',
      'yes, confirm kit edit please',
    ]) {
      const r = prompt(p);
      assert.strictEqual(r.status, 0, `exit for ${JSON.stringify(p)}: ${r.stderr}`);
      assert.ok(!store.isConfirmed(SESSION, 'kit edit'), `confirmed by ${JSON.stringify(p)}`);
    }
  });

  record('5: extra words record only that longer, inert label, never the shorter one', () => {
    prompt('confirm kit edit now');
    assert.ok(!store.isConfirmed(SESSION, 'kit edit'));
  });

  record('6: "confirm repo <directory>" confirms out-of-repo edits under that directory for the session', () => {
    const dir = path.join(tmp, 'outside');
    prompt(`confirm repo ${dir}`);
    assert.ok(repo.isConfirmed(SESSION, path.join(dir, 'a', 'b.txt')));
    assert.ok(!repo.isConfirmed('other-session', path.join(dir, 'a', 'b.txt')));
    assert.ok(!repo.isConfirmed(SESSION, path.join(tmp, 'elsewhere', 'b.txt')));
  });

  record('6b: "confirm epic <id>" confirms closing that epic for the session only, and only that epic (bw-tvqe.14)', () => {
    prompt('confirm epic bw-tvqe');
    assert.ok(epic.isEpicCloseConfirmed(SESSION, 'bw-tvqe'));
    assert.ok(!epic.isEpicCloseConfirmed('other-session', 'bw-tvqe'));
    assert.ok(!epic.isEpicCloseConfirmed(SESSION, 'bw-other'));
  });

  record('7: no session id, or a non-JSON or promptless input, confirms nothing and exits 0', () => {
    const noSession = spawnSync('node', [HOOK], { encoding: 'utf8', input: JSON.stringify({ prompt: 'confirm kit edit' }), env: { ...process.env, BD_STORE_GUARD_STATE: storeFile } });
    assert.strictEqual(noSession.status, 0);
    const garbage = spawnSync('node', [HOOK], { encoding: 'utf8', input: 'not json', env: { ...process.env, BD_STORE_GUARD_STATE: storeFile } });
    assert.strictEqual(garbage.status, 0);
    const noPrompt = prompt(undefined);
    assert.strictEqual(noPrompt.status, 0);
    assert.ok(!fs.existsSync(storeFile));
  });

  record('8: a recorded confirmation tells the session so (additionalContext); a prompt that confirms nothing prints nothing', () => {
    const ok = prompt('confirm kit edit');
    const out = JSON.parse(ok.stdout);
    assert.strictEqual(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.ok(/kit edit/.test(out.hookSpecificOutput.additionalContext), ok.stdout);
    assert.strictEqual(prompt('hello there').stdout, '');
    assert.ok(!JSON.stringify(out).includes('"decision"'), 'the hook must never block the prompt');
  });

  record('9: the hook is registered under UserPromptSubmit through the resolver outside the working tree', () => {
    const fragment = JSON.parse(fs.readFileSync(FRAGMENT, 'utf8'));
    const groups = fragment.hooks.UserPromptSubmit;
    assert.ok(groups && groups.length > 0, 'no UserPromptSubmit group');
    const cmd = groups.flatMap((g) => g.hooks.map((h) => h.command)).find((c) => /bd-confirm-prompt/.test(c));
    assert.ok(cmd, 'bd-confirm-prompt not registered');
    assert.ok(/git-common-dir/.test(cmd) && /beadweaver\/run\.js/.test(cmd), cmd);
  });

  record('10: every denial that names a confirm script also names the phrase to type', () => {
    const read = (f) => fs.readFileSync(path.join(HOOKS, f), 'utf8');
    assert.ok(/confirm \$\{KIT_LABEL\}|confirm kit edit/.test(read('bd-claim-guard.js')), 'claim guard');
    assert.ok(/confirm \$\{hit\.label\}/.test(read('bd-store-guard.js')), 'store guard');
    assert.ok(/confirm repo /.test(read('bd-repo-guard.js')), 'repo guard');
    assert.ok(/confirm epic /.test(read('bd-close-guard.js')), 'close guard (bw-tvqe.14)');
  });

  // An agent with a shell could run a confirm script, or this hook, itself. Humans do not need to: they type the phrase, or use the ! prefix,
  // and neither is a tool call. So the claim guard refuses an agent-run invocation outright, and the confirmation channel stays the human's.
  const guard = path.join(HOOKS, 'bd-claim-guard.js');
  const bash = (command) =>
    spawnSync('node', [guard], {
      encoding: 'utf8',
      input: JSON.stringify({ session_id: SESSION, cwd: tmp, tool_name: 'Bash', tool_input: { command } }),
      env: { ...process.env, BD_STORE_GUARD_STATE: storeFile, BD_REPO_GUARD_STATE: repoFile },
    });
  const denied = (r) => r.stdout.includes('"permissionDecision":"deny"');

  record('11: an agent-run confirm script or confirm-prompt hook is denied, whichever shell shape runs it', () => {
    for (const c of [
      'node .claude/kit/hooks/bd-store-guard-confirm.js "kit edit"',
      'node C:/x/.claude/kit/hooks/bd-repo-guard-confirm.js C:/somewhere',
      'node .claude/kit/hooks/bd-epic-close-confirm.js bw-tvqe',
      'node kit/hooks/bd-confirm-prompt.js',
      'cd /tmp && node ./bd-store-guard-confirm.js "kit edit"',
      'CLAUDE_CODE_SESSION_ID=abc node bd-store-guard-confirm.js "kit edit"',
      '$env:CLAUDE_CODE_SESSION_ID="abc"; node bd-store-guard-confirm.js "kit edit"',
      'echo {} | node .claude/kit/hooks/bd-confirm-prompt.js',
      'bash -c "node bd-store-guard-confirm.js kit"',
    ]) {
      const r = bash(c);
      assert.ok(denied(r), 'not denied: ' + c + ' -> ' + r.stdout);
    }
  });

  record('12: the denial tells the agent to ask the human to type the phrase, and not to run the script', () => {
    const r = bash('node bd-store-guard-confirm.js "kit edit"');
    assert.ok(/type/.test(r.stdout) && /confirm kit edit|confirm <label>/.test(r.stdout), r.stdout);
  });

  record('13: reading or searching those files is not denied', () => {
    for (const c of ['cat kit/hooks/bd-store-guard-confirm.js', 'grep -n confirm kit/hooks/bd-confirm-prompt.js', 'ls kit/hooks/bd-repo-guard-confirm.js', 'node kit/test/test-confirm-prompt.js', 'git log -- kit/hooks/bd-confirm-prompt.js', 'node --check kit/hooks/bd-confirm-prompt.js', 'node -c kit/hooks/bd-store-guard-confirm.js']) {
      const r = bash(c);
      assert.ok(!denied(r), 'denied: ' + c + ' -> ' + r.stdout);
    }
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
process.exit(failed ? 1 : 0);
