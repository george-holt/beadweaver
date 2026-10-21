'use strict';

/*
 * Shared shell parser for the guards (bw-vzgs.4). Turns a Bash command string into a flat
 * list of the simple commands it actually runs -- unquoted argv, redirects, the leading `cd`
 * target -- using a real bash grammar (the vendored `unbash` parser, ./vendor/unbash.cjs)
 * instead of the regex/segment-splitting each guard previously hand-rolled (store-guard.js,
 * claim-guard, etc. keep their own classifiers for now; they adopt this module one at a time
 * in later beads). See kit/POLICY.md, "Shared shell parser", for why unbash was chosen and
 * what the trial ruled out.
 *
 * parseCommand(command, toolName) returns null for anything but `toolName === 'Bash'`
 * (PowerShell has no npm parser worth vendoring -- see the POLICY.md Why) or for a command
 * unbash cannot parse at all. Otherwise it returns { segments, cd }:
 *
 *   - segments: one entry per simple command that would actually run, in source order,
 *     flattened out of &&/||/|/;/newline/`if`/`for`/`while`/subshells/functions/etc., AND out
 *     of `bash -c`/`sh -c`/`zsh -c` (re-parsed recursively) and `$(...)`/`<(...)`/`>(...)`
 *     (recursed into their nested script). Each segment is
 *     { argv, env, redirects, cd, opaque }:
 *       - argv: the command name and its arguments, quotes already resolved (a quoted
 *         `"a && b"` is one argv entry, never split on the operator inside it).
 *       - env: `NAME=value` prefix assignments for this command (`FOO=bar cmd`), kept out of
 *         argv so argv[0] is always the program actually spawned.
 *       - redirects: `{ fd, op, target }` per redirection; `target` is unquoted text exactly
 *         as written (so `2>&1`'s target is the string "1", a descriptor dup, not a path --
 *         telling that apart from a real `>` into a path is the caller's job). A heredoc's
 *         body is never read for this: it is always excluded from argv and never re-parsed as
 *         a command, even when its text looks like one.
 *       - cd: this segment's target when argv[0] is literally `cd`, else null. Only
 *         segments[0].cd is "the leading cd target" a caller should treat as a cwd change;
 *         later segments report their own `cd` too but a caller deciding "is this confined to
 *         one directory" should look only at the first (bd-claim-guard.js's existing
 *         leadingNavigationTarget convention).
 *       - opaque: true for `eval ...` and `node -e`/`node --eval ...` -- deliberately NOT
 *         parsed further (arbitrary code, not shell syntax); a caller should treat an opaque
 *         segment as "could do anything", not scan its argv for safety.
 *   - cd: convenience alias for segments[0]'s cd (null if there is no first segment or it
 *     isn't a `cd`).
 *
 * isHelpOnly(argv) is true when argv asks for help (`--help` or `-h` anywhere), for guards
 * that must not treat `<gated verb> --help` as if the verb actually ran (bw-tbvr).
 */

const { parse } = require('./vendor/unbash.cjs');

function wordValue(word) {
  return word.value;
}

function assignmentValueText(assignment) {
  const value = assignment.value;
  if (value.type === 'ArrayValue') {
    return `(${value.elements.map(wordValue).join(' ')})`;
  }
  return wordValue(value);
}

function assignmentArgText(assignment) {
  return `${assignment.name}${assignment.append ? '+=' : '='}${assignmentValueText(assignment)}`;
}

function basenameNoExt(p) {
  const base = p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  return base;
}

const DEFAULT_FD = {
  '<': 0,
  '<>': 0,
  '<&': 0,
  '<<<': 0,
  '<<': 0,
  '<<-': 0,
  '>': 1,
  '>>': 1,
  '>|': 1,
  '>&': 1,
  '&>': 1,
  '&>>': 1,
};

function descriptorFd(descriptor, operator) {
  if (descriptor) {
    if (descriptor.type === 'FileDescriptor') return descriptor.value;
    if (descriptor.type === 'FileDescriptorVariable') return descriptor.name;
  }
  return DEFAULT_FD[operator];
}

function redirectInfo(redirect) {
  const fd = descriptorFd(redirect.descriptor, redirect.operator);
  if (redirect.type === 'HereDoc') {
    // The body is deliberately never surfaced here: it is literal stdin data, not argv, and
    // never re-parsed as a command even when its text looks like a gated verb.
    return { fd, op: redirect.operator, target: undefined };
  }
  return { fd, op: redirect.operator, target: redirect.target ? wordValue(redirect.target) : undefined };
}

function isOpaque(argv) {
  const prog = basenameNoExt(argv[0] || '');
  if (prog === 'eval') return true;
  if (prog === 'node' || prog === 'nodejs') {
    return argv.slice(1).some((a) => a === '-e' || a === '--eval' || /^--eval=/.test(a));
  }
  return false;
}

function shCScriptArgument(argv) {
  const prog = basenameNoExt(argv[0] || '');
  if (prog !== 'bash' && prog !== 'sh' && prog !== 'zsh') return undefined;
  const i = argv.indexOf('-c');
  if (i === -1 || i + 1 >= argv.length) return undefined;
  return argv[i + 1];
}

function buildSegment(cmd) {
  const env = [];
  for (const p of cmd.prefix) {
    if (p.type === 'Assignment') env.push({ name: p.name, value: assignmentValueText(p) });
  }
  const argv = [];
  if (cmd.name) argv.push(wordValue(cmd.name));
  for (const a of cmd.args) {
    argv.push(a.type === 'Assignment' ? assignmentArgText(a) : wordValue(a));
  }
  const redirects = cmd.redirects.map(redirectInfo);
  const cd = argv[0] === 'cd' ? (argv[1] !== undefined ? argv[1] : null) : null;
  return { argv, env, redirects, cd, opaque: isOpaque(argv) };
}

