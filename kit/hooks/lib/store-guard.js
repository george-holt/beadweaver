'use strict';

/*
 * Classification for bd-store-guard.js (bw-qtch): which commands and file
 * edits change the bead store's topology (where it lives, which Dolt server
 * serves it, which engine version reads it). Pure functions, no I/O.
 *
 * Pattern-based, not a full shell parse, same trade-off as bd-claim-guard.js:
 * a false positive is a denial with a pointer to the confirm command; a false
 * negative is an unguarded edge. A command is judged segment by segment
 * (split on && || | ; & newline and on grouping characters), with `cd x`,
 * control words, env/sudo/command/npx-style prefixes, `wsl`, eval, and
 * `bash -c "..."` wrappers peeled off first, so the leading `cd <path> &&`
 * form and the PowerShell forms classify like the plain ones. Matching is
 * case-insensitive and skips flag values (`bd --db x dolt stop`).
 *
 * Each classification returns { label, what }: `label` is the unit a human
 * confirms (and what the confirm script records), `what` is the prose for the
 * denial.
 */

const path = require('path');
const os = require('os');

const SHELL_WRAPPER = /^(?:\S*[\\/])?(?:bash|sh|zsh|pwsh|powershell|cmd)(?:\.exe)?\s+(?:-\S+\s+)*(?:-\w*c|-Command|\/c)\s+(.+)$/i;
const EVALUATOR = /^(?:eval|iex|invoke-expression)\s+(.+)$/i;
const NAV = /^(cd|chdir|pushd|popd|Set-Location|sl|Push-Location|Pop-Location)(\s|$)/i;
const CONTROL_WORD = /^(?:if|then|else|elif|do|while|until|fi|done|!)\s+/i;
const PREFIX_WORD = /^(?:command|sudo|nohup|time|exec|builtin)\s+(?:-\S+\s+)*/i;
const WRITE_SQL = /\b(insert|update|delete|drop|alter|create|truncate|replace|rename|grant|revoke|call|set|load)\b|dolt_(commit|reset|checkout|merge|push|pull|branch|remote|gc|clean|add)/i;

