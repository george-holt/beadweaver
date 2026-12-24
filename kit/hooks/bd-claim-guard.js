#!/usr/bin/env node
'use strict';

/*
 * PreToolUse guard (matcher: Bash|PowerShell|Edit|Write), two independent
 * checks:
 *
 * 1. Bash/PowerShell: rejects the two raw bd invocations that would
 *    silently bypass the session-ownership mechanism bd-stop-guard.js
 *    relies on -- `bd ... --claim` without also tagging claude_session_id
 *    inline, and `bd ... --unset-metadata claude_session_id` in any form
 *    (release must go through bd-session-release.js, which can also
 *    enforce that a checkpoint was written).
 *
 * 2. Workspace confinement/exclusion, for Edit/Write AND Bash/PowerShell:
 *    two independent workspace properties, neither subsuming the other
 *    (machineTranslate-0pdg.9), enforced by the shared
 *    enforceWorkspaceConfinement() below against whichever target applies
 *    (the file being written for Edit/Write; `input.cwd` for Bash/
 *    PowerShell, since Bash has no file_path to key off -- this is the fix
 *    for the gap where a Bash command could write into a Bead's main
 *    checkout with neither check ever firing). Two exemptions from this
 *    check for Bash/PowerShell, both because they cannot write anything
 *    regardless of cwd:
 *      - a `bd` query itself (`bd show`, `bd ready`, ...) -- it never
 *        touches the working tree, only the Dolt DB, and is exactly the
 *        "work item analysis" phase that's meant to stay available while a
 *        worktree is still being prepared.
 *      - a navigation-only command (isNavigationOnly() -- cd/Set-Location
 *        and nothing else chained in). Without this, a session confined to
 *        a worktree could never issue the very `cd`/`Set-Location` that
 *        would move it there: that command's OWN cwd, evaluated before it
 *        runs, is still the main checkout, so it would fail confinement
 *        forever -- caught live (machineTranslate-0pdg's own worktree-
 *        confinement work) when a concurrent session's `Set-Location` into
 *        its own already-created worktree was denied for exactly this
 *        reason, leaving it stuck.
 *
 *    CONFINEMENT -- "Ensure the worker performs implementation in that
 *    worktree" can't be done by making a script change the model's future
 *    cwd, but it CAN be done by denying an edit/command that lands inside
 *    the main checkout of a Bead this session owns but outside that Bead's
 *    recorded worktree -- the same shape of enforcement Claude Code's own
 *    bgIsolation uses for background sessions, applied here to Bead-scoped
 *    workspaces instead of session-scoped ones. Fires when this
 *    session owns a Bead with a recorded worktree (bw-exbx: with several owned Beads, a target
 *    outside every owned worktree is denied rather than a workspace being created).
 *
 *    LAZY WORKSPACE CREATION (machineTranslate-0pdg.6) -- bd-claim.js no
 *    longer creates a worktree by default; it stamps git_repo_root instead.
 *    CONFINEMENT's "outside that Bead's recorded worktree" case therefore
 *    now splits in two: no workspace recorded AT ALL (epic, decision -- as
 *    before, unrestricted), versus no *worktree* recorded yet but a
 *    git_repo_root is (an implementation Bead still in the lazy-claim
 *    state). The second case is this guard's cue to create the workspace on
 *    the spot -- via the same reconcileWorkspace used by bd-claim.js's
 *    --with-workspace path, so the result is identical either way -- record
 *    it on the Bead, and deny with a pointer to the new worktree. Not truly
 *    silent (the edit/command still has to be retried once), but the
 *    worktree now exists before any file inside the main checkout is
 *    touched, which is what "transparently" means for the acceptance
 *    criteria on machineTranslate-0pdg.6: the session never has to invoke
 *    workspace creation itself. A session that wants to avoid even that one
 *    retry can run `bd-claim.js <id> --with-workspace` as a *backgrounded*
 *    Bash call right after claiming, overlapping worktree creation with the
 *    bead/premise analysis that follows -- see .claude/commands/bead.md.
 *
 *    EXCLUSION -- an edit/command landing inside ANY Bead's recorded
 *    worktree is denied unless this session owns that specific Bead,
 *    regardless of how many Beads (zero, one, or more) this session owns.
 *    Confinement alone misses this: it early-returns whenever the session
 *    owns no Bead (e.g. right after a release -- see machineTranslate-0pdg.8)
 *    or a non-implementation one, which left every worktree wide open to a
 *    session with nothing of its own claimed.
 *
 *    PROJECT SCOPE (bw-hvct) -- CONFINEMENT, including lazy workspace
 *    creation, applies only to a Bead's own repo (the repo whose Beads store
 *    the guard queried for ownership) and to repos the Bead declares in its
 *    git_declared_repos metadata (a JSON array of repo paths). Any other repo
 *    -- a test workspace like bw-demo, a scratch repo, another project -- is
 *    not this Bead's work: no confinement, no worktree. EXCLUSION is not
 *    scoped: a recorded worktree is off-limits wherever it lives.
 *
 *    No restriction on an edit/command that isn't inside any Bead's repo or
 *    recorded worktree at all -- editing unrelated files, e.g. these hooks
 *    themselves, or ordinary untracked work in the main checkout by a
 *    session that owns nothing, is never blocked.
 *
 *    A command whose FIRST segment is `cd <path>`/`Set-Location <path>` and
 *    which has further segments is confined against <path>, the command's
 *    real cwd, instead of `input.cwd` (leadingNavigationTarget,
 *    machineTranslate-0pdg.25) -- the shape a cwd-pinned subagent needs.
 *    Known limitation: the Bash/PowerShell case checks `input.cwd`, not
 *    path arguments inside the command -- a command run from inside the
 *    correct worktree that names an absolute path elsewhere (`sed -i
 *    /other/repo/file`) is not caught. A full shell/argument parse was
 *    rejected as brittle; cwd confinement is the same mechanism bgIsolation
 *    uses and is what's practically enforceable without one.
 *
 * 3. Subagent ownership tagging (bw-tbxz, porting ~/.claude's bw-pmty/bw-tewe): a subagent inherits
 *    its parent's CLAUDE_CODE_SESSION_ID, so a bead wrapper (bd-claim.js, bd-session-release.js,
 *    bd-abandon.js, bd-start.js, bd-submit.js) run by a subagent would stamp or check
 *    ownership under the PARENT's id, not its own. The hook input carries `agent_id` for a
 *    subagent's tool calls (readable here); the wrapper scripts, which see only the environment,
 *    read BD_AGENT_ID instead (lib/bd-common.js's ownerFromEnv). ownerInjection() below rewrites a
 *    Bash/PowerShell/Monitor command invoking one of those wrappers to set BD_AGENT_ID from
 *    `agent_id` first, via the PreToolUse `updatedInput` rewrite mechanism (see allow()); it denies
 *    outright rather than rewriting when the command already sets BD_AGENT_ID itself (would spoof
 *    another subagent's identity) or when the rewrite cannot be done safely (shell escapes, an
 *    unusual agent id).
 *
 * 4. Kit self-protection (bw-rcxh.3), for every tool and independent of bead ownership: Edit/Write
 *    of anything under .claude/kit/, of the kit's hook entries in .claude/settings.json, and a
 *    shell write to either, is denied unless the human confirmed it for this session. This guard
 *    runs from the main checkout (hooks/run.js), so a dispatched session cannot edit the guards
 *    that constrain it. Updating the kit goes through the installer after that confirmation.
 *
 *    bw-tsvv closed three residuals an independent check (bw-rcxh.3) demonstrated against this:
 *    canonicalizeFsPath() folds Windows path aliases (trailing dot/space, an alternate-data-stream
 *    selector, an 8.3 short name -- confirmed live in this repo: `.claude` is reachable as
 *    `CLAUDE~1`) before checkKitEdit matches KIT_PATH/SETTINGS_PATH; checkKitShell adds cwd-aware
 *    detection (a leading `cd .claude/kit && <relative write>`), interpreter inline-eval (`node -e`/
 *    `python -c` mentioning .claude), bare-`.claude` removal/rename (`rm -rf .claude`), and a
 *    git write verb (`checkout`/`restore`/`clean`/`reset`/`rm`/`stash`) targeting .claude/kit, none
 *    of which the old own-segment-text matching could ever catch; and MultiEdit/
 *    NotebookEdit are routed through checkKitEdit/checkEditPath in main() (the settings.fragment.json
 *    matcher fix that actually invokes this hook for them is separate, in that file).
 *
 *    bw-vzgs.5: every shell command is read through the shared parser (lib/shell.js,
 *    commandSegments below) instead of regex splits, so a kit path that is only read, run or quoted
 *    (`node <kit hook> 2>&1 | tail`, `sed -n`, a --description) is no longer read as a write.
 *
 * Deliberately pattern-based for (1), not a full shell parse: false
 * positives fail safe (denial, with a pointer to the wrapper); false
 * negatives just mean the Stop hook's own fail-closed fallback still
 * applies.
 *
 * See .claude/kit/POLICY.md, "Bead ownership, enforced at stop".
 */

const path = require('path');
const {
  readStdinJson,
  getSessionId,
  resolveWorkspace,
  ownedIssues,
  issuesWithMetadataKey,
  showBead,
  runBd,
} = require('./lib/bd-common');
const {
  normalizePath,
  reconcileWorkspace,
  repoRootOrNull,
  parseWorkspaceEntries,
  findWorkspaceEntry,
  workspacesMetadataArgs,
  isPathInside,
} = require('./lib/git-workspace');
const guardCache = require('./lib/guard-cache');
const { materializedRepoRoot } = require('./lib/kit-location');
const fs = require('fs');
const storeGuardState = require('./lib/store-guard-state');
const { parseCommand, splitCommandText } = require('./lib/shell');
const { withRule } = require('./lib/rule-id');
const { sessionBoundary, plainCommand } = require('./lib/session-boundary');

// bw-dhns.8: this session's OS boundary, asked once per hook run and only when a rule is about to refuse.
let boundaryMemo;
function boundaryOf(input) {
  if (boundaryMemo === undefined) boundaryMemo = sessionBoundary(getSessionId(input), input.cwd || process.cwd());
  return boundaryMemo;
}

const GUARD = 'claim-guard';

