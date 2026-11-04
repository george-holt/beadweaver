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
 * touched. A false positive fails safe with a pointer to the generator. See bw-7z1.
 *
 * bw-cwcq: each bd invocation is judged by the kit config of the store it targets, not the
 * session's cwd -- a leading literal `cd <dir>` and bd's own -C/--directory move it, resolved as
 * bd-store-guard.js resolves a nav target (lib/store-guard.js navTargetDir/nearestExistingDir), so
 * a create in a scratch rig or temp store is not held to this repo's bw- policy. A target it
 * cannot resolve with confidence ($VAR, ~, a path with nothing near it on disk) keeps the session
 * cwd's policy. A Bash command is read through the shared shell parser (lib/shell.js), so a create
 * that only appears in quoted text or a heredoc body is not a create; the regex scan stays for
 * PowerShell, for anything the parser cannot parse, and for a heredoc a shell itself runs
 * (`bash <<EOF`), whose body is a script.
 */

const path = require('path');
const { readStdinJson } = require('./lib/bd-common');
const { readKitConfig, acceptanceRequirement } = require('./lib/kit-config');
const { isValidId, bdSegments, directoryFlag, createOf, uncontrolledCreatorOf } = require('./lib/bead-id');
const { parseCommand } = require('./lib/shell');
const { navTargetDir, nearestExistingDir } = require('./lib/store-guard');
const { withRule } = require('./lib/rule-id');

const GUARD = 'create-guard';
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);

const program = (argv0) => path.basename(argv0 || '').toLowerCase().replace(/\.(exe|cmd)$/, '');

/* The directory `rawTarget` (relative to fromDir) lands in, or null when it can't be trusted or
 * nothing near it exists -- a cd into such a path fails, leaving bd in fromDir. */
function resolvedDir(fromDir, rawTarget) {
  const target = navTargetDir(fromDir, rawTarget);
  return target && nearestExistingDir(target);
}

function shellRunsHeredoc(segment) {
  return SHELLS.has(program(segment.argv[0])) && segment.redirects.some((r) => r.op === '<<' || r.op === '<<-');
}

/* [{tokens, dir}] per bd invocation in command: tokens are the words after `bd`, dir the
 * directory whose kit config governs it. */
function bdInvocations(command, toolName, cwd) {
  const parsed = command ? parseCommand(command, toolName) : null;
  if (!parsed || parsed.segments.some(shellRunsHeredoc)) {
    return bdSegments(command).map((tokens) => ({ tokens, dir: cwd }));
  }
  // Only the leading cd moves the cwd (shell.js's contract): a later one may sit in a subshell.
  const base = (parsed.cd !== null && resolvedDir(cwd, parsed.cd)) || cwd;
  return parsed.segments
    .filter((s) => !s.opaque && program(s.argv[0]) === 'bd')
    .map((s) => {
      const tokens = s.argv.slice(1);
      const dirFlag = directoryFlag(tokens);
      return { tokens, dir: (dirFlag !== null && resolvedDir(base, dirFlag)) || base };
    });
}

/* The first policy violation in one bd invocation, judged by the kit config of the store it targets:
 * the id rules need idFormat 'bw'; the acceptance rule follows requireAcceptance (bw-ruga). */
function violation(tokens, config) {
  const bw = config.idFormat === 'bw';
  const create = createOf(tokens);
  if (create) {
    const { id, parent, type, acceptance } = create;
    if (bw && id === null && parent === null) return { message: '`bd create` needs --id <bw-xxxx>.', rule: 'missing-id' };
    // A shell expansion ($ID, $(bd-id.js), `...`) can't be checked statically;
    // the documented usage is exactly `--id "$(node .../bd-id.js)"`.
    if (bw && id !== null && !/[$`]/.test(id) && !isValidId(id)) {
      return {
        message: `--id "${id}" is not conformant (bw- + 4 letters from a-z minus o,l,i; child ids end in .<integer>).`,
        rule: 'invalid-id-format',
      };
    }
    // bw-jqjb: a bead is born with acceptance criteria, for the types requireAcceptance names
    // (bw-ruga). A shell expansion ("$AC") can't be read statically and counts as present, as for --id.
    if (acceptanceRequirement(config)(type) && (acceptance === null || (!/[$`]/.test(acceptance) && acceptance.trim() === ''))) {
      return { message: '`bd create` needs a non-empty --acceptance "<criteria>" (or --acceptance-file).', rule: 'missing-acceptance' };
    }
    // No outcome type or outcome layer above epics (docs/decisions.md "No outcome layer; epics end
    // in a demo and close on a human yes"): only built-in Beads types are used.
    if (bw && type && type.toLowerCase() === 'outcome') {
      return {
        message:
          '--type outcome is not used here: there is no outcome layer above epics (see docs/decisions.md, "No outcome layer; epics end in a demo and close on a human yes").',
        rule: 'outcome-type',
      };
    }
  }
  const bypass = bw ? uncontrolledCreatorOf(tokens) : null;
  if (bypass) {
    return { message: `${bypass} cannot take an --id; create beads one at a time with \`bd create --id\`.`, rule: 'uncontrolled-creator' };
  }
  return null;
}

function main() {
  const input = readStdinJson() || {};
  const command = input.tool_input && input.tool_input.command;
  const cwd = path.resolve(input.cwd || process.cwd());
  let v = null;
  for (const { tokens, dir } of bdInvocations(command, input.tool_name, cwd)) {
    // each rule enforces only where the targeted repo's kit config asks for it (see violation)
    const found = violation(tokens, readKitConfig(dir));
    if (found) {
      v = found;
      break;
    }
  }
  if (!v) return;

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: withRule(
        v.rule === 'missing-acceptance' ? v.message : `${v.message} Generate an id with: node .claude/kit/hooks/bd-id.js`,
        GUARD,
        v.rule,
      ),
    },
  }));
}

main();
