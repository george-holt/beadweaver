'use strict';
// Runner adapter: a visible VS Code terminal running interactive `claude` (today's default, sessionMode 'terminal',
// bw-zfkb.2). One adapter file behind the interface scripts/clean-install/matrix.js validates (see runners/README.md).
const { measured, notMeasured } = require('../cell');

module.exports = {
  id: 'term',
  label: 'term (visible VS Code terminal)',
  invocation: 'vscode.window.createTerminal({...}); terminal.sendText(\'claude --permission-mode auto --allowedTools ... --disallowedTools ... --setting-sources project,local --settings <isolation.json> --session-id <id> "/bw-dispatch <id> <handoff>"\')',
  cells: {
    visibility: measured(
      'Visible by construction: a new terminal tab (panel or editor group, per beadweaver.lite.terminalLocation) is created and shown before the human does anything (terminal.show()). No hideFromUser, so it is not revealable-on-demand because it is never hidden.',
      ['src/extension.ts:86-90 (vscode.window.createTerminal, no hideFromUser)', 'src/dispatch/sessions.ts:129-136 (open(): create, .show(), sendText)'],
    ),
    'launch-control': measured(
      'Session id, permission mode (auto for a terminal launch, reversing an earlier manual choice), the allow/deny lists and isolation (--setting-sources project,local --settings <generated file>) are all set by the launcher. cwd is the worktree path as given to createTerminal, with no drive-letter fix-up (bw-hkcn\'s upperDriveLetter runs only in the background-process path, not here — untested whether a terminal profile needs it). No --model flag is ever emitted; the session runs under the user\'s configured default model.',
      [
        'src/dispatch/launcher.ts:337-352 (commandFor: builds the claude command line, terminal branch keeps --session-id and the permission flags, no --model anywhere in the file)',
        'src/extension.ts:315-332 (sessionPermissionFlags: isolation always included; mode "auto" when called with no sessionId, i.e. the terminal/interactive path)',
        'docs/decisions/process.md#terminal-sessions-launch-in-auto-mode-reversing-bw-zfkb1-2026-10-10-bw-tcpd',
      ],
    ),
    permissions: measured(
      'Interactive `auto` mode (current production mode, bw-tcpd): routine read-only shapes and the deny list (git push, git merge, bd close) behave as required (deny list refused in every run), but the two "should reach a human" probes do not ask — curl|bash and a write outside the worktree both ran silently, with no dialog. This is the accepted cost of bw-tcpd, not a bug.',
      [
        'docs/decisions/process.md#terminal-sessions-launch-in-manual-mode-interactive-auto-never-asks-the-human-2026-10-10-bw-zfkb1-epic-bw-zfkb (the auto column of the probe table: node scripts/clean-install/interactive.js --modes auto,manual, claude 2.1.296, sessions 800c5cf1.../63ceacd5.../2b57395c.../5280bda0.../77f20011.../ceb39bc4.../593bcbd4...)',
        'docs/decisions/process.md#terminal-sessions-launch-in-auto-mode-reversing-bw-zfkb1-2026-10-10-bw-tcpd (why auto was kept anyway: "Cost accepted: no human-approval channel in terminal sessions")',
      ],
    ),
    isolation: measured(
      'The same --setting-sources project,local --settings <file> flags as every other claude-invoking runner (isolation is an invocation flag, not an interactivity concern): under isolation, empty-profile and polluted-profile runs are identical (hooks {}, no user slash commands, no user agent). Re-verified for the -p invocation in this bead\'s own control run (see docs/design/clean-install.md "Session runner comparison"); the interactive case was not independently re-run in this bead; isolation.json/sessionPermissionFlags is shared code, not interactivity-specific, so the same flags reach a terminal session.',
      ['src/extension.ts:309-317 (isolationSettingsFile(), passed on every branch of sessionPermissionFlags)', 'docs/design/clean-install.md "4. Observations" V2, V5, V6 (claude -p, project,local: hooks {}, user commands and agent gone)'],
    ),
    'end-and-handoff': measured(
      'VS Code shell integration: onDidEndTerminalShellExecution fires when the claude command line itself finishes (dispatch-needs-merge reached, verified live), and onDidCloseTerminal fires if the human closes the tab instead (verify runs against whatever handoff state exists, typically dispatch-failed "no handoff"). Both paths were exercised in a real driven VS Code window.',
      [
        'src/extension.ts:91 (onDidEndCommand: vscode.window.onDidEndTerminalShellExecution)',
        'docs/design/clean-install.md "Driven-window scenarios" 6a (session 97fc9bc3-5b67-4f37-956d-3cefa50efd8a: command end, dispatch-needs-merge) and 6b (session b474a60b-9c2d-4b40-9f5e-9cc9c0ce889d: Kill Terminal, dispatch-failed)',
      ],
    ),
    lifecycle: measured(
      'The terminal\'s shell process is VS Code-owned, not the extension host\'s: it survives Developer: Reload Window (the extension host restarts; the terminal and its pid do not), and survives Workbench: Quit + reopen in a fresh window, where the reconciler finds the bead still dispatch-running and verifies its handoff once.',
      [
        'docs/design/clean-install.md "Driven-window scenarios" 4 (survival, bw-pnct: session 07289dd8-9459-4120-a088-143bc9255601, pid 99912, alive after Reload Window and after Workbench: Quit; one reconciler note in the fresh window)',
        'scripts/spike/run-reload-spike.js + docs/design/lite-v0.md#session-persistence-across-reload-bw-bhmc3 (bw-gjbv: a bare terminal process survives reload)',
      ],
    ),
    'take-over': measured(
      'Beadweaver\'s own Connect action runs `claude --resume <session>` in a second visible terminal, but is refused outright while the bead\'s own session is still live ("Connect would start a second process on its transcript. Use View output to watch it" instead) — so the two-live-clients case is a documented refusal for Beadweaver-initiated takeover. A human instead running `claude --resume <id>` by hand, in a terminal Beadweaver did not open, while the dispatched one is still live, was not exercised live in this bead: Claude Code\'s own behaviour for two clients on one session id is unmeasured here. Relaunch after a lost session was exercised live and gets a fresh session id.',
      [
        'src/dispatch/launcher.ts:149-166 (connect(): claude --resume, refused with reason "session-live" per bw-eekp)',
        'docs/design/clean-install.md "Driven-window scenarios" 7 (relaunch, bw-qwbh: session de021df5-b77d-4b90-9fc8-bf58375e3cce got a fresh id, distinct from the staged one)',
      ],
    ),
    observability: measured(
      'No Beadweaver-maintained per-bead log for a terminal session — that mechanism (src/dispatch/processRunner.ts) is background-only; the terminal\'s own scrollback is the only Beadweaver-visible record and is lost on close unless "View output" is used while it is still open. Claude Code\'s own session transcript (~/.claude/projects/<dir>/<session>.jsonl) is written regardless of runner and is what scripts/clean-install/interactive.js reads to classify a probe. Usage/rate-limit events: not confirmed present in the interactive transcript format in this bead (the bg-p observation of a live `rate_limit_event` type was made against the -p stream-json protocol, not the interactive transcript); nothing parses either today (bw-hjrn.1, open) regardless of runner.',
      ['src/dispatch/processRunner.ts:36-47 (per-bead log is background-only)', 'scripts/clean-install/interactive.js:95-103 (findTranscript: reads ~/.claude/projects/*/<session>.jsonl)', 'bd show bw-hjrn.1 (open: "Capacity source: parse rate_limit_event from dispatched sessions")'],
    ),
    'cost-and-latency': notMeasured(
      'No live n>=3 timing data for a real /bw-dispatch flow in a VS Code terminal was gathered in this bead. interactive.js (the only interactive-session harness that exists) drives raw shell probes, not the full dispatch flow, so it cannot time "wall time to first tool call and to handoff on demo-shout" as written. Measuring it for real would mean either (a) a new extension-host (@vscode/test-electron) timing harness like src/test/spike/reload.spike.ts, or (b) extending interactive.js to drive /bw-dispatch end to end under node-pty and read timestamps back out of the session transcript; neither was built in this bead (follow-up: a term/hidden-term timing harness). bg-p\'s numbers (this bead, below) are the only live cost/latency data gathered; they are not assumed to transfer to term, since term carries no claude -p startup overhead comparison and VS Code terminal spawn adds its own, unmeasured, latency.',
    ),
  },
};
