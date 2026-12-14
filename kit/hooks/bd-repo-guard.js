#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Edit|Write): the edit-requires-a-repo invariant
 * from machineTranslate-0pdg.19. An Edit/Write targeting a path that isn't
 * inside any git repository has no worktree isolation, no commit history,
 * and no diff an independent-check pass could ever audit -- exactly the gap
 * that made ~/.claude itself (hooks, skills, CLAUDE.md, memory) an
 * unaudited blind spot before this bead's own git-init of it.
 *
 * Three outcomes, checked in order:
 *
 * 1. ALLOW, silently -- the target is inside a git repository (any repo,
 *    not just a Beads-tracked one; bd-claim-guard.js's confinement/exclusion
 *    checks handle Bead-worktree specifics separately and are unaffected by
 *    this gate).
 * 2. ALLOW, silently -- the target is inside the sanctioned scratchpad
 *    directory. Claude Code's own scratchpad convention (a per-session temp
 *    dir under the OS temp root's `claude/` subdirectory) is officially
 *    encouraged for intermediate/throwaway files precisely because they
 *    don't belong in a repo; the invariant must not fight that, so this
 *    exemption is unconditional and does not need per-session confirmation.
 * 3. DENY, unless already confirmed -- everything else. The user's own
 *    direction for this bead was "ask for explicit confirmation for
 *    anything else", not a silent warning and not a hard, unappealable
 *    block. A PreToolUse hook can only allow or deny, so "ask" is
 *    implemented as: deny with instructions to get the human's explicit
 *    yes/no, then (only on yes) run bd-repo-guard-confirm.js to record that
 *    for this session and this directory, and retry. See
 *    lib/repo-guard-state.js for what "confirmed" means and how long it
 *    lasts (this session, this directory).
 *
 * See .claude/kit/POLICY.md, "Bead ownership, enforced at stop" ->
 * "Edit-requires-a-repo invariant".
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { readStdinJson, getSessionId } = require('./lib/bd-common');
const { normalizePath, repoRootOrNull } = require('./lib/git-workspace');
const { isConfirmed } = require('./lib/repo-guard-state');
const { withRule } = require('./lib/rule-id');

const GUARD = 'repo-guard';
const SCRATCHPAD_ROOT = normalizePath(path.join(os.tmpdir(), 'claude'));

function allow() {
  process.exit(0);
}

function deny(reason, rule) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: withRule(reason, GUARD, rule),
      },
    })
  );
  process.exit(0);
}

// Both spellings of the temp directory (bw-fuyk): on macOS os.tmpdir() is /var/folders/..., a symlink to /private/var/...,
// and a session's file path may arrive in either form (bd-claim-guard.js's scratchpad root resolves it the same way).
function realScratchpadRoot() {
  try {
    return normalizePath(path.join(fs.realpathSync(os.tmpdir()), 'claude'));
  } catch {
    return SCRATCHPAD_ROOT;
  }
}
const SCRATCHPAD_ROOTS = [...new Set([SCRATCHPAD_ROOT, realScratchpadRoot()])];

function isInScratchpad(normalizedFile) {
  return SCRATCHPAD_ROOTS.some((root) => normalizedFile === root || normalizedFile.startsWith(`${root}/`));
}

function main() {
  const input = readStdinJson();
  if (input.tool_name !== 'Edit' && input.tool_name !== 'Write') return allow();

  const filePath = input.tool_input && input.tool_input.file_path;
  if (!filePath) return allow();

  if (repoRootOrNull(path.dirname(filePath)) !== null) return allow();

  const normalizedFile = normalizePath(filePath);
  if (isInScratchpad(normalizedFile)) return allow();

  const sessionId = getSessionId(input);
  if (isConfirmed(sessionId, filePath)) return allow();

  // Forward-slash form for the confirm command's argument, since that's what
  // repo-guard-state.js normalizes and compares against -- a backslash-style
  // path here would still work (isConfirmed normalizes both sides), but
  // matching the convention the rest of these hooks use for path output
  // avoids a cosmetic mismatch between what's printed and what's stored.
  const normalizedDir = normalizePath(path.dirname(filePath));

  deny(
    `Denied, nothing written: ${filePath} is not inside any git repository (and isn't in the ` +
      'sanctioned scratchpad directory). Per the edit-requires-a-repo invariant ' +
      '(.claude/kit/POLICY.md, "Bead ownership, enforced at stop"), an out-of-repo edit needs the ' +
      "user's explicit confirmation before it proceeds -- this is not something to route around or " +
      'assume. Ask the user whether this edit should happen here, outside version control. If they ' +
      'say yes, they confirm by typing this as a chat message on its own: confirm repo ' +
      normalizedDir +
      ' (the kit records it; the agent does not), or the user runs node .claude/kit/hooks/bd-repo-guard-confirm.js "' +
      normalizedDir +
      '" with the ! prefix. The agent never runs a confirm script. Then retry this edit. That confirmation covers the rest of this session for that ' +
      'directory only, not other out-of-repo paths.',
    'out-of-repo'
  );
}

main();
