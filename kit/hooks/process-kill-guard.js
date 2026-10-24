#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell): denies killing processes by image name when the name
 * covers Code, claude or node -- taskkill /IM (or /FI "IMAGENAME eq ..."), Stop-Process -Name,
 * Get-Process <name> | Stop-Process, pkill, killall, wmic ... delete/terminate -- and points to
 * killing by PID instead. Killing by PID is never touched.
 *
 * Why (bw-jbnb.2): on 2026-10-20 a session cleaned up a test run with a by-image-name taskkill of
 * Code.exe. Every VS Code process went with it, including the window hosting every dispatched
 * session's terminal, so nine sessions died at once and sat at dispatch-running for an hour. Each
 * of these names covers many unrelated processes (VS Code windows and the extension host, every
 * Claude session, every node tool), so there is no safe by-name kill of them from inside a session.
 *
 * Pattern-based, like bd-create-guard.js: the command is split into segments at ; && || & newlines
 * and substitutions, outside literal quoted text (lib/shell.js splitCommandText; pipelines are kept whole so Get-Process ... | Stop-Process is judged as one), and
 * `powershell -Command "..."`, `bash -c "..."` and `cmd /c ...` are unwrapped and judged again. A
 * false positive fails safe with a pointer to the PID form. Not caught: other interpreters (node -e,
 * python) killing by name, Invoke-CimMethod Terminate, a name held in a variable.
 */

const fs = require('fs');
const path = require('path');
const { readStdinJson } = require('./lib/bd-common');
const { splitCommandText } = require('./lib/shell');

const PROTECTED = ['code', 'claude', 'node'];
const GUARD = 'process-kill-guard';
const RULE = 'kill-by-name';

// Same tag format as bw-vzgs.1's kit/hooks/lib/rule-id.js ([rule:<guard>/<rule> kit:<sha7-or-src>]);
// inlined until that module lands, then this should call its withRule().
function kitVersion() {
  try {
    const text = fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim();
    if (text) return text.slice(0, 7);
  } catch {
    /* not installed -- running from kit/ source */
  }
  return 'src';
}

function stripQuotes(s) {
  return s.replace(/^(['"])(.*)\1$/s, '$2');
}

/** Whitespace-split, keeping quoted runs together, quotes removed. */
function tokenize(text) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(text))) tokens.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return tokens;
}

function globToRegExp(glob) {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 'i');
}

