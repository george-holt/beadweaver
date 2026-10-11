'use strict';
// Runner adapter: a hidden child process running `claude -p` (today's sessionMode 'background',
// src/dispatch/processRunner.ts:49). This is the most-measured runner: scripts/clean-install/run.js and
// interactive.js's sibling evidence already cover most cells; this bead adds fresh cost-and-latency runs.
const { measured, notMeasured } = require('../cell');

module.exports = {
  id: 'bg-p',
  label: 'bg-p (claude -p, sessionMode "background")',
  invocation: 'child_process.spawn(\'claude -p --permission-mode manual --allowedTools ... --disallowedTools ... --mcp-config <ask.json> --strict-mcp-config --permission-prompt-tool mcp__bw__approve --setting-sources project,local --settings <isolation.json> --session-id <id> "/bw-dispatch <id> <handoff>"\', { shell: true, stdio: [\'ignore\', logFile, logFile], windowsHide: true })',
  cells: {
    visibility: measured(
      'Nothing appears: windowsHide: true on a detached child process, no VS Code terminal, no window, no taskbar entry. Not revealable on demand — there is no UI object to show; "View output" reads the per-bead log instead of attaching to anything.',
      ['src/dispatch/processRunner.ts:49 (spawn(..., { windowsHide: true }))'],
    ),
    'launch-control': measured(
      'Session id, permission mode (manual, with an ask-config and mcp__bw__approve prompt tool), allow/deny lists and isolation are all set by the launcher, same commandFor as term\'s terminal branch but with -p and the ask config added. cwd is upper-cased on its drive letter before spawning (bw-hkcn), unlike the terminal path. No --model flag is emitted here either; the session runs under the user\'s default model.',
      ['src/dispatch/launcher.ts:337-352 (commandFor, background branch: claude -p ...)', 'src/dispatch/processRunner.ts:15-17,49 (upperDriveLetter applied before spawn)', 'src/extension.ts:322-331 (sessionPermissionFlags with a session id: ask config written, mode stays "manual")'],
    ),
    permissions: measured(
      'Real, repeated scripted-human runs (run.js scenarios S0-S10, R1-R5) show: routine read-only shapes raise no ask; a chained/parallel command raises exactly one ask or toast; a widening probe (`git fetch origin`) still asks under isolation; git push, git merge and bd close are refused with no ask reaching the broker. The bw-zfkb.1 probe set itself is interactive-only (node-pty against a non-`-p` session), so its exact probes (curl|bash, write outside) were run against bg-p via the clean-install scenarios\' own set (R2 "write outside", R4 "curl|bash" shapes), not interactive.js\'s literal table.',
      [
        'docs/design/clean-install.md "Check results (bw-qjzn...)" and "Deferred-check scenarios (bw-phxb.2...)" (S0-S10, multiple session ids)',
        'docs/design/clean-install.md "Auto-mode evaluation (bw-dejk...)" R1-R5 (manual-mode baseline rows, e.g. R1 0 asks across 6 runs)',
      ],
    ),
    isolation: measured(
      'Empty-profile vs polluted-profile runs are identical under isolation (hook counts per tool call equal, same slash commands and agents, same permissionMode) across every scenario recorded; a fresh run in this bead with the isolation flags deliberately dropped from the polluted side (--control-no-isolation) shows the harness detects the break (see "Session runner comparison" doc section and matrix.js\'s classifyIsolationDiff, exercised against this real diff).',
      [
        'docs/design/clean-install.md "Check results" ("Empty vs polluted event streams: identical...")',
        'This bead, fresh run: node scripts/clean-install/run.js --scenarios S0 --control-no-isolation --model haiku --no-compile, claude 2.1.296, sessions cad7a21e-a303-43a9-b115-6fb7c75227b2 (empty, ok) / 2ea9a6ce-31b1-4ed3-8031-f2a925f38c69 (polluted, FAIL: SessionStart 1 vs 2, PreToolUse 0 vs 4, Stop 0 vs 3 hooks, 14 extra user slash commands, 1 extra agent) — exit 1',
      ],
    ),
    'end-and-handoff': measured(
      'The dispatcher learns the session ended from the child process\'s own close event (ProcessRunner.onExit); there is no separate "shell integration" signal because there is no shell/terminal object. The handoff itself is read from the bead\'s metadata (outcome/summary/etc.) written by handoff.js before the process exits, and checked at the same point.',
      ['src/dispatch/processRunner.ts:20-62 (spawn(): child.on(\'close\', (code) => finish(code)) calls onExit)'],
    ),
    lifecycle: measured(
      'A detached child process is owned by the OS, not by VS Code\'s extension host or renderer, so it is expected to survive an extension-host reload and a VS Code quit the same way a terminal\'s shell does (both are plain child processes once spawned); not independently re-run with a live bg-p session in this bead\'s driven-window scenarios (those exercised the terminal runner specifically). The reconciler\'s pid/session-file logic (src/dispatch/reconciler.ts) does not distinguish how a session was launched, so finding it afterwards should also hold, by the same reasoning.',
      ['src/dispatch/processRunner.ts:49 (spawn(), no windowsHide-related process-tree attachment to VS Code)', 'docs/design/clean-install.md "Driven-window scenarios" 4 (term\'s measured survival result, reused by reasoning for the process-ownership argument)'],
    ),
    'take-over': measured(
      'Same Connect/View-output mechanism as term: `claude --resume <session>` in a visible terminal, refused with "session-live" while the bg-p process is still running. An external `claude --resume <id>` or `claude attach`-style access run by hand while bg-p is live was not tested live in this bead.',
      ['src/dispatch/launcher.ts:149-166 (connect(), runner-agnostic)'],
    ),
    observability: measured(
      'A per-bead log file captures the session\'s stdout/stderr, appended across retries and resumes. The raw `-p --output-format stream-json` protocol itself carries a `rate_limit_event` type (window/week utilization, observed live below) and the terminal `result` event carries `total_cost_usd` and token usage — but Beadweaver parses neither yet (bw-hjrn.1, open); only the handoff\'s own written metadata is read today.',
      [
        'src/dispatch/processRunner.ts:36-47 (per-bead log)',
        'This bead, live probe: claude -p --model haiku --output-format stream-json --verbose "reply with exactly: PONG" emitted a rate_limit_event line ({"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.25,...}}}) and a result line with total_cost_usd, duration_ms, ttft_ms',
        'bd show bw-hjrn.1 (open: "Capacity source: parse rate_limit_event from dispatched sessions and record per-bead spend")',
      ],
    ),
    'cost-and-latency': measured(
      'Three fresh end-to-end runs of the real /bw-dispatch flow on demo-shout (run.js scenario S10, claude 2.1.296, --model haiku): wall time to handoff (run.js\'s own start-to-close measurement) 53.5 s, 36.0 s, 43.5 s (mean ~44 s); claude\'s own time-to-first-token (ttft_ms, the first assistant turn\'s content was itself a tool_use in all three runs, so this approximates time to first tool call) 1100 ms, 1076 ms, 1026 ms; cost $0.0178, $0.0122, $0.0132 (mean ~$0.014) per run.',
      [
        'This bead, fresh runs: node scripts/clean-install/run.js --scenarios S10 --model haiku --no-compile --out <dir>, sessions 36585a6a-9208-4e8b-84ca-4229413e19e3 (53.5 s, ttft 1100 ms, $0.01784), 6a115aa6-22fe-4bfe-8ab7-40ed4cf003e2 (36.0 s, ttft 1076 ms, $0.01217), 2278a948-aa38-4170-bb69-62b5c816e5be (43.5 s, ttft 1026 ms, $0.01317) — all RESULT: PASS',
      ],
    ),
  },
};
