/** Launch-scoped permission rules for dispatched sessions (docs/design/conventions.md#permissions-bw-napf). No `vscode` import. */

import * as path from 'path';
import { isolationFlags } from './isolation';
import { SESSION_ID } from './retry';

export interface ParsedFlags {
  mode: string;
  allowed: string[];
  disallowed: string[];
}

/** Denied whatever else is allowed (a deny always wins): the human-merge-mode prohibitions. */
const DENIED = ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(bd close:*)'];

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
  'Bash(bd show:*)',
  'Bash(bd list:*)',
  'Bash(bd ready:*)',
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
    'It can read and edit files, and run everyday commands like git status, git commit, npm and build/test scripts, without asking you.',
    `It will never ${denied} on its own -- those always need you.`,
    'Anything else, it asks you first.',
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

const INERT = /^[A-Za-z0-9 ._:/=@+-]+$/;

/** Where the extension host listens for a dispatched session's asks: one pipe per `dispatch_session`. */
export function askPipe(sessionId: string, platform: NodeJS.Platform, tmpdir: string): string {
  if (!SESSION_ID.test(sessionId)) {
    throw new Error(`Not a dispatch session id: ${sessionId}`);
  }
  return platform === 'win32' ? `\\\\.\\pipe\\beadweaver-${sessionId}` : path.posix.join(tmpdir, `beadweaver-${sessionId}.sock`);
}

/** The `--mcp-config` file content: scripts/dispatch/permission-server.js as server `bw`, told its pipe and how long to wait for an absent host. */
export function askConfigJson(serverScript: string, pipe: string, deadlineMs: number): string {
  const env = { BW_ASK_PIPE: pipe, BW_ASK_DEADLINE_MS: String(deadlineMs) };
  return JSON.stringify({ mcpServers: { bw: { type: 'stdio', command: 'node', args: [serverScript], env } } }, null, 2);
}

/** The MCP server name and tool in the ask config (`mcpServers.bw`, tool `approve`), as `--permission-prompt-tool` names it. */
export const ASK_TOOL = 'mcp__bw__approve';

/**
 * The permission flags for a dispatched `claude -p` session, for the first launch, a verify retry and a resume.
 * `--allowedTools` runs without an ask and `--disallowedTools` is refused without one (a deny wins); each deny
 * has a `PowerShell(...)` twin, since the model may reach for either shell. Everything else is an ask: with
 * `askConfig` (the per-session MCP config, bw-qjxw.1) it goes through `mcp__bw__approve` to VS Code; without
 * one there is no prompt tool, so a headless session is refused and an interactive one asks in its terminal.
 * `mode` is `manual` for a headless session; an interactive terminal session passes `auto` (bw-tcpd, the human overriding
 * bw-zfkb.1). The deny list applies in both. `manual`, not `dontAsk`: under `dontAsk` the prompt tool is never called (bw-pcvv E1). Build commands that are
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
  askConfig?: string,
  allowedCommands: string[] = [],
  isolationSettings?: string,
  mode: 'manual' | 'auto' = 'manual',
  pluginDir?: string,
): string {
  // The extension-shipped handoff script, by absolute path (bw-rdcs.16): a worktree of another repo has no scripts/dispatch/handoff.js.
  const handoff = handoffScript !== undefined && SCRIPT_PATH.test(handoffScript) ? [`Bash(node ${handoffScript}:*)`] : [];
  const build = [...DEFAULT_COMMANDS, ...buildCommands, ...allowedCommands].map((c) => c.trim()).filter((c) => c !== '' && INERT.test(c)).flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]);
  // The model runs a command through either shell, so each shell rule has a PowerShell twin (bw-pcvv E4, bw-qjxw.1).
  const twinned = (rules: string[]) => rules.flatMap((r) => (r.startsWith('Bash(') ? [r, r.replace(/^Bash\(/, 'PowerShell(')] : [r]));
  const denied = twinned(DENIED);
  const quote = (rules: string[]) => rules.map((r) => `"${r}"`).join(' ');
  let ask = '';
  if (askConfig !== undefined) {
    if (!INERT.test(askConfig) || askConfig.includes('=')) {
      throw new Error(`The ask config path is not usable on a command line: ${askConfig}`);
    }
    ask = ` --mcp-config "${askConfig}" --strict-mcp-config --permission-prompt-tool ${ASK_TOOL}`;
  }
  // Omitted rather than thrown on an unusable path (bw-jhhv.1): unlike the isolation settings file (always written
  // by the extension itself), a plugin dir failing SCRIPT_PATH just means the install path has spaces -- the same
  // "left out, i.e. asked" treatment handoffScript already gets.
  const plugin = pluginDir !== undefined && SCRIPT_PATH.test(pluginDir) ? ` --plugin-dir "${pluginDir}"` : '';
  return `--permission-mode ${mode} --allowedTools ${quote(twinned([...ALLOWED, ...handoff, ...build]))} --disallowedTools ${quote(denied)}${ask}${isolationSettings === undefined ? '' : ` ${isolationFlags(isolationSettings)}`}${plugin}`;
}

/**
 * Allowed for the rebase conflict-resolution session the merge queue launches (bw-hvjk, AC3): investigate with
 * read-only git, resolve the conflicting files a paused `git rebase` left open for editing, then continue it
 * itself. No `Edit` scope restriction (unlike a dispatched session's `Edit(./**)`) because this session's own
 * prompt already names the files it was launched for, and the conflicting files are the only ones a paused
 * rebase leaves dirty. `Write` too (bw-jbnb.5): given a file full of conflict markers the model rewrites it whole
 * with `Write` rather than `Edit`, and with only `Edit` allowed that write was refused and the session gave up.
 */
const CONFLICT_ALLOWED = ['Read', 'Glob', 'Grep', 'Edit', 'Write','Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git add:*)', 'Bash(git rebase --continue)'];

/**
 * Denied whatever else is allowed, same reasoning as the dispatched session's own `DENIED` (a deny always
 * wins): never push, merge or close a bead, and never abort the rebase itself -- giving up is the merge queue's
 * call, made by re-checking `git.rebaseInProgress` after this session exits, not this session's own.
 */
const CONFLICT_DENIED = ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(git commit:*)', 'Bash(git rebase --abort:*)', 'Bash(bd close:*)'];

/**
 * Permission flags for the one-shot `claude -p` conflict-resolution session (bw-hvjk, AC3): `manual` mode with
 * no `askConfig` (unlike a dispatched session), since a headless one-shot process launched by the queue, not a
 * human, has nowhere to ask -- anything outside `CONFLICT_ALLOWED` is refused outright, not asked.
 */
export function conflictResolutionPermissionFlags(): string {
  const twinned = (rules: string[]) => rules.flatMap((r) => (r.startsWith('Bash(') ? [r, r.replace(/^Bash\(/, 'PowerShell(')] : [r]));
  const quote = (rules: string[]) => rules.map((r) => `"${r}"`).join(' ');
  return `--permission-mode manual --allowedTools ${quote(twinned(CONFLICT_ALLOWED))} --disallowedTools ${quote(twinned(CONFLICT_DENIED))}`;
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
