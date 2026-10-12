# bw-fmrd SDK spike harness

Throwaway probes for bw-fmrd (*Spike: run dispatched sessions through the Claude Agent SDK in the
extension host*), **not** part of the extension — a separate `package.json`/`node_modules` so
`@anthropic-ai/claude-agent-sdk` never becomes a dependency of the shipped extension bundle. Safe
to delete; every finding it produced is written up in
[docs/design/clean-install.md](../../../docs/design/clean-install.md) section 7 and cited from
`scripts/clean-install/runners/sdk.js`.

Install once with `npm install --prefix scripts/clean-install/sdk-spike` (pulls
`@anthropic-ai/claude-agent-sdk`, its Windows binary optional dependency, and `esbuild`).

- `probe-entry.js` / `build-probe.cjs` — bundles `probe-entry.js` under the exact esbuild config
  `esbuild.js` uses for `dist/extension.js` (cjs, platform node, target node20, `vscode` external),
  to check the SDK's ESM-only package (`sdk.mjs`) bundles cleanly into the extension host's format.
- `probe-query.mjs` — a live `query()` call with no `ANTHROPIC_API_KEY` set, pointed via
  `pathToClaudeCodeExecutable` at this machine's already-logged-in `claude` CLI: does the SDK reuse
  that OAuth/subscription session, or does it require its own API key?
- `probe-permissions.mjs` / `probe-cantool.mjs` — does `canUseTool` fire for a routine command, and
  what denies a command before it gets there (project `PreToolUse` hooks, `disallowedTools`, a bare
  `allowedTools` entry shadowing the callback)?
- `probe-disallowed.mjs` — with project settings excluded (`settingSources: []`) so only the
  programmatic options are in play: does the exact deny-list string `src/dispatch/permissions.ts:14`
  already uses (`Bash(git push:*)` etc.) refuse a `git push` with zero asks, the same contract
  `bg-p` has today?

Every probe run used `--model haiku`-class cost (a few cents total) and is cited by its command and
output in `docs/design/clean-install.md` and `runners/sdk.js`.
