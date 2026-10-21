#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell): where .claude/kit/config.json
 * sets idFormat 'bw' (lib/kit-config.js, bw-dtmc), denies `bd create` unless it carries an --id
 * conformant with lib/bead-id.js (bw- + 4 letters excluding o/l/i), and denies
 * the creation paths that mint ids themselves and take no --id (bd q,
 * bd create --file/--graph, bd mol pour). A --parent create with no --id is
 * allowed: bd assigns the integer child id (bw-abcd.1) itself, and rejects
 * --id together with --parent. Other prefixes and non-bd workspaces are never
 * touched. Pattern-based, like bd-claim-guard.js: a
 * false positive fails safe with a pointer to the generator. See bw-7z1.
 */

const { readStdinJson } = require('./lib/bd-common');
const { readKitConfig } = require('./lib/kit-config');
const { isValidId, parseCreate, parseCreateTypes, parseUncontrolledCreators } = require('./lib/bead-id');
const { withRule } = require('./lib/rule-id');

const GUARD = 'create-guard';

function violation(command) {
  for (const { id, parent } of parseCreate(command)) {
    if (id === null && parent === null) return { message: '`bd create` needs --id <bw-xxxx>.', rule: 'missing-id' };
    // A shell expansion ($ID, $(bd-id.js), `...`) can't be checked statically;
    // the documented usage is exactly `--id "$(node .../bd-id.js)"`.
    if (id !== null && !/[$`]/.test(id) && !isValidId(id)) {
      return {
        message: `--id "${id}" is not conformant (bw- + 4 letters from a-z minus o,l,i; child ids end in .<integer>).`,
        rule: 'invalid-id-format',
      };
    }
  }
  // No outcome type or outcome layer above epics (docs/decisions.md "No outcome layer; epics end
  // in a demo and close on a human yes"): only built-in Beads types are used.
  for (const type of parseCreateTypes(command)) {
    if (type && type.toLowerCase() === 'outcome') {
      return {
        message:
          '--type outcome is not used here: there is no outcome layer above epics (see docs/decisions.md, "No outcome layer; epics end in a demo and close on a human yes").',
        rule: 'outcome-type',
      };
    }
  }
  const bypass = parseUncontrolledCreators(command);
  if (bypass.length) {
    return { message: `${bypass.join(', ')} cannot take an --id; create beads one at a time with \`bd create --id\`.`, rule: 'uncontrolled-creator' };
  }
  return null;
}

function main() {
  const input = readStdinJson() || {};
  const command = input.tool_input && input.tool_input.command;
  const v = violation(command);
  if (!v) return;
  if (readKitConfig(input.cwd).idFormat !== 'bw') return; // only enforce where the repo asks for bw- ids

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: withRule(`${v.message} Generate an id with: node .claude/kit/hooks/bd-id.js`, GUARD, v.rule),
    },
  }));
}

main();