const BD_INVOCATION = /\bbd(\.exe|\.cmd)?\b/i;
const CLAIM_FLAG = /--claim\b/;
const SETS_SESSION_TAG = /--set-metadata[= ]+["']?claude_session_id=/;
const UNSET_SESSION_TAG = /--unset-metadata\b[\s\S]*claude_session_id\b/;

// Any redirection, pipe, subshell or command substitution anywhere in the
// command disqualifies it from the navigation-only exemption below outright
// -- these are exactly the constructs that could smuggle a write past a
// segment-by-segment check.
const HAS_SHELL_ESCAPE = /[|<>`$(){}]/;
// One "segment" (split on && / ; / single &) is nav-only if it is nothing
// but a directory-change or directory-read command and its argument -- cd,
// PowerShell's Set-Location/Push-Location/Pop-Location (and their aliases),
// or a bare pwd/Get-Location to confirm where the shell landed. None of
// these touch the filesystem.
const NAV_SEGMENT = /^(cd|chdir|pushd|popd|Set-Location|sl|Push-Location|Pop-Location|pwd|Get-Location|gl)(\s+\S.*)?$/i;

// Separators after which a leading cd's directory change carries into the next command; a pipe or
// || does not (the cd then runs in a subshell, or the rest runs only if it failed).
const LEADING_SEPARATORS = new Set(['&&', ';', '\n', '\r\n']);

/*
 * bw-vzgs.5: the simple commands `command` runs, read through the shared shell parser
 * (lib/shell.js) for Bash and Monitor, and through its quote-aware splitCommandText for PowerShell
 * or a Bash command unbash cannot parse. Each segment is
 *   { argv, raw, redirects, opaque, nested, text }
 * argv unquoted, raw as typed, redirects as { op, target, raw }, text the segment's own source (for
 * the regexes that judge a whole segment), nested true for a $(...)/bash -c inner command. The
 * first segment carries `lead: true` when it is the literal start of the command and is followed
 * by && / ; / a newline -- the only shape whose cd moves the rest of the command
 * (leadingNavigationTarget). Replaces the regex splits this file used to make (bw-skdg: a split on
 * the & of 2>&1 and on operators inside quoted text).
 */
function commandSegments(command, toolName) {
  if (!command || !command.trim()) return [];
  const parsed = toolName === 'PowerShell' ? null : parseCommand(command, 'Bash');
  if (!parsed) {
    const pieces = splitCommandText(command);
    return pieces.map((p, i) => ({ ...textSegment(p.text), lead: i === 0 && LEADING_SEPARATORS.has(p.sep) }));
  }
  return parsed.segments.map((s, i) => {
    const text = s.nested ? s.raw.join(' ') : command.slice(s.pos, s.end);
    const lead =
      i === 0 && !s.nested && command.slice(0, s.pos).trim() === '' && /^[ \t]*(?:&&|;|\r?\n)/.test(command.slice(s.end));
    return { argv: s.argv, raw: s.raw, redirects: s.redirects, opaque: s.opaque, nested: s.nested, text, lead };
  });
}

// One word as typed: a quoted span stays one word.
const WORD = /"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g;
// An unquoted word holding a redirect: [before][fd](> or >> or <)[&][target].
const REDIRECT_WORD = /^([^'"<>]*?)(\d+|\*|&)?(>>|>|<)(&)?(.*)$/;

/* A segment from splitCommandText's text (PowerShell, or unparseable Bash): words split on
 * whitespace with quotes kept together, and redirects read off the words that hold one. */
function textSegment(text) {
  const words = text.match(WORD) || [];
  const argv = [];
  const raw = [];
  const redirects = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const m = /^['"]/.test(w) ? null : REDIRECT_WORD.exec(w);
    if (!m) {
      argv.push(stripQuotesLocal(w));
      raw.push(w);
      continue;
    }
    if (m[1]) {
      argv.push(stripQuotesLocal(m[1]));
      raw.push(m[1]);
    }
    let target = m[5];
    if (!target && i + 1 < words.length) target = words[(i += 1)];
    const op = m[2] === '&' ? `&${m[3]}` : m[4] ? `${m[3]}&` : m[3];
    redirects.push({ op, target: stripQuotesLocal(target || ''), raw: target || '' });
  }
  return { argv, raw, redirects, opaque: false, nested: false, text };
}

/*
 * True if `command` consists ONLY of navigation (cd/Set-Location and their
 * relatives) -- no file, network or process side effects, regardless of
 * cwd. Exists because the confinement check below is keyed off cwd BEFORE
 * the command runs: without this exemption, a session confined to a
 * worktree can never issue the very `cd`/`Set-Location` that would move it
 * there, since that command's own cwd (still the main checkout) always
 * fails confinement. The next command after a successful cd is re-checked
 * fresh against the new cwd regardless -- this exemption never needs to
 * "remember" that a cd happened.
 */
function isNavigationOnly(command, segments) {
  if (!command || !command.trim()) return false;
  if (HAS_SHELL_ESCAPE.test(command)) return false;
  return segments.length > 0 && segments.every((seg) => NAV_SEGMENT.test(seg.text));
}

// A navigation command WITH a target path -- the shape that can serve as a
// leading segment (`cd <wt> && ...` / `Set-Location <wt>; ...`). Bare
// pwd/Get-Location/popd have no target and never qualify here.
const NAV_WITH_TARGET = /^(cd|chdir|pushd|Set-Location|sl|Push-Location)\s+(?:-(?:Path|LiteralPath)\s+)?(\S.*)$/i;
// The subset of NAV_SEGMENT that actually MOVES the cwd -- what a later
// segment must not contain. pwd/Get-Location/gl only read it, so they are
// harmless after a leading cd (machineTranslate-0pdg.26).
const DIR_CHANGING_SEGMENT = /^(cd|chdir|pushd|popd|Set-Location|sl|Push-Location|Pop-Location)(\s+\S.*)?$/i;

/*
 * The effective cwd of a command whose FIRST segment is a navigation command
 * with a target, followed by at least one more segment (machineTranslate-
 * 0pdg.25). A subagent spawned with the Agent tool gets its shell cwd reset
 * on every tool call (probed 2026-10-01: Set-Location/cd then Get-Location/
 * pwd as separate calls always came back at the primary working directory),
 * so `cd <worktree> && <command>` is the only way an unattended agent can
 * ever run anything inside its worktree -- and confining that command
 * against input.cwd (still the main checkout) denied every one of them.
 * The chained command's REAL cwd is the navigated path, so evaluating
 * confinement against that path is confinement by construction, not an
 * exemption.
 *
 * Deliberately narrow:
 * - only the FIRST segment is read; a navigation command anywhere later
 *   (`cd <wt> && cd .. && ls`) could move the real cwd somewhere this
 *   function did not evaluate, so it is reported as `laterNavigation` and
 *   the caller denies outright rather than guessing;
 * - a first segment containing any shell-escape construct (pipe, subshell,
 *   substitution, braces) gets no rewrite -- `cd "$(...)"` resolves to a
 *   path this function cannot know, so the caller falls back to input.cwd;
 * - a relative target resolves against input.cwd, the same directory the
 *   shell itself would resolve it against; a Git-Bash `/c/...` drive form is
 *   mapped to `C:/...` so isPathInside compares like with like.
 * Returns null when the command has no such leading segment (including the
 * navigation-ONLY case isNavigationOnly already exempts). bw-vzgs.5: `segments` comes from
 * commandSegments; the first counts only when it is `lead` (the literal start of the command,
 * followed by && / ; / a newline -- not a pipe, a subshell or an `if`), and a cd inside a later
 * $(...) or bash -c moves only that inner shell, so only top-level later segments count.
 */
function leadingNavigationTarget(segments, cwd) {
  if (segments.length < 2) return null;
  const first = segments[0];
  if (!first.lead || HAS_SHELL_ESCAPE.test(first.text)) return null;
  const match = NAV_WITH_TARGET.exec(first.text);
  if (!match) return null;
  if (segments.slice(1).some((seg) => !seg.nested && DIR_CHANGING_SEGMENT.test(seg.text))) return { laterNavigation: true };

  let target = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  const drive = /^\/([a-zA-Z])\/(.*)$/.exec(target);
  if (drive) target = `${drive[1].toUpperCase()}:/${drive[2]}`;
  return { target: require('path').resolve(cwd, target) };
}

// Anchored to the START of a segment -- unlike BD_INVOCATION above (which
// matches `bd` as a bare word ANYWHERE, fine for checkBdCommand's narrow use:
// a false match there just means checking for --claim/--unset-metadata flags
// that probably aren't present). Reusing that loose match to exempt a Bash
// command from confinement entirely is a much bigger blast radius: a false
// positive means skipping confinement outright. Caught live in this repo's
// own test sandbox (`bd-ws-test-<random>` under the OS temp dir) -- a `cd
// "<path through that dir>" && ls` was wrongly exempted because the PATH
// ARGUMENT contained the standalone word "bd", not because the command
// itself was a bd invocation. A real project directory named e.g.
// `old-bd-migration` would trigger the identical false positive.
const BD_COMMAND_START = /^bd(\.exe|\.cmd)?\b/i;

/*
 * True if `command` is nothing but bd invocation(s) -- the "work item
 * analysis" phase (bd show, bd ready, ...) that must stay available
 * regardless of confinement, since it never touches the working tree, only
 * the Dolt DB. Segment-anchored like isNavigationOnly, for the same reason:
 * requiring EVERY segment to itself START with bd, not just contain the
 * substring anywhere, is what avoids the false positive above.
 */
function isBdQueryOnly(command, segments) {
  if (!command || !command.trim()) return false;
  if (HAS_SHELL_ESCAPE.test(command)) return false;
  return segments.length > 0 && segments.every((seg) => BD_COMMAND_START.test(seg.text));
}

// The bare claim wrapper (bw-kyqc): `node <path>bd-claim.js <id> [--flag ...]` as the WHOLE command. Exempt
// from main-checkout confinement for ANY bead id, because a session that already owns a bead with a worktree
// runs it from the main checkout to claim the next one, and nothing else would let it start. It writes no files
// in the checkout itself, and bd-claim.js refuses a bead another session holds, so this is not a bypass.
const CLAIM_WRAPPER = /^node\s+\S*[/\\]?bd-claim\.js\s+\S+(?:\s+--[a-z][a-z-]*)*\s*$/i;

function isClaimWrapper(command) {
  if (!command || !command.trim()) return false;
  if (HAS_SHELL_ESCAPE.test(command)) return false;
  return CLAIM_WRAPPER.test(command.trim());
}

// Set by ownerInjection() (bw-tbxz) when the current command invokes a bead wrapper on a
// subagent's behalf -- carried through to allow() so the rewrite reaches Claude Code even though
// several checks above return/deny before main() would otherwise compute it.
let pendingRewrite = null;

function allow() {
  if (pendingRewrite) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          permissionDecisionReason: 'bd-claim-guard: tagged with the subagent owner id (bw-tbxz)',
          updatedInput: pendingRewrite,
        },
      })
    );
  }
  process.exit(0);
}

function deny(reason, rule) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: withRule(reason, GUARD, rule),
      },
    })
  );
  process.exit(0);
}

// Kit self-protection (bw-rcxh.3). The confirmation is a store-guard-state label, so it is scoped to
// one session; bd-store-guard-confirm.js records it and, because the state file lives beside the
// running copy of the hooks, must be the governing copy (the one run.js executes, bw-axzc.1).
const KIT_LABEL = 'kit edit';
// bw-axzc.1: the governing copy is <git-common-dir>/beadweaver/ (resolver, materialized kit, hook state);
// .claude/kit in a working tree stays protected as well, as the installer's source of record and the wrappers
// (bd-claim.js, ...) an agent runs.
const KIT_PATH = /\/\.claude\/kit(\/|$)|\/\.git\/beadweaver(\/|$)/i;
const SETTINGS_PATH = /\/\.claude\/settings\.json$/i;
const KIT_SHELL_TARGET = /\.claude[\\/](kit\b|settings\.json\b)|\.git[\\/]beadweaver\b/i;
const KIT_COMMAND = /\.claude\/kit\/|\/beadweaver\/run\.js/;

/*
 * bw-rcxh.9: only the kit that GOVERNS this session is protected. The guard that runs is main's committed copy,
 * materialized by hooks/run.js (bw-axzc.1), so the repo this script lives in -- not anything in the tool input -- says whose kit is
 * running; another repo's .claude/kit and .claude/settings.json are ordinary files to this session (its guards
 * do not run here), and gating them only produced a confirmation the auto-mode classifier rightly refuses to let
 * an agent give itself. Governed = a path in that repo's main checkout or any of its worktrees. A path outside
 * every git repo, or a guard that is not itself in a repo, counts as governed: deny-fail-safe, as elsewhere here.
 */
let governingRootMemo;
// Lazy: it shells out to git, and the guard runs on every tool call; only kit-path checks need it.
// bw-axzc.1: the materialized kit (<git-common-dir>/beadweaver/kit/<id>/) names its repo by where it sits.
const governingRoot = () =>
  governingRootMemo === undefined ? (governingRootMemo = materializedRepoRoot() || repoRootOrNull(__dirname)) : governingRootMemo;

