'use strict';

/*
 * Which commands of an agent's shell call are checks, and the rewrite that runs them through the wrapper
 * (bw-mzwa, docs/design/checks.md "Session capture"; the spike that showed it works is bw-yqdj).
 *
 * A command is recognised when it is
 *   - a configured check command (the project's gateCommands), or a command starting with one;
 *   - a command that starts a recognised test runner (RUNNERS below);
 *   - a command matching a pattern the project declares (kit config `checkPatterns`: `*` matches any run of
 *     non-space characters, so `node kit/test/test-*.js` covers each test file).
 * Demo commands (`npm run demo:*`) and everything else (git, bd, ls) are not, unless the project declares them.
 *
 * planRewrite() reads the whole command and answers with the command to run instead, or null. It is null
 * (fail open: the command runs unchanged and unrecorded) whenever it is unsure:
 *   - the command cannot be read, or holds a substitution, a nested shell or an inline script;
 *   - a stage other than a check or a read-only companion (tail, grep, cd, git status, ...) is present. The
 *     rewrite is answered with permissionDecision "allow", which skips the user's permission prompt for the whole
 *     command, so it may only ever be given for a command whose every stage is known to be harmless;
 *   - a recognised stage's standard output goes to a file (the log would miss it).
 * Only the recognised stage is replaced. In `npm test 2>&1 | tail -n 3` the wrapper stands in for `npm test 2>&1`,
 * so the log is the unfiltered output and the agent's own `tail` filters the wrapper's summary.
 */

const { parseCommand, splitCommandText } = require('./shell');

const RUNNERS = [
  /^(?:npm|pnpm|yarn)\s+(?:test|t)(?:\s|$)/,
  /^(?:npm|pnpm|yarn)\s+run\s+(?:test\S*|check:\S*|lint\S*|compile(?::tests)?)(?:\s|$)/,
  /^node\s+(?:\S+\s+)*?--test(?:\s|$)/,
  /^node\s+(?:\.\/)?\S+\.test\.(?:js|cjs|mjs)(?:\s|$)/,
  /^(?:npx\s+)?(?:node\s+(?:\.\/)?node_modules\/(?:mocha\/bin\/mocha(?:\.js)?|typescript\/bin\/tsc|jest\/bin\/jest\.js|vitest\/vitest\.mjs)|mocha|jest|vitest|tsc|eslint|c8)(?:\s|$)/,
  /^(?:python[0-9.]*\s+-m\s+)?pytest(?:\s|$)/,
  /^(?:go|cargo|dotnet)\s+test(?:\s|$)/,
];

// Stages that cannot change anything, so a command made only of these and checks may be auto-approved.
const COMPANIONS = new Set([
  'cd', 'pushd', 'popd', 'pwd', 'echo', 'true', 'tail', 'head', 'grep', 'egrep', 'rg', 'wc', 'sort', 'uniq', 'cat', 'ls',
  'set-location', 'push-location', 'pop-location', 'select-object', 'select-string', 'measure-object', 'sort-object',
  'out-string', 'out-null', 'write-host', 'write-output',
]);
const READ_ONLY_GIT = new Set(['status', 'diff', 'log', 'show', 'rev-parse']);
const READ_ONLY_BD = new Set(['show', 'list', 'ready']);

function programName(word) {
  return (String(word || '').split(/[\\/]/).pop() || '')
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/, '');
}

function globToRegex(pattern) {
  const body = pattern
    .trim()
    .split('*')
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\S*');
  return new RegExp(`^${body}(?:\\s|$)`);
}

/** The words of a stage as one normalised string (a leading `./` and repeated spaces removed). */
const normalise = (text) => String(text).trim().replace(/\s+/g, ' ').replace(/^& /, '');

/**
 * Is `text` (one stage's command, redirects and env prefix removed) a check? Returns why (`configured`, `runner`,
 * `declared`) or null.
 */
function recognise(text, { gateCommands = [], patterns = [] } = {}) {
  const t = normalise(text);
  if (!t) return null;
  if (gateCommands.some((c) => c && (t === normalise(c) || t.startsWith(`${normalise(c)} `)))) return 'configured';
  if (patterns.some((p) => p && globToRegex(normalise(p)).test(t))) return 'declared';
  if (RUNNERS.some((re) => re.test(t))) return 'runner';
  return null;
}

