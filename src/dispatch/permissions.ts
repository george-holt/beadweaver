/** Launch-scoped permission rules for dispatched sessions (docs/design/conventions.md#permissions-bw-napf). No `vscode` import. */

import * as path from 'path';
import { LINUX_BOUNDARY } from './boundary';
import { isolationFlags } from './isolation';
import { SESSION_ID } from './retry';
import { WINDOWS_BOUNDARY } from './windowsBoundary';

export interface ParsedFlags {
  mode: string;
  allowed: string[];
  disallowed: string[];
}

/** Denied whatever else is allowed (a deny always wins): the human-merge-mode prohibitions. */
const DENIED = ['Bash(git push:*)'];

/**
 * `git merge` is not denied for a dispatched session (bw-cjbv, amending bw-kmdx): a prefix rule cannot tell a merge into the bead
 * branch (the catch-up the append-only rule prescribes) from one that moves the target branch, so it is allowed here and
 * `scripts/dispatch/merge-gate.js` refuses it when HEAD is the target branch or the integration ref. The set-up session
 * has no bead branch to catch up, so it keeps the flat deny.
 */
const MERGE_RULE = 'Bash(git merge:*)';

/**
 * `bd close` is not denied outright (bw-kcwr, bw-kmdx): a deny wins over a hook's ask, and the user must be able to tell
 * a session to close a bead. The Close gate (src/gates/closeGate.ts) decides who approves: `ask` leaves it unlisted and
 * `merge-gate.js` asks the user for every close (in auto mode an unlisted command alone is not a prompt); `allow` lists
 * it, and the merge gate, reading the same gate (scripts/gates/show.js), stays silent on a close that leaves nothing
 * behind. Either way `merge-gate.js` and `bd-close-guard.js` ask the user before a close that would leave unmerged
 * commits or uncommitted changes. Do not put it back in `DENIED`: that leaves the user no way to say yes.
 */
const CLOSE_RULE = 'Bash(bd close:*)';

/**
 * The plainest shell-edit forms, refused before any hook runs (bw-dfys.4): defence in depth under the claim guard, never
 * a replacement for it (prefix rules are easy to get around). Deliberately not `node -e`/`-p` or `python -c`: sessions
 * parse JSON with `node -e` constantly, and the guard judges those by whether they call a write API. `Bash(<p>:*)`
 * matches `<p>` alone or `<p> ` plus arguments, so `node -` (a script on stdin) does not match `node --test`.
 * Kept apart from `DENIED` so `policyDisclosure` still names only the human-merge-mode prohibitions.
 */
const SHELL_EDIT_DENIED = ['Bash(sed -i:*)', 'Bash(perl -i:*)', 'Bash(node -:*)', 'Bash(python -:*)'];

/**
 * Finishes the merge of the ref the merge queue left paused in the bead's worktree on a conflict (bw-eptd.8, retry.ts
 * `mergeFixPrompt`): exact, no other `git merge` form, and `-c core.editor=true` so it never waits on an editor.
 */
export const MERGE_CONTINUE = 'git -c core.editor=true merge --continue';

/** Allowed beyond the build commands. Edits are relative to the launch directory, which is the bead's worktree. */
const ALLOWED = [
  'Read',
  'Glob',
  'Grep',
  'Edit(./**)',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git branch:*)',
  'Bash(git rev-parse:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  MERGE_RULE,
  `Bash(${MERGE_CONTINUE})`,
  'Bash(bd show:*)',
  'Bash(bd list:*)',
  'Bash(bd ready:*)',
  // bw-tfwx.14: an agent asks Beadweaver to run a validation on its latest commit (docs/design/validation-loop.md). Only this
  // verb: the push of a GitHub CI validation is Beadweaver's own, so it does not widen what a session may push.
  'Bash(bw validate:*)',
  'Bash(node scripts/dispatch/handoff.js:*)',
];

/**
 * Allowed exact and with arguments, like a configured command (bw-urfw): `npm` so a fresh worktree can install and
 * run its suite, `node --test` so a single test file can be shown red then green.
 */
const DEFAULT_COMMANDS = ['npm', 'node --test'];

