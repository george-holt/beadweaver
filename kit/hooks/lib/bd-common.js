'use strict';

/*
 * Shared helpers for the bd session-lifecycle hooks and wrapper scripts
 * (bd-stop-guard.js, bd-session-recover.js, bd-claim.js, bd-session-release.js,
 * bd-claim-guard.js). See .claude/kit/POLICY.md, "Bead ownership, enforced
 * at stop", for the mechanism this supports.
 *
 * Why bd.exe instead of the `bd` shim: on Windows `bd` resolves to bd.cmd, a
 * batch file. Node's execFileSync can only spawn it with `shell: true`, and
 * cmd.exe's quoting is not injection-safe for arbitrary free text (the
 * checkpoint content the release wrapper handles can contain &, |, ", %,
 * backticks, etc.). bd ships a real native binary alongside the shim; calling
 * it directly means plain argv, no shell parsing, no injection surface. We
 * fall back to the shell-wrapped `bd` shim only if the exe can't be found
 * (e.g. a different bd install layout), and only for read-only queries whose
 * interpolated values are structural (a session id, a cwd path) rather than
 * user-authored prose -- callers should not rely on the fallback for free
 * text.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BD_EXE_CANDIDATES = [
  'C:/nvm/nodejs/node_modules/@beads/bd/bin/bd.exe',
];

/* Where npm puts the exe next to its shim: <npm prefix>/bd.cmd and <npm prefix>/node_modules/@beads/bd/bin/bd.exe.
 * Found from PATH so any Windows npm prefix works, not only the one hardcoded above (bw-fuyk: on a GitHub runner the
 * prefix differs, the shell fallback split titles at spaces and every kit test that creates a bead failed). */
function bdExeFromPath() {
  if (process.platform !== 'win32') return null;
  for (const dir of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
    if (fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) return exe;
  }
  return null;
}

