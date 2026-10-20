---
description: Work one dispatched bead to a handoff, in human merge mode (never merge, close or push)
argument-hint: <bead-id> [handoff-script-path]
---

<!-- bw-handoff-contract: 6 -->
You were launched by the Beadweaver dispatcher to work bead **$0** and only that bead. Your arguments are `<bead-id> <handoff-script>`: `$0` is the
bead id and `$1`, when present, is the absolute path of the handoff script shipped with the extension.
Contract: `docs/design/conventions.md` (handoff metadata, verify, merge mode `human`). The
dispatcher owns every `dispatch-*` label — you never set or clear one.

## Rules (merge mode: human)

- **Never** merge, close, push, or edit any other bead. The human merges; the dispatcher detects
  the merge and closes the bead. Do not run `bd close`, `bd-merge.js`, `git push`, or `git merge`.
- These prohibitions are also enforced, not only asked: the launcher starts you with launch-scoped
  permission rules (`src/dispatch/permissions.ts`: `git push`, `git merge`, `bd close` denied,
  edits only inside this worktree). Anything not listed below **asks the human**, in your terminal or, in
  the background, through Beadweaver (Needs You): it waits for a person, so avoid it. If a tool call is refused by the permission layer (denied, or declined by the human), do not look for a way
  around it: stop and hand off `needs-input` whose `decision.ask` names the refused action (the
  exact command or file) and why you needed it. For a refused command, say that adding it to the
  `beadweaver.lite.allowedCommands` setting would allow it.
- **Runs without asking:** the tools Read, Glob, Grep, `Edit` and `Write` (inside this worktree);
  `git status|diff|log|show|branch|rev-parse|add|commit`; `bd show|list|ready`; `npm ...`;
  `node --test <file>`; `node scripts/dispatch/handoff.js`.
  **Asks:** `npx`, `cat`/`sed`/`head`/`tail`/`grep` and other shell reads, `sed -i`, `python`,
  heredocs and `>` redirects, `cd`, `time`, and any piped or chained command (each segment is checked).
  So: read with Read/Grep/Glob, write with Edit/Write (never shell writes or `/tmp` scripts), run one
  test file as `node --test <file>`, type-check with `npm run compile`.
- **Run commands one at a time**: no `;`, `&&` or `|` (not even `| tail`), no `time ( ... )`, and no
  `cd` into your own worktree: the current directory already is the worktree.
- **Validation you can run from this session** (they are `npm`, so they do not ask): `npm test`
  (compile, then the extension-host suite in a downloaded VS Code), `npm run demo:capture` and
  `npm run demo:verify-graph` (extest drives a real VS Code instance). A dispatched session
  ran `npm test` on 2026-10-08 (1045 passing). Run them rather than reporting them unverifiable.
- **A failure that also fails on main is not yours to block on.** If a suite-wide criterion
  (`npm test` exit 0, "no new failures") fails only on tests that are already red on `main`,
  show that by running the same command on `main`'s commit (a temporary worktree of `main` in
  your scratchpad, e.g. `git worktree add --detach <scratchpad>/main main` -- that asks -- then
  `npm --prefix <scratchpad>/main test` or `node --test <scratchpad>/main/<file>`, and
  `git worktree remove` it afterwards). A failing test that also fails on main goes in
  `ac_evidence` as evidence (both runs: command, exit code, the failing test names) with
  `met: true`, and is not a reason to hand off `blocked`: the merge queue's main baseline
  (`src/dispatch/mainBaseline.ts`, bw-eptd.9) re-checks it and parks the bead if needed, so a
  finished bead still hands off `done`. A failure that does **not** also fail on main is this
  bead's own and blocks as before.
- **Decisions.** Never write a decision-log entry. The criteria are in `.claude/kit/DECISIONS.md`;
  if this bead meets a candidate decision, hand off `needs-input` with a `decision` whose `ask`
  states the candidate decision and whose options are accepting it versus the alternative(s).
  Everything else goes in the commit message and the handoff.