/** Is this stage a read-only companion (tail, grep, cd, git status, ...)? */
function isCompanion(argv) {
  const prog = programName(argv[0]);
  if (COMPANIONS.has(prog)) return true;
  if (prog === 'git') return READ_ONLY_GIT.has(argv.slice(1).find((a) => !a.startsWith('-')));
  if (prog === 'bd') return READ_ONLY_BD.has(argv[1]);
  return false;
}

const NULL_TARGET = /^(?:\/dev\/null|nul|\$null)$/i;

/** A redirect that writes a file (not a descriptor dup such as 2>&1, not the null device). */
function writesFile(r) {
  if (!r.target || NULL_TARGET.test(r.target)) return false;
  if (!String(r.op).includes('>')) return false;
  return !(String(r.op).endsWith('&') || (r.op === '>&' && /^(?:\d+|-)$/.test(r.target)));
}

/** Stages of a Bash command: [{ text, argv, pos, end, unsafe }] or null when it cannot be read. */
function bashStages(command) {
  const parsed = parseCommand(command, 'Bash');
  if (!parsed) return null;
  if (parsed.segments.some((s) => s.nested || s.opaque)) return null;
  return parsed.segments.map((s) => ({
    argv: s.argv,
    text: s.argv.join(' '),
    pos: s.pos,
    end: s.end,
    fileRedirect: s.redirects.some(writesFile),
  }));
}

const PS_ESCAPE = /\$\(|`|<\(|\{|\}/;
const PS_FILE_REDIRECT = /(?:^|\s)(?:\d|\*)?>>?\s*(?!&|\$null\b|nul\b|\/dev\/null)\S/i;

/** Stages of a PowerShell command, from the quote-aware text split. */
function powershellStages(command) {
  if (PS_ESCAPE.test(command)) return null;
  const pieces = splitCommandText(command);
  const stages = [];
  let cursor = 0;
  for (const p of pieces) {
    const at = command.indexOf(p.text, cursor);
    if (at < 0) return null;
    cursor = at + p.text.length;
    // `$env:X = 'y'` and `$x = ...` are not commands; they are harmless stages of their own.
    const words = p.text.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) || [];
    const argv = words.map((w) => w.replace(/^(['"])(.*)\1$/, '$2'));
    // Descriptor dups (2>&1) and the null device are not file writes; take them out before looking for a redirect.
    const plain = p.text.replace(/\s\d?>&\d\b/g, ' ').replace(/\s\d?>>?\s*\$null\b/gi, ' ');
    stages.push({
      argv: argv[0] === '&' ? argv.slice(1) : argv,
      text: normalise(plain),
      pos: at,
      end: cursor,
      fileRedirect: PS_FILE_REDIRECT.test(` ${plain}`),
    });
  }
  return stages;
}

/**
 * The rewrite for `command`, or null.
 *   command   the agent's command text
 *   toolName  'Bash' or 'PowerShell'
 *   config    { gateCommands, patterns }
 *   wrap      (stageText, kind) => replacement text for that stage
 * Returns { command, stages } where `stages` lists each wrapped stage as { text, why }.
 */
function planRewrite(command, toolName, config, wrap) {
  if (typeof command !== 'string' || !command.trim()) return null;
  const stages = toolName === 'PowerShell' ? powershellStages(command) : bashStages(command);
  if (!stages || stages.length === 0) return null;
  const wrapped = [];
  for (const s of stages) {
    const why = s.argv.length ? recognise(s.text, config) : null;
    if (why) {
      if (s.fileRedirect) return null;
      wrapped.push({ ...s, why });
    } else if (!s.argv.length || s.fileRedirect || !isCompanion(s.argv)) {
      return null;
    }
  }
  if (wrapped.length === 0) return null;
  let out = '';
  let at = 0;
  for (const w of wrapped) {
    out += command.slice(at, w.pos) + wrap(command.slice(w.pos, w.end), w.why);
    at = w.end;
  }
  out += command.slice(at);
  return { command: out, stages: wrapped.map((w) => ({ text: command.slice(w.pos, w.end), why: w.why })) };
}

module.exports = { recognise, planRewrite, isCompanion, RUNNERS };
