'use strict';

/*
 * Classification for bd-store-guard.js (bw-qtch): which commands and file
 * edits change the bead store's topology (where it lives, which Dolt server
 * serves it, which engine version reads it). Pure functions except
 * isProtectedTarget's config read and governingRoot's git call, both cached.
 *
 * Pattern-based, not a full shell parse, same trade-off as bd-claim-guard.js:
 * a false positive is a denial with a pointer to the confirm command; a false
 * negative is an unguarded edge. A command is judged segment by segment
 * (split on && || | ; & newline and on grouping characters, outside literal
 * quoted text -- lib/shell.js splitCommandText, bw-vzgs.5), with `cd x`,
 * control words, env/sudo/command/npx-style prefixes, `wsl`, eval, and
 * `bash -c "..."` wrappers peeled off first, so the leading `cd <path> &&`
 * form and the PowerShell forms classify like the plain ones. Matching is
 * case-insensitive and skips flag values (`bd --db x dolt stop`).
 *
 * bw-wxbb: a verb like `bd init` or `bd dolt stop` is classified regardless
 * of which store it would actually touch -- originally deliberate (the
 * incident this guard exists for, bw-akka, was about the one store every
 * concurrent session shares), but that made it deny identically against a
 * disposable scratch rig/city built for a hands-on spike, which is not the
 * resource this guard protects. classifyCommand now tracks the command's
 * effective target directory (a leading `cd <path>` per segment, plus bd's
 * own `-C`/`--directory` flag) and asks isProtectedTarget whether that
 * directory is actually one of this guard's protected roots -- this repo
 * (main checkout or any worktree), the user's home-level default store
 * (~/.claude, ~/.beads), or a root the repo's own config.json declares
 * (storeGuard.additionalProtectedRoots, e.g. a manual test workspace like
 * bw-demo -- never guessed at a hardcoded path). A target this guard cannot
 * resolve with confidence -- an unreliable nav target ($VAR, a backtick), or
 * a command that hops across a `wsl` boundary onto a different filesystem --
 * is NOT exempted: the hit stands exactly as before. Only a verb/path
 * combination PROVEN to land outside every protected root is let through;
 * classifyInstall's hits (winget/npm/... of dolt or @beads/bd) are never
 * gated by a directory at all, since installing the shared binary affects
 * every session on the machine regardless of cwd.
 *
 * Each classification returns { label, what }: `label` is the unit a human
 * confirms (and what the confirm script records), `what` is the prose for the
 * denial.
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const { repoRootOrNull, normalizePath, isPathInside } = require('./git-workspace');
const { readKitConfig, storeGuardConfig } = require('./kit-config');
const { splitCommandText, parseCommand } = require('./shell');
const { materializedRepoRoot } = require('./kit-location');

const SHELL_WRAPPER = /^(?:\S*[\\/])?(?:bash|sh|zsh|pwsh|powershell|cmd)(?:\.exe)?\s+(?:-\S+\s+)*(?:-\w*c|-Command|\/c)\s+(.+)$/i;
const EVALUATOR = /^(?:eval|iex|invoke-expression)\s+(.+)$/i;
const NAV = /^(cd|chdir|pushd|popd|Set-Location|sl|Push-Location|Pop-Location)(\s|$)/i;
// The subset of NAV that actually names a target (bw-wxbb) -- popd/Pop-Location
// restore a prior directory this guard cannot know, so they are never trusted.
const NAV_WITH_TARGET = /^(?:cd|chdir|pushd|Set-Location|sl|Push-Location)\s+(?:-(?:Path|LiteralPath)\s+)?(\S.*)$/i;
// A nav target this guard will not trust: an env/shell expansion could resolve
// to anywhere, including back into a protected root, so the ambient cwd is
// kept instead of silently relocating to an unverifiable path (fail-safe).
const UNRELIABLE_TARGET = /[$%`]/;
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

// This guard's own installed location is always the main checkout (run.js's
// guarantee), so repoRootOrNull(__dirname) names the one repo it protects.
// Memoized: it shells out to git, and the guard runs on every tool call.
let governingRootMemo;
const governingRoot = () =>
  governingRootMemo === undefined ? (governingRootMemo = materializedRepoRoot() || repoRootOrNull(__dirname)) : governingRootMemo;

/* storeGuard.additionalProtectedRoots from this repo's own config.json (bw-wxbb),
 * read from the governing root -- not from whatever directory is being judged,
 * since "which roots this guard protects" is a property of the repo the guard
 * belongs to, not of the target under test. */
