'use strict';
// Runner adapter: `claude --bg` / `--background` (a real CLI flag in the installed claude 2.1.296, not the launcher's
// own "background" sessionMode, which is bgP.js). Starts a session and returns immediately; `claude attach <id>`,
// `claude logs <id>`, `claude stop|kill <id>` and `claude rm <id>` manage it; `claude agents` lists running ones.
// Not implemented in src/ (spike row only, bw-ucdc).
const { notMeasured } = require('../cell');

// Real, live findings gathered for this bead (see docs/design/clean-install.md "Session runner comparison"):
// `claude --bg --model haiku --session-id <uuid> "..."` in a fresh, never-opened scratch directory refused with
// "Workspace not trusted. Run `claude` in <dir> once and accept the trust prompt, then retry." -p explicitly
// documents that -p skips the trust dialog in non-interactive mode ("--help": "-p, --print ... The workspace trust
// dialog is skipped when Claude is run in non-interactive mode"); --bg carries no such exemption. A bead worktree is
// a fresh directory every time (a new bead = a new worktree), so this blocks --bg on first launch unless the
// directory is pre-trusted. The only observed way to pre-trust non-interactively is writing the project's entry into
// ~/.claude.json's trust record directly (confirmed present at <CLAUDE_CONFIG_DIR or ~/.claude>/.claude.json
// ".projects" keys) — which the clean-install policy explicitly forbids ("never edit the customer's ~/.claude ...
// without an explicit, per-action yes", docs/design/clean-install.md §5), so it was not attempted.
const TRUST_BLOCKER =
  'claude --bg does not skip the workspace-trust dialog the way -p does (confirmed live: a fresh scratch directory refused with "Workspace not trusted. Run `claude` ... once and accept the trust prompt, then retry"; claude --help documents the -p exemption explicitly and lists no equivalent for --bg). Every bead worktree is a fresh directory, so first-launch dispatch with --bg would need the directory pre-trusted first. The only non-interactive way to do that observed is writing to ~/.claude.json\'s trust record, which the clean-install policy forbids editing without an explicit, per-action yes (docs/design/clean-install.md §5) — so it was not attempted, and --bg stays unusable as a dispatch runner until this is resolved or Claude Code adds a flag for it.';

module.exports = {
  id: 'bg',
  label: 'bg (claude --bg / --background)',
  invocation: 'claude --bg --model <m> --session-id <id> --permission-mode manual --allowedTools ... --disallowedTools ... --setting-sources project,local --settings <isolation.json> "/bw-dispatch <id> <handoff>"',
  cells: {
    visibility: notMeasured(`Blocked before any launch could be observed: ${TRUST_BLOCKER}`),
    'launch-control': notMeasured(`--bg accepts --session-id, --permission-mode, --allowedTools/--disallowedTools, --setting-sources/--settings and --model per claude --help, so flag-level compatibility looks the same as -p; but no launch in a fresh (untrusted) worktree could actually be driven in this bead. ${TRUST_BLOCKER}`),
    permissions: notMeasured(`No session ever started. ${TRUST_BLOCKER}`),
    isolation: notMeasured(`No session ever started. ${TRUST_BLOCKER}`),
    'end-and-handoff': notMeasured('Not measured: claude agents / claude logs <id> would be the mechanism (polling for the session\'s own exit status), but no session could be started to observe it against. See launch-control.'),
    lifecycle: notMeasured('Not measured: a --bg session is a background OS process started by the CLI itself, not something Beadweaver spawns or VS Code hosts, so extension-host reload is moot for it; whether it survives a full machine/claude-daemon restart was not tested. See launch-control.'),
    'take-over': notMeasured('Not measured directly, but documented by the CLI itself: `claude attach <id>` opens a background session in the current terminal, and `claude stop|kill <id>` stops one whose conversation can be resumed later. No session could be started to confirm this live.'),
    observability: notMeasured('`claude logs <id>` prints a background session\'s recent terminal output per --help, which would be the per-bead observability channel, but no session could be started to confirm its content or whether it includes rate_limit_event-equivalent data.'),
    'cost-and-latency': notMeasured(`No session ever started. ${TRUST_BLOCKER}`),
  },
};