/**
 * Plain-language disclosure of this policy (bw-cgns), shown once before a workspace's first dispatch so the
 * permission set isn't just documented but actually surfaced to the person about to rely on it. Built from
 * `DENIED`/`DEFAULT_COMMANDS` so the wording can't drift from the flags a launch actually passes.
 */
export function policyDisclosure(): string {
  const denied = DENIED.map((d) => /^Bash\((\S+):\*\)$/.exec(d)?.[1] ?? d).join(', ');
  return [
    "Beadweaver is about to dispatch its first AI session on a bead in this installation.",
    'The agent can read and edit files, and run everyday commands like git status, git commit, npm and build/test scripts, without asking the user.',
    `The agent will never ${denied} on its own -- those always need the user.`,
    'The agent can git merge into its own bead branch (to take in main), but never into main itself: the merge queue is the only path onto main.',
    'The agent can suggest closing a bead at any time, but the close itself needs the user\'s approval: the agent asks the user to approve it, with the close reason and any work the close would leave behind.',
    'Anything else, the agent asks the user first.',
  ].join('\n\n');
}

/**
 * Whether a single command segment already runs without an ask under the launch rules that do not depend on
 * configuration (`ALLOWED`'s `Bash(<prefix>:*)` entries and `DEFAULT_COMMANDS`); a configured build command that
 * is not listed here only costs a redundant session rule (bw-avqu).
 */
export function launchCovers(segment: string): boolean {
  const prefixes = [...ALLOWED.flatMap((r) => /^Bash\((.+):\*\)$/.exec(r)?.[1] ?? []), ...DEFAULT_COMMANDS];
  const s = segment.trim();
  return prefixes.some((p) => s === p || s.startsWith(`${p} `));
}

/** Goes into a shell command line inside double quotes, so only an inert character set is accepted. */
/** An absolute script path that can sit in a prompt and a permission rule unquoted: no spaces. */
export const SCRIPT_PATH = /^[A-Za-z0-9._:/@+-]+$/;

export const INERT = /^[A-Za-z0-9 ._:/=@+-]+$/;

/** Where the extension host listens for a dispatched session's asks: one pipe per `dispatch_session`. */
export function askPipe(sessionId: string, platform: NodeJS.Platform, tmpdir: string): string {
  if (!SESSION_ID.test(sessionId)) {
    throw new Error(`Not a dispatch session id: ${sessionId}`);
  }
  if (platform === 'win32') {
    return `\\\\.\\pipe\\beadweaver-${sessionId}`;
  }
  const inTmpdir = path.posix.join(tmpdir, `beadweaver-${sessionId}.sock`);
  if (inTmpdir.length < MAX_SOCKET_PATH) {
    return inTmpdir;
  }
  // A unix socket path is capped (104 bytes on macOS); a sealed run's temp folder can exceed it (connect EINVAL).
  return `/tmp/bw-ask-${sessionId.replace(/-/g, '').slice(0, 16)}.sock`;
}

/** Unix socket paths must stay under this many characters (macOS sun_path is 104 including the terminator). */
const MAX_SOCKET_PATH = 100;

/** The `--mcp-config` file content: scripts/dispatch/permission-server.js as server `bw`, told its pipe and how long to wait for an absent host. */
export function askConfigJson(serverScript: string, pipe: string, deadlineMs: number): string {
  const env = { BW_ASK_PIPE: pipe, BW_ASK_DEADLINE_MS: String(deadlineMs) };
  return JSON.stringify({ mcpServers: { bw: { type: 'stdio', command: 'node', args: [serverScript], env } } }, null, 2);
}

/** The MCP server name and tool in the ask config (`mcpServers.bw`, tool `approve`), as `--permission-prompt-tool` names it. */
export const ASK_TOOL = 'mcp__bw__approve';

