# bw-msxj.8: the epic close-out panel with the report

Close-out Review… (on any epic row of the sidebar or the Dispatch panel, any time) opens a panel rendering the epic's close-out evidence bundle (bw-msxj.1) per acceptance criterion, as tables.

Captured by `npm run demo:closeout`: the real `CloseoutPanel` in a downloaded VS Code (default dark theme), over a bundle the real `gatherEvidence` built from a fixture epic and a fixture repo folder inside the isolated demo workspace. Before the shots the webview DOM is read back:

```
{
  "cards": [
    {
      "ac": "1",
      "text": "Export… on the issue list writes a CSV of the visible rows",
      "status": "1 of 1 closed",
      "children": [
        "demo-export.1"
      ]
    },
    {
      "ac": "2",
      "text": "The CSV opens in Excel with UTF-8 titles intact",
      "status": "1 of 1 closed",
      "children": [
        "demo-export.2"
      ]
    },
    {
      "ac": "3",
      "text": "A large list (5,000 rows) exports in under 2 s",
      "status": "0 of 1 closed",
      "children": [
        "demo-export.3"
      ]
    }
  ],
  "unmapped": [
    "demo-export.4",
    "demo-export.5"
  ],
  "followUps": [
    "demo-export.4"
  ],
  "notBuilt": [
    "docs/design/export.md:5"
  ]
}
```

## 1. Each criterion with the children serving it, then what no criterion claims

Close-out Review… on an epic opens this panel. Each acceptance criterion is a card: its text, how many of the children serving it are closed, and those children as a table — status, close reason, merged commit, and the evidence the scripts found (verification sentences from the close reason, the child's own ac_evidence, its demo media). AC2 also lists the follow-up deferred at its Merge. Below the criteria: children that name no criterion (for the human to place), follow-ups still open, and the "(not built)" markers on the spec pages the epic names.

![Each criterion with the children serving it, then what no criterion claims](screenshots/01-closeout-panel.png)

## 2. Each criterion: both cases, the verdict, and the evidence inline

With a saved report the cards also show the case for closing and the case against, side by side, then the synthesized verdict with its reasoning and the evidence it cites; a cited screenshot is embedded in the card. AC2 is "unclear" and says why instead of passing. A bar shows how many of the children serving the criterion are closed, and Re-run (top) asks the reasoners for a fresh report.

![Each criterion: both cases, the verdict, and the evidence inline](screenshots/02-closeout-report.png)