function additionalProtectedRoots() {
  const start = governingRoot() || process.cwd();
  return storeGuardConfig(readKitConfig(start)).additionalProtectedRoots;
}

/*
 * True if `dir` is somewhere this guard actually needs to protect: this
 * repo's main checkout or any of its worktrees, the user's home-level
 * default store (~/.claude, ~/.beads), or a root the repo's own config.json
 * declares. Anywhere else is not protected, even if it happens to be its own
 * git repo -- a scratch rig/city usually is one, with nothing in common with
 * this repo. This is deliberately NOT bd-claim-guard.js's governsPath: that
 * predicate answers a different question ("could this possibly be this kit's
 * OWN path, under another name") and is fail-safe the other way -- a path
 * with no repo of its own defaults to governed there. Here, no repo of its
 * own (or a different repo entirely) means not protected: that is the whole
 * point of exempting a scratch target.
 *
 * `dir` may be a directory (an effective cwd) or a file-shaped path (a
 * resolved .beads-config token) that may not exist yet -- a brand-new
 * scratch rig's config.yaml, whose containing .beads/ may not exist either
 * (two levels: the file, then its directory). git cannot run inside a file,
 * so the probe walks up from `dir` to the nearest directory that actually
 * exists, capped at two hops -- enough for that file-two-levels-deep case
 * without walking so far that an entirely fabricated path still finds a
 * real ancestor (a filesystem/drive root always exists eventually; capping
 * the walk keeps that from masquerading as a confirmed target). If nothing
 * within that bound exists, the target cannot be confirmed to be anything
 * in particular, so it stays protected (fail-safe) rather than defaulting
 * to exempt.
 */