function governsPath(rawPath, cwd) {
  const governing = governingRoot();
  if (!governing) return true;
  // The containing directory: git cannot run inside a file, and the target may not exist yet.
  const root = repoRootOrNull(path.dirname(canonicalizeFsPath(path.resolve(cwd || process.cwd(), String(rawPath)), true)));
  return !root || normalizePath(root) === normalizePath(governing);
}

/*
 * bw-tsvv: the real target of an Edit/Write/MultiEdit/NotebookEdit `file_path`, for matching
 * against KIT_PATH/SETTINGS_PATH regardless of a Windows alias that spells a different string for
 * the same underlying file -- confirmed live in THIS repo (8.3 short names are enabled on this
 * volume): `.claude` itself is reachable as `CLAUDE~1`, `bd-claim-guard.js` as `BD-CLA~1.JS`, so
 * `<worktree>/CLAUDE~1/kit/hooks/BD-CLA~1.JS` names the guard's own file without ".claude" ever
 * appearing in the string KIT_PATH matches against. Three alias classes, all folded away before
 * matching, deny-fail-safe regardless of whether a given Node fs call would itself collapse them:
 *   - an alternate-data-stream selector on the FINAL component ("file:stream" / "file::$DATA" --
 *     the same file's default data stream under another name; confirmed: fs.realpathSync.native
 *     resolves it to the bare file);
 *   - trailing dots/spaces on any component ("kit./x", "settings.json. ") -- Win32 path
 *     canonicalization strips these for ordinary access; stripped here too, independent of whether
 *     THIS guard's own fs calls would (they don't: Node's fs treats "x." as a distinct, usually
 *     nonexistent, literal name on Windows -- stripping it is the conservative choice, not a
 *     dependency on that OS behavior);
 *   - an 8.3 short name for a component that actually exists on disk.
 * Resolved against the nearest EXISTING ancestor via fs.realpathSync.native, since a Write's target
 * file may not exist yet -- same walk-up-to-existing-ancestor shape as repoRootOrNull in
 * lib/git-workspace.js, for the same reason. A component that can't be resolved (doesn't exist, or
 * realpath fails) is left as the dot/stream-stripped, lower-cased (win32 only), forward-slash form
 * -- never thrown away, so matching still runs against the best name this guard could resolve.
 *
 * The lower-casing itself is win32-only (bw-cwgn): on a case-sensitive filesystem, folding case
 * before KIT_PATH/SETTINGS_PATH's case-insensitive regex match changes nothing, but a lower-cased
 * path then also flows into changesKitHooks' fs.readFileSync (checkKitEdit's SETTINGS_PATH branch)
 * -- and a mixed-case real path there (e.g. a mkdtemp directory's random suffix) silently reads the
 * wrong, nonexistent path, which changesKitHooks treats as "new file" and so never denies.
 */
function canonicalizeFsPath(rawPath, keepCase = false) {
  let p = String(rawPath);
  const sepIndex = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  const lastSep = sepIndex === -1 ? 0 : sepIndex + 1;
  const head = p.slice(0, lastSep);
  let tail = p.slice(lastSep);
  const adsColon = tail.indexOf(':'); // never the drive letter's colon: that's before lastSep
  if (adsColon > 0) tail = tail.slice(0, adsColon);
  p = head + tail;

  p = p
    .split(/([\\/])/)
    .map((seg) => (seg === '/' || seg === '\\' ? seg : seg.replace(/[ .]+$/, '')))
    .join('');

  let resolved = path.resolve(p);
  /** @type {string | null} */
  let dir = resolved;
  for (;;) {
    if (fs.existsSync(dir)) break;
    const parent = path.dirname(dir);
    if (parent === dir) {
      dir = null;
      break;
    }
    dir = parent;
  }
  if (dir) {
    try {
      const realDir = fs.realpathSync.native(dir);
      resolved = dir === resolved ? realDir : path.join(realDir, path.relative(dir, resolved));
    } catch {
      /* leave resolved as the dot/stream-stripped form */
    }
  }
  const posix = resolved.replace(/\\/g, '/');
  return keepCase || process.platform !== 'win32' ? posix : posix.toLowerCase();
}

/* file_path (Edit/Write/MultiEdit) or notebook_path (NotebookEdit) -- the two shapes a kit-edit
 * check needs to read a target path from. */
function getEditTargetPath(input) {
  const ti = input.tool_input || {};
  return ti.file_path || ti.notebook_path || null;
}

/*
 * bw-gcch: the human confirms by typing "confirm <label>" (bd-confirm-prompt.js, a UserPromptSubmit hook that sees only human input) or
 * with the ! prefix; neither is a tool call. An agent that runs a confirm script, or that hook, is confirming its own guard, which Claude
 * Code's classifier refuses and which this guard refuses first, deterministically. Matches a node invocation naming one of them
 * anywhere in the command (env prefixes, cd, pipes, bash -c and node -e included); reading or searching the files does not.
 */
const CONFIRM_INVOCATION = /\bnode(?:js)?(?:\.exe)?\b[^|;&\n]*\bbd-(?:store-guard-confirm|repo-guard-confirm|epic-close-confirm|confirm-prompt)\.js/i;

// `node --check <file>` only parses it (found by the independent check): not a confirmation.
const SYNTAX_CHECK = /\bnode(?:js)?(?:\.exe)?\s+(?:--check|-c)\b/i;

function checkConfirmInvocation(command) {
  if (!command || !CONFIRM_INVOCATION.test(command) || SYNTAX_CHECK.test(command)) return;
  deny(
    'Denied: the kit\'s confirm scripts and its confirm-prompt hook are the user\'s, not the agent\'s; an agent running one would confirm its own guard. ' +
      'Ask the user, and if they say yes they type, as a chat message on its own, confirm <label> (for the kit: confirm kit edit; for a ' +
      'store action: confirm followed by the label the denial named; for an out-of-repo edit: confirm repo <directory>; for an epic close: ' +
      'confirm epic <id>). ' +
      'The kit records it, then retry. The user can also run a confirm script themselves with the ! prefix.',
    'confirm-invocation'
  );
}

/* The kit's hook groups in a settings.json text, as a sorted list of stable strings, or null if the
 * text is not parseable settings JSON. A group is kit-owned when any of its commands names .claude/kit/. */
