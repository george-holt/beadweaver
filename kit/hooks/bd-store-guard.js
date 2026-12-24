#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell|Edit|Write): agents cannot change
 * the bead store's topology without a human yes (bw-qtch). The store is one
 * resource shared by every concurrent session; on 2026-10-06 one unreviewed
 * `dolt.shared-server: true` split writes across two Dolt stores under seven
 * dispatched sessions (bw-akka), and the repair then ran bd doctor --fix, bd
 * dolt stop, bd migrate --force and bd dolt push ungated.
 *
 * Same shape as bd-repo-guard.js: a PreToolUse hook can only allow or deny,
 * so "ask" is a deny whose reason tells the agent to get the human's yes and,
 * only then, run bd-store-guard-confirm.js "<label>". That allows exactly that
 * action for this session. See lib/store-guard.js for what is covered and
 * what is deliberately not (read-only bd commands, `bd dolt push` before any
 * migration in the session). Known limit: a shell write to a store config file
 * (sed -i, echo >) is not caught, only the Edit/Write tools are.
 *
 * bw-wxbb: classifyCommand/classifyEditPath are also given the command's cwd
 * (input.cwd for Bash/PowerShell, the Edit/Write file_path itself) so a hit
 * whose actual target is proven to be outside every protected root -- a
 * scratch rig/city, not the live store -- is exempt; see lib/store-guard.js.
 *
 * See .claude/kit/POLICY.md, "Store-topology guard".
 */

const { readStdinJson, getSessionId } = require('./lib/bd-common');
const { classifyCommand, classifyEditPath } = require('./lib/store-guard');
const { isConfirmed, hasMigrated } = require('./lib/store-guard-state');
const { withRule } = require('./lib/rule-id');
const { sessionBoundary, plainCommand } = require('./lib/session-boundary');

const GUARD = 'store-guard';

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

function main() {
  const input = readStdinJson();
  const tool = input.tool_name;
  const toolInput = input.tool_input || {};
  const sessionId = getSessionId(input);

  let hits = [];
  if (tool === 'Bash' || tool === 'PowerShell') hits = classifyCommand(toolInput.command, input.cwd || process.cwd());
  else if (tool === 'Edit' || tool === 'Write') {
    const hit = classifyEditPath(toolInput.file_path);
    if (hit) hits = [hit];
  }

  let boundary;
  for (const hit of hits) {
    if (hit.afterMigrate && !hasMigrated(sessionId)) continue;
    if (isConfirmed(sessionId, hit.label)) continue;
    // bw-dhns.8: under an OS boundary a file write is refused here only where the boundary leaves the store open.
    if (hit.targets) {
      if (boundary === undefined) boundary = sessionBoundary(sessionId, input.cwd || process.cwd());
      const plain = () => plainCommand((input.tool_input && input.tool_input.command) || '');
      if (boundary && plain() && !hit.targets.some((t) => /[$`%*?[{}~]/.test(t) || boundary.guarded(t))) continue;
    }
    deny(
      `Denied, nothing ran: ${hit.what}. The bead store is shared by every concurrent session, so a ` +
        "change to its topology needs the user's explicit yes first (.claude/kit/POLICY.md, " +
        '"Store-topology guard"); this is not something to route around. Ask the user whether to ' +
        `allow "${hit.label}". If the user says yes, the user confirms by typing this as a chat message on its own: confirm ${hit.label}  ` +
        '(the kit records it; the agent does not). Or the user runs node .claude/kit/hooks/bd-store-guard-confirm.js "' + hit.label + '" with the ! prefix. ' +
        'The agent never runs a confirm script. Then retry. That covers this one action for the rest of this session only.',
      hit.rule
    );
  }
  process.exit(0);
}

main();
