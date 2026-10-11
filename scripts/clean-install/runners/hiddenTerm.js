'use strict';
// Runner adapter: the same claude invocation as term, but created with vscode.window.createTerminal({ hideFromUser:
// true }) and shown only on terminal.show() — not implemented in src/ today (this is a spike row, bw-ucdc). Per the
// bead's own guidance, hidden-term shares its permissions and isolation cells with term (same invocation); only the
// cells that differ (visibility, end-and-handoff, lifecycle, take-over) get their own reasoning here.
const { measured, notMeasured } = require('../cell');
const term = require('./term');

module.exports = {
  id: 'hidden-term',
  label: 'hidden-term (createTerminal hideFromUser: true)',
  invocation: 'Same as term, but vscode.window.createTerminal({ ..., hideFromUser: true }); revealed only by calling terminal.show() later',
  cells: {
    visibility: measured(
      'Hidden by construction: nothing appears in the terminal panel, tab list or any taskbar-equivalent until a human (or the extension) calls terminal.show(). TerminalOptions.hideFromUser is a VS Code API contract that affects only whether the terminal is listed/surfaced in the UI — not implemented in Beadweaver today (sessions.ts always calls .show() right after create, src/dispatch/sessions.ts:134); adding a hidden runner would mean a new code path, not a flag flip on the existing one.',
      ['VS Code API: TerminalOptions.hideFromUser ("When true the terminal will never be displayed to the user... can still be shown by calling .show()")', 'src/dispatch/sessions.ts:129-136 (today\'s open(): always creates visible and calls .show() immediately — the hidden path does not exist yet)'],
    ),
    'launch-control': term.cells['launch-control'],
    permissions: measured(
      `${term.cells.permissions.value} hideFromUser changes no part of the invocation the process sees (not the command line, env, or cwd), so this is the same auto-mode behaviour as term, not independently re-run: one sanity probe to confirm (per the bead's own "avoid duplicate spend" guidance) was judged not worth a fresh @vscode/test-electron download in this bead (see cost-and-latency below) and was skipped; the equivalence is reasoned from the VS Code API contract, not re-measured.`,
      [...term.cells.permissions.evidence, 'VS Code API: TerminalOptions.hideFromUser only changes UI visibility, documented as such'],
    ),
    isolation: measured(
      `${term.cells.isolation.value} Same reasoning as permissions: hideFromUser does not change --setting-sources/--settings, so the empty-vs-polluted identity observed for term and the -p invocation is assumed to hold; not independently re-run.`,
      [...term.cells.isolation.evidence],
    ),
    'end-and-handoff': measured(
      'VS Code fires onDidEndTerminalShellExecution and onDidCloseTerminal for a terminal regardless of hideFromUser (the event is keyed on the Terminal object, not its visibility); a hidden terminal\'s shell command ending is observable the same way term\'s is. Not independently re-run with a real hidden terminal in this bead — reasoned from the VS Code API surface (the two events take no visibility-related option) rather than measured live.',
      ['VS Code API: window.onDidEndTerminalShellExecution / onDidCloseTerminal fire per Terminal, with no visibility precondition documented', 'src/extension.ts:91 (the callback Beadweaver already wires for the visible case)'],
    ),
    lifecycle: measured(
      'A hidden terminal is still a VS Code-owned pty/shell process, so the reload/quit survival term showed should hold unchanged by hideFromUser (the option affects presentation only, not process ownership or the extension-host/renderer boundary that reload crosses). Not independently re-run with a hidden terminal in this bead.',
      ['VS Code API: hideFromUser documented as UI-only; process lifetime is governed by the same pty host regardless', 'docs/design/clean-install.md "Driven-window scenarios" 4 (term\'s measured result, reused by reasoning)'],
    ),
    'take-over': measured(
      'Connect (claude --resume in a second terminal) and its session-live refusal operate on the bead\'s recorded session id and cwd, not on terminal visibility, so they apply unchanged. The one new wrinkle a hidden runner adds — a human calling terminal.show() to reveal the live session instead of (or before) using Connect/View output — was not built or tested in this bead; there is no code path for it yet.',
      ['src/dispatch/launcher.ts:149-166 (connect(): runner-agnostic, keyed on session id/cwd)', 'VS Code API: terminal.show() is the only way to reveal a hideFromUser terminal; no Beadweaver command calls it today'],
    ),
    observability: term.cells.observability,
    'cost-and-latency': notMeasured(
      `Same gap as term (see term's cost-and-latency reason) plus hideFromUser is not implemented, so there is no real invocation to time yet. A fresh @vscode/test-electron download (not cached in this worktree, ~340 MB per CLAUDE.md) to build a one-off visibility sanity probe was judged disproportionate to what it would show (a UI-only flag) and was not done in this bead; recorded as a follow-up rather than spent here.`,
    ),
  },
};