function nearestExistingDir(p, maxHops = 2) {
  let dir = path.resolve(p);
  for (let hop = 0; hop <= maxHops; hop += 1) {
    let isDir = false;
    try {
      isDir = fs.statSync(dir).isDirectory();
    } catch {
      /* doesn't exist; keep walking up, within the hop budget */
    }
    // A filesystem/drive root always exists trivially, so reaching one
    // proves nothing about `p` -- it is not accepted as a confirming probe.
    if (isDir && dir !== path.parse(dir).root) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function isProtectedTarget(dir) {
  const probe = nearestExistingDir(dir);
  if (!probe) return true;
  // The home-level default store is protected by NAME, not only by what exists: on a machine with no ~/.claude yet
  // (a fresh Linux CI runner), the probe above walks up to ~ itself and would exempt a `cd ~/.claude`.
  const homeDir = normalize(os.homedir());
  const target = normalize(dir);
  if (isPathInside(`${homeDir}/.claude`, target) || isPathInside(`${homeDir}/.beads`, target)) return true;
  const governing = governingRoot();
  if (governing) {
    const root = repoRootOrNull(probe);
    if (root && normalizePath(root) === normalizePath(governing)) return true;
  }
  const home = normalize(os.homedir());
  if (isPathInside(`${home}/.claude`, probe) || isPathInside(`${home}/.beads`, probe)) return true;
  return additionalProtectedRoots().some((root) => isPathInside(root, probe));
}

// bd's own `-C`/`--directory` global flag (its CLI help: "-C, --directory ...
// Change to this directory before running the command, like git -C"). Only
// meaningful on a `bd` invocation; dolt's own flags are not resolved here.
function bdDirectoryFlag(toks) {
  for (let i = 1; i < toks.length; i += 1) {
    const w = stripQuotes(toks[i]);
    if (/^(?:-C|--directory)$/i.test(w) && toks[i + 1] !== undefined) return stripQuotes(toks[i + 1]);
    const eq = /^--directory=(.+)$/i.exec(w);
    if (eq) return stripQuotes(eq[1]);
  }
  return null;
}

function stripQuotes(s) {
  return s.replace(/^['"]+|['"]+$/g, '');
}

/* Drop whole quoted spans so a redirect-detecting regex never fires on a
 * character (e.g. the '>' of '->') that only appears inside a quoted
 * argument, such as a --reason string. */
function dropQuotedSpans(s) {
  return s.replace(/"[^"]*"|'[^']*'/g, '');
}

// bw-vzgs.5: the shared quote-aware splitter (lib/shell.js) instead of a regex split -- a $( ,
// backtick, paren or brace still ends a segment, but an operator inside literal quoted text no
// longer does, and the & of 2>&1 stays with its redirect.
function splitSegments(command) {
  return splitCommandText(dropHeredocBodies(command), { groups: true }).map((p) => p.text);
}

/*
 * bw-skdg: a heredoc body is stdin data, never a command, but inside a "$(...)" the text splitter
 * cuts it at every operator and newline and judges each line as one (a --description quoting
 * `cat .beads/metadata.json 2>&1`, or a stray apostrophe in "it's", read as a store write). Each
 * body is dropped, up to and including its terminator line -- but only when the real bash parser
 * reports exactly as many heredocs as the text markers found, so a `<<EOF` that is merely quoted
 * text can never hide the commands after it (fail-safe: the command is then split unchanged).
 */
const HEREDOC_MARKER = /<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|([A-Za-z_][\w-]*))/g;

function dropHeredocBodies(command) {
  if (!command || !command.includes('<<')) return command;
  const lines = command.split('\n');
  const kept = [];
  const pending = [];
  let markers = 0;
  for (const line of lines) {
    if (pending.length > 0) {
      const { delim, stripTabs } = pending[0];
      const bare = line.replace(/\r$/, '');
      if ((stripTabs ? bare.replace(/^\t+/, '') : bare) === delim) pending.shift();
      continue;
    }
    kept.push(line);
    for (const m of line.replace(/<<</g, '').matchAll(HEREDOC_MARKER)) {
      pending.push({ delim: m[2] ?? m[3] ?? m[4], stripTabs: m[1] === '-' });
      markers += 1;
    }
  }
  if (markers === 0 || pending.length > 0) return command;
  const parsed = parseCommand(command, 'Bash');
  if (!parsed) return command;
  const heredocs = parsed.segments.reduce((n, s) => n + s.redirects.filter((r) => r.op === '<<' || r.op === '<<-').length, 0);
  return heredocs === markers ? kept.join('\n') : command;
}

/* bw-skdg: whether a program invocation writes files by itself (a `>` redirect is judged
 * separately). sed only writes in place (-i / --in-place, alone or in a flag cluster like -ni) or
 * through a `w`/`W` command in its script; `sed -n 1,5p <file>` is a read. Its script's `w` is
 * matched loosely (any w right after a /, digit, $, ;, } or the script start), erring towards
 * "writes"; a `-f` script file cannot be read here, so it counts as a write too. */
function isWriteProgram(program, toks) {
  if (program !== 'sed') return WRITE_PROGRAMS.has(program);
  const args = toks.slice(1).map(stripQuotes);
  if (args.some((a) => /^-[a-zA-Z]*i/.test(a) || /^--in-place\b/.test(a) || /^-[a-zA-Z]*f/.test(a) || /^--file\b/.test(a))) return true;
  const scripts = [];
  for (let k = 0; k < args.length; k += 1) {
    if (args[k] === '-e' || args[k] === '--expression') scripts.push(args[k + 1] || '');
    else if (/^--expression=/.test(args[k])) scripts.push(args[k].slice('--expression='.length));
  }
  if (scripts.length === 0) {
    const first = args.find((a) => !a.startsWith('-'));
    if (first !== undefined) scripts.push(first);
  }
  return scripts.some((s) => /(?:^|[\/\d$;}\s])[wW]/.test(s));
}

/* A `>` that redirects output somewhere other than a descriptor dup or the null device, outside
 * quoted text. */
function hasPathRedirect(segment) {
  const stripped = dropQuotedSpans(segment).replace(/\d*>&\d+|\d*>>?\s*(?:\/dev\/null|nul)\b/gi, '');
  return /(?:^|[^<>])>/.test(stripped);
}

/* Peel wrappers off one segment; returns { skip, navTarget? }, { inner, crossFs? }
 * (a whole command string to classify recursively) or { segment, crossFs? }.
 * navTarget (bw-wxbb): the raw target of a leading-style nav segment, trusted
 * only when NAV_WITH_TARGET matches and the target isn't UNRELIABLE_TARGET.
 * crossFs (bw-wxbb): true once a `wsl` prefix was stripped -- the rest of this
 * segment (or an inner wrapper it resolves to) runs on a different filesystem
 * this guard cannot map a Windows cwd onto, so isProtectedTarget is never
 * asked about it; the hit stands as it did before this directory-awareness. */
function peel(segment) {
  let s = segment;
  if (NAV.test(s)) {
    const m = NAV_WITH_TARGET.exec(s);
    if (!m) return { skip: true };
    const target = stripQuotes(m[1].trim());
    if (UNRELIABLE_TARGET.test(target)) return { skip: true };
    return { skip: true, navTarget: fromMsysDrive(target) };
  }
  let crossFs = false;
  for (let guard = 0; guard < 12; guard += 1) {
    const before = s;
    s = s.replace(CONTROL_WORD, '').replace(PREFIX_WORD, '');
    const env = /^(?:env\s+(?:-\S+\s+)*)?[A-Za-z_][A-Za-z0-9_]*=\S*\s+(.*)$/.exec(s) || /^env\s+(?:-\S+\s+)*(.+)$/i.exec(s);
    if (env) s = env[1];
    const wsl = /^wsl(?:\.exe)?\s+(?:-\S+\s+(?!bd\b|dolt\b)\S+\s+|-\S+\s+)*(?:--\s+)?(.+)$/i.exec(s);
    if (wsl) {
      s = wsl[1];
      crossFs = true;
    }
    const npx = /^npx(?:\.cmd)?\s+(?:-\S+\s+)*(.+)$/i.exec(s);
    if (npx) s = npx[1].replace(/^@beads\/bd(?:@\S+)?/i, 'bd');
    if (s === before) break;
  }
  const evaluator = EVALUATOR.exec(s);
  if (evaluator) return { inner: stripQuotes(evaluator[1].trim()), crossFs };
  const wrapper = SHELL_WRAPPER.exec(s);
  if (wrapper) return { inner: stripQuotes(wrapper[1].trim()), crossFs };
  return { segment: s, crossFs };
}

// Git Bash's /c/x is C:/x.
function fromMsysDrive(target) {
  const drive = /^\/([a-zA-Z])\/(.*)$/.exec(target);
  return drive ? `${drive[1].toUpperCase()}:/${drive[2]}` : target;
}

/* bw-cwcq: the directory an already-unquoted literal nav target moves to from fromDir, or null
 * when it cannot be trusted -- an expansion (UNRELIABLE_TARGET), `~` or `-` (resolved by the
 * shell, not by path.resolve). Shared with bd-create-guard.js. */
function navTargetDir(fromDir, target) {
  if (!target || UNRELIABLE_TARGET.test(target) || /^[~-]/.test(target)) return null;
  return path.resolve(fromDir, fromMsysDrive(target));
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

/* bw-tbvr: `bd <verb> --help`/`-h` prints help and changes nothing. Only a bare token counts --
 * a quoted "--help" is an argument, the same rule as bead-id.js parseCreate (bw-bbmc). */
function classifyBd(toks) {
  if (toks.some((t) => t === '--help' || t === '-h')) return null;
  const { positionals: p, flags } = parseArgs(toks, BD_COMMANDS);
  const [a, b, c] = p;
  if (a === 'config' && (b === 'set' || b === 'unset') && /^dolt\./i.test(c || '')) {
    return { label: 'bd config set dolt.*', what: `\`bd config ${b} ${c}\` changes how the bead store's Dolt server is addressed`, rule: 'config-dolt' };
  }
  if (a === 'dolt' && BD_DOLT_MUTATING.has(b)) {
    return { label: `bd dolt ${b}`, what: `\`bd dolt ${b}\` reconfigures, starts or stops the Dolt server every session shares`, rule: 'dolt-server' };
  }
  if (a === 'migrate') return { label: 'bd migrate', what: '`bd migrate` rewrites the bead store in place', rule: 'migrate' };
  if (a === 'doctor' && flags.some((f) => /^--fix\b/.test(f) || f === '-f')) {
    return { label: 'bd doctor --fix', what: '`bd doctor --fix` applies store-wide repairs', rule: 'doctor-fix' };
  }
  if (['bootstrap', 'init', 'import', 'restore', 'admin', 'purge', 'rename-prefix'].includes(a)) {
    return { label: `bd ${a}`, what: `\`bd ${a}\` creates, replaces or rewrites the bead store`, rule: 'store-rewrite' };
  }
  if (a === 'dolt' && b === 'push') {
    return {
      label: 'bd dolt push',
      what: '`bd dolt push` after a migration in this session publishes the migrated store',
      afterMigrate: true,
      rule: 'dolt-push',
    };
  }
  return null;
}

function classifyDolt(toks, wholeCommand) {
  const { positionals: p } = parseArgs(toks, DOLT_VERBS);
  const verb = p[0];
  if (!DOLT_VERBS.has(verb)) return null;
  if (verb !== 'sql') return { label: `dolt ${verb}`, what: `\`dolt ${verb}\` changes a Dolt database or server directly`, rule: 'dolt-direct' };
  const hasQuery = toks.some((t) => /^(-q|--query|-x|--file|-f)$/i.test(stripQuotes(t)) || /^--query=/.test(t));
  if (!hasQuery) {
    return {
      label: 'dolt sql (unknown query)',
      what: '`dolt sql` without -q reads its statements from elsewhere, so it cannot be told apart from a write',
      rule: 'sql-unknown',
    };
  }
  if (WRITE_SQL.test(wholeCommand.slice(wholeCommand.search(/\bsql\b/i) + 3))) {
    return { label: 'dolt sql write', what: '`dolt sql` with a write statement changes the bead store directly', rule: 'sql-write' };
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
    return { label: 'install dolt/bd', what: `\`${program} ${sub}\` of dolt or @beads/bd changes the engine every session shares`, rule: 'install' };
  }
  return null;
}

/* A shell command that writes to, moves or deletes a store config file or the
 * store directory itself. Reads (cat, grep) are not matched. effectiveDir is
 * null for a cross-filesystem (wsl-crossed) segment -- then the old, ungated
 * text-only match is used, since there is no real path to resolve against
 * (bw-wxbb); otherwise the actual matched .beads-path TOKEN (not just the
 * ambient directory) is resolved and that resolved path is what is judged --
 * a literal absolute path argument elsewhere is still judged correctly even
 * when the ambient cwd differs from it. */
function classifyShellWrite(program, segment, effectiveDir) {
  const writes = isWriteProgram(program, tokens(segment)) || hasPathRedirect(segment);
  if (!writes) return null;
  const hit = {
    label: 'shell write to .beads store',
    what: 'this command writes to, moves or deletes the bead store config or data directory',
    rule: 'shell-write',
  };
  if (effectiveDir === null) {
    const touches = STORE_FILE_TARGET.test(segment) || (REMOVING_PROGRAMS.has(program) && STORE_DIR_TARGET.test(segment));
    return touches ? hit : null;
  }
  const storeTokens = tokens(segment).filter((t) => STORE_FILE_TARGET.test(t) || (REMOVING_PROGRAMS.has(program) && STORE_DIR_TARGET.test(t)));
  if (storeTokens.length === 0) return null;
  if (!isProtectedTarget(path.resolve(effectiveDir, stripQuotes(storeTokens[0])))) return null;
  // targets: every store path, for the guard to judge under an OS boundary (bw-dhns.8). A redirect may be glued to
  // its target (>../x): resolve the path, not the operator.
  return { ...hit, targets: storeTokens.map((t) => path.resolve(effectiveDir, stripQuotes(t.replace(/^(?:\d|&)?>>?\|?/, '')))) };
}

/* Classify one command string; returns [{label, what, afterMigrate?}, ...].
 * cwd (bw-wxbb) is the command's starting effective directory; it tracks a
 * leading `cd <path>` per segment (peel's navTarget) as the directory moves,
 * and is null once a segment crossed a `wsl` boundary (see peel's crossFs). */
function classifyCommand(command, cwd, depth = 0) {
  const found = [];
  if (!command || depth > 3) return found;
  let currentDir = cwd;
  for (const raw of splitSegments(command)) {
    const peeled = peel(raw);
    if (peeled.skip) {
      if (peeled.navTarget && currentDir !== null) currentDir = path.resolve(currentDir, peeled.navTarget);
      continue;
    }
    const dirForGating = peeled.crossFs ? null : currentDir;
    if (peeled.inner !== undefined) {
      found.push(...classifyCommand(peeled.inner, dirForGating, depth + 1));
      continue;
    }
    const toks = tokens(peeled.segment);
    if (toks.length === 0) continue;
    const program = baseName(toks[0]);
    let hit = null;
    if (program === 'bd') {
      hit = classifyBd(toks);
      if (hit && dirForGating !== null) {
        const dirFlag = bdDirectoryFlag(toks);
        const target = dirFlag != null ? path.resolve(dirForGating, dirFlag) : dirForGating;
        if (!isProtectedTarget(target)) hit = null;
      }
    } else if (program === 'dolt') {
      hit = classifyDolt(toks, command);
      if (hit && dirForGating !== null && !isProtectedTarget(dirForGating)) hit = null;
    } else {
      hit = classifyInstall(program, toks); // never gated: a machine-wide binary, not a store
    }
    if (!hit) hit = classifyShellWrite(program, peeled.segment, dirForGating);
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
    const writes = isWriteProgram(baseName(toks[0]), toks) || hasPathRedirect(peeled.segment);
    if (writes && target.test(peeled.segment)) return true;
  }
  return false;
}

function normalize(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

/* Edit/Write targets: the store's config files. bw-wxbb: gated by
 * isProtectedTarget too, so an Edit of a scratch rig's own .beads/config.yaml
 * is exempt the same way a shell command against it would be. */
function classifyEditPath(filePath) {
  if (!filePath) return null;
  const n = normalize(filePath);
  if (/\/\.beads\/(config\.yaml|metadata\.json)$/i.test(n) && isProtectedTarget(n)) {
    return { label: `edit ${n}`, what: `${n} decides where the bead store lives and which Dolt server serves it`, rule: 'edit-config', targets: [n] };
  }
  return null;
}

module.exports = { classifyCommand, classifyEditPath, writesMatching, navTargetDir, nearestExistingDir, home: normalize(os.homedir()) };
