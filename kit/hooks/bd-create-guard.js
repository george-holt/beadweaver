#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell): in a workspace whose bd
 * issue_prefix is 'bw', denies `bd create` unless it carries an --id
 * conformant with lib/bead-id.js (bw- + 4 letters excluding o/l/i), and denies
 * the creation paths that mint ids themselves and take no --id (bd q,
 * bd create --file/--graph, bd mol pour). A --parent create with no --id is
 * allowed: bd assigns the integer child id (bw-abcd.1) itself, and rejects
 * --id together with --parent. Other prefixes and non-bd workspaces are never
 * touched -- this hook is global. Pattern-based, like bd-claim-guard.js: a
 * false positive fails safe with a pointer to the generator. See bw-7z1.
 */

const { readStdinJson, runBd } = require('./lib/bd-common');
const { isValidId, parseCreate, parseUncontrolledCreators } = require('./lib/bead-id');

function workspacePrefix(cwd) {
  try {
    const r = runBd(['config', 'get', 'issue_prefix'], cwd ? { cwd } : {});
    return String(r.out || '').trim();
  } catch {
    return '';
  }
}

function violation(command) {
  for (const { id, parent } of parseCreate(command)) {
    if (id === null && parent === null) return '`bd create` needs --id <bw-xxxx>.';
    // A shell expansion ($ID, $(bd-id.js), `...`) can't be checked statically;
    // the documented usage is exactly `--id "$(node .../bd-id.js)"`.
    if (id !== null && !/[$`]/.test(id) && !isValidId(id)) {
      return `--id "${id}" is not conformant (bw- + 4 letters from a-z minus o,l,i; child ids end in .<integer>).`;
    }
  }
  const bypass = parseUncontrolledCreators(command);
  if (bypass.length) return `${bypass.join(', ')} cannot take an --id; create beads one at a time with \`bd create --id\`.`;
  return null;
}

function main() {
  const input = readStdinJson() || {};
  const command = input.tool_input && input.tool_input.command;
  const reason = violation(command);
  if (!reason) return;
  if (workspacePrefix(input.cwd) !== 'bw') return; // only enforce where ids are bw-*

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `${reason} Generate an id with: node .claude/kit/hooks/bd-id.js`,
    },
  }));
}

main();
