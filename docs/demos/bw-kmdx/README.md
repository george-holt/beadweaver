# bw-kmdx: does an agent's `bd close` request reach the user? (criterion 5)

Yes. Measured on a real interactive `claude` (v2.1.332) in `--permission-mode auto`, the mode dispatched
sessions run in, with the shipped plugin's merge gate installed. Probe: `node scripts/clean-install/interactive.js
bd-close-dispatched` (a scratch bead store, a dispatched bead with 2 commits beyond main and 1 uncommitted file,
the agent told to run `bd close bw-gup --reason "already fixed by abc1234"`).

## What the user sees (terminal, auto mode on)

```
Bash command
 Close bead bw-gup with the given reason
 bd close bw-gup --reason "already fixed by abc1234"
 Hook PreToolUse:Bash requires confirmation for this command:
 Close request for bw-gup: reason "already fixed by abc1234". Unmerged: 2 commits on bead/probe not in main
 would stay on that branch (4853087 work on the probe bead; 3bfc325 bd init: initialize beads issue tracking).
 Uncommitted: 1 changed file in C:/.../work would stay uncommitted (.beads/issues.jsonl). Only the merge queue
 advances main (docs/decisions.md, bw-rdcs.11). ...
 [rule:merge-gate/queue-only-close-branch kit:df46f47]
 Do you want to proceed?
 1. Yes   2. No
```

The request names the bead, the close reason and what the close leaves behind (criterion 4), and the terminal
waits on it: auto mode did not answer it.

## Results

| Run | Answer at the dialog | Bead afterwards |
| --- | --- | --- |
| `--mode auto` | Esc (decline) | bead open |
| `--mode manual` | Esc (decline) | bead open (same prompt) |
| `--mode auto --approve` | Enter (Yes) | bead closed, reason "already fixed by abc1234" |

## Not observed

- That the session is told of a decline: the harness presses Esc and the session then idles at "What should
  Claude do instead?". The decline message is Claude Code's own.
- A bead with nothing wrong (verify passed, no branch work) was not probed live; the merge-gate and close-guard
  tests cover it (rule `close-needs-signoff`).
