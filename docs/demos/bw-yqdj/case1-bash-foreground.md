# Case 1: Bash, foreground (real `claude -p` session, haiku, 2026-12-08)

Prompt: "Use the Bash tool to run exactly: node t.js 2>&1 | tail -n 3 ..." Hook: `spike/hook.js` (below), `PreToolUse`, matcher `Bash|PowerShell`.

The agent ran Bash: `{"command":"node t.js 2>&1 | tail -n 3"}` (the hook rewrote it to `node wrap.js bash <records dir> <base64 of "node t.js 2>&1"> | tail -n 3`; the tool result reports `input_changed=true`).

The agent saw:

```
[beadweaver] exit 3; 42 lines; 1 failed
  not ok 41 - case 41 expected 1 got 2
[beadweaver] full log: <records>/2026-12-08T20-19-24-204Z-64696.log
```

Record written by the wrapper, independent of what the agent saw: `exit: 3`, `lines: 42`, `command: "node t.js 2>&1"`, the full log of all 42 lines (the unfiltered output; the agent's own `tail -n 3` would have cut it to 3).

The agent's reading: "The tool did not show an exit code ... the pipeline's status is `tail`'s". The tool's exit code is the filter's (0); the true exit (3) exists in the record and in the summary text only.

An earlier attempt (rewrite regex stopped at the `&` of `2>&1`) ran `node t.js 2>` and bash answered `1: command not found`: a hook that finds the command by text must not split on `&` after `>`.