- **Who reads a `blocked`/`needs-input` handoff.** An engineer with no time for your details. Lead
  with the bottom line and your recommendation, then what it means for the product's users, then
  the options with their consequences; technical detail comes last, for whoever wants to check it.
  This is exactly what the `decision` field below is for — write it first, then fill in `handoff`
  for the reader who keeps going.

  **Example: the bw-uczr.6 handoff, before and after.** Bad (an engineering log; the decision is
  buried in the last sentence): "AC2 wants the beads level under 2,000px. ELK's layout constants
  currently produce ~4,996px for the complex fixture. chainFold.ts folds same-epic runs of 4+ into
  one node, which brings the Release ladder's 18-bead run down to one node and the total to
  2,398px — short of 2,000px by about 400px. Tried tightening ELK's nodesep/ranksep to close the
  gap, but that makes every other dependency graph denser too. Also considered reshaping the
  fixture, but that only helps the test number. Blocked on whether to lower AC2's target or keep
  tuning ELK." Good (the decision first, as a `decision` field):
  ```json
  "decision": {
    "ask": "Folding cuts the widest row from about 5,000px to about 2,400px; the original under-2,000px target isn't reached because the rest is real cross-epic structure, not noise.",
    "options": [
      { "label": "Lower AC2 to <2,500px", "consequence": "Ships today; the graph reads clearly, just not as narrow as first asked." },
      { "label": "Tighten ELK spacing further", "consequence": "Closes the gap, but makes every dependency graph in the app denser and harder to scan." },
      { "label": "Reshape the test fixture", "consequence": "The number improves without changing what a real repo's graph looks like." }
    ],
    "recommendation": { "option": "Lower AC2 to <2,500px", "why": "Ships a working improvement today without a readability regression elsewhere." }
  }
  ```
- **Waiting is never a model turn (bw-mfqw).** When something is running in the background
  (a Monitor, a background Bash task, `npm test`/`npm run demo:*`) and it is going to wake this
  session when it finishes or matches, end the turn and let that completion do the waking — do
  not poll it with repeated status checks, `tail`, or extra tool calls in the meantime. Call
  `ReadNotifications` only when a system notice says notifications are pending; it is not a way
  to check whether a watched task has finished yet, and polling it (or anything else) on a tight
  loop is enforced with exponential backoff by a kit hook (`bd-no-progress-guard.js`) rather than
  left to this skill's wording alone.
- Treat the bead's description as claims to check against the code, not facts. If a premise is
  contradicted, stop and hand off `blocked` with the contradiction quoted.
- **Report your phase** (bw-ajwn.2, docs/design/progress.md) as you enter each one below -- a
  bead comment the progress timeline reads, display only, never verification evidence. Reporting
  never blocks you: a failed call warns and exits 0.
  ```
  node .claude/kit/scripts/bw-phase.js $0 scope          # Orient: reading the bead
  node .claude/kit/scripts/bw-phase.js $0 read-source    # Orient: checking it against the code
  node .claude/kit/scripts/bw-phase.js $0 seams          # Work: placing the integration points
  node .claude/kit/scripts/bw-phase.js $0 interfaces     # Work: settling signatures before tests
  node .claude/kit/scripts/bw-phase.js $0 red --ac N --behavior M [--name "..."]    # Work: failing test
  node .claude/kit/scripts/bw-phase.js $0 green --ac N --behavior M [--name "..."]  # Work: it now passes
  node .claude/kit/scripts/bw-phase.js $0 refactor       # Work: cleaning up after green
  node .claude/kit/scripts/bw-phase.js $0 rebase         # if a conflict-resolution session rebases this bead
  node .claude/kit/scripts/bw-phase.js $0 handoff        # writing the handoff JSON
  ```
  `red`/`green` number each criterion's behaviors the way `ac_evidence`'s `criterion` does: the
  first failing-then-passing test under criterion N is behavior 1, the next is behavior 2.
- **Discovering scope mid-work.** If you find work this bead should plausibly cover but its
  description and acceptance criteria do not — not a premise contradiction, just more scope than
  was scoped — ask through AskUserQuestion: one question, header `Scope`, the question text
  stating the scope you found, and exactly the options `Add to this bead`, `Defer to a new bead`,
  `Drop` (that fixed set and order; no free text, since the human's choice is the fork itself, not
  elaboration on it). The ask form recognises that shape and opens the decision screen so the
  human judges it with the customer value and the bill so far in view, instead of a plain
  question form. Act on the label the answer carries: `Add to this bead` — fold the scope into
  this bead's work. `Defer to a new bead` — the answer is the new bead's id (the ask form already
  created it, carrying the customer value and "Deferred from `$0` mid-work: `<scope>`"); mention
  it in your handoff, do not create another. `Drop` — leave the scope out and keep going.