/**
 * The permission flags for a dispatched session, for the first launch, a verify retry and a resume. Every Lite session
 * is the interactive TUI (bw-eptd.7), so there is no `--mcp-config`/`--permission-prompt-tool`: an ask is asked in the
 * session's own terminal. `--allowedTools` runs without an ask and `--disallowedTools` is refused without one (a deny
 * wins); each deny has a `PowerShell(...)` twin, since the model may reach for either shell. `mode` is the session's
 * `--permission-mode`: the extension passes `auto` (bw-tcpd, the human overriding bw-zfkb.1). The deny list applies
 * whatever the mode. Build commands that are
 * not shell-inert are left out, i.e. asked, rather than quoted into the line. With `isolationSettings` (bw-ymry) the line ends
 * in `--setting-sources project,local --settings <file>`: user hooks, allow rules and CLAUDE.md stay out of the session, and a
 * non-variadic flag closes `--disallowedTools` before whatever follows (`--session-id`, `--resume`, the prompt). With
 * `pluginDir` (bw-jhhv.1) the line also carries `--plugin-dir <path>`, the extension's own shipped plugin
 * (src/dispatch/pluginDir.ts) -- never a path inside the bead's worktree, so editing a worktree's `kit/` cannot
 * change what the session loads.
 */
export function dispatchPermissionFlags(
  buildCommands: string[],
  handoffScript?: string,
  allowedCommands: string[] = [],
  isolationSettings?: string,
  mode: 'manual' | 'auto' = 'manual',
  pluginDir?: string,
  model?: string,
  agentClose: 'ask' | 'allow' = 'ask',
  boundary?: string,
): string {
  // The extension-shipped handoff script, by absolute path (bw-rdcs.16): a worktree of another repo has no scripts/dispatch/handoff.js.
  // bw-jksn: its sibling phase.js (phase reporting without the kit under .claude/) runs without an ask too.
  const handoff =
    handoffScript !== undefined && SCRIPT_PATH.test(handoffScript)
      ? [`Bash(node ${handoffScript}:*)`, ...(/handoff\.js$/.test(handoffScript) ? [`Bash(node ${handoffScript.replace(/handoff\.js$/, 'phase.js')}:*)`] : [])]
      : [];
  const build = [...DEFAULT_COMMANDS, ...buildCommands, ...allowedCommands].map((c) => c.trim()).filter((c) => c !== '' && INERT.test(c)).flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]);
  // The model runs a command through either shell, so each shell rule has a PowerShell twin (bw-pcvv E4, bw-qjxw.1).
  const twinned = (rules: string[]) => rules.flatMap((r) => (r.startsWith('Bash(') ? [r, r.replace(/^Bash\(/, 'PowerShell(')] : [r]));
  // bw-dhns.8: under an OS boundary the OS refuses the write itself, so the shell-edit forms are not denied.
  const bounded = boundary === WINDOWS_BOUNDARY || boundary === LINUX_BOUNDARY;
  const denied = twinned([...DENIED, ...(bounded ? [] : SHELL_EDIT_DENIED)]);
  const quote = (rules: string[]) => rules.map((r) => `"${r}"`).join(' ');
  // Omitted rather than thrown on an unusable path (bw-jhhv.1): unlike the isolation settings file (always written
  // by the extension itself), a plugin dir failing SCRIPT_PATH just means the install path has spaces -- the same
  // "left out, i.e. asked" treatment handoffScript already gets.
  const plugin = pluginDir !== undefined && SCRIPT_PATH.test(pluginDir) ? ` --plugin-dir "${pluginDir}"` : '';
  // `--no-chrome` (bw-zmxc): since Claude Code 2.1.348 a session on a machine with the Claude in Chrome extension stops at a
  // "Claude in Chrome extension detected" choice before its first turn, and nobody is at a dispatched session's keyboard.
  // The flag is `claude --help`'s own switch for it, and a dispatched session must never drive the user's real browser.
  return `--permission-mode ${mode} --no-chrome --allowedTools ${quote(twinned([...ALLOWED, ...(agentClose === 'allow' ? [CLOSE_RULE] : []), ...handoff, ...build]))} --disallowedTools ${quote(denied)}${isolationSettings === undefined ? '' : ` ${isolationFlags(isolationSettings)}`}${plugin}${model !== undefined && INERT.test(model) ? ` --model ${model}` : ''}`;
}

