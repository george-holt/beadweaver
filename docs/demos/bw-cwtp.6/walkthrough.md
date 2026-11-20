# bw-cwtp.6: the Merge screen leads with the claim

Captured by `npm run demo:criterion-layout`: the real `DecisionPanel` in VS Code on a fixture bead. Criterion 1 is a plain claim with a smaller "Checked by" beneath; criterion 2 is a [review] question with Yes if and No if beside its checkbox; criterion 3 has no Checked by and renders as before. Webview DOM read back:

```
{
  "claims": [
    "Does the Merge screen read well?",
    "A user sees each criterion's claim first, with how it is checked smaller beneath.",
    "An older criterion with no check named looks as it always did."
  ],
  "checked": [
    "Checked by: a decisionHtml unit test."
  ],
  "yesIf": [
    "Yes if the claim leads and the check sits smaller beneath it."
  ],
  "noIf": [
    "No if the check competes with the claim."
  ],
  "checkboxInJudgeRow": true
}
```

![criterion layout](screenshots/01-criterion-layout.png)
