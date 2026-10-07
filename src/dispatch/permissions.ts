/** Launch-scoped permission rules for dispatched sessions (docs/design/conventions.md#permissions-bw-napf). No `vscode` import. */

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
  'Write(./**)',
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

/** Goes into a shell command line inside double quotes, so only an inert character set is accepted. */
/** An absolute script path that can sit in a prompt and a permission rule unquoted: no spaces. */
export const SCRIPT_PATH = /^[A-Za-z0-9._:/@+-]+$/;

const INERT = /^[A-Za-z0-9 ._:/=@+-]+$/;

/**
 * The permission flags for a dispatched `claude -p` session, for both the first launch and a resume.
 * `dontAsk` turns every unlisted action into a refusal (a headless session cannot prompt), `--allowedTools`
 * is the allowlist and `--disallowedTools` the explicit prohibitions. Build commands that are not
 * shell-inert are left out, i.e. refused, rather than quoted into the line.
 */
export function dispatchPermissionFlags(buildCommands: string[], handoffScript?: string): string {
  // The extension-shipped handoff script, by absolute path (bw-rdcs.16): a worktree of another repo has no scripts/dispatch/handoff.js.
  const handoff = handoffScript !== undefined && SCRIPT_PATH.test(handoffScript) ? [`Bash(node ${handoffScript}:*)`] : [];
  const build = buildCommands.map((c) => c.trim()).filter((c) => c !== '' && INERT.test(c)).flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]);
  const quote = (rules: string[]) => rules.map((r) => `"${r}"`).join(' ');
  return `--permission-mode dontAsk --allowedTools ${quote([...ALLOWED, ...handoff, ...build])} --disallowedTools ${quote(DENIED)}`;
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
    } else if (target) {
      out[target].push(tok);
    }
  }
  return out;
}