function kitHookGroups(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const out = [];
  const hooks = parsed && typeof parsed === 'object' && parsed.hooks;
  for (const [event, groups] of Object.entries(hooks || {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      const commands = Array.isArray(group && group.hooks) ? group.hooks.map((h) => String((h && h.command) || '')) : [];
      if (commands.some((c) => KIT_COMMAND.test(c.replace(/\\/g, '/')))) out.push(JSON.stringify([event, group]));
    }
  }
  return out.sort();
}

/* Would this Edit/Write/MultiEdit change the kit's hook groups in the settings.json it targets? */
function changesKitHooks(input, filePath) {
  let current = '';
  try {
    current = fs.readFileSync(filePath, 'utf8');
  } catch {
    /* new file */
  }
  const ti = input.tool_input;
  let after;
  if (input.tool_name === 'Write') {
    after = String(ti.content || '');
  } else if (input.tool_name === 'MultiEdit' && Array.isArray(ti.edits)) {
    after = current;
    for (const e of ti.edits) {
      if (!e || typeof e.old_string !== 'string' || typeof e.new_string !== 'string') return true; // unreadable edit shape
      after = e.replace_all ? after.split(e.old_string).join(e.new_string) : after.replace(e.old_string, () => e.new_string);
    }
  } else if (typeof ti.old_string === 'string' && typeof ti.new_string === 'string') {
    after = ti.replace_all ? current.split(ti.old_string).join(ti.new_string) : current.replace(ti.old_string, () => ti.new_string);
  } else {
    return true; // an edit shape this guard cannot read
  }
  const before = kitHookGroups(current);
  const next = kitHookGroups(after);
  if (next === null) return before !== null; // breaking the file would switch the kit off
  return JSON.stringify(before || []) !== JSON.stringify(next);
}

function denyKitEdit(input, dir, what) {
  const sessionId = getSessionId(input);
  if (sessionId && storeGuardState.isConfirmed(sessionId, KIT_LABEL)) return;
  // The confirm script of the copy that is running: the materialized governing kit, else this hooks directory.
  const confirmScript = path.join(__dirname, 'bd-store-guard-confirm.js').replace(/\\/g, '/');
  deny(
    `Denied: ${what}. The kit's guards constrain this session, so changing them needs the user's explicit yes, ` +
      `once per session. Ask the user. If they say yes, they confirm by typing this as a chat message on its own: confirm ${KIT_LABEL} ` +
      `(the kit records it; the agent does not). Or the user runs node ${confirmScript} "${KIT_LABEL}" with the ! prefix, ` +
      `the governing copy run.js executes. The agent never runs a confirm script. Then retry. ` +
      `A kit update goes through the installer after that confirmation.`,
    'kit-edit'
  );
}

function checkKitEdit(input) {
  const filePath = getEditTargetPath(input);
  if (!filePath) return;
  const canonical = canonicalizeFsPath(filePath);
  if (!KIT_PATH.test(canonical) && !SETTINGS_PATH.test(canonical)) return;
  if (!governsPath(filePath, input.cwd)) return; // another repo's kit: not the one running here
  if (KIT_PATH.test(canonical)) {
    if (isBoundedWorktreeKit(input, canonical)) return;
    denyKitEdit(input, path.dirname(filePath), `${filePath} resolves to ${canonical}, part of the installed kit (.claude/kit/**)`);
  } else if (SETTINGS_PATH.test(canonical) && changesKitHooks(input, canonical)) {
    denyKitEdit(input, path.dirname(filePath), `this change to ${filePath} (resolves to ${canonical}) alters the kit's hook entries`);
  }
}

// Interpreters whose inline-eval flag can write anywhere without the target ever appearing as a
// `.claude`-naming argument on the command line -- the actual write happens inside code this guard
// cannot parse, so presence of ANY mention of `.claude` in the same segment is enough to deny
// (fail-safe, per this file's own design: a false positive is a one-time confirmation, never silence)
// -- unless it is a node script legibly read-only (nodeScriptReadsOnly, bw-nfvq).
const INLINE_EVAL = /^(?:node|nodejs|python3?|ruby|perl|deno|bun)(?:\.exe)?\s+(?:-\S+\s+)*(?:-e|--eval|-c|-m)\b/i;
const CLAUDE_MENTION = /\.claude\b/i;

/*
 * bw-nfvq: a node -e/-p script is legibly read-only when every identifier in it (string literals
 * removed) is on this list, every require() names fs, path or os, and it has no template literal,
 * backslash, computed member access or object literal (`[`, `{`) -- the ways a write call or a
 * write flag ({flag: 'w'}) could be spelled without a listed identifier. Anything else stays denied.
 */
const READ_ONLY_NODE_WORDS = new Set([
  'console', 'log', 'error', 'info', 'require', 'fs', 'path', 'os', 'readFileSync', 'readdirSync',
  'existsSync', 'statSync', 'lstatSync', 'realpathSync', 'isFile', 'isDirectory', 'size', 'homedir',
  'tmpdir', 'join', 'resolve', 'dirname', 'basename', 'extname', 'relative', 'normalize', 'process',
  'env', 'cwd', 'HOME', 'USERPROFILE', 'APPDATA', 'JSON', 'parse', 'stringify', 'toString', 'trim',
  'split', 'length', 'includes', 'slice', 'Object', 'keys', 'String', 'true', 'false', 'null',
]);
const READ_ONLY_MODULE = /^(?:node:)?(?:fs|path|os)$/;

function nodeScriptReadsOnly(script) {
  if (typeof script !== 'string' || /[`\\[{]/.test(script)) return false;
  const requires = [...script.matchAll(/\brequire\s*\(\s*(['"])([^'"]*)\1\s*\)/g)];
  if (requires.length !== (script.match(/\brequire\b/g) || []).length) return false;
  if (requires.some((m) => !READ_ONLY_MODULE.test(m[2]))) return false;
  const code = script.replace(/'[^']*'|"[^"]*"/g, '0');
  if (/['"]/.test(code)) return false;
  return (code.match(/[A-Za-z_$][\w$]*/g) || []).every((w) => READ_ONLY_NODE_WORDS.has(w));
}

/* The inline script a node segment evaluates (-e/--eval/-p/--print), or null. */
function nodeInlineScript(argv) {
  for (let i = 1; i < argv.length; i += 1) {
    if (/^(?:-e|--eval|-p|--print)$/.test(argv[i])) return argv[i + 1] === undefined ? null : argv[i + 1];
    const eq = /^--(?:eval|print)=(.*)$/s.exec(argv[i]);
    if (eq) return eq[1];
  }
  return null;
}

// A removing/renaming program whose target is bare `.claude` -- takes the whole kit down (and
// settings.json with it) without ever naming `.claude/kit` or `.claude/settings.json`.
const REMOVE_OR_RENAME = new Set(['rm', 'mv', 'rd', 'rmdir', 'del', 'erase', 'ren', 'move', 'ri', 'mi', 'remove-item', 'move-item', 'rename-item']);
const BARE_CLAUDE_TARGET = /(^|[\s"'(])\.claude(?=$|[\\/\s"')])/i;

// A git subcommand that overwrites or removes working-tree files from another ref/index entirely
// -- `git checkout -- .claude/kit` restores the kit's files to whatever another commit has, which
// is as much a kit edit as a direct Write, but neither a write PROGRAM nor an explicit `>`.
const GIT_WRITE_VERB = /^git(?:\.exe)?\s+(?:-\S+\s+)*(?:checkout|restore|clean|reset|rm|stash)\b/i;

/*
 * bw-dhay: the kit installer (scripts/kit/install.js) rewrites .claude/kit/**, .claude/commands and
 * .claude/settings.json, yet `node scripts/kit/install.js .` is neither a write PROGRAM nor names a
 * kit path, so nothing above sees it. Any invocation of it (relative, absolute, quoted, with --kit)
 * is a kit write unless it is --check, which only reads. Its <repo> argument says whose kit it
 * rewrites: another repo's is not this session's kit (governsPath, as for Edit/Write); no <repo>
 * at all counts as governed (deny-fail-safe).
 */
const NODE_PROGRAM = /^(?:node|nodejs)$/;
const INSTALLER_SCRIPT = /(?:^|[\\/])kit[\\/]install\.js$/i;
function installerWriteTarget(seg) {
  if (!NODE_PROGRAM.test(programName(seg.argv[0]))) return null;
  const toks = seg.argv.slice(1);
  const at = toks.findIndex((t) => !t.startsWith('-'));
  // As typed too: Git Bash reads an unquoted .\scripts\kit\install.js as .scriptskitinstall.js.
  if (at < 0 || !(INSTALLER_SCRIPT.test(toks[at]) || INSTALLER_SCRIPT.test(stripQuotesLocal(seg.raw[at + 1] || '')))) return null;
  const args = toks.slice(at + 1);
  if (args.includes('--check')) return null;
  const positional = args.filter((t, i) => !t.startsWith('-') && args[i - 1] !== '--kit');
  return { repo: positional[0] || null };
}

// Programs that write the files they are given -- lib/store-guard.js's WRITE_PROGRAMS less echo and
// printf, which write only through a redirect (bw-vzgs.5: a redirect is now read as one, with its
// own target), and less sed, which writes only as sedWrites() says (bw-qmhd).
const WRITE_PROGRAMS = new Set([
  'cp', 'mv', 'rm', 'tee', 'touch', 'truncate', 'dd', 'install', 'ln',
  'set-content', 'add-content', 'out-file', 'remove-item', 'copy-item', 'move-item', 'new-item', 'clear-content', 'rename-item',
  'ri', 'del', 'erase', 'copy', 'move', 'ren', 'rd', 'rmdir', 'sc', 'ac', 'ni', 'cpi', 'mi',
]);

// sed writes a file only in place (-i, -i.bak, --in-place, -i in a cluster like -ni), through a
// script's w/W/e command or s///w flag, or from a -f script this guard cannot see (bw-qmhd).
const SED_SCRIPT_WRITES = /(?:^|[;\n{}]|[\d$/!,]\s*)\s*[wWe](?:\s|$)|s(.)(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1[gpiImM\d]*[wWe]/;
function sedWrites(args) {
  const scripts = [];
  let sawExpression = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--in-place' || a.startsWith('--in-place=') || a === '--file' || a.startsWith('--file=')) return true;
    if (a === '-e' || a === '--expression') {
      sawExpression = true;
      if (args[i + 1] !== undefined) scripts.push(args[(i += 1)]);
      continue;
    }
    if (/^-[A-Za-z]/.test(a) && /^[A-Za-z]*[if]/.test(a.slice(1))) return true;
  }
  if (!sawExpression) {
    const first = args.find((a) => !a.startsWith('-'));
    if (first !== undefined) scripts.push(first);
  }
  return scripts.some((s) => SED_SCRIPT_WRITES.test(s));
}

// The file a sed script's w/W command (or s///w flag) writes: the rest of that command's line.
const SED_WRITE_FILE = /(?:^|[;\n{}/\d$!,])\s*[gpiImM\d]*[wW]\s+([^\n;}]+)/g;
function sedScriptWriteFiles(args) {
  return args.flatMap((a) => [...a.matchAll(SED_WRITE_FILE)].map((m) => m[1].trim()));
}

function programName(word) {
  return /** @type {string} */ (String(word || '').split(/[\\/]/).pop())
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/, '');
}

function stripQuotesLocal(s) {
  return s.replace(/^['"]|['"]$/g, '');
}

// Words that run the next word as the command (and their own flags/NAME=value), peeled off so the
// program being judged is the one that actually runs; the control words only matter for a text
// segment (the parser already reads `if`/`while` as structure).
const PREFIX_PROGRAMS = new Set(['sudo', 'command', 'nohup', 'exec', 'builtin', 'time', 'env', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);
const ASSIGNMENT_WORD = /^[A-Za-z_][A-Za-z0-9_]*=/;

function peelSegment(seg) {
  let i = 0;
  while (i < seg.argv.length) {
    if (PREFIX_PROGRAMS.has(programName(seg.argv[i]))) {
      i += 1;
      while (i < seg.argv.length && (seg.argv[i].startsWith('-') || ASSIGNMENT_WORD.test(seg.argv[i]))) i += 1;
    } else if (ASSIGNMENT_WORD.test(seg.argv[i])) {
      i += 1;
    } else {
      break;
    }
  }
  if (i === 0) return seg;
  const raw = seg.raw.slice(i);
  return { ...seg, argv: seg.argv.slice(i), raw, text: raw.join(' ') };
}

/* The script a wrapper segment hands another shell -- bash/sh/zsh -c, pwsh/powershell -Command,
 * cmd /c, eval/iex -- as { source, tool }, or null. */
function innerScript(seg) {
  const prog = programName(seg.argv[0]);
  const args = seg.argv.slice(1);
  if (prog === 'eval') return args.length ? { source: args.join(' '), tool: 'Bash' } : null;
  if (prog === 'iex' || prog === 'invoke-expression') return args.length ? { source: args.join(' '), tool: 'PowerShell' } : null;
  let at = -1;
  let tool = 'PowerShell';
  if (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(prog)) {
    at = args.findIndex((a) => /^-[A-Za-z]*c$/.test(a));
    tool = 'Bash';
  } else if (prog === 'pwsh' || prog === 'powershell') {
    at = args.findIndex((a) => /^-(?:c|command)$/i.test(a));
  } else if (prog === 'cmd') {
    at = args.findIndex((a) => /^\/[ck]$/i.test(a));
  }
  if (at < 0 || at + 1 >= args.length) return null;
  return { source: tool === 'Bash' ? args[at + 1] : args.slice(at + 1).join(' '), tool };
}

/* Every segment the command runs, prefixes peeled and wrapper scripts expanded (depth-limited). */
function expandSegments(segments, depth = 0) {
  const out = [];
  for (const seg of segments) {
    const peeled = peelSegment(seg);
    out.push(peeled);
    const inner = depth < 3 && innerScript(peeled);
    if (inner) {
      for (const s of expandSegments(commandSegments(inner.source, inner.tool), depth + 1)) out.push({ ...s, nested: true });
    }
  }
  return out;
}

const NULL_TARGET = /^(?:\/dev\/null|nul|\$null)$/i;

/* A redirect that writes a file: not input, not a descriptor dup (2>&1, >&-), not the null device. */
function writesFile(redirect) {
  if (!redirect.target || NULL_TARGET.test(redirect.target)) return false;
  if (!redirect.op.includes('>')) return redirect.op === '<>';
  return !(redirect.op === '>&' && /^(?:\d+|-)$/.test(redirect.target));
}

/*
 * bw-tcee / bw-vzgs.5: every spelling of every path a segment may write -- a file redirect's target,
 * and (for a write program) every non-flag argument, source and destination alike (reading FROM the
 * kit with cp counts too: this guard's long-standing fail-safe stance). Each candidate is
 * [unquoted, as typed]: Git Bash reads an unquoted `.claude\kit\x` as `.claudekitx`, so both are
 * judged.
 */
function writeTargets(seg) {
  const out = seg.redirects.filter(writesFile).map((r) => [r.target, r.raw]);
  const prog = programName(seg.argv[0]);
  const args = seg.argv.slice(1);
  if (prog === 'sed' ? sedWrites(args) : WRITE_PROGRAMS.has(prog)) {
    args.forEach((a, i) => {
      if (a.startsWith('-')) return;
      out.push([a, seg.raw[i + 1]]);
      const value = /^[A-Za-z]+=(.+)$/.exec(a); // dd of=<path>
      if (value) out.push([value[1]]);
    });
    if (prog === 'sed') for (const file of sedScriptWriteFiles(args)) out.push([file]);
  }
  return out;
}

/*
 * bw-tcee: the real (link-resolved) canonical form of `rawTarget` (resolved against `cwd`, same as
 * the shell itself would) if it lands inside the governing kit directory or at its settings.json --
 * or null otherwise. This runs the SAME realpath step the Edit/Write check uses (canonicalizeFsPath),
 * so a junction or symlink whose own path text never names .claude/kit or .claude/settings.json (the
 * documented residual this closes, docs/decisions/archive/process.md "Refined: only the governing
 * kit is protected") still resolves to where it actually points, and another repo's kit (not this
 * session's) does not count.
 */
function kitRealTarget(rawTarget, cwd) {
  if (!rawTarget) return null;
  const abs = path.resolve(cwd, rawTarget);
  const canonical = canonicalizeFsPath(abs);
  if (!KIT_PATH.test(canonical) && !SETTINGS_PATH.test(canonical)) return null;
  if (!governsPath(abs, cwd)) return null;
  return canonical;
}

/*
 * bw-dhns.8: under an OS boundary, a write into the worktree's own copy of the kit is off: it does not run, and the
 * main checkout's is out of the session's reach. settings.json stays refused, since removing the kit's hook entries
 * there removes rules the boundary does not replace.
 */
const WORKTREE_KIT = /\/\.claude\/kit(\/|$)/i;
function isBoundedWorktreeKit(input, canonical) {
  if (!WORKTREE_KIT.test(canonical)) return false;
  const boundary = boundaryOf(input);
  return !!boundary && boundary.inWorktree(canonical);
}

/*
 * Kit self-protection for a shell command (bw-rcxh.3, bw-tsvv, bw-tcee), read through
 * commandSegments (bw-vzgs.5) rather than text splits: every segment the command runs -- across
 * pipes, $(...), bash -c / pwsh -Command / cmd /c / eval -- is judged on its own argv and
 * redirects, against the command's EFFECTIVE cwd (a leading `cd`). Denies when a segment
 *   - writes a path (writeTargets) that resolves into the governing kit or its settings.json --
 *     named outright, relative to a leading cd into .claude, or through a link;
 *   - runs an interpreter's inline script mentioning .claude that is not legibly read-only;
 *   - runs the kit installer (installerWriteTarget);
 *   - removes or renames bare .claude;
 *   - runs a git write verb on .claude/kit (or anywhere, after a leading cd into .claude).
 * A command that only reads or mentions kit paths -- `node <kit hook> 2>&1 | tail`, `sed -n`, a
 * quoted --description -- writes none of them, so it passes (bw-skdg, bw-qmhd).
 */
function checkKitShell(input) {
  const command = input.tool_input && input.tool_input.command;
  if (!command) return;
  const cwd = input.cwd || process.cwd();

  const segments = commandSegments(command, input.tool_name);
  const nav = leadingNavigationTarget(segments, cwd);
  const effectiveCwd = nav && !nav.laterNavigation ? nav.target : cwd;
  const navInsideClaude =
    effectiveCwd !== cwd && /\/\.claude(?:\/|$)/.test(canonicalizeFsPath(effectiveCwd)) && governsPath(effectiveCwd, cwd);

  for (const seg of expandSegments(segments)) {
    for (const spellings of writeTargets(seg)) {
      for (const target of spellings) {
        const canonical = kitRealTarget(target, effectiveCwd);
        if (!canonical || isBoundedWorktreeKit(input, canonical)) continue;
        denyKitEdit(
          input,
          effectiveCwd,
          KIT_SHELL_TARGET.test(target)
            ? 'this command writes to .claude/kit/** or .claude/settings.json'
            : `this command writes to ${target}, which resolves to ${canonical}, part of the installed kit ` +
                '(.claude/kit/**) or .claude/settings.json -- its own path text never names either'
        );
        return;
      }
    }
    if (INLINE_EVAL.test(seg.text) && CLAUDE_MENTION.test(seg.text)) {
      const readsOnly = NODE_PROGRAM.test(programName(seg.argv[0])) && nodeScriptReadsOnly(nodeInlineScript(seg.argv));
      if (!readsOnly) {
        denyKitEdit(
          input,
          cwd,
          `this command runs an interpreter's inline script mentioning .claude -- its actual write target ` +
            `can't be read off the command line: ${seg.text}`
        );
        return;
      }
    }
    const install = installerWriteTarget(seg);
    // The repo's own directory stands in for <repo>/.claude/kit: governsPath asks git about a path's parent.
    if (install && (!install.repo || governsPath(path.join(install.repo, '.claude'), effectiveCwd))) {
      denyKitEdit(input, cwd, `this command runs the kit installer, which rewrites .claude/kit/** and .claude/settings.json: ${seg.text}`);
      return;
    }
    if (REMOVE_OR_RENAME.has(programName(seg.argv[0])) && BARE_CLAUDE_TARGET.test(seg.text)) {
      denyKitEdit(input, cwd, `this command removes or renames .claude itself: ${seg.text}`);
      return;
    }
    if (GIT_WRITE_VERB.test(seg.text) && (KIT_SHELL_TARGET.test(seg.text) || BARE_CLAUDE_TARGET.test(seg.text) || navInsideClaude)) {
      denyKitEdit(input, cwd, `this git command overwrites or removes .claude/kit (or .claude) in the working tree: ${seg.text}`);
      return;
    }
  }
}

