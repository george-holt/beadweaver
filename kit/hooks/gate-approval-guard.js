#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit): a Claude session
 * cannot loosen a gate (bw-uvke.8, decision D2). Two rules:
 *
 *   gate-metadata   `bd update` / `bd create` that names metadata gate_override, gate_approval or
 *                   review_approval (--set-metadata k=v, --metadata '{"k":..}' or @file.json). merge-gate.js
 *                   reads review_approval, and the gate resolver reads the other two, so a session that
 *                   could write them could approve its own work past a gate. Also session_boundary
 *                   (bw-dhns.6): only Beadweaver says what bounded a session's writes;
 *   gate-settings   any write to <BEADWEAVER_HOME or ~/.beadweaver>/settings.json or
 *                   <that>/projects/<key>/settings.json (or the older projects/*.json): the Edit/Write/MultiEdit/NotebookEdit tools, and a shell
 *                   redirect (>, >>), tee, cp, mv, rm, sed -i, Set-Content, Add-Content, Out-File,
 *                   Remove-Item ... whose target is one of them. These files hold the user's gate policy.
 *
 * Only a human loosens a gate, from the Gates page or the bead panel. The cockpit writes both from the
 * extension host, which no Claude hook sees, so it is never blocked. Reads (bd show, cat) are untouched.
 * The repo layer needs no guard: it takes effect only once it lands on main (bw-mjzh.9).
 *
 * Pattern-based like process-kill-guard.js: commands are split at ; && || and newlines outside quotes
 * (lib/shell.js splitCommandText, pipes kept whole so `| tee <path>` is judged with its segment), and
 * `bash -c`, `powershell -Command`, `pwsh -c`, `cmd /c` are unwrapped. Anything it cannot judge is
 * allowed. Not caught: another interpreter writing the file (node -e, python), a path built in a
 * variable, a --metadata @file whose file does not exist yet, `bd import`/`bd sql`.
 *
 * See kit/POLICY.md, "Gate-approval guard".
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { readStdinJson, getSessionId } = require('./lib/bd-common');
const { sessionBoundary } = require('./lib/session-boundary');
const { splitCommandText } = require('./lib/shell');
const { withRule } = require('./lib/rule-id');

const GUARD = 'gate-approval-guard';
const PROTECTED_KEYS = /gate_override|gate_approval|review_approval|session_boundary/;
const SETTINGS_TAIL = String.raw`(?:settings\.json|projects/[^/\s"'|;&<>]+\.json|projects/[^/\s"'|;&<>]+/settings\.json)`;

const slashes = (p) => String(p).replace(/\\/g, '/');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The regexp matching a protected file named anywhere in text/path (slashes normalized), global, case-insensitive. */
function protectedPathRegExp() {
  const roots = ['\\.beadweaver'];
  if (process.env.BEADWEAVER_HOME) roots.push(escapeRe(slashes(process.env.BEADWEAVER_HOME).replace(/\/+$/, '')));
  return new RegExp(`(?:${roots.join('|')})/${SETTINGS_TAIL}`, 'gi');
}

function expandHome(p) {
  return /^~(?=[\\/]|$)/.test(p) ? path.join(os.homedir(), p.slice(1)) : p;
}

/** Whether the Edit/Write target is a protected settings file. */
function isProtectedFile(file) {
  if (typeof file !== 'string' || !file) return false;
  const resolved = slashes(path.resolve(expandHome(file)));
  const re = protectedPathRegExp();
  const m = re.exec(resolved);
  return m !== null && m.index + m[0].length === resolved.length;
}

function tokenize(text) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(text))) tokens.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return tokens;
}

const PREFIXES = new Set(['&', '.', '(', '{', 'sudo', 'command', 'exec', 'nohup', 'env', 'wsl', 'time']);
function dropPrefixes(tokens) {
  let i = 0;
  while (i < tokens.length && (PREFIXES.has(tokens[i].toLowerCase()) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]))) i++;
  return tokens.slice(i);
}

