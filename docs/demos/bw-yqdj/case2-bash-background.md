# Case 2: Bash, background (real `claude -p` session, haiku, 2026-12-08)

Prompt: "Use the Bash tool with run_in_background set to true to run exactly: node t.js 2>&1 | tail -n 3".

The agent ran Bash: `{"command":"node t.js 2>&1 | tail -n 3","run_in_background":true}`. The hook rewrote `command` only; `run_in_background` was carried through (`...ti`).

The agent saw at once: `Command running in background with ID: bi9vexmif. Output is being written to: <tasks>/bi9vexmif.output. You will be notified when it completes.`

It then ran `sleep 5; cat <tasks>/bi9vexmif.output` and saw:

```
[beadweaver] exit 3; 42 lines; 1 failed
  not ok 41 - case 41 expected 1 got 2
[beadweaver] full log: <records>/2026-12-08T20-19-41-118Z-83048.log

[exited with code 0]
```

The record holds `exit: 3` and the full 42-line log. The agent concluded: "completed with exit code 0 ... that is the exit code of `tail`, not of `node t.js`", then read the summary's `exit 3`.

So in Bash the background run is wrapped like the foreground one: the same record, the same summary, and the same gap (the tool's exit code is the filter's).
