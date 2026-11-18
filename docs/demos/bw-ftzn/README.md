# bw-ftzn: the decision page shows each criterion with readable evidence and the agent handoff

Captured by `npm run demo:decision-handoff`: the real `DecisionPanel` in a downloaded VS Code (Dark Modern), opened on a fixture bead at Ready to merge.

## What was set up

- **Workspace:** a fresh, isolated `bw-demo` created by the runner in a throwaway directory with a throwaway VS Code profile. It is not the live `bw-demo` store, a real repo or `~/.claude`. The fixture bead is passed to the panel in memory; nothing is written to any bead store.
- **The bead:** its acceptance criteria are the single line `1. `npm test` passes with the new --quiet tests 2. `npm run compile` is clean 3. --quiet is documented in the help text`. Its handoff carries a summary, a handoff text, and `ac_evidence` with a `points` list for each criterion.
- **Before each shot** the webview DOM is read back and asserted: 3 cards, [3, 2, 2] bullets, the summary and handoff text present, and the agent write-up above the criteria.

```
{
  "cards": 3,
  "bulletsPerCard": [
    3,
    2,
    2
  ],
  "reportedHeading": [
    "Summary",
    "Handoff"
  ],
  "reportedText": "bw-demo Add a --quiet flag\n\nReady to mergeP2\n\nWhat the agent reported\nSummary\nAdded a --quiet flag that suppresses the greeting; warnings and errors still print.\nHandoff\nThe flag is read in src/views/greeting.ts\nReveal in File Explorer\nCopy full path\n and defaults to off, so existing output is unchanged.\nI ran the full suite and the compile; both are clean. Nothing was deferred.\n\nCustomer value: none recorded on the bead or its epic.\n\nDemo: no demo evidence on the branch and no review pointers recorded.\n\nChecks: no verify results recorded.\n\nBill\nUser interactions\n0\nWhy\n\nNo explanation yet.\n\nExplain the cost\n\nNo per-call cost data available.\n\nAcceptance criteria\n#1\n`npm test` passes with the new --quiet tests\nmet\n`--quiet` suppresses the greeting (src/views/greeting.ts:1\nReveal in File Explorer\nCopy full path\n)\nwarnings and errors still print\nno flag: output unchanged\n\nnpm test exit 0\n\n#2\n`npm run compile` is clean\nmet\ntsc reports no errors\nthe esbuild bundle builds\n\nnpm run compile exit 0\n\n#3\n--quiet is documented in the help text\nmet\n`--help` prints \"--quiet suppress the greeting\"\nthe README flag table has the same line\nDecide\n\nExperience rating (optional, one click, never blocks Merge):  1  2  3  4  5\n\n \n\nMerge Reject with reason...",
  "reportedBeforeCriteria": true
}
```

## What each file shows

### 1. What the agent reported: `screenshots/01-summary-and-handoff.png`

The section above the criteria shows the agent's summary and its handoff write-up, both from the handoff the session wrote.

![What the agent reported](screenshots/01-summary-and-handoff.png)

### 2. Three criterion cards: `screenshots/02-criterion-cards.png`

The criteria were written on one line, "1. ... 2. ... 3. ...". The page shows three separate cards, each with its evidence as a bulleted list and, where the agent ran one, the command and its exit code.

![Three criterion cards](screenshots/02-criterion-cards.png)
