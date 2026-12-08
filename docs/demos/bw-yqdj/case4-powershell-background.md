# Case 4: PowerShell, background (real `claude -p` session, haiku, 2026-12-08)

Prompt: "Use the PowerShell tool with run_in_background set to true to run exactly: node t.js 2>&1 | Select-Object -Last 3".

The agent ran PowerShell: `{"command":"node t.js 2>&1 | Select-Object -Last 3","run_in_background":true}`; the hook rewrote it (`input_changed=true`) and `run_in_background` was kept.

The agent saw at once: `Command running in background with ID: b75qonq8h. Output is being written to: <tasks>/b75qonq8h.output. You will be notified when it completes.`

It then read the output file with `Get-Content -Raw` and saw:

```
[beadweaver] exit 3; 42 lines; 1 failed
  not ok 41 - case 41 expected 1 got 2
[beadweaver] full log: <records>/2026-12-08T20-20-39-871Z-72252.log

[exited with code 3]
```

Record: `exit: 3`, full 42-line log. The agent reported "finished with exit code 3, so it failed" and the failing case.

The completion notice carried the true code here, unlike the Bash background run (0, the filter's).
