# bw-msxj.14: readable per-criterion evidence at Merge

The decision screen shows each acceptance criterion as its own card: criterion text, a status word, the session's `points` as bullets (or its `evidence` string when there are none), the `check` command and exit on a line of its own with verify's rerun of the same command beside it, and the entry's `media` (or the file a [review] pointer names) inline under the criterion.

Captured by `npm run demo:evidence-cards`: the real `DecisionPanel` in a downloaded VS Code (default dark theme), on a fixture bead whose worktree is a folder inside the isolated demo workspace. Before each shot the webview DOM is read back:

```
{
  "cards": 3,
  "bullets": 3,
  "checkLines": [
    "npm test exit 0 · verify reran: exit 0, 3261 passing, 0 failing",
    "npm run compile exit 0 · verify reran: exit 0"
  ],
  "images": [
    {
      "src": "quiet-flag.png",
      "loaded": true
    },
    {
      "src": "passing.svg",
      "loaded": true
    }
  ],
  "notShown": [
    "../not-in-the-branch.png (not shown: missing, or outside the branch)"
  ],
  "runsRows": 2
}
```

## 1. The [review] card first

Criteria come as cards, [review] ones first. The [review] card says "for your review", shows the pointer the session wrote, and renders the picture that pointer names right under it. The path that points outside the branch is shown as text and never loaded.

![The [review] card first](screenshots/01-review-card.png)

## 2. Bullets, the check line and a diagram

Criterion 1 carries points, so its evidence is a bulleted list (paths still link to the file). Its backing command is a line of its own, `npm test` exit 0, with what verify got when it reran the same command beside it. The diagram the session listed in media sits under the criterion. Criterion 2 has no points: its evidence string shows as before.

![Bullets, the check line and a diagram](screenshots/02-met-cards.png)

## 3. Verify runs as a table

The Checks section now lists verify's runs as a table: command, exit, passing, failing, duration.

![Verify runs as a table](screenshots/03-verify-runs.png)
