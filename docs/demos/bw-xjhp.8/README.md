# bw-xjhp.8: decide on a merge at a glance

Captured by `npm run demo:decision-page`: the real `DecisionPanel` in a downloaded VS Code (Dark Modern), opened on two fixture beads at Ready to merge.

## What was set up

- **Workspace:** a fresh, isolated `bw-demo` created by the runner in a throwaway directory with a throwaway VS Code profile. It is not the live `bw-demo` store, a real repo or `~/.claude`. The fixture beads are passed to the panel in memory; nothing is written to any bead store.
- **A throwaway git repository** inside that workspace: `main`, a branch that edits a source file, replaces a PNG and adds a test (merges cleanly), and a branch that edits a line `main` has also edited (conflicts). The Files changed list is the real `filesChanged` read of that repository; the diff is the real git objects.
- **Before each shot** the webview DOM is read back and asserted (below).

```
{
  "bw-demo-clean": {
    "notesPathActionButtons": 0,
    "notesFileLinks": 3,
    "headings": [
      "What the agent reported",
      "Files changed",
      "Demo",
      "Acceptance criteria",
      "Decide",
      "Stats"
    ],
    "filesRows": [
      {
        "path": "assets/logo.png",
        "binary": true,
        "buttons": 2,
        "link": false,
        "conflict": false
      },
      {
        "path": "src/views/greeting.test.ts",
        "binary": false,
        "buttons": 0,
        "link": true,
        "conflict": false
      },
      {
        "path": "src/views/greeting.ts",
        "binary": false,
        "buttons": 0,
        "link": true,
        "conflict": false
      }
    ],
    "filesTotal": "3 files changed, +3 -1",
    "card0": "#0 Checks Verified: handoff, evidence, merge, rerun (4 of 4)",
    "checksHeading": false,
    "reasonHidden": true,
    "noteHidden": true,
    "decideBeforeStats": true,
    "mergeBeforeStats": true,
    "statsBeforeCriteria": false,
    "conflictLine": ""
  },
  "bw-demo-conflict": {
    "notesPathActionButtons": 0,
    "notesFileLinks": 3,
    "headings": [
      "What the agent reported",
      "Files changed",
      "Demo",
      "Acceptance criteria",
      "Decide",
      "Stats"
    ],
    "filesRows": [
      {
        "path": "docs/notes.md",
        "binary": false,
        "buttons": 0,
        "link": true,
        "conflict": true
      }
    ],
    "filesTotal": "1 file changed, +4 -0",
    "card0": "#0 Checks Verified: handoff, evidence, merge: conflicts with main in docs/notes.md, rerun (3 of 4) merge: conflicts with main in docs/notes.md",
    "checksHeading": false,
    "reasonHidden": true,
    "noteHidden": true,
    "decideBeforeStats": true,
    "mergeBeforeStats": true,
    "statsBeforeCriteria": false,
    "conflictLine": "This bead conflicts with the target branch. Merge will send the conflict to the bead's session to resolve."
  }
}
```

## What each file shows

### 1. The agent's notes as paragraphs with plain path links: `screenshots/01-agent-notes.png`

The summary and the handoff are one paragraph per line. A path such as `src/views/greeting.ts:1` is a plain link; none of them carries Reveal or Copy buttons.

![The agent's notes as paragraphs with plain path links](screenshots/01-agent-notes.png)

### 2. Files changed, with a binary row: `screenshots/02-files-changed.png`

The list comes from git, not from the agent's text: two text rows with their line counts and a binary row (`assets/logo.png`) with its Reveal in File Explorer and Copy full path buttons. A text row has no buttons; its name opens the diff.

![Files changed, with a binary row](screenshots/02-files-changed.png)

### 3. Criterion 0 holds the check results: `screenshots/03-criterion-0.png`

The checks line is card #0 of Acceptance criteria. There is no separate Checks section.

![Criterion 0 holds the check results](screenshots/03-criterion-0.png)

### 4. Decide above Stats, with no Reason or Note fields: `screenshots/04-decide-above-stats.png`

Merge and the other verbs come before Stats. The Reason and Note fields are not on the page until Reject or a rating asks for them.

![Decide above Stats, with no Reason or Note fields](screenshots/04-decide-above-stats.png)

### 5. A diff opened from a text row: `screenshots/05-diff-from-row.png`

Clicking `greeting.ts` opened what Merge will change in it: the target tip on the left, the trial merge result on the right.

![A diff opened from a text row](screenshots/05-diff-from-row.png)

### 6. A second bead that conflicts with the target branch: `screenshots/06-conflict.png`

The page opens with the conflict named, and `docs/notes.md` is marked `conflict` in Files changed. Merge will send the conflict to the bead's session to resolve.

![A second bead that conflicts with the target branch](screenshots/06-conflict.png)