function findBdExe() {
  for (const p of BD_EXE_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return bdExeFromPath();
}

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

function getSessionId(input) {
  return (input && input.session_id) || process.env.CLAUDE_CODE_SESSION_ID || '';
}

/*
 * Bead owner id (bw-tbxz, porting ~/.claude's bw-pmty). Subagents inherit
 * the parent's session id, so the bare session id alone cannot tell
 * parallel subagent workers apart. The main agent's owner is the bare
 * session id; a subagent's is `<session>:<agent_id>`. A PreToolUse hook
 * (bd-claim-guard.js) reads agent_id from its stdin JSON (getOwnerId); the
 * wrapper scripts it invokes, which only see the environment, read
 * BD_AGENT_ID (ownerFromEnv) -- bd-claim-guard.js's ownerInjection() is what
 * sets that env var on a subagent's wrapper command.
 */
function getOwnerId(input) {
  const session = getSessionId(input);
  const agent = input && input.agent_id;
  return session && agent ? `${session}:${agent}` : session;
}

function ownerFromEnv(env = process.env) {
  const session = env.CLAUDE_CODE_SESSION_ID || '';
  const agent = env.BD_AGENT_ID || '';
  return session && agent ? `${session}:${agent}` : session;
}

/* The session part of an owner id (everything before the first ':'). */
function ownerSession(owner) {
  const i = (owner || '').indexOf(':');
  return i < 0 ? owner || '' : owner.slice(0, i);
}

/*
 * Is `cwd` inside a Beads workspace, and if so, which one? Delegates to `bd
 * where`, bd's own authoritative discovery, rather than re-implementing it (a
 * naive walk-up looking for any `.beads` directory false-positives on
 * machines that have an unrelated `.beads` higher in the tree -- e.g. a
 * user-level one at ~/.beads that isn't a project workspace; `bd where`
 * correctly reports "no beads project found" there while a bare
 * directory-existence check would not).
 *
 * Returns { status, workspaceDir }. `status` is one of:
 *   'workspace'     - a Beads workspace was found for this cwd; workspaceDir
 *                      is bd's own reported path (the .beads directory) --
 *                      the same regardless of which worktree of a repo `cwd`
 *                      is inside, since bd resolves up to the shared .beads.
 *   'not-workspace' - bd ran fine and reported no project here
 *   'unavailable'   - bd itself could not be spawned at all (ENOENT) --
 *                     there is no bd tooling on this machine/PATH, distinct
 *                     from "this directory isn't a project"
 *   'broken'        - bd ran but failed for some other reason (crash, lock,
 *                     corrupt DB, ...); ambiguous -- could be a workspace
 *                     whose state we simply couldn't read
 * `workspaceDir` is null except in the 'workspace' case.
 */
function resolveWorkspace(cwd) {
  try {
    const { out } = runBd(['where', '-C', cwd]);
    const workspaceDir = (out || '').split(/\r?\n/)[0].trim() || cwd;
    return { status: 'workspace', workspaceDir };
  } catch (e) {
    const msg = `${e.stderr || ''} ${e.message || ''}`;
    // e.code === 'ENOENT' covers the no-shell exe path; the shell-fallback
    // path instead surfaces a shell-level "command not found"-style message
    // for the same underlying condition (no bd tooling at all) -- treat both
    // as 'unavailable' rather than 'broken'.
    if (
      e.code === 'ENOENT' ||
      /not recognized as an internal or external command|command not found|no such file or directory/i.test(msg)
    ) {
      return { status: 'unavailable', workspaceDir: null };
    }
    if (/no beads project found/i.test(msg)) return { status: 'not-workspace', workspaceDir: null };
    return { status: 'broken', workspaceDir: null };
  }
}

/* Convenience wrapper for callers that only need the status string. */
function checkWorkspace(cwd) {
  return resolveWorkspace(cwd).status;
}

/*
 * Run bd with argv, returning { out, usedShell }. Throws on a non-zero exit
 * (same as execFileSync). Prefers the native exe (safe for free text);
 * falls back to the `bd` shim via shell:true only when no exe is found.
 *
 * `-C <dir>` alone is not enough (bw-cbqz.2): bd takes the database name from the PROCESS cwd's
 * tracked .beads/metadata.json (dolt_database) and applies it to the -C target, so from a bead
 * worktree `bd show <id> -C <other>` answers "not found" for a bead that exists there. When the
 * caller names a directory with -C and gives no spawn cwd, spawn in that directory too.
 */
function dirOfC(args) {
  const i = args.lastIndexOf('-C');
  return i >= 0 && typeof args[i + 1] === 'string' ? args[i + 1] : undefined;
}

function runBd(args, opts = {}) {
  if (opts.cwd === undefined && Array.isArray(args)) {
    const dir = dirOfC(args);
    if (dir !== undefined && fs.existsSync(dir)) opts = { ...opts, cwd: dir };
  }
  const exe = findBdExe();
  if (exe) {
    const out = execFileSync(exe, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...opts,
    });
    return { out, usedShell: false };
  }
  const out = execFileSync('bd', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    windowsHide: true,
    ...opts,
  });
  return { out, usedShell: true };
}

/* Issues this session currently owns (bd excludes closed issues by default). */
function ownedIssues(sessionId, cwd) {
  const { out } = runBd([
    'list',
    '--metadata-field',
    `claude_session_id=${sessionId}`,
    '--json',
    '-C',
    cwd,
  ]);
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

/* Full record for one Bead (id, status, issue_type, metadata, ...). Throws if not found. */
function showBead(beadId, cwd) {
  const { out } = runBd(['show', beadId, '--json', '-C', cwd]);
  const parsed = JSON.parse(out || '[]');
  const bead = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!bead) throw new Error(`Bead ${beadId} not found`);
  return bead;
}

/* All open Beads carrying the given metadata key (any value), excluding closed ones by default. */
function issuesWithMetadataKey(key, cwd) {
  const { out } = runBd(['list', '--has-metadata-key', key, '--json', '-C', cwd]);
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

module.exports = {
  findBdExe,
  readStdinJson,
  getSessionId,
  getOwnerId,
  ownerFromEnv,
  ownerSession,
  checkWorkspace,
  resolveWorkspace,
  runBd,
  ownedIssues,
  showBead,
  issuesWithMetadataKey,
};