/**
 * The model every dispatched Lite session runs on (bw-avma): Sonnet by role, per docs/design/source/technical-design-v2.md
 * ("Model by role"). Without `--model` a session inherits the user's default (Opus). Passed on the one flag line, so a
 * first launch, a verify retry and a resume all carry it.
 */
export const DISPATCH_MODEL = 'sonnet';

/** What `liteSessionFlags` is built from: the extension's own settings and shipped files, read fresh at each launch. */
export interface LiteSessionInputs {
  /** `beadweaver.lite.verifyCommands`: the build/test commands a session may run. */
  verifyCommands: string[];
  /** The extension-shipped handoff script (absolute, forward slashes); undefined when not packaged. */
  handoffScript?: string;
  /** `beadweaver.lite.allowedCommands`. */
  allowedCommands: string[];
  /** The generated `--settings` isolation file (bw-ymry). */
  isolationSettings?: string;
  /** The extension-shipped plugin (bw-jhhv.1); undefined in a dev checkout that has not built one. */
  pluginDir?: string;
  /** The Close gate's answer (bw-kcwr, src/gates/closeGate.ts); `ask` when absent. */
  agentClose?: 'ask' | 'allow';
  /** What `session_boundary` records for the session being started (bw-dhns.8). */
  boundary?: string;
}

/**
 * The permission flags of every Lite session (bw-eptd.7): the interactive TUI in auto mode (bw-tcpd), asking in its own
 * terminal. The one place they are composed: the extension passes them to the launcher, and the clean-install check
 * (scripts/clean-install/run.js) probes exactly these, so the check cannot drift from what ships.
 */
export function liteSessionFlags(o: LiteSessionInputs): string {
  return dispatchPermissionFlags(o.verifyCommands, o.handoffScript, o.allowedCommands, o.isolationSettings, 'auto', o.pluginDir, DISPATCH_MODEL, o.agentClose, o.boundary);
}

/**
 * The permission flags of the "Set up verification" session (bw-thax.3), which runs in the main checkout, not a bead worktree.
 * It may read (Read, Glob, Grep, read-only git) and run the one script that writes the agreed gate commands; a candidate build
 * or test command it wants to try is not listed, so it is asked in the session's own terminal and the user decides. Nothing else
 * writes: Edit and Write are denied (the script is the only writer), as are git push and merge, `bd close` and the plain
 * shell-edit forms, each with its PowerShell twin. Mode `default` (not `auto`): every unlisted command asks the user.
 */
export function verificationSetupFlags(setGateScript: string): string {
  const script = SCRIPT_PATH.test(setGateScript) ? [`Bash(node ${setGateScript}:*)`] : [];
  const readOnly = ['Read', 'Glob', 'Grep', ...['status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'ls-files'].map((g) => `Bash(git ${g}:*)`)];
  const twinned = (rules: string[]) => rules.flatMap((r) => (r.startsWith('Bash(') ? [r, r.replace(/^Bash\(/, 'PowerShell(')] : [r]));
  const quote = (rules: string[]) => rules.map((r) => `"${r}"`).join(' ');
  const denied = twinned([...DENIED, MERGE_RULE, CLOSE_RULE, ...SHELL_EDIT_DENIED, 'Edit', 'Write']);
  return `--permission-mode default --allowedTools ${quote(twinned([...readOnly, ...script]))} --disallowedTools ${quote(denied)}`;
}

export function parseFlags(flags: string): ParsedFlags {
  const out: ParsedFlags = { mode: '', allowed: [], disallowed: [] };
  let target: 'allowed' | 'disallowed' | undefined;
  for (const m of flags.matchAll(/"([^"]*)"|(\S+)/g)) {
    const tok = m[1] ?? m[2];
    if (tok === '--permission-mode') {
      target = undefined;
      out.mode = '\0';
    } else if (out.mode === '\0') {
      out.mode = tok;
    } else if (tok === '--allowedTools') {
      target = 'allowed';
    } else if (tok === '--disallowedTools') {
      target = 'disallowed';
    } else if (m[2]?.startsWith('--')) {
      target = undefined;
    } else if (target) {
      out[target].push(tok);
    }
  }
  return out;
}