/** The protected name an exact or wildcard image name (taskkill /IM, Stop-Process -Name, killall) matches, or null. */
function matchesImage(name) {
  const n = path.basename(String(name).replace(/['"]/g, '').trim().replace(/\\/g, '/')).toLowerCase();
  if (!n) return null;
  if (/[*?]/.test(n)) {
    const re = globToRegExp(n);
    return PROTECTED.find((p) => re.test(p) || re.test(`${p}.exe`)) || null;
  }
  return PROTECTED.find((p) => n === p || n === `${p}.exe`) || null;
}

/** pkill matches its pattern as a regular expression anywhere in the process name. */
function matchesPattern(pattern) {
  let re;
  try {
    re = new RegExp(pattern, 'i');
  } catch {
    return PROTECTED.find((p) => p.includes(pattern.toLowerCase())) || null;
  }
  return PROTECTED.find((p) => re.test(p) || re.test(`${p}.exe`)) || null;
}

/** The command word, lower-cased, without its directory or .exe. */
function verbOf(token) {
  const bare = String(token).replace(/['"]/g, '').replace(/^[({]+/, '').replace(/\\/g, '/');
  return path.basename(bare).toLowerCase().replace(/\.exe$/, '');
}

const PREFIXES = new Set(['&', '.', '(', '{', 'sudo', 'command', 'exec', 'nohup', 'env', 'wsl', 'time', 'start', 'xargs']);

/** Drops call operators, sudo/env/wsl wrappers and VAR=value assignments in front of the command word. */
function dropPrefixes(tokens) {
  let i = 0;
  while (i < tokens.length && (PREFIXES.has(tokens[i].toLowerCase()) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]))) i++;
  return tokens.slice(i);
}

// `-Name`, `-ProcessName` and PowerShell's unambiguous prefixes of -Name (-n, -na, -nam), with an optional `:value`.
const NAME_PARAM = /^-(?:n|na|nam|name|processname)(?::(.*))?$/i;

function nameParamValues(tokens) {
  const values = [];
  for (let i = 0; i < tokens.length; i++) {
    const m = NAME_PARAM.exec(tokens[i]);
    if (!m) continue;
    const raw = m[1] !== undefined && m[1] !== '' ? m[1] : tokens[i + 1];
    if (raw !== undefined) values.push(...raw.split(',').map((v) => stripQuotes(v.trim())));
  }
  return values;
}

/** For one simple command (no pipeline): what it kills by protected name, or null. */
function judgeSimple(tokens) {
  const verb = verbOf(tokens[0] || '');
  const args = tokens.slice(1);
  if (verb === 'taskkill') {
    for (let i = 0; i < args.length; i++) {
      const flag = args[i].toLowerCase().replace(/^\/\/|^-/, '/');
      if (flag === '/im' && args[i + 1] && matchesImage(args[i + 1])) return `taskkill /IM ${args[i + 1]}`;
      if (flag === '/fi' && args[i + 1]) {
        const m = /imagename\s+eq\s+(\S+)/i.exec(args[i + 1]);
        if (m && matchesImage(m[1])) return `taskkill /FI "${args[i + 1]}"`;
      }
    }
    return null;
  }
  if (verb === 'stop-process' || verb === 'spps' || verb === 'kill') {
    const hit = nameParamValues(args).find(matchesImage);
    return hit ? `${tokens[0]} -Name ${hit}` : null;
  }
  if (verb === 'pkill' || verb === 'killall') {
    const operands = args.filter((a) => !a.startsWith('-'));
    const hit = operands.find((a) => (verb === 'pkill' ? matchesPattern(a) : matchesImage(a)));
    return hit ? `${verb} ${hit}` : null;
  }
  if (verb === 'wmic') {
    const text = args.join(' ');
    if (!/\bprocess\b/i.test(text) || !/\b(?:delete|terminate)\b/i.test(text)) return null;
    const m = /\bname\s*=\s*['"]?([^'"\s]+)/i.exec(text);
    return m && matchesImage(m[1]) ? `wmic process where name=${m[1]}` : null;
  }
  return null;
}

// `powershell -Command "..."`, `pwsh -c ...`, `bash -c '...'`, `cmd /c ...`: the rest is judged as a command of its own.
const SHELL_WRAPPER = /^\s*(?:&\s*)?(?:\S*[\\/])?(?:powershell|pwsh|bash|sh|cmd)(?:\.exe)?\s(?:.*?\s)??(?:-c|-command|\/c|\/k)\s+(.*)$/is;

const GET_PROCESS = new Set(['get-process', 'gps', 'ps', 'pgrep']);
const STOP_PROCESS = /^(?:stop-process|spps|kill|taskkill)$/;
const PROTECTED_WORD = new RegExp(`(?:^|[^\\w-])(?:${PROTECTED.join('|')})(?:\\.exe)?(?![\\w-])`, 'i');

/** For one pipeline (a segment that may contain |): what it kills by protected name, or null. */
function judgePipeline(text) {
  const wrapped = SHELL_WRAPPER.exec(text);
  if (wrapped) {
    const inner = judgeCommand(stripQuotes(wrapped[1].trim()));
    if (inner) return inner;
  }
  const stages = splitCommandText(text, { orOr: false }).map((p) => p.text);
  for (const stage of stages) {
    const tokens = dropPrefixes(tokenize(stage));
    if (!tokens.length) continue;
    const hit = judgeSimple(tokens);
    if (hit) return hit;
  }
  // Get-Process <name> | ... | Stop-Process (or | ForEach-Object { $_.Kill() }): the name sits upstream.
  const getAt = stages.findIndex((s) => GET_PROCESS.has(verbOf(dropPrefixes(tokenize(s))[0] || '')));
  if (getAt < 0) return null;
  const stopAt = stages.findIndex(
    (s, i) => i > getAt && (STOP_PROCESS.test(verbOf(dropPrefixes(tokenize(s))[0] || '')) || /\.kill\(\)|\bstop-process\b/i.test(s)),
  );
  if (stopAt < 0) return null;
  const upstream = stages.slice(getAt, stopAt).join(' | ');
  return PROTECTED_WORD.test(upstream) ? `${upstream} | ${stages[stopAt]}` : null;
}

/** The first by-name kill of a protected process in `command`, described, or null. */
function judgeCommand(command) {
  if (typeof command !== 'string' || !command.trim()) return null;
  // Segments: ; && || & newlines, $( and backticks end a command; a single | joins a pipeline, kept
  // whole. Braces and parentheses are not split on, so `| ForEach-Object { $_.Kill() }` stays in its
  // pipeline; a leading ( or { is dropped with the prefixes instead. Quote-aware (lib/shell.js,
  // bw-vzgs.5): a quoted wrapper script stays whole and is unwrapped by judgePipeline.
  const segments = splitCommandText(command, { pipe: false, substitutions: true });
  for (const { text: segment } of segments) {
    const hit = judgePipeline(segment);
    if (hit) return hit;
  }
  return null;
}

function denyReason(what) {
  return (
    `Killing processes by name is denied here (${what}): Code, claude and node each cover many unrelated ` +
    'processes -- every VS Code window and the one hosting every dispatched session, every Claude session, ' +
    'every node tool -- so a by-name kill takes them all down (bw-jbnb.2: nine sessions died at once). ' +
    'Find the PID of the process you started (Get-Process code | Select-Object Id,StartTime,Path; ' +
    'tasklist /FI "IMAGENAME eq node.exe"; $! in bash) and kill by PID instead: taskkill /PID <pid>, ' +
    `Stop-Process -Id <pid>, kill <pid>. [rule:${GUARD}/${RULE} kit:${kitVersion()}]`
  );
}

function main() {
  const input = readStdinJson() || {};
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return;
  const what = judgeCommand(input.tool_input && input.tool_input.command);
  if (!what) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: denyReason(what),
    },
  }));
}

if (require.main === module) main();

module.exports = { judgeCommand };
