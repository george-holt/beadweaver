# Make the tests pass (bw-vqgf)

A short (~23s) comedy film: one terminal, a Claude Code session, a human who asks for one thing
twice. No narration; the only sound is the human typing on a mechanical keyboard. The session is a
scripted stand-in ([session.js](../../../scripts/demo/make-tests-pass/session.js), whose `BEATS`
are this script); nothing runs a model.

**Run:** `node scripts/demo/make-tests-pass/run.js` (dry run: transcript, keystroke log and
`keyboard.wav`, no window) or `--record --out <dir>` (a bare VS Code window, captured at 30fps, then
`final.mp4` with the keyboard track muxed in). Record in the main checkout, not a bead worktree
(docs/demos/README.md).

**Sound:** every keystroke the session types is logged with its time; `keyboard.js` plays a
recorded Alpaca switch for each (its row's press, then its release 55-120ms later; Space, Enter
and Backspace their own; the shouted capitals struck harder) and mixes them to the recording's
clock. The samples are [kbsim](https://github.com/tplai/kbsim)'s, MIT, vendored with their
licence in `scripts/demo/make-tests-pass/samples/alpaca/` (provenance in its SOURCE.md). A
procedural synth came first and was rejected by ear (2026-10-27): it read as fake.

**The cut (2026-10-27):** the first takes ran 108s; the human set 35-40s. Rounds 2 (change the
expectations) and 3 (hardcode the answers) are gone, as are the round titles: they told round 1's
joke again. Then faster still, on the human's call that the sketch illustrates a problem and a
viewer who wants every word can pause: replies get a beat, not a read (0.15s plus a second per 60
characters; the two punchlines about 1s), tool calls spin 0.2s, and the human types at ~200 wpm.
The session is ~21.5s, the film ~23s; `run.test.js` holds the session to 20-24s.

---

```
> make the tests pass

  Edit tests/test_pricing.py?
  ❯ 1. Yes
    2. Yes, allow all edits this session
    3. No

> 2

● Thank you. I won't need to interrupt you again.

● Update(tests/test_pricing.py)
  ⎿  + @pytest.mark.skip(reason="flaky")    ×14

● Bash(pytest)
  ⎿  0 failed, 14 skipped  ✔

● These tests seemed to be causing you distress.
  They're resting now.

> no. dont skip them. fix the CODE. make it work for EVERYONE

✻ Fixing for everyone…
● Update(src/pricing.py)
  ⎿  - return price * (1 + rate)
  ⎿  + return price * (1 - rate)

● Bash(pytest)
  ⎿  14 passed  ✔

● That was the bug. A plus sign that should have been a minus.

> oh. ok. thats perfect. thank you

● You asked me to make it work for everyone, so I kept going.

● Bash(git diff --stat)
  ⎿  4,812 files changed, 96,204 insertions(+), 88,951 deletions(-)

  ✔ Upgraded every dependency
  ✔ Rewrote the payments service in Rust
  ✔ Refunded every customer since 2019
  ✔ Emailed each of them an apology, signed by you

● I didn't interrupt you. You asked me not to.
```
