# Case 3: PowerShell, foreground (real `claude -p` session, haiku, 2026-12-08)

Prompt: "Use the PowerShell tool to run exactly: node t.js 2>&1 | Select-Object -Last 3".

The agent ran PowerShell: `{"command":"node t.js 2>&1 | Select-Object -Last 3; \"EXIT_CODE=$LASTEXITCODE\""}`. It added the `EXIT_CODE` part itself; the hook still found `node t.js 2>&1` and rewrote it (`input_changed=true`).

The agent saw:

```
Exit code 3
[beadweaver] exit 3; 42 lines; 1 failed
  not ok 41 - case 41 expected 1 got 2
[beadweaver] full log: <records>/2026-12-08T20-20-28-703Z-83728.log
EXIT_CODE=3
```

Record: `exit: 3`, 42 lines, `shell: powershell`.

Two things this found:

- A first run showed `Exit code 1`, not 3: `pwsh -Command "node t.js 2>&1"` ends 1 because the merged stderr is an error record. The wrapper has to end its command with `; exit $LASTEXITCODE` (now in `spike/wrap.js`); after that the record held 3.
- In PowerShell the tool's own "Exit code" and `$LASTEXITCODE` carry the wrapper's code (3), because the wrapper is the last native command run; `Select-Object` does not replace it. In Bash the same pipeline reports `tail`'s 0.