const BD_COMMANDS = new Set(['config', 'dolt', 'migrate', 'doctor', 'bootstrap', 'init', 'import', 'restore', 'admin', 'purge', 'rename-prefix']);
const DOLT_VERBS = new Set(['sql', 'sql-server', 'gc', 'push', 'pull', 'reset', 'checkout', 'commit', 'clone', 'init', 'merge', 'rebase', 'remote', 'clean']);
const BD_DOLT_MUTATING = new Set(['set', 'stop', 'killall', 'start', 'commit', 'remote', 'clean']);
const WRITE_PROGRAMS = new Set([
  'sed', 'cp', 'mv', 'rm', 'tee', 'echo', 'printf', 'touch', 'truncate', 'dd', 'install', 'ln',
  'set-content', 'add-content', 'out-file', 'remove-item', 'copy-item', 'move-item', 'new-item', 'clear-content', 'rename-item',
  'ri', 'del', 'erase', 'copy', 'move', 'ren', 'rd', 'rmdir', 'sc', 'ac', 'ni', 'cpi', 'mi',
]);
const REMOVING_PROGRAMS = new Set(['rm', 'mv', 'remove-item', 'move-item', 'rd', 'rmdir', 'del', 'ri', 'mi']);
const STORE_FILE_TARGET = /\.beads[\\/](config\.yaml|metadata\.json|dolt)\b/i;
const STORE_DIR_TARGET = /\.beads(?=\s|$|['"])/i;

function stripQuotes(s) {
  return s.replace(/^['"]+|['"]+$/g, '');
}

/* Drop whole quoted spans so a redirect-detecting regex never fires on a
 * character (e.g. the '>' of '->') that only appears inside a quoted
 * argument, such as a --reason string. */
function dropQuotedSpans(s) {
  return s.replace(/"[^"]*"|'[^']*'/g, '');
}

function splitSegments(command) {
  return command
    .replace(/\$\(|[`(){}]/g, ';')
    .split(/&&|\|\||\||;|\r?\n|(?<!&)&(?!&)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* Peel wrappers off one segment; returns { skip }, { inner } (a whole command
 * string to classify recursively) or { segment }. */
function peel(segment) {
  let s = segment;
  if (NAV.test(s)) return { skip: true };
  for (let guard = 0; guard < 12; guard += 1) {
    const before = s;
    s = s.replace(CONTROL_WORD, '').replace(PREFIX_WORD, '');
    const env = /^(?:env\s+(?:-\S+\s+)*)?[A-Za-z_][A-Za-z0-9_]*=\S*\s+(.*)$/.exec(s) || /^env\s+(?:-\S+\s+)*(.+)$/i.exec(s);
    if (env) s = env[1];
    const wsl = /^wsl(?:\.exe)?\s+(?:-\S+\s+(?!bd\b|dolt\b)\S+\s+|-\S+\s+)*(?:--\s+)?(.+)$/i.exec(s);
    if (wsl) s = wsl[1];
    const npx = /^npx(?:\.cmd)?\s+(?:-\S+\s+)*(.+)$/i.exec(s);
    if (npx) s = npx[1].replace(/^@beads\/bd(?:@\S+)?/i, 'bd');
    if (s === before) break;
  }
  const evaluator = EVALUATOR.exec(s);
  if (evaluator) return { inner: stripQuotes(evaluator[1].trim()) };
  const wrapper = SHELL_WRAPPER.exec(s);
  if (wrapper) return { inner: stripQuotes(wrapper[1].trim()) };
  return { segment: s };
}

function tokens(segment) {
  return segment.match(/"[^"]*"|'[^']*'|\S+/g) || [];
}

function baseName(token) {
  return stripQuotes(token).split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
}

/* Lower-cased positional words after the program name, with the flag set.
 * A leading positional that directly follows a flag and is not itself a known
 * command word is a flag value (`bd --db x dolt stop`) and is dropped. */
function parseArgs(toks, knownCommands) {
  const positionals = [];
  const flags = [];
  let afterFlag = false;
  for (const t of toks.slice(1)) {
    const w = stripQuotes(t);
    if (w.startsWith('-')) {
      flags.push(w.toLowerCase());
      afterFlag = !w.includes('=');
    } else {
      const lw = w.toLowerCase();
      if (!(positionals.length === 0 && afterFlag && !knownCommands.has(lw))) positionals.push(lw);
      afterFlag = false;
    }
  }
  return { positionals, flags };
}

function classifyBd(toks) {
  const { positionals: p, flags } = parseArgs(toks, BD_COMMANDS);
  const [a, b, c] = p;
  if (a === 'config' && (b === 'set' || b === 'unset') && /^dolt\./i.test(c || '')) {
    return { label: 'bd config set dolt.*', what: `\`bd config ${b} ${c}\` changes how the bead store's Dolt server is addressed` };
  }
  if (a === 'dolt' && BD_DOLT_MUTATING.has(b)) {
    return { label: `bd dolt ${b}`, what: `\`bd dolt ${b}\` reconfigures, starts or stops the Dolt server every session shares` };
  }
  if (a === 'migrate') return { label: 'bd migrate', what: '`bd migrate` rewrites the bead store in place' };
  if (a === 'doctor' && flags.some((f) => /^--fix\b/.test(f) || f === '-f')) {
    return { label: 'bd doctor --fix', what: '`bd doctor --fix` applies store-wide repairs' };
  }
  if (['bootstrap', 'init', 'import', 'restore', 'admin', 'purge', 'rename-prefix'].includes(a)) {
    return { label: `bd ${a}`, what: `\`bd ${a}\` creates, replaces or rewrites the bead store` };
  }
  if (a === 'dolt' && b === 'push') {
    return { label: 'bd dolt push', what: '`bd dolt push` after a migration in this session publishes the migrated store', afterMigrate: true };
  }
  return null;
}

function classifyDolt(toks, wholeCommand) {
  const { positionals: p } = parseArgs(toks, DOLT_VERBS);
  const verb = p[0];
  if (!DOLT_VERBS.has(verb)) return null;
  if (verb !== 'sql') return { label: `dolt ${verb}`, what: `\`dolt ${verb}\` changes a Dolt database or server directly` };
  const hasQuery = toks.some((t) => /^(-q|--query|-x|--file|-f)$/i.test(stripQuotes(t)) || /^--query=/.test(t));
  if (!hasQuery) {
    return { label: 'dolt sql (unknown query)', what: '`dolt sql` without -q reads its statements from elsewhere, so it cannot be told apart from a write' };
  }
  if (WRITE_SQL.test(wholeCommand.slice(wholeCommand.search(/\bsql\b/i) + 3))) {
    return { label: 'dolt sql write', what: '`dolt sql` with a write statement changes the bead store directly' };
  }
  return null;
}

function classifyInstall(program, toks) {
  if (!['winget', 'npm', 'pnpm', 'yarn', 'scoop', 'choco', 'brew'].includes(program)) return null;
  const { positionals: p } = parseArgs(toks, new Set());
  const sub = (p[0] || '').toLowerCase();
  if (!['install', 'i', 'add', 'upgrade', 'update', 'up', 'uninstall', 'remove'].includes(sub)) return null;
  const rest = toks.slice(1).map(stripQuotes).join(' ');
  if (/@beads\/bd\b|\bdolt\b/i.test(rest)) {
    return { label: 'install dolt/bd', what: `\`${program} ${sub}\` of dolt or @beads/bd changes the engine every session shares` };
  }
  return null;
}

/* A shell command that writes to, moves or deletes a store config file or the
 * store directory itself. Reads (cat, grep) are not matched. */
function classifyShellWrite(program, segment) {
  const stripped = dropQuotedSpans(segment).replace(/\d*>&\d+|\d*>>?\s*(?:\/dev\/null|nul)\b/gi, '');
  const writes = WRITE_PROGRAMS.has(program) || /(?:^|[^<>])>/.test(stripped);
  if (!writes) return null;
  const touches = STORE_FILE_TARGET.test(segment) || (REMOVING_PROGRAMS.has(program) && STORE_DIR_TARGET.test(segment));
  if (!touches) return null;
  return { label: 'shell write to .beads store', what: 'this command writes to, moves or deletes the bead store config or data directory' };
}

/* Classify one command string; returns [{label, what, afterMigrate?}, ...]. */
function classifyCommand(command, depth = 0) {
  const found = [];
  if (!command || depth > 3) return found;
  for (const raw of splitSegments(command)) {
    const peeled = peel(raw);
    if (peeled.skip) continue;
    if (peeled.inner !== undefined) {
      found.push(...classifyCommand(peeled.inner, depth + 1));
      continue;
    }
    const toks = tokens(peeled.segment);
    if (toks.length === 0) continue;
    const program = baseName(toks[0]);
    let hit = null;
    if (program === 'bd') hit = classifyBd(toks);
    else if (program === 'dolt') hit = classifyDolt(toks, command);
    else hit = classifyInstall(program, toks);
    if (!hit) hit = classifyShellWrite(program, peeled.segment);
    if (hit) found.push(hit);
  }
  return found;
}

/* True if any write segment of `command` (same peeling as classifyCommand) mentions `target`
 * (a RegExp). Reads (cat, grep) are not matched. Used by the claim guard for the kit paths. */
function writesMatching(command, target, depth = 0) {
  if (!command || depth > 3) return false;
  for (const raw of splitSegments(command)) {
    const peeled = peel(raw);
    if (peeled.skip) continue;
    if (peeled.inner !== undefined) {
      if (writesMatching(peeled.inner, target, depth + 1)) return true;
      continue;
    }
    const toks = tokens(peeled.segment);
    if (toks.length === 0) continue;
    const stripped = dropQuotedSpans(peeled.segment).replace(/\d*>&\d+|\d*>>?\s*(?:\/dev\/null|nul)\b/gi, '');
    const writes = WRITE_PROGRAMS.has(baseName(toks[0])) || /(?:^|[^<>])>/.test(stripped);
    if (writes && target.test(peeled.segment)) return true;
  }
  return false;
}

function normalize(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

/* Edit/Write targets: the store's config files. */
function classifyEditPath(filePath) {
  if (!filePath) return null;
  const n = normalize(filePath);
  if (/\/\.beads\/(config\.yaml|metadata\.json)$/i.test(n)) {
    return { label: `edit ${n}`, what: `${n} decides where the bead store lives and which Dolt server serves it` };
  }
  return null;
}

module.exports = { classifyCommand, classifyEditPath, writesMatching, home: normalize(os.homedir()) };