// -- recursing into $(...) / <(...) / >(...) found inside a command's own words --

function scanWordForNested(word, out) {
  if (!word || !word.parts) return;
  for (const part of word.parts) scanPartForNested(part, out);
}

function scanPartForNested(part, out) {
  switch (part.type) {
    case 'CommandExpansion':
    case 'ProcessSubstitution':
      if (part.script) walkScript(part.script, out);
      return;
    case 'DoubleQuoted':
    case 'LocaleString':
      for (const child of part.parts) scanPartForNested(child, out);
      return;
    case 'ExtendedGlob':
    case 'BraceExpansion':
      if (part.parts) for (const p of part.parts) scanPartForNested(p, out);
      return;
    case 'ParameterExpansion': {
      const op = part.operation;
      if (op) {
        if (op.operand) scanWordForNested(op.operand, out);
        if (op.pattern) scanWordForNested(op.pattern, out);
        if (op.replacement) scanWordForNested(op.replacement, out);
        if (op.offset) scanWordForNested(op.offset, out);
        if (op.length) scanWordForNested(op.length, out);
      }
      if (part.index) scanWordForNested(part.index, out);
      return;
    }
    default:
      return;
  }
}

function commandWords(cmd) {
  const words = [];
  if (cmd.name) words.push(cmd.name);
  for (const p of cmd.prefix) {
    if (p.type === 'Assignment') {
      if (p.value.type === 'ArrayValue') words.push(...p.value.elements);
      else words.push(p.value);
    }
  }
  for (const a of cmd.args) {
    if (a.type === 'Assignment') {
      if (a.value.type === 'ArrayValue') words.push(...a.value.elements);
      else words.push(a.value);
    } else {
      words.push(a);
    }
  }
  for (const r of cmd.redirects) {
    if (r.type !== 'HereDoc' && r.target) words.push(r.target);
  }
  return words;
}

function walkWordsForNesting(cmd, out) {
  for (const w of commandWords(cmd)) scanWordForNested(w, out);
}

// -- recursing through the statement/pipeline/compound-command tree --

function walkScript(script, out) {
  for (const stmt of script.commands) walkStatement(stmt, out);
}

function walkStatement(stmt, out) {
  walkPipelineOrAndOr(stmt.command, out);
}

function walkPipelineOrAndOr(node, out) {
  switch (node.type) {
    case 'AndOr':
    case 'Pipeline':
      for (const c of node.commands) walkPipelineOrAndOr(c, out);
      return;
    case 'Time':
    case 'Negation':
      if (node.command) walkPipelineOrAndOr(node.command, out);
      return;
    default:
      walkCommandNode(node, out);
  }
}

function walkBodyLike(body, out) {
  if (body.type === 'CompoundList') walkCompoundList(body, out);
  else if (body.type === 'Redirected') walkCommandNode(body, out);
  else walkCompoundCommand(body, out);
}

function walkCommandNode(node, out) {
  switch (node.type) {
    case 'Command':
      walkWordsForNesting(node, out);
      out.push(buildSegment(node));
      maybeReparseShC(out[out.length - 1], out);
      return;
    case 'Redirected':
      walkCompoundCommand(node.command, out);
      return;
    case 'Function':
      walkBodyLike(node.body, out);
      return;
    case 'Coproc':
      if (node.body.type === 'CompoundList') walkCompoundList(node.body, out);
      else walkCommandNode(node.body, out);
      return;
    default:
      walkCompoundCommand(node, out);
  }
}

function walkCompoundCommand(node, out) {
  switch (node.type) {
    case 'If':
      walkCompoundList(node.clause, out);
      walkCompoundList(node.then, out);
      if (node.else) {
        if (node.else.type === 'If') walkCompoundCommand(node.else, out);
        else walkCompoundList(node.else, out);
      }
      return;
    case 'For':
    case 'ArithmeticFor':
    case 'Select':
      walkCompoundList(node.body, out);
      return;
    case 'While':
      walkCompoundList(node.clause, out);
      walkCompoundList(node.body, out);
      return;
    case 'Subshell':
    case 'BraceGroup':
      walkCompoundList(node.body, out);
      return;
    case 'Case':
      for (const item of node.items) walkCompoundList(item.body, out);
      return;
    default:
      // TestCommand / ArithmeticCommand run no sub-commands.
      return;
  }
}

function walkCompoundList(list, out) {
  for (const stmt of list.commands) walkStatement(stmt, out);
}

function maybeReparseShC(segment, out) {
  const nestedSource = shCScriptArgument(segment.argv);
  if (nestedSource === undefined) return;
  let nestedScript;
  try {
    nestedScript = parse(nestedSource);
  } catch {
    return;
  }
  walkScript(nestedScript, out);
}

function parseCommand(command, toolName) {
  if (toolName !== 'Bash') return null;
  let script;
  try {
    script = parse(command);
  } catch {
    return null;
  }
  const segments = [];
  walkScript(script, segments);
  const cd = segments.length > 0 ? segments[0].cd : null;
  return { segments, cd };
}

function isHelpOnly(argv) {
  return argv.some((a) => a === '--help' || a === '-h');
}

module.exports = { parseCommand, isHelpOnly };