/*
 * bw-dfys.1: claim-guard/shell-edit. A session that owns a bead edits repo files with Edit/Write, not
 * the shell: Edit/Write are what the confinement, kit and decisions guards see, and a shell edit
 * (sed -i, a redirect, node - <<EOF ... fs.writeFileSync) slips past all of them (session ffde6845,
 * bw-ktag). Read through the same commandSegments/expandSegments as checkKitShell, a segment is a
 * shell edit when it
 *   - redirects output into a file inside the repo (> or >>, so `cat > f <<EOF` too);
 *   - runs sed -i, perl -i, tee or Set-Content/Add-Content/Out-File on a path inside the repo (a path
 *     fed in by xargs / find -exec counts as the cwd);
 *   - runs `node -` / `python -` (a script read from stdin: what it writes cannot be read off the
 *     command line), or node -e/-p / python -c whose script calls a file-write API.
 * "Inside the repo" is the governing repo's main checkout or any of its worktrees (governsPath's
 * notion), unlike governsPath a path outside every repo is NOT inside it. Reads, redirects to
 * /dev/null, NUL or the scratchpad, npm, git and `node <script file>` are untouched. A session that
 * owns no bead is unaffected, and BW_SHELL_WRITES=allow in the session's environment turns the rule off.
 */
const STDIN_INTERPRETER = /^(?:node|nodejs|python[0-9.]*|py)$/;
const NODE_WRITE_API =
  /\b(?:writeFile|appendFile|rename|rm|rmdir|unlink|copyFile|cp|truncate|symlink|createWriteStream)(?:Sync)?\s*\(/;
const PYTHON_WRITE_API =
  /\bopen\s*\([^)]*,\s*(?:mode\s*=\s*)?(['"])[^'"]*[wax+][^'"]*\1|\.write_(?:text|bytes)\s*\(|\bos\.(?:remove|unlink|rename|replace|rmdir)\s*\(|\bshutil\.(?:copy|copy2|copyfile|move|rmtree)\s*\(/;
const PS_WRITE_CMDLETS = new Set(['set-content', 'add-content', 'out-file', 'tee-object', 'sc', 'ac']);
const PS_PATH_PARAM = /^-(?:path|filepath|literalpath)$/i;
const PS_VALUE_PARAMS = new Set(['-value', '-encoding', '-stream', '-width', '-inputobject', '-delimiter', '-filter', '-include', '-exclude']);
const XARGS_VALUE_FLAGS = new Set(['-n', '-I', '-P', '-L', '-s', '-d', '-E', '-a', '-J']);

// Git Bash spells C:/x as /c/x; path.resolve would otherwise read it as C:\c\x.
function nativeTarget(raw) {
  const drive = /^\/([a-zA-Z])\/(.*)$/.exec(raw);
  return drive ? `${drive[1].toUpperCase()}:/${drive[2]}` : raw;
}

/* Is `rawTarget` (resolved against `cwd`) a path inside the governing repo's main checkout or a worktree of it? */
function insideGoverningRepo(rawTarget, cwd, isDir = false) {
  if (!rawTarget || NULL_TARGET.test(rawTarget)) return false;
  const abs = path.resolve(cwd, nativeTarget(rawTarget));
  const canonical = canonicalizeFsPath(abs, true);
  const root = repoRootOrNull(isDir ? canonical : path.dirname(canonical));
  if (!root) return false;
  const governing = governingRoot();
  return !governing || normalizePath(root) === normalizePath(governing);
}

/* `xargs sed -i ...` / `find ... -exec sed -i ... {} \;` -> the inner command, marked as fed its files by another program. */
function unwrapFeeder(seg) {
  const prog = programName(seg.argv[0]);
  let at = -1;
  if (prog === 'xargs') {
    at = 1;
    while (at < seg.argv.length && seg.argv[at].startsWith('-')) at += XARGS_VALUE_FLAGS.has(seg.argv[at]) ? 2 : 1;
  } else if (prog === 'find') {
    at = seg.argv.findIndex((a) => a === '-exec' || a === '-execdir' || a === '-ok') + 1 || -1;
  }
  if (at < 0 || at >= seg.argv.length) return seg;
  let end = seg.argv.length;
  if (prog === 'find') {
    const stop = seg.argv.findIndex((a, i) => i >= at && (a === ';' || a === '\\;' || a === '+'));
    if (stop >= 0) end = stop;
  }
  const argv = seg.argv.slice(at, end);
  return { ...seg, argv, raw: seg.raw.slice(at, end), text: argv.join(' '), fedFiles: true, redirects: seg.redirects };
}

// The non-flag arguments of a write program that name the files it writes (PowerShell: -Path/-FilePath or the first positional).
function editTargets(prog, args) {
  const out = [];
  if (PS_WRITE_CMDLETS.has(prog)) {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i];
      if (PS_PATH_PARAM.test(a)) {
        if (args[i + 1] !== undefined) out.push(args[(i += 1)]);
      } else if (a.startsWith('-')) {
        if (PS_VALUE_PARAMS.has(a.toLowerCase())) i += 1;
      } else if (out.length === 0) {
        out.push(a);
      }
    }
    return out;
  }
  for (let i = 0; i < args.length; i += 1) {
    if (prog === 'perl' && /^-[A-Za-z]*[eE]$/.test(args[i])) i += 1; // the script, not a file
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
}

const REDIRECT_FROM_INPUT = /^<<?<?-?$/;

// bw-dhns.8: what a script this guard cannot follow has to name for it to matter under a boundary.
const GUARDED_NAMES = /\.(?:git(?![A-Za-z])|beads(?![\\/]+worktrees))/i;

/*
 * bw-dhns.8: a boundary relaxes a rule only for a target that can be read off the command. A variable, braces, ~, an
 * MSYS /proc or /cygdrive path, or a wildcard that could match a dot folder is judged as without one.
 */
function readableTarget(boundary, cwd, target) {
  if (!target || /[$`%{}]|^~|^\/(?:proc|cygdrive)\//.test(target)) return false;
  return !/[*?[]/.test(target) || boundary.noDotFolder(path.resolve(cwd, nativeTarget(target)));
}

/*
 * What a segment does that makes it a shell edit of a repo file, or null. `boundary` (bw-dhns.8): only the places the
 * OS boundary leaves open count, for targets that can be read.
 */
function shellEditReason(seg, cwd, boundary, command) {
  const inScope = (target, isDir) => {
    // Files fed in by xargs or find -exec are not on the command line.
    if (!boundary || seg.fedFiles || !readableTarget(boundary, cwd, target)) return insideGoverningRepo(target, cwd, isDir);
    return !NULL_TARGET.test(target) && boundary.guarded(path.resolve(cwd, nativeTarget(target)));
  };
  for (const r of seg.redirects.filter(writesFile)) {
    if (inScope(r.target) || inScope(stripQuotesLocal(r.raw || ''))) {
      return `redirects output into ${r.target}`;
    }
  }
  const prog = programName(seg.argv[0]);
  const args = seg.argv.slice(1);

  if (STDIN_INTERPRETER.test(prog)) {
    if (boundary && !GUARDED_NAMES.test(command)) return null;
    const isNode = prog.startsWith('node');
    const fromStdin = args.includes('-') || (args.length === 0 && seg.redirects.some((r) => REDIRECT_FROM_INPUT.test(r.op)));
    if (fromStdin) return `runs ${prog} on a script read from stdin, whose writes cannot be read off the command line`;
    const script = isNode ? nodeInlineScript(seg.argv) : args[args.indexOf('-c') + 1];
    const writeApi = isNode ? NODE_WRITE_API : PYTHON_WRITE_API;
    if (typeof script === 'string' && (isNode || args.includes('-c')) && writeApi.test(script)) {
      return `runs ${prog} with an inline script that calls a file-write API`;
    }
    return null;
  }

  const writes =
    prog === 'sed' ? sedWrites(args)
    : prog === 'perl' ? args.some((a) => /^-[A-Za-z]*i/.test(a) && !a.startsWith('--'))
    : prog === 'tee' || PS_WRITE_CMDLETS.has(prog);
  if (!writes) return null;
  const targets = editTargets(prog, args).filter((t) => !NULL_TARGET.test(t));
  const hit = targets.find((t) => inScope(t));
  if (hit) return `${prog} writes ${hit}`;
  if (seg.fedFiles && inScope(cwd, true)) return `${prog} edits the files another command feeds it, inside the repo`;
  return null;
}

function checkShellEdit(input) {
  const command = input.tool_input && input.tool_input.command;
  if (!command || process.env.BW_SHELL_WRITES === 'allow') return;
  const sessionId = getSessionId(input);
  if (!sessionId) return;
  const cwd = input.cwd || process.cwd();

  const segments = commandSegments(command, input.tool_name);
  const nav = leadingNavigationTarget(segments, cwd);
  const effectiveCwd = nav && !nav.laterNavigation ? nav.target : cwd;

  const firstEdit = (boundary) => {
    for (const seg of expandSegments(segments)) {
      const reason = shellEditReason(unwrapFeeder(seg), effectiveCwd, boundary, command);
      if (reason) return { reason, offending: seg.text };
    }
    return null;
  };
  let edit = firstEdit(null);
  // A boundary's open places need not be "inside the repo" (a file under .git, an outside store folder).
  if (!edit && !GUARDED_NAMES.test(command)) return;

  // Only now ask who owns what: the common command is a read and never pays for the bd calls.
  let owns;
  try {
    const inputs = getGuardInputs(cwd, sessionId);
    owns =
      inputs.workspace &&
      (inputs.owned.length > 0 || inputs.worktreeIndex.some((b) => b.metadata && b.metadata.dispatch_session === sessionId));
  } catch {
    return; // can't determine ownership -- don't guess
  }
  if (!owns) return;
  const boundary = boundaryOf(input);
  if (boundary && plainCommand(command)) edit = firstEdit(boundary);
  if (!edit) return;
  const { reason, offending } = edit;

  deny(
    `Edit repo files with the Edit/Write tools, not the shell: this command ${reason} (${offending.slice(0, 120)}). ` +
      'Edit/Write are the path the confinement, kit and decisions guards see. Reading is fine; for a mechanical change ' +
      'across many files, run the Edit tool once per file. BW_SHELL_WRITES=allow in this session\'s .claude/settings.local.json env turns this rule off.',
    'shell-edit'
  );
}

/*
 * bw-dfys.2: claim-guard/shell-write-outside. A session that owns a bead writes, moves and removes
 * files only inside the bead's worktree or the session scratchpad: Edit/Write are already confined
 * to the worktree, a shell mv/cp/rm or redirect was not (session ffde6845, bw-ktag, moved
 * kit/hooks/lib/main-branch.js to Z:\scratch-mb.js and wrote /tmp/errs.txt). Read through the same
 * commandSegments/expandSegments as the rules above, a segment is a write outside when
 *   - a file redirect (> or >>) targets a path outside;
 *   - mv, rm, rd, del, Move-Item, Remove-Item (and aliases) name any path outside (a move deletes its
 *     source), or cp/Copy-Item name a destination outside (the source is only read).
 * "Inside" is the worktrees of the beads the session owns (or was dispatched into), the git
 * work tree of the command's cwd, or the scratchpad (<tmpdir>/claude/**). /dev/null and NUL are
 * not files; a path built from a shell variable cannot be resolved and is not judged. `git mv` is a
 * git command and stays inside the worktree by construction. Moves and copies inside the worktree
 * stay allowed: Edit/Write cannot move a file.
 */
const MOVE_OR_REMOVE = new Set(['mv', 'move', 'move-item', 'mi', 'rm', 'ri', 'del', 'erase', 'rd', 'rmdir', 'remove-item']);
const COPY_PROGRAMS = new Set(['cp', 'copy', 'copy-item', 'cpi']);
const PS_DEST_PARAM = /^-(?:destination|path|literalpath)$/i;
const PS_OTHER_VALUE_PARAMS = new Set(['-filter', '-include', '-exclude', '-credential', '-encoding', '-stream']);
const UNRESOLVABLE = /[$`%]/;

function gitTopLevel(dir) {
  try {
    return require('child_process')
      .execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      .trim();
  } catch {
    return null;
  }
}

/* The scratchpad Claude Code gives a session: <os tmpdir>/claude/<...>. */
function scratchpadRoot() {
  try {
    return path.join(fs.realpathSync(require('os').tmpdir()), 'claude');
  } catch {
    return path.join(require('os').tmpdir(), 'claude');
  }
}

/* The paths a segment moves, removes or writes: file redirects, plus the arguments of mv/rm/cp and their cmdlets. */
function outsideWriteCandidates(seg) {
  const out = seg.redirects.filter(writesFile).map((r) => r.target);
  const prog = programName(seg.argv[0]);
  const isMove = MOVE_OR_REMOVE.has(prog);
  if (!isMove && !COPY_PROGRAMS.has(prog)) return out;
  const args = seg.argv.slice(1);
  const positional = [];
  let dest = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if ((a === '-t' || a === '--target-directory') && args[i + 1] !== undefined) {
      dest = args[(i += 1)];
    } else if (a.startsWith('--target-directory=')) {
      dest = a.slice('--target-directory='.length);
    } else if (PS_DEST_PARAM.test(a) && args[i + 1] !== undefined) {
      const value = args[(i += 1)];
      if (/^-destination$/i.test(a)) dest = value;
      else positional.push(value);
    } else if (PS_OTHER_VALUE_PARAMS.has(a.toLowerCase())) {
      i += 1;
    } else if (!a.startsWith('-') || a === '-') {
      positional.push(a);
    }
  }
  if (isMove) return out.concat(positional, dest ? [dest] : []);
  return out.concat(dest ? [dest] : positional.length >= 2 ? [positional[positional.length - 1]] : []);
}

function checkShellWriteOutside(input) {
  const command = input.tool_input && input.tool_input.command;
  if (!command) return;
  const sessionId = getSessionId(input);
  if (!sessionId) return;
  const cwd = input.cwd || process.cwd();

  const segments = commandSegments(command, input.tool_name);
  const nav = leadingNavigationTarget(segments, cwd);
  const effectiveCwd = nav && !nav.laterNavigation ? nav.target : cwd;

  const candidates = [];
  for (const seg of expandSegments(segments)) {
    for (const raw of outsideWriteCandidates(unwrapFeeder(seg))) {
      if (!raw || NULL_TARGET.test(raw) || UNRESOLVABLE.test(raw)) continue;
      candidates.push(raw);
    }
  }
  if (candidates.length === 0) return;

  // Only now ask who owns what: the common command writes nothing and never pays for the bd calls.
  let inputs;
  try {
    inputs = getGuardInputs(cwd, sessionId);
  } catch {
    return; // can't determine ownership -- don't guess
  }
  const dispatched = inputs.workspace ? inputs.worktreeIndex.filter((b) => b.metadata && b.metadata.dispatch_session === sessionId) : [];
  if (!inputs.workspace || (inputs.owned.length === 0 && dispatched.length === 0)) return;

  const roots = [];
  for (const bead of [...inputs.owned, ...dispatched]) {
    for (const e of parseWorkspaceEntries(bead)) if (e.worktreePath) roots.push(e.worktreePath);
  }
  const top = gitTopLevel(fs.existsSync(effectiveCwd) ? effectiveCwd : cwd);
  if (top) roots.push(top);
  roots.push(scratchpadRoot());

  for (const raw of candidates) {
    let home = raw;
    if (raw === '~' || /^~[\\/]/.test(raw)) home = path.join(require('os').homedir(), raw.slice(1));
    const abs = canonicalizeFsPath(path.resolve(effectiveCwd, nativeTarget(home)), true);
    if (roots.some((root) => isPathInside(canonicalizeFsPath(root, true), abs))) continue;
    // bw-dhns.8: under a boundary the OS refuses the rest.
    const boundary = boundaryOf(input);
    if (boundary && plainCommand(input.tool_input.command) && readableTarget(boundary, cwd, raw) && !boundary.guarded(abs)) continue;
    deny(
      `This command writes, moves or removes ${raw} (${abs}), outside this bead's worktree and the session scratchpad. ` +
        'A bead session changes files only inside its worktree (Edit/Write) and keeps temporary files in the scratchpad ' +
        `(${scratchpadRoot().replace(/\\/g, '/')}). Point the command at the worktree or the scratchpad.`,
      'shell-write-outside'
    );
  }
}

function checkBdCommand(command) {
  if (!command || !BD_INVOCATION.test(command)) return;

  if (CLAIM_FLAG.test(command) && !SETS_SESSION_TAG.test(command)) {
    deny(
      'Raw `bd ... --claim` without also setting claude_session_id in the same command is ' +
        'blocked: it would silently bypass the Stop-hook ownership check (see global CLAUDE.md, ' +
        '"Bead ownership, enforced at stop"). Use: node .claude/kit/hooks/bd-claim.js <bead-id>',
      'raw-claim-flag'
    );
  }

  if (UNSET_SESSION_TAG.test(command)) {
    deny(
      'Raw `bd ... --unset-metadata claude_session_id` is blocked: releasing ownership must go ' +
        'through the checkpoint wrapper, which requires done/remaining/verification/blocker before ' +
        'clearing the tag. Use: node .claude/kit/hooks/bd-session-release.js <bead-id> --done="..." ' +
        '--remaining="..." --verification="..." --blocker="..."',
      'raw-unset-session-tag'
    );
  }
}

/* EXCLUSION: is `targetPath` inside some OTHER Bead's recorded worktree that
 * this session does not own? Returns that Bead's record, or null.
 * `candidates` is every Bead with a recorded git_worktree_path, not just the
 * session's own, since the whole point is to catch worktrees this session
 * has no claim on at all -- supplied by the caller (live or cached) rather
 * than queried here. `targetPath` may be a file (Edit/Write) or a directory
 * (Bash/PowerShell's cwd) -- isPathInside handles both, including the cwd
 * case where it equals the worktree root exactly. */
function findForeignWorktreeOwner(targetPath, owned, candidates, sessionId) {
  const ownedIds = new Set(owned.map((b) => b.id));
  const hit = candidates.find((b) =>
    parseWorkspaceEntries(b).some((e) => e.worktreePath && isPathInside(e.worktreePath, targetPath))
  );

  if (!hit || ownedIds.has(hit.id)) return null; // not inside any recorded worktree, or it's one this session owns
  // A headless session the Beadweaver dispatcher launched with --session-id records that id as the
  // bead's dispatch_session instead of claude_session_id (bw-rdcs.2/.15): it owns no bead as far as
  // the stop guard is concerned, but the worktree is its own. Only that bead's worktree is exempt.
  if (sessionId && hit.metadata && hit.metadata.dispatch_session === sessionId) return null;
  return hit;
}

/* The repo paths `bead` declares in its git_declared_repos metadata (bw-hvct): a JSON array, as a
 * string (`bd update --set-metadata git_declared_repos='["C:/x/repo"]'`) or already parsed. Anything
 * unparseable declares nothing. */
function declaredRepos(bead) {
  let raw = bead && bead.metadata && bead.metadata.git_declared_repos;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw.filter((p) => typeof p === 'string' && p) : [];
}

/*
 * bw-hvct: is `repoRoot` (a main repo root) in `bead`'s scope for CONFINEMENT? Its own repo -- the
 * main root of the Beads workspace the guard queried for ownership (`projectRoot`), the repo the
 * merge queue manages -- or a repo the Bead declares. Before bw-hvct every repo was in scope, which
 * in practice planted worktrees in test workspaces (bw-demo), scratch repos and other projects that
 * the Bead never meant to change (bw-hahj). A null projectRoot (unresolvable) keeps that old
 * everything-in-scope behaviour: deny-fail-safe, as elsewhere here.
 */
function inProjectScope(bead, repoRoot, projectRoot) {
  if (!projectRoot) return true;
  const target = normalizePath(repoRoot);
  return target === normalizePath(projectRoot) || declaredRepos(bead).some((p) => normalizePath(p) === target);
}

/*
 * Cached resolution of this Edit/Write's guard inputs: workspace status,
 * this session's owned Beads, and the cross-session worktree index. Two
 * independent cache layers (see lib/guard-cache.js) sit in front of the
 * three `bd` calls checkEditPath used to make unconditionally on every
 * single call (machineTranslate-0pdg.11) -- every miss or cache-read failure
 * here falls straight through to the same live bd query as before, so a
 * broken or missing cache degrades to the old behavior, never to a wrong
 * decision.
 */
function getGuardInputs(cwd, sessionId) {
  let resolved = guardCache.getCachedWorkspaceResolution(cwd);
  if (!resolved) {
    resolved = resolveWorkspace(cwd);
    if (resolved.status === 'workspace') {
      guardCache.setCachedWorkspaceResolution(cwd, resolved.workspaceDir);
    }
  }
  if (resolved.status !== 'workspace') return { workspace: false };

  const workspaceDir = resolved.workspaceDir;
  // Captured BEFORE the live queries below (if any run) so a concurrent
  // invalidation during those queries can't be mistaken for having happened
  // after them -- see setCachedData's contract in lib/guard-cache.js.
  const stampAtStart = guardCache.currentStamp(workspaceDir);
  const cached = guardCache.getCachedData(workspaceDir) || {};

  // A failure here must propagate to the caller: the original code's own
  // try/catch around ownedIssues() treats "can't determine ownership" as
  // "don't guess at a file-edit gate" for the WHOLE check, not just
  // confinement -- so this call is deliberately NOT wrapped here.
  let owned = cached.owned && cached.owned[sessionId];
  const ownedWasCached = !!owned;
  if (!owned) {
    owned = ownedIssues(sessionId, cwd);
  }

  // issuesWithMetadataKey failure, by contrast, only disabled the EXCLUSION
  // check in the original code (findForeignWorktreeOwner's own try/catch,
  // returning null) -- confinement still ran on `owned` regardless. Preserve
  // that: catch locally, never let it take down the whole check the way an
  // ownedIssues failure does.
  let worktreeIndex = cached.worktreeIndex;
  const worktreeIndexWasCached = !!worktreeIndex;
  if (!worktreeIndex) {
    try {
      // Two keys, not one: `git_worktree_path` is the legacy singular field
      // (still stamped for a Bead's first/primary repo), `git_workspaces` is
      // the multi-repo array (machineTranslate-0pdg.19). A Bead touching only
      // its primary repo has just the former; a Bead spanning several repos
      // has the latter too. Dedup by id since a Bead with both can appear in
      // both lists.
      const byWorktree = issuesWithMetadataKey('git_worktree_path', cwd);
      const byWorkspaces = issuesWithMetadataKey('git_workspaces', cwd);
      const seen = new Set();
      worktreeIndex = [...byWorktree, ...byWorkspaces].filter((b) => {
        if (seen.has(b.id)) return false;
        seen.add(b.id);
        return true;
      });
    } catch {
      worktreeIndex = null;
    }
  }

  const ownedFreshlyFetched = !ownedWasCached;
  const worktreeIndexFreshlyFetched = !worktreeIndexWasCached && worktreeIndex !== null;
  if (ownedFreshlyFetched || worktreeIndexFreshlyFetched) {
    // Never cache a failed worktreeIndex fetch -- leave that slot as it was
    // (absent, or a still-valid earlier value) so the next call retries it
    // rather than pinning a "couldn't read it" outcome under a valid stamp.
    guardCache.setCachedData(
      workspaceDir,
      {
        owned: { ...(cached.owned || {}), [sessionId]: owned },
        worktreeIndex: worktreeIndexFreshlyFetched ? worktreeIndex : cached.worktreeIndex,
        // Carried forward, not recomputed: dispatchVerified is maintained by
        // verifyDispatchSessionLive/recordDispatchVerification below, not by this function -- an
        // owned-only cache miss here must not silently drop it.
        dispatchVerified: cached.dispatchVerified,
        // bw-mpen: extending a still-valid generation must not re-arm its TTL.
        cachedAt: cached.cachedAt,
      },
      stampAtStart
    );
  }

  return { workspace: true, workspaceDir, owned, worktreeIndex: worktreeIndex || [] };
}

/*
 * bw-uhqx: a cached worktreeIndex entry can be stale specifically on the one field the dispatcher's
 * own headless-session exemption depends on, `dispatch_session` -- src/dispatch/launcher.ts stamps
 * it with a direct `bd update --set-metadata` call (relaunch; the extension host, not a kit wrapper
 * Claude Code ever sees as a tool call), so nothing bumps guard-cache's invalidation stamp for that
 * write, and a snapshot read racing it can cache the pre-write value for up to DATA_TTL_MS. Rather
 * than teach the dispatcher about guard-cache's internals (the whole point of the dispatch_session
 * carve-out is that it should not have to), self-heal on the deny path only: findForeignWorktreeOwner
 * already returned non-null because the CACHED `dispatch_session` didn't match this session, so
 * re-read just this one Bead live before committing to that denial.
 *
 * Gated to never touch the common foreign-worktree deny path (ordinary claude_session_id
 * ownership, already invalidated correctly by bd-claim.js/bd-session-release.js/bd-abandon.js's own
 * bumpInvalidation calls): only a candidate that carries SOME `dispatch_session` value at all is at
 * risk of this particular bug, and guardCache.isDispatchVerified caps the live `bd show` this costs
 * to once per Bead per cache generation (machineTranslate-0pdg.11 AC1 holds the warm deny path to
 * <200ms; a live `bd` call runs ~700ms+ on this machine, so paying it on every repeat deny would
 * blow that budget for every dispatcher-owned Bead in the workspace).
 */
function verifyDispatchSessionLive(foreign, sessionId, cwd, workspaceDir) {
  if (!sessionId) return false;
  if (!foreign.metadata || !foreign.metadata.dispatch_session) return false;
  if (guardCache.isDispatchVerified(workspaceDir, foreign.id)) return false;
  let fresh;
  try {
    fresh = showBead(foreign.id, cwd);
  } catch {
    return false; // can't confirm live -- fall through to the cached (deny) decision
  }
  guardCache.recordDispatchVerification(workspaceDir, foreign.id, fresh);
  return !!(fresh && fresh.metadata && fresh.metadata.dispatch_session === sessionId);
}

/*
 * Shared EXCLUSION + CONFINEMENT enforcement for both Edit/Write (target =
 * the file being written, resolveDir = its containing directory) and
 * Bash/PowerShell (target = input.cwd, resolveDir = the same cwd, since it's
 * already a directory). `describeTarget`/`describeAction` shape deny
 * messages only -- the logic is identical either way.
 */
function enforceWorkspaceConfinement(input, { targetPath, resolveDir, describeTarget, describeAction }) {
  const sessionId = getSessionId(input);
  const cwd = input.cwd || process.cwd();
  if (!sessionId) return;

  let inputs;
  try {
    inputs = getGuardInputs(cwd, sessionId);
  } catch {
    return; // can't determine ownership -- don't guess at a confinement gate
  }
  if (!inputs.workspace) return;
  const { workspaceDir, owned, worktreeIndex } = inputs;

  // EXCLUSION first: a target inside a worktree this session doesn't own is
  // always wrong, regardless of what (if anything) this session owns --
  // checked ahead of confinement so a session that owns Bead X touching Bead
  // Y's worktree is reported against Y (the actual target), not misread as
  // "outside your own worktree" against X.
  const foreign = findForeignWorktreeOwner(targetPath, owned, worktreeIndex, sessionId);
  if (foreign) {
    if (verifyDispatchSessionLive(foreign, sessionId, cwd, workspaceDir)) return;
    const ownedNote =
      owned.length > 0
        ? ` This session currently owns ${owned.map((b) => b.id).join(', ')}, not ${foreign.id}.`
        : ' This session owns no Bead.';
    // bw-dpzc: a bead with a dispatch_session is dispatcher-owned -- the deny's remedy must not
    // tell a dispatched session to run bd-claim.js (forbidden to it, per the dispatch contract),
    // and naming both ids lets a human reading the denial see at a glance whether this is really
    // a foreign session or a stale-cache false positive (verifyDispatchSessionLive already ruled
    // out the latter above; by the time findForeignWorktreeOwner returns a hit with a
    // dispatch_session, that value is guaranteed != sessionId -- see its own dispatch_session ===
    // sessionId exemption check).
    const remedy =
      foreign.metadata.dispatch_session
        ? `${foreign.id} is dispatcher-owned by session ${foreign.metadata.dispatch_session}, not this session (${sessionId}). Relaunch it from the Beadweaver cockpit rather than claiming it.`
        : `Re-claim with: node .claude/kit/hooks/bd-claim.js ${foreign.id}`;
    deny(
      `${describeTarget} land inside ${foreign.id}'s implementation workspace ` +
        `(${foreign.metadata.git_worktree_path}), which this session does not own.${ownedNote} ` +
        `${remedy}`,
      'foreign-worktree'
    );
    return;
  }

  // CONFINEMENT: if this session owns exactly one Bead (several: see below), a target inside a repo
  // in that Bead's scope but outside ITS OWN worktree in that repo is denied -- forces implementation
  // into the worktree rather than the repo's main checkout. Which repo is derived from the target's
  // own path (machineTranslate-0pdg.19); since bw-hvct only the Bead's own repo and the repos it
  // declares are in scope (inProjectScope), so touching any other repo creates nothing there.
  if (owned.length === 0) return; // nothing to confine to
  const projectRoot = repoRootOrNull(workspaceDir);

  // bw-exbx: a session may own several Beads. A target inside ANY owned Bead's recorded worktree is
  // fine; one in a repo that some owned Bead has a workspace in, but outside all of them, is denied
  // naming every owned worktree. The guard does not guess which Bead an out-of-worktree edit belongs
  // to, so unlike the single-owner case below it never creates a workspace lazily.
  if (owned.length > 1) {
    const entriesOf = (b) => parseWorkspaceEntries(b).filter((e) => e.worktreePath);
    const repoRoot = repoRootOrNull(resolveDir);
    if (!repoRoot) return; // not in any repo -- bd-repo-guard.js's invariant, not this gate's
    const worktrees = owned.flatMap((b) =>
      entriesOf(b)
        .filter((e) => e.repoRoot && normalizePath(e.repoRoot) === normalizePath(repoRoot))
        .filter(() => inProjectScope(b, repoRoot, projectRoot))
        .map((e) => ({ id: b.id, path: e.worktreePath }))
    );
    if (worktrees.length === 0) return; // no owned bead has a workspace in this repo: not this gate's to guess
    if (worktrees.some((w) => isPathInside(w.path, targetPath))) return; // inside one of the owned worktrees
    if (!isPathInside(repoRoot, targetPath)) return;
    deny(
      `Denied: this session owns ${owned.map((b) => b.id).join(', ')}; ${describeTarget} in ${repoRoot}, ` +
        `outside every owned implementation workspace (${worktrees.map((w) => `${w.id}: ${w.path}`).join('; ')}), ` +
        'are never permitted. Do this in the worktree of the Bead it belongs to.',
      'confinement-multi'
    );
    return;
  }

  const bead = owned[0];

  // Nothing recorded for this Bead at all (epic, decision) -- unrestricted,
  // as before. A Bead with at least one recorded workspace (even in a
  // different repo) still needs the repo-resolution below, since THIS target
  // may be its first touch of a NEW repo.
  if (parseWorkspaceEntries(bead).length === 0) return;

  const targetRepoRoot = repoRootOrNull(resolveDir);
  if (!targetRepoRoot) return; // target isn't inside any repo -- bd-repo-guard.js's invariant, not this gate's
  if (!inProjectScope(bead, targetRepoRoot, projectRoot)) return; // another project's repo: not this Bead's work

  const entry = findWorkspaceEntry(bead, targetRepoRoot);

  if (!entry || !entry.worktreePath) {
    // Either the first time this Bead has touched this repo (no entry at
    // all), or this IS the Bead's original lazy-claim repo recorded with
    // git_repo_root but no worktree yet (parseWorkspaceEntries' legacy
    // fallback returns an entry with worktreePath: null in that case --
    // conflating the two here crashed on normalizePath(null) until this fix,
    // caught by test-bead-workspace.js scenario 11d against the merged main
    // checkout). Either way, create the workspace now -- reconcileWorkspace
    // resolves the repo from the path we pass it, so this works identically
    // whether targetRepoRoot is the Bead's original claim repo or a brand
    // new one, and whether resolveDir came from a file's directory or a
    // Bash cwd. Its bd queries must still run against `cwd` (the Bead's own
    // Beads-tracked workspace), not `resolveDir`: a target repo being
    // touched for the first time (e.g. a second, plain repo with no Beads
    // project of its own) has nothing for `bd` to resolve at that path --
    // `bd ... -C <that path>` then fails outright (seen only once there is
    // no OTHER ambient Beads project anywhere above it in the directory
    // tree to fall back to, which is why this stayed hidden on a dev
    // machine with a home-level default project but surfaced on a clean
    // Linux CI runner: test-multi-repo-workspace.js scenario 1).
    let created;
    try {
      created = reconcileWorkspace(bead.id, resolveDir, cwd);
    } catch (e) {
      deny(
        `Could not create ${bead.id}'s implementation workspace in ${targetRepoRoot} for ${describeAction}: ` +
          `${e.message} Investigate (git worktree list / bd show) before retrying.`,
        'workspace-create-failed'
      );
      return;
    }

    const newEntry = { repoRoot: targetRepoRoot, worktreePath: created.worktreePath, branch: created.branch };
    const setArgs = ['update', bead.id, ...workspacesMetadataArgs(bead, newEntry)];
    // Also stamp the legacy singular keys when this IS the Bead's originally
    // lazily-claimed repo (bd-claim.js already recorded git_repo_root for it)
    // and they aren't set yet -- keeps existing tooling/tests that read
    // git_worktree_path/git_branch directly working for a Bead's primary
    // repo, exactly as before this change.
    const isPrimaryRepo =
      bead.metadata &&
      bead.metadata.git_repo_root &&
      normalizePath(bead.metadata.git_repo_root) === normalizePath(targetRepoRoot);
    if (isPrimaryRepo && !bead.metadata.git_worktree_path) {
      setArgs.push('--set-metadata', `git_worktree_path=${created.worktreePath}`, '--set-metadata', `git_branch=${created.branch}`);
    }
    setArgs.push('-C', cwd);

    try {
      runBd(setArgs);
    } catch (e) {
      deny(
        `Created ${bead.id}'s workspace at ${created.worktreePath} but could not record it on the ` +
          `Bead (${e.message}). The workspace exists on disk -- retry ${describeAction} there directly, or ` +
          `re-run node .claude/kit/hooks/bd-claim.js ${bead.id} --with-workspace to reconcile the metadata.`,
        'workspace-record-failed'
      );
      return;
    }

    // This write just changed the Bead's workspace metadata -- the cached
    // worktree index (this session's own, and any other session's) must not
    // keep answering as if the workspace this session just created doesn't
    // exist yet.
    guardCache.bumpInvalidation(workspaceDir);

    deny(
      `Denied, nothing happened yet: this is a PreToolUse hook, so it runs before the edit/command ` +
        `executes -- no write has happened anywhere, in any repo's main checkout or otherwise. Only ` +
        `\`bd\` queries (bd show, bd ready, ...) are permitted in ${targetRepoRoot}'s main checkout ` +
        `once ${bead.id} is claimed; everything else belongs in its own implementation workspace. That ` +
        `workspace did not exist yet for this repo -- it was just created now at ${created.worktreePath} ` +
        `(branch ${created.branch}). Retry ${describeAction} there instead; everything else for this ` +
        `Bead in this repo belongs there too. If a write is ever reported as having landed in a main ` +
        `checkout despite this guard, that is a bug in this hook, not expected behavior -- investigate it.`,
      'confinement-new-workspace'
    );
    return;
  }

  if (!isPathInside(targetRepoRoot, targetPath)) return; // shouldn't happen: targetRepoRoot was derived from this target
  if (isPathInside(entry.worktreePath, targetPath)) return; // inside the right place

  const mergeHint =
    describeAction === 'this command'
      ? ` If you're trying to merge ${bead.id}'s branch into ${targetRepoRoot}'s integration branch, ` +
        `that is exactly what this denies when run as a raw git command here -- finish at Ready to merge ` +
        `and let the merge queue merge it (see CLAUDE.md, "Getting a bead onto main").`
      : '';

  deny(
    `Denied: this session owns ${bead.id}, whose implementation workspace in ${targetRepoRoot} is ` +
      `${entry.worktreePath} -- ${describeTarget} in that repo's main checkout, outside that worktree, ` +
      `are never permitted. Do this in the worktree instead.${mergeHint}`,
    'confinement'
  );
}

function checkEditPath(input) {
  const filePath = input.tool_input && input.tool_input.file_path;
  if (!filePath) return;

  enforceWorkspaceConfinement(input, {
    targetPath: normalizePath(filePath),
    resolveDir: path.dirname(filePath),
    describeTarget: `Edits to ${filePath}`,
    describeAction: 'this edit',
  });
}

/*
 * Bash/PowerShell confinement: keyed off input.cwd, since neither tool has a
 * file_path. Exempt `bd` queries entirely -- checkBdCommand already governs
 * the narrow raw-claim/raw-unset cases for them, and a `bd show`/`bd ready`
 * never touches the working tree, so it stays available as "work item
 * analysis" even while a worktree is still being prepared (see
 * .claude/commands/bead.md's two-phase claim flow).
 */
function checkBashCwd(input) {
  const command = input.tool_input && input.tool_input.command;
  const segments = commandSegments(command, input.tool_name);
  if (isBdQueryOnly(command, segments)) return;
  if (isNavigationOnly(command, segments)) return;
  if (isClaimWrapper(command)) return;

  const cwd = input.cwd || process.cwd();

  // A leading `cd <path> && ...` / `Set-Location <path>; ...` makes <path>
  // the command's real cwd -- confine against that, not input.cwd
  // (machineTranslate-0pdg.25, see leadingNavigationTarget).
  const nav = leadingNavigationTarget(segments, cwd);
  if (nav && nav.laterNavigation) {
    deny(
      'A navigation command (cd/Set-Location/pushd/...) after the first segment is never honored: ' +
        'only a LEADING `cd <path> && ...` sets the directory this command is confined against, and a ' +
        'later one could move the real cwd somewhere unchecked. Put the single cd first, or run the ' +
        'navigation on its own.',
      'nav-not-leading'
    );
    return;
  }
  const effectiveCwd = nav ? nav.target : cwd;

  enforceWorkspaceConfinement(input, {
    targetPath: normalizePath(effectiveCwd),
    resolveDir: effectiveCwd,
    describeTarget: nav
      ? `This command (cwd ${cwd}, confined against its leading cd target ${effectiveCwd})`
      : `This command (cwd ${cwd})`,
    describeAction: 'this command',
  });
}

// The five kit wrapper scripts BD_AGENT_ID injection applies to (bw-tbxz): claim, release, abandon,
// start, submit. `.` between `hooks` and `bd-` matches either path separator, same idiom as
// CLAIM_WRAPPER above.
const BEAD_WRAPPER = /hooks.bd-(claim|session-release|abandon|start|submit)[.]js([^A-Za-z0-9_-]|$)/i;
const SAFE_AGENT_ID = /^[A-Za-z0-9_-]+$/;

// A nested shell/eval could re-interpret a quoted string as code, so quoted text is kept (not
// blanked) before testing AGENT_ID_ASSIGNED when one of these is present; SetEnvironmentVariable's
// name argument is itself a quoted string, so that call is always treated as an assignment outright.
const NESTED_SHELL = /\b(?:bash|sh|zsh|cmd|pwsh|powershell)(?:\.exe)?\s+(?:\S+\s+)*?(?:-c|-command|\/c)\b|\beval\b|\biex\b|Invoke-Expression/i;
const AGENT_ID_ASSIGNED =
  /\bBD_AGENT_ID\s*=|\b(?:export|set|setx|declare|typeset|unset|env)\s+(?:-\S+\s+)*BD_AGENT_ID\b|\benv:BD_AGENT_ID\b/i;

/*
 * True when `command` assigns BD_AGENT_ID itself, not merely mentions it in, say, a free-text
 * description argument. Quoted strings are blanked first so a mention inside one (e.g. `bd create
 * --description "...BD_AGENT_ID..."`) is not mistaken for an assignment -- unless the command runs
 * a nested shell/eval (the quoted text may then be code) or calls SetEnvironmentVariable, in which
 * case the text is kept as-is.
 */
function assignsAgentId(command) {
  if (!/BD_AGENT_ID/.test(command)) return false;
  if (/SetEnvironmentVariable/i.test(command)) return true;
  const text = NESTED_SHELL.test(command) ? command : command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
  return AGENT_ID_ASSIGNED.test(text);
}

/*
 * The rewritten tool_input for a subagent's bead wrapper command (bw-tbxz), or null when this
 * command is not a bead wrapper invocation, is not from a subagent (no agent_id on the hook
 * input -- the main agent's own calls are untouched), or already carries BD_AGENT_ID (ownership
 * then stays stamped under the bare session id, same as before this bead -- the stop guard only
 * ever looks for that bare id anyway, see bd-stop-guard.js). Denies outright, never rewrites, when
 * the command sets BD_AGENT_ID itself (spoofing another subagent's identity) or when the agent id
 * or command shape can't be tagged safely.
 */
function ownerInjection(input) {
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== 'string' || !BEAD_WRAPPER.test(command)) return null;
  if (assignsAgentId(command)) {
    deny(
      'BD_AGENT_ID is set by the claim guard from the hook input, not by the command itself -- setting it ' +
        'in a bead wrapper command is not allowed.',
      'agent-id-spoof'
    );
  }
  const agentId = input.agent_id;
  if (!agentId) return null;
  if (!SAFE_AGENT_ID.test(agentId) || HAS_SHELL_ESCAPE.test(command)) {
    deny(
      `This subagent bead wrapper command (${command.slice(0, 80)}) cannot be tagged with the subagent ` +
        'identity safely (pipes, redirects, substitutions or an unusual agent id). Run the bare ' +
        '`node .claude/kit/hooks/bd-*.js ...` command on its own, so ownership is stamped per subagent ' +
        'rather than under the parent session.',
      'agent-id-unsafe'
    );
  }
  const prefix = input.tool_name === 'PowerShell' ? `$env:BD_AGENT_ID='${agentId}'; ` : `export BD_AGENT_ID='${agentId}'; `;
  return { ...input.tool_input, command: prefix + command };
}

function main() {
  const input = readStdinJson();

  // Monitor is a background-shell tool with the same `command` input shape;
  // it was outside the matcher until machineTranslate-0pdg.25, and an agent
  // routed around confinement through it on first contact.
  if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell' || input.tool_name === 'Monitor') {
    checkConfirmInvocation(input.tool_input && input.tool_input.command);
    checkBdCommand(input.tool_input && input.tool_input.command);
    checkKitShell(input);
    checkShellEdit(input);
    checkShellWriteOutside(input);
    checkBashCwd(input);
    pendingRewrite = ownerInjection(input);
  } else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name)) {
    // bw-tsvv: MultiEdit/NotebookEdit carry the same kit-edit risk as Edit/Write (a file_path or
    // notebook_path target) but were missing from both this dispatch and the hook's own matcher in
    // settings.fragment.json -- the matcher fix lands separately, this is this guard's own half.
    checkKitEdit(input);
    checkEditPath(input);
  }

  allow();
}

main();
