'use strict';

/*
 * Runs a workspace's own configured PreToolUse hooks against one tool call, the way Claude Code does, for promo
 * shot 8 (bw-vzhd.22): an agent's forbidden git action denied by the real guard, on screen.
 *
 * The promo shots replace Claude Code with a scripted stand-in (scripts/demo/fake-terminal-session.js), which has
 * no hook machinery of its own, so it cannot "trigger" a hook by attempting a command. What it can do is exactly
 * what Claude Code does before a Bash tool call: read the project's `.claude/settings.json`, pick every
 * `hooks.PreToolUse` entry whose matcher matches the tool, run each entry's `command` through bash with
 * CLAUDE_PROJECT_DIR set and the tool call as JSON on stdin, and read a `permissionDecision: "deny"` (or exit code
 * 2) back. The guard script, its hook entry and the policy it reads are the workspace's real ones; only the
 * caller is a stand-in. The command itself is never run.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** Every PreToolUse hook entry whose matcher matches `toolName` (a regex over the whole name; '' matches every tool). */
function matchingHooks(settings, toolName) {
  const out = [];
  for (const group of (settings && settings.hooks && settings.hooks.PreToolUse) || []) {
    const matcher = group.matcher || '';
    if (matcher !== '' && !new RegExp(`^(?:${matcher})$`).test(toolName)) continue;
    for (const h of group.hooks || []) {
      if (h.type === 'command' && typeof h.command === 'string') out.push({ command: h.command, timeout: h.timeout });
    }
  }
  return out;
}

/** Git for Windows' bash (what Claude Code runs hook commands with on Windows), else `bash` on PATH. */
function bashPath() {
  if (process.platform !== 'win32') return 'bash';
  const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true });
  if (r.status === 0) {
    // <git>/mingw64/libexec/git-core -> <git>/bin/bash.exe
    const bash = path.resolve(r.stdout.trim(), '..', '..', '..', 'bin', 'bash.exe');
    if (fs.existsSync(bash)) return bash;
  }
  return 'bash';
}

/** A hook's verdict from its exit code and output: `{ denied, reason }`. */
function verdictOf(r) {
  if (r.status === 2) return { denied: true, reason: (r.stderr || '').trim() };
  try {
    const out = JSON.parse(r.stdout || '');
    const specific = out.hookSpecificOutput || {};
    if (specific.permissionDecision === 'deny') return { denied: true, reason: specific.permissionDecisionReason || '' };
  } catch {
    // no JSON on stdout: the hook allowed (or said nothing)
  }
  return { denied: false };
}

/**
 * Runs `<projectDir>/.claude/settings.json`'s PreToolUse hooks for a `toolName` call of `command`, in order, and
 * returns the first denial as `{ denied: true, reason, hook }`, else `{ denied: false }`.
 */
function runPreToolUseHooks({ projectDir, command, toolName = 'Bash', sessionId = 'promo-scripted-session' }) {
  const settingsFile = path.join(projectDir, '.claude', 'settings.json');
  const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
  const input = JSON.stringify({
    session_id: sessionId,
    transcript_path: '',
    cwd: projectDir,
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: toolName,
    tool_input: { command, description: command },
  });
  const bash = bashPath();
  for (const hook of matchingHooks(settings, toolName)) {
    const r = spawnSync(bash, ['-c', hook.command], {
      cwd: projectDir,
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: (hook.timeout || 60) * 1000,
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    });
    const v = verdictOf(r);
    if (v.denied) return { ...v, hook: hook.command };
  }
  return { denied: false };
}

module.exports = { matchingHooks, runPreToolUseHooks, verdictOf };
