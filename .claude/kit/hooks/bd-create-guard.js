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

const fs = require('fs');
const path = require('path');
const { readStdinJson } =require('./lib/bd-common');
const { readKitConfig, acceptanceRequirement } = require('./lib/kit-config');
const { isValidId, bdSegments, directoryFlag, createOf, acceptanceOf, uncontrolledCreatorOf } = require('./lib/bead-id');
const { parseCommand } = require('./lib/shell');
const { navTargetDir, nearestExistingDir } = require('./lib/store-guard');
const { withRule } = require('./lib/rule-id');
const { manualCriteria, criteriaOf, badReviewCriteria, claimWarnings, claimOf, REVIEW_SHAPE } = require('./lib/manual-criteria');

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
    // bw-vgab: bd's `decision` type is an architecture decision record. This repo keeps decisions in
    // docs/decisions/, and a question a human must answer is a task labelled human-only / needs-decision.
    if (bw && type && ['decision', 'dec', 'adr'].includes(type.toLowerCase())) {
      return {
        message:
          '--type decision is retired here (it is bd\'s ADR type and nothing in Beadweaver reads it): record a decision in docs/decisions/, and make a question the user must answer a task labelled human-only or needs-decision.',
        rule: 'decision-type',
      };
    }
  }
  const bypass = bw ? uncontrolledCreatorOf(tokens) : null;
  if (bypass) {
    return { message: `${bypass} cannot take an --id; create beads one at a time with \`bd create --id\`.`, rule: 'uncontrolled-creator' };
  }
  return null;
}

/* bw-jjmt: the acceptance text a create/update gives, from --acceptance or (when readable) --acceptance-file; null when absent
 * or not statically known (a shell expansion is allowed, as for --id). */
function acceptanceText(a, dir) {
  // a backtick pair around a command is usually literal text (single quotes, escapes); only an expansion is unknowable
  const dynamic = (x) => /\$[({A-Za-z_]/.test(x);
  if (a.acceptance !== null) return dynamic(a.acceptance) ? null : a.acceptance;
  if (a.acceptanceFile === null || dynamic(a.acceptanceFile)) return null;
  try {
    return fs.readFileSync(path.resolve(dir, a.acceptanceFile), 'utf8');
  } catch {
    return null;
  }
}

/* The first untagged-manual-criterion violation among the invocations, or null. Applies where the store's kit config says idFormat 'bw'
 * (this repo's bead policy). Tagged criteria are not judged (bw-xgfc). */
function manualViolation(invocations) {
  for (const { tokens, dir } of invocations) {
    if (readKitConfig(dir).idFormat !== 'bw') continue;
    const a = acceptanceOf(tokens);
    if (!a) continue;
    const text = acceptanceText(a, dir);
    if (text === null) continue;
    const { untagged } = manualCriteria(text);
    if (untagged.length > 0) {
      const u = untagged[0];
      return {
        rule: 'untagged-manual-criterion',
        message:
          `Denied, nothing ran: the criterion "${u.text}" reads as a manual step (it matches ${u.phrase}), and a dispatched session cannot do one. ` +
          'Rewrite it as an automated check: a named UI scenario (extest via createDemoRun, docs/testing.md) or an integration test that names the command it runs. ' +
          'If a user step is truly unavoidable, tag the criterion [review] (a user judgement before merge, at Merge) or [after-merge] (only possible once it has merged, judged in Review); ' +
          'a tagged criterion needs no confirmation: the user reviews it at the end.',
      };
    }
    // bw-xgfc: a tagged criterion ([review] / [after-merge]) is allowed as is; it is reviewed at the end.
    // bw-cwtp.5: but a [review] criterion must be a yes/no question with a "Yes if".
    const bad = badReviewCriteria(text);
    if (bad.length > 0) {
      return {
        rule: 'review-shape',
        message:
          `Denied, nothing ran: the criterion "${bad[0]}" is a [review] criterion with no question or no "Yes if". ` +
          `A [review] criterion is judged by the user at Merge, so it asks one yes/no question and says what yes looks like. Expected shape: ${REVIEW_SHAPE}`,
      };
    }
  }
  return null;
}

/* bw-cwtp.5: hard-to-read claims (long, or naming a file path or code identifier) are allowed with a warning. */
function claimWarningText(invocations) {
  const lines = [];
  for (const { tokens, dir } of invocations) {
    if (readKitConfig(dir).idFormat !== 'bw') continue;
    const a = acceptanceOf(tokens);
    const text = a && acceptanceText(a, dir);
    if (!text) continue;
    for (const c of criteriaOf(text)) {
      const why = claimWarnings(c);
      if (why.length > 0) lines.push(`- "${claimOf(c)}": ${why.join('; ')}`);
    }
  }
  if (lines.length === 0) return null;
  return withRule(
    'The create went ahead, but these criteria are hard for the person deciding to merge to read. State what a user sees or does in plain words, ' +
      'and put the file, test or command after " Checked by:" (docs/design/criteria-language.md):\n' + lines.join('\n'),
    GUARD,
    'hard-to-read-claim',
  );
}

function main() {
  const input = readStdinJson() || {};
  const command = input.tool_input && input.tool_input.command;
  const cwd = path.resolve(input.cwd || process.cwd());
  let v = null;
  const invocations = bdInvocations(command, input.tool_name, cwd);
  for (const { tokens, dir } of invocations) {
    // each rule enforces only where the targeted repo's kit config asks for it (see violation)
    const found = violation(tokens, readKitConfig(dir));
    if (found) {
      v = found;
      break;
    }
  }
  if (!v) v = manualViolation(invocations);
  if (!v) {
    const warning = claimWarningText(invocations);
    if (warning) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: warning } }));
    }
    return;
  }

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: withRule(
        ['missing-acceptance', 'untagged-manual-criterion', 'review-shape'].includes(v.rule) ? v.message : `${v.message} Generate an id with: node .claude/kit/hooks/bd-id.js`,
        GUARD,
        v.rule,
      ),
    },
  }));
}

main();