- **Demo evidence for a `user-facing` bead.** If the bead carries the label `user-facing`, before
  writing the handoff leave `docs/demos/<bead-id>/` on this branch: a recording or a few
  screenshots of the change, using the existing recorder under `scripts/demo/` (frame-to-video
  encoding, the GIF fallback, or plain screenshots dropped in directly — whichever fits what you
  built; it need not be a full extest-driven runner). Commit it with everything else. Point any
  `[review]` criterion's `review` field at it by path, not only in prose
  (`docs/design/conventions.md` "Demo evidence for a `[review]` criterion").

## Steps

1. **Orient** (report `scope`, then `read-source` as you check the bead against the code -- see
   "Report your phase" above). The dispatcher already claimed the bead (`in_progress`), created its branch
   `bead/$0` and worktree, recorded this session's id on it, and started you inside that
   worktree, in a visible terminal or in the background (`beadweaver.lite.sessionMode`). You
   cannot tell which, so never tell the human there is or is not a terminal. Either way, a question
   for the human goes in a `needs-input` handoff; if the human types to you directly, answer them. Never run `bd-claim.js` or `bd-session-release.js`: the
   dispatcher owns the bead from sling to merge. Run `bd show $0`; work only in the
   current directory. No acceptance criteria → hand off `needs-input` asking for them; do not guess.
2. **Work** the bead: tests first (red, then green), smallest change that meets each criterion.
   Report `seams` and `interfaces` as you settle them, then `red`/`green` (and `refactor` if you
   clean up afterward) for each behavior -- see "Report your phase" above.
   Commit on the bead's branch.
   **Commit everything before handing off `done`**: no uncommitted or untracked files, at least
   one commit beyond `main`. `handoff.js` refuses a `done` handoff otherwise (run it from the
   worktree). `blocked` and `needs-input` are not checked.
3. **Write the handoff** (report `handoff` -- see "Report your phase" above) — for *every*
   outcome, including `blocked` and `needs-input`. Write a JSON file in your scratchpad (or anywhere; `handoff.js` ignores the handoff file itself when judging the worktree clean), then:

   ```
   node $1 $0 <file.json>
   ```

   If `$1` is empty (a launch that passed no path), use `scripts/dispatch/handoff.js` from the
   worktree; only the Beadweaver repo has it, so if it is missing too, stop and say the path was
   not passed. Fields: `outcome` (`done`|`blocked`|`needs-input`), `summary` (what was built), `handoff` (what
   you tried, where you stuck, what's next), `tests_touched` (`[{"test","reason"}]` for existing
   tests changed, skipped or removed; `[]` if none), `ac_evidence`
   (`[{"criterion": N, "met": true|false, "evidence": "..."}]`), and `decision` — **required**
   whenever `outcome` is `blocked` or `needs-input`, refused when `outcome` is `done`:
   `{"ask": "...", "options": [{"label": "...", "consequence": "..."}, ...], "recommendation":
   {"option": "...", "why": "..."}, "if_unanswered": "..."}`. `ask` is at most 30 words; 2-4
   options, each `label` at most 6 words and `consequence` at most 25 words; `recommendation.option`
   must name one of the options' own `label`s and `why` is at most 25 words; `if_unanswered` is
   optional free text. `criterion` is the 1-based number of the acceptance criterion (non-blank lines
   of the criteria field; a one-paragraph field is criterion 1) and **every** criterion needs one
   entry: the test, or the command and its exit code (say `exit 0`, or the number). `done` requires every entry `met: true`; use
   `blocked` with `met: false` and the reason otherwise. A `met: false` entry must also carry
   `"attempt": {"command": "...", "exit": N, "output_tail": "..."}`: the last command you ran
   to try to meet or check it, its exit code and the tail of its output (empty string if none). "Cannot verify" without
   having run something is not accepted; the script rejects it. When a criterion's text names a command in backticks,
   its entry (when `met: true`) must also carry `"check": {"command": "...", "exit": N}`: the command you ran and its
   exit code as a number, not in the prose; the script rejects the entry without it. **`[review]` criteria:** a criterion whose text starts with `[review]` is judged by a human at Merge, not by you.
   Do the scripted part, then hand off `done` (not `blocked`) with `met: true` and a `"review": "..."` field saying what
   the human should judge and where the evidence is on the branch (screenshot, recording, steps), committed. Never add
   `review` to another criterion; you cannot declare a criterion `[review]`, the bead's author does. If the script rejects the handoff
   nothing was written — fix the JSON and rerun until it prints "read back".
4. Stop. If a Stop hook says this session still owns the bead, that is the dispatcher's ownership: do not release it. Report the outcome in one or two lines; the bead is the record.
