# Spike: hide, show and rehydrate one Claude session in a terminal and in the Claude Code tab (bw-vkbn)

Run 2026-10-26 on Windows 11, VS Code 1.143.1, Claude Code CLI and extension 2.1.310, on the
user's own profile (the extension and its login are needed, so not test-electron's fresh profile),
in extension-development windows opened by `node scripts/spike/run-session-hosts.js` on the
bw-vkbn worktree. Probe: `scripts/spike/session-hosts/` (`extension.js` hosts run, `input.js`
typing isolation, `gui.js` GUI-first run). Every step is judged from the session's transcript
(`~/.claude/projects/<folder slug>/<id>.jsonl`), Claude's own per-process status files
(`~/.claude/sessions/<pid>.json`: `status` idle | busy | waiting, `sessionId`, `entrypoint` cli |
claude-vscode) and the OS process list, never by eye. Throwaway sessions only; no bead's session
was touched. Logs: the session scratchpad's `session-hosts-run{2..7}.log`.

## Short answer

Yes to all of it, with two rules that bound the design:

1. **The session is the transcript; a host is a view.** One session moved terminal to tab to
   terminal and tab to terminal to tab, keeping its memory, verified by a recall question whose
   answer had to be the word taught at the start. Hide and show work in both hosts; closing a
   host ends its process and reopening by id rehydrates the session in either host.
2. **The Claude tab resumes only sessions it lists**: sessions started in the window's first
   workspace folder, worktrees excluded, `claude -p` sessions excluded unless
   `claudeCode.claudeProcessWrapper` is set. Asked for any other id it starts a fresh
   conversation. bw-nekn's "Won't do" (2026-10-11) stands on its facts; it should now read: a
   dispatched bead's session can live in the Claude tab if, and only if, the window's workspace
   folder is that bead's worktree (the second-window design), or Anthropic adds a cwd or
   worktree option to `claude-vscode.editor.open`.

And one finding that reaches into the product today:

3. **Typed input into a live Claude terminal submits only when it is short.** A 150-character
   question typed with `terminal.sendText` lands in the TUI's input box as an unsent draft
   (the TUI treats the burst as a paste and waits for Enter; a separate Enter 800 ms later does
   not submit it either); a 33-character question submits at once. This holds for fresh and
   resumed sessions alike. Passing the text as the command-line argument of `claude --resume`
   always works. `SessionTerminals.message` (src/dispatch/sessions.ts) types the verify-retry
   prompt, which is long, into the live session with the same `sendText`; whether that path has
   ever delivered a retry, rather than the resume-with-argument fallback in src/dispatch/retry.ts,
   needs checking (follow-up, not this spike).

## What each run established

| Run | Step | Result |
|---|---|---|
| 1 | launch | Empty log: `code --new-window` hands off to the running VS Code, which never sees the launcher's env. Config moved to a file in `%TEMP%`. |
| 2, 3 | G1 (foreign id) | The tab sent `resolve_session_request`, found nothing, spawned with `resume: undefined` (extension log). A second open by the same id created a second panel: the first was never bound to it. |
| 3 | G1 (`-p` session in the workspace folder) | Same: not listed, because `includeProgrammaticSessions` is `Boolean(m4("claudeProcessWrapper"))` in the bundle. |
| 2, 3, 4 | T2, T3, G4, F2 | Every long typed question into a resumed terminal was dropped: status stayed idle, no user turn. |
| 4 | T0 | A fresh `claude` accepted a 38-character line at once and answered; `/exit` worked. |
| 4 | G1, G2, G3 | Opened by id, the tab attached to the session (title "Pineapple", status file with our id); a second open focused the existing panel, no new process; closing the tab ended the process; reopening by id attached a new process to the same id. |
| 4 | F1 | The foreign id attached a new session id (7dcadd46): a fresh conversation. |
| 5 | T0.secondTurn, A, B | Long question dropped in the fresh session too, and in the resumed one with and without a separate Enter. |
| 5 | C | Short question into the resumed session: status busy, user turn added, reply "pineapple". Memory across resume confirmed. |
| 5 | D | `claude --resume <id> "<long question>"`: reply "pineapple". |
| 5 | G1, G2 | The `prompt` argument of `claude-vscode.editor.open` and the `vscode://anthropic.claude-code/open?session=&prompt=` route produced no turn. |
| 7 | G0 | A new tab conversation; the human typed the teaching line; reply arrived; session e589a1d4. |
| 7 | G1 | Closing the tab ended its process within 30 s. |
| 7 | T1 | Hidden terminal `claude --resume e589a1d4`: idle; short recall answered "pineapple". |
| 7 | T2 | Terminal hidden (still listed in the window) and shown; recall answered "pineapple" again. |
| 7 | T3 | `/exit` ended the process. |
| 7 | G2 | Tab reopened by id: attached to e589a1d4, title "Pineapple". |

Also seen (run 5's "Pineapple" tab, screenshot in the conversation): when a Claude process from a
disposed terminal was still finishing, the tab showed "This conversation is still open somewhere
else. Using it in two places at once can mix up its messages" with an "Open here anyway" button.
The two-hosts hazard is real and the extension already guards against it; a host hand-off must
end the old process first (`/exit` lands when short; `terminal.dispose()` leaves the process to
finish on its own).

## What the resumed session runs in

A session resumed from another folder records that folder as `cwd` on its new turns (the `-p`
test earlier that day: 16 entries with the original folder, 4 with the new one). A bead's
session resumed from the main checkout would run its tools in the main checkout until it
changes directory, and the kit's claim guard denies writes there. In the second-window design
the workspace folder is the worktree, so this does not arise; in any other design the resume
prompt must `cd` first.

## What does not follow a session into the tab

The launch flags (`--permission-mode auto`, the allowed and denied tool lists, the
`--setting-sources project,local --settings` isolation file, the plugin dir;
src/dispatch/permissions.ts:131). The tab spawns with its own permission mode (auto, in the
log) and the repo's hooks from cwd: the kit's SessionStart hooks ran inside the tab's sessions.
The hard rules (claim guard, merge gate) hold; the soft ones (no asks for build commands) would
not.

## Limits

One user's profile; Windows only; Claude Code 2.1.310; throwaway sessions with no tools. The
tab's memory after rehydration was shown by attachment (same id, the session's own title), not by
a typed recall, since nothing can type into the webview; the terminal's was shown by recall. Five
to ten sessions' worth of one-word answers were spent on the user's subscription. The probe
window's leftover processes are the Claude tab's own idle sessions in those windows.

## What bw-nekn's "Won't do" becomes

Revise to: "Connect in the Claude tab is possible when the window's workspace folder is the
bead's worktree; the tab lists only that folder's interactive sessions. Revisit if the open
command takes a cwd or the list includes worktrees." The feature request to Anthropic is the
cheap move: a cwd argument on `claude-vscode.editor.open`, or `includeWorktrees` on the tab's
list, would make the main-checkout window able to open any bead's session.

## Design consequences (for the review's §2.3 and the "talk to the bead" epic)

- A bead's session can be hidden in a terminal while it works and opened in the Claude tab when
  the human wants to talk, provided the window is on the worktree, or the human types in a
  terminal otherwise. Moving between hosts costs one process end and one resume.
- The opening message of a conversation (the handoff's decision block) must go in as the resume
  command's argument or a system prompt, not typed: typed long text becomes an unsent draft.
- The extension's two-hosts guard means Beadweaver must end its terminal process before handing
  a session to the tab, and must not type into a session the tab holds.