function verbOf(token) {
  return path.posix.basename(slashes(token).replace(/^[({]+/, '')).toLowerCase().replace(/\.(?:exe|cmd)$/, '');
}

const SHELL_WRAPPER = /^\s*(?:&\s*)?(?:\S*[\\/])?(?:powershell|pwsh|bash|sh|cmd)(?:\.exe)?\s(?:.*?\s)??(?:-c|-command|\/c|\/k)\s+(.*)$/is;
const stripQuotes = (s) => s.replace(/^(['"])(.*)\1$/s, '$2');

// --- gate-metadata ----------------------------------------------------------------

const BD_GLOBAL_WITH_VALUE = new Set(['-C', '--directory', '--db', '--database', '--actor', '--dolt-auto-commit', '--mem-profile']);

/** The bd subcommand of argv (after the command word), global flags skipped, or null. */
function bdSub(args) {
  for (let i = 0; i < args.length; i++) {
    if (BD_GLOBAL_WITH_VALUE.has(args[i])) i++;
    else if (!args[i].startsWith('-')) return { sub: args[i].toLowerCase(), args: args.slice(i + 1) };
  }
  return null;
}

/** `--metadata @file.json`: the file's text when it can be read relative to cwd, else ''. */
function metadataFileText(args, cwd) {
  let text = '';
  for (let i = 0; i < args.length; i++) {
    const m = /^--metadata(?:=(.*))?$/.exec(args[i]);
    if (!m) continue;
    const value = m[1] !== undefined ? m[1] : args[i + 1];
    if (typeof value === 'string' && value.startsWith('@')) {
      try {
        text += fs.readFileSync(path.resolve(cwd || process.cwd(), value.slice(1)), 'utf8');
      } catch {
        /* unreadable: cannot judge */
      }
    }
  }
  return text;
}

function judgeBd(args, cwd) {
  const s = bdSub(args);
  if (!s || (s.sub !== 'update' && s.sub !== 'create')) return null;
  const hit = s.args.map(String).concat(metadataFileText(s.args, cwd)).join(' ').match(PROTECTED_KEYS);
  return hit ? { rule: 'gate-metadata', what: `bd ${s.sub} sets ${hit[0]}` } : null;
}

// --- gate-settings (shell) --------------------------------------------------------

const WRITE_VERBS = new Set([
  'cp', 'mv', 'rm', 'del', 'erase', 'ri', 'rd', 'rmdir', 'ln', 'touch', 'truncate', 'dd', 'install', 'rename', 'ren',
  'copy', 'move', 'xcopy', 'robocopy', 'new-item', 'ni', 'copy-item', 'cpi', 'move-item', 'mi', 'remove-item',
  'rename-item', 'rni', 'clear-content', 'clc', 'set-content', 'sc', 'add-content', 'ac', 'out-file', 'tee', 'tee-object',
  'export-clixml', 'export-csv',
]);

const COPY_VERBS = new Set(['cp', 'copy', 'xcopy', 'robocopy', 'copy-item', 'cpi', 'install']);

/** Whether an unquoted `>` (a redirect, not the `>&` of 2>&1) lies before `index` in `text`. */
function redirectBefore(text, index) {
  let quote = null;
  for (let i = 0; i < index; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>' && text[i + 1] !== '&') return true;
  }
  return false;
}

function judgeShellSegment(segment) {
  const text = slashes(segment);
  const re = protectedPathRegExp();
  const match = re.exec(text);
  if (!match) return null;
  const tokens = dropPrefixes(tokenize(segment));
  const verbs = tokens.map(verbOf);
  const first = verbs[0];
  // A copy only writes its destination: the protected file as the lone first operand is a read.
  const operands = tokens.slice(1).filter((t) => !t.startsWith('-'));
  const copyRead = COPY_VERBS.has(first) && operands.length > 1 && slashes(operands[0]).toLowerCase().endsWith(match[0].toLowerCase());
  const writes =
    redirectBefore(text, match.index) ||
    (WRITE_VERBS.has(first) && !copyRead) ||
    verbs.some((v) => v === 'tee' || v === 'out-file' || v === 'set-content' || v === 'add-content') ||
    (first === 'sed' && tokens.slice(1).some((t) => /^(?:-[A-Za-z]*i\S*|--in-place(?:=.*)?)$/.test(t)));
  return writes ? { rule: 'gate-settings', what: `a shell command writes ${match[0].replace(/^.*(?=\.beadweaver)/i, '~/')}` } : null;
}

/** The first violation in a shell `command`, as { rule, what }, or null. `settings: false` leaves gate-settings out. */
function judgeCommand(command, cwd, { settings = true } = {}) {
  if (typeof command !== 'string' || !command.trim()) return null;
  for (const { text } of splitCommandText(command, { pipe: false })) {
    const wrapped = SHELL_WRAPPER.exec(text);
    if (wrapped) {
      const inner = judgeCommand(stripQuotes(wrapped[1].trim()), cwd, { settings });
      if (inner) return inner;
    }
    const tokens = dropPrefixes(tokenize(text));
    if (tokens.length && verbOf(tokens[0]) === 'bd') {
      const hit = judgeBd(tokens.slice(1), cwd);
      if (hit) return hit;
    }
    const shellHit = settings && judgeShellSegment(text);
    if (shellHit) return shellHit;
  }
  return null;
}

function judgeEditPath(file) {
  return isProtectedFile(file) ? { rule: 'gate-settings', what: `the ${path.basename(String(file))} write tool target is a protected settings file` } : null;
}

function denyReason(hit) {
  const where = hit.rule === 'gate-metadata'
    ? 'the bead metadata gate_override, gate_approval, review_approval and session_boundary'
    : '~/.beadweaver/settings.json and ~/.beadweaver/projects/*.json';
  return `Denied, nothing ran: ${hit.what}. Only the user loosens a gate, from the Gates page or the bead panel ` +
    `(kit/POLICY.md, "Gate-approval guard"): a session cannot change ${where}, because that would let it approve ` +
    'its own work past a check. Leave it as it is; if a gate blocks this bead, say so in the handoff or ask the user ' +
    'at the prompt.';
}

function main() {
  const input = readStdinJson() || {};
  const tool = input.tool_name;
  const toolInput = input.tool_input || {};
  let hit = null;
  if (tool === 'Bash' || tool === 'PowerShell') hit = judgeCommand(toolInput.command, input.cwd);
  else if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') hit = judgeEditPath(toolInput.file_path);
  else if (tool === 'NotebookEdit') hit = judgeEditPath(toolInput.notebook_path);
  // bw-dhns.8: under an OS boundary the OS refuses a write of the settings files; only gate-metadata is left.
  if (hit && hit.rule === 'gate-settings' && sessionBoundary(getSessionId(input), input.cwd || process.cwd())) {
    hit = tool === 'Bash' || tool === 'PowerShell' ? judgeCommand(toolInput.command, input.cwd, { settings: false }) : null;
  }
  if (!hit) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: withRule(denyReason(hit), GUARD, hit.rule),
    },
  }));
}

if (require.main === module) main();

module.exports = { judgeCommand, judgeEditPath };
