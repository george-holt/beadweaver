'use strict';
// Runner adapter: @anthropic-ai/claude-agent-sdk's query(), running a dispatched session inside the
// extension host's own Node process (no terminal, no detached child the extension host doesn't own).
// Filled in by bw-fmrd (Spike: run dispatched sessions through the Claude Agent SDK in the extension host) against
// the bw-ucdc stub. Evidence: scripts/clean-install/sdk-spike/ (throwaway harness, see its README), live probes
// run 2026-10-12 against @anthropic-ai/claude-agent-sdk (npm "latest" at install time) and claude 2.1.296, plus
// Anthropic's own docs (fetched 2026-10-12). No src/ production code changed; no sessionMode default changed.
const { measured, notMeasured } = require('../cell');

module.exports = {
  id: 'sdk',
  label: 'sdk (Claude Agent SDK query(), in-process — bw-fmrd)',
  invocation: "import { query } from '@anthropic-ai/claude-agent-sdk'; query({ prompt: '/bw-dispatch <id> <handoff>', options: { pathToClaudeCodeExecutable: <user's installed claude>, model, cwd, sessionId, settingSources: ['project','local'], allowedTools, disallowedTools, canUseTool } })",
  cells: {
    visibility: measured(
      'Nothing appears: query() runs as library code inside whatever Node process calls it (here, a plain `node` script; in the extension it would be the extension host itself) -- no terminal, no window, no taskbar entry, not even a separate orchestration process the way bg-p has a detached child. The SDK does spawn the real `claude` binary as its own child (see launch-control), but that child is driven over stdio by the in-host query() loop, not surfaced as anything a human could "reveal on demand" without new UI.',
      [
        'scripts/clean-install/sdk-spike/probe-query.mjs (run: `node probe-query.mjs`, no terminal/window appeared)',
        'https://code.claude.com/docs/en/agent-sdk/overview ("Embed Claude Code\'s agent in your own ... application, in a process you operate" / "A library that runs the Claude Code binary") -- fetched 2026-10-12',
      ],
    ),
    'launch-control': measured(
      'Confirmed live: model (`model: "claude-haiku-5-5"`), session id (auto-generated UUID, matching the written `~/.claude/projects/.../<uuid>.jsonl` transcript), cwd (defaults to `process.cwd()`, confirmed via the `system/init` message\'s own `cwd` field) and the executable to spawn (`pathToClaudeCodeExecutable`, pointed at this machine\'s already-installed `claude.exe` rather than the SDK\'s bundled per-platform binary) are all settable. `resume`/`continue`/`forkSession` exist for session control (docs). The `/bw-dispatch <id> <handoff>` CLI string becomes the `prompt` option directly -- same content, no shell-quoting step -- but this spike never drove a whole dispatch flow through it (see cost-and-latency). `settingSources` (`[\'project\',\'local\']` etc.) and a `settings` option stand in for `--setting-sources`/`--settings`; not independently exercised with an explicit non-default `cwd` override.',
      [
        'scripts/clean-install/sdk-spike/probe-query.mjs, session ad54fd33-924a-4a72-93a0-102279e6e8d0 (model, pathToClaudeCodeExecutable, default cwd all observed in its `system/init` message)',
        "https://code.claude.com/docs/en/agent-sdk/typescript (Options table: sessionId/resume/continue/forkSession/settingSources/settings) -- fetched 2026-10-12",
      ],
    ),
    permissions: measured(
      'Isolated from project hooks (`settingSources: []`), passing the exact deny-list strings `src/dispatch/permissions.ts:14` already uses (`[\'Bash(git push:*)\', \'Bash(git merge:*)\', \'Bash(bd close:*)\']`): `echo hello` ran with zero asks (matching "routine shapes raise no ask"); `git push` was refused outright ("Permission to use Bash with command git push has been denied.") with zero `canUseTool` calls -- the same "deny wins, no ask reaches the broker" contract bg-p has today. Separately (default settingSources, project hooks loaded): the in-repo kit\'s `bd-claim-guard` PreToolUse hook denied every Bash call -- including a plain `git status` -- for this ad hoc, unclaimed SDK session, before `canUseTool` was ever reached; the SDK itself emits a runtime warning that a *bare* `allowedTools` entry (e.g. plain `"Bash"`) or a settings allow rule shadows `canUseTool` entirely, consulting it only when evaluation resolves to a prompt. `src/dispatch/permissions.ts:16-30`\'s own ALLOWED list already only uses bare names for `Read`/`Glob`/`Grep` and exclusively fine-grained `Bash(<pattern>:*)` entries, so by this same rule `canUseTool` would be consulted for any unmatched Bash shape (curl|bash, a write outside the worktree) -- not independently re-run with those literal shapes, nor was `bd close`\'s refusal (reasoned equivalent to `git push`\'s), nor a concurrent "ask while a human is also live" case.',
      [
        'scripts/clean-install/sdk-spike/probe-disallowed.mjs, session 876c5357-1bec-42f4-af90-7fe4dd48dd94 ($0.00229, canUseTool count 0; `echo hello` ok, `git push` denied)',
        'scripts/clean-install/sdk-spike/probe-permissions.mjs, session 1c23af9c-9ab5-4769-b654-9dc0c742a625, and probe-cantool.mjs, session faab44b0-3f3f-432d-bfb5-2ccc1bf81dbf (bd-claim-guard denies, `[CLAUDE_SDK_CAN_USE_TOOL_SHADOWED]` warning verbatim)',
        'src/dispatch/permissions.ts:14,16-30 (DENIED, ALLOWED)',
      ],
    ),
    isolation: measured(
      '`settingSources` accepts any subset of `[\'user\',\'project\',\'local\']` or `[]`; omitted, it "loads the same filesystem settings as the Claude Code CLI: user, project, and local" (docs) -- directly expressing Beadweaver\'s own choice of `[\'project\',\'local\']`. Live-confirmed for the "loads" half only: with `settingSources` omitted, this worktree\'s own `.claude/settings.json`-registered `bd-claim-guard` hook fired for an ad hoc SDK session -- project hooks parity holds by default. The "no leak" half (passing `[\'project\',\'local\']` and confirming *no* user-scope hook/command/agent appears) was not independently re-run in this spike, nor was a `--control-no-isolation`-style negative control (bw-ucdc\'s own AC3 pattern) against the SDK specifically. A `settings` option (object or file path) exists as the programmatic equivalent of launcher.ts\'s generated `--settings <isolation.json>` file.',
      [
        'scripts/clean-install/sdk-spike/probe-permissions.mjs / probe-cantool.mjs (bd-claim-guard fired with settingSources omitted)',
        "https://code.claude.com/docs/en/agent-sdk/typescript (settingSources table and default-loading note) -- fetched 2026-10-12",
      ],
    ),
    'end-and-handoff': measured(
      'query() returns an `AsyncGenerator`; the dispatcher would `for await` the message stream and treat the loop ending (after the `result` message) as "session ended" -- observed directly in every probe run. There is no child-process `close` event to listen for (unlike bg-p\'s `ProcessRunner.onExit`, src/dispatch/processRunner.ts:20-62) because the orchestration itself is in-process; the handoff file is still written to disk by `handoff.js` and read back exactly as today.',
      ['scripts/clean-install/sdk-spike/probe-query.mjs, probe-permissions.mjs, probe-disallowed.mjs (all: `for await` loop returns control right after the `result` message, no process-exit handling written or needed)'],
    ),
    lifecycle: notMeasured(
      'No live extension-host-reload or VS Code-quit harness was built in this spike (that is production wiring, out of scope here). Reasoned, not measured: query()\'s own orchestration loop (the async generator, the canUseTool callback, any in-process MCP tool) runs as part of the calling Node process itself -- unlike bg-p\'s detached child or term\'s shell, which are independent OS processes the extension host merely watches, a host reload or VS Code quit would tear this loop down along with the extension. The claude.exe child the SDK spawns underneath is a separate OS process (same family as bg-p\'s), but resuming cleanly after a reload would need new reattachment code (e.g. via `resume`) that bg-p/term do not need, since those are driven from outside the extension host to begin with.',
    ),
    'take-over': measured(
      'Confirmed live: `claude --resume <sdk-session-id> -p "Reply with exactly: RESUMED" --model haiku` returned `RESUMED` for a session run entirely through `query()` -- an SDK session is an ordinary, resumable Claude Code session on disk (`~/.claude/projects/<cwd-slug>/<uuid>.jsonl`), the same mechanism term/bg-p already rely on for Connect/`claude --resume`. What happens if a human resumes while the SDK session is still live (concurrently) was not tested here; bg-p\'s own equivalent case is measured as refused with "session-live" (reasoned equivalent, not independently re-run for sdk).',
      ['This bead, fresh run: `claude --resume 876c5357-1bec-42f4-af90-7fe4dd48dd94 -p "Reply with exactly: RESUMED" --model haiku` -> "RESUMED", exit 0'],
    ),
    observability: measured(
      'Confirmed live: every probe\'s message stream included a `rate_limit_event` (`unifiedWindows.five_hour.utilization`, `.seven_day.utilization`, `overageStatus`, `overageDisabledReason`) and the terminal `result` message carried `total_cost_usd` and full token usage -- structurally identical to bg-p\'s own `-p --output-format stream-json` protocol (bw-hjrn.1, still open: neither is parsed by src/ today), except delivered as typed JS objects through the async generator rather than a JSONL stream to parse by hand -- an `sdk` adapter would have an easier time wiring bw-hjrn.1 than bg-p does, not an already-different answer to "is it used".',
      ['scripts/clean-install/sdk-spike/probe-query.mjs, session ad54fd33-924a-4a72-93a0-102279e6e8d0: rate_limit_event {"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.07,...},"seven_day":{"utilization":0.74,...}},"overageStatus":"rejected","overageDisabledReason":"org_level_disabled"}, result total_cost_usd 0.0079041'],
    ),
    'cost-and-latency': notMeasured(
      'Not measured against the real `/bw-dispatch demo-shout` flow (run.js\'s S10 scenario, the way bg-p\'s mean ~44s/$0.014 figures were gathered): building an sdk-mode launcher integration to drive that flow is exactly the "build" this spike is meant to precede, and is out of scope here (`Not in scope: production code in src/`). Four single-turn `claude-haiku-5-5` probes give directional, not comparable, numbers -- `duration_api_ms` 1907/8744 ms and `total_cost_usd` $0.0079/$0.0090/$0.0090/$0.0023 per call across differently-shaped prompts and tool counts, not a wall-time-to-handoff figure.',
    ),
  },
};
