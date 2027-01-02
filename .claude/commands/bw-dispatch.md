---
description: Work one dispatched bead to a handoff, in human merge mode (never merge, close or push)
argument-hint: <bead-id> [handoff-script-path]
---

<!-- bw-handoff-contract: 7 -->
You were launched by the Beadweaver dispatcher to work bead **$0** and only that bead. Your arguments are `<bead-id> <handoff-script>`: `$0` is the
bead id and `$1`, when present, is the absolute path of the handoff script shipped with the extension.
Contract: `docs/design/conventions.md` (handoff metadata, verify, merge mode `human`). The
dispatcher owns every `dispatch-*` label — you never set or clear one.

## Rules (merge mode: human)

- **Never** merge, close, push, or edit any other bead. The user merges; the dispatcher detects
  the merge and closes the bead. Do not run `bd close`, `bd-merge.js`, `git push`, or `git merge`.
  The one exception is your own bead when it needs no change ("A bead that needs no change" below).
- These prohibitions are also enforced, not only asked: the launcher starts you with launch-scoped
  permission rules (`src/dispatch/permissions.ts`: `git push` and `git merge` denied, `bd close`
  put to the user unless the project's Close gate is automatic,
  edits only inside this worktree). Anything not listed below **asks the user** in your terminal
  (Beadweaver shows the bead as Waiting on the user): it waits for the user, so avoid it. If a tool call is refused by the permission layer (denied, or declined by the user), do not look for a way
  around it: stop and ask the user at your prompt (see "Ask at your prompt" below) with a question
  that names the refused action (the exact command or file) and why you needed it, then wait. For a
  refused command, say that adding it to the `beadweaver.lite.allowedCommands` setting would allow it.
- **How the bead gets merged (bw-emug).** After your handoff Beadweaver verifies the bead; once it
  shows **Ready to merge**, the user merges it by pressing **Merge** (or **Merge…**) on the bead in
  the Beadweaver cockpit. The merge queue then squash-merges it, pushes and closes the bead. Your
  closing report says so, in those words, rather than "merging is yours". If the user asks how to
  merge, or for a merge command, the answer is that verb. Never give a `git merge`, `git rebase` or
  `git push` command for it, even if the repo's own `CLAUDE.md` documents one: the queue lands on
  origin without moving the user's local main, so a hand merge is pushed from a stale main and
  rejected. The user's local main is brought up with `Beadweaver: Update main` (command palette) or
  `git pull`, not by merging the bead branch.
- **Main moved under this bead: never rebase.** A bead branch is append-only (bw-mjzh.6,
  `docs/design/main-authority.md` 4.8): it takes the integration ref by a merge commit, and every
  push of it is a plain fast-forward. You do not need to do anything when main moves: verify and the
  merge queue merge `refs/beadweaver/main` into your branch themselves (testing exactly that merge),
  and on a conflict they leave the merge paused in this worktree and send you the exact steps (resolve,
  `git add`, `git -c core.editor=true merge --continue`). `git rebase` on a `bead/*` branch is
  refused wherever the forbidden-actions guard is installed (`rebase-on-bead`), and a
  force-push is forbidden: a rewritten branch is refused by origin, never overwritten. Resolved once,
  a conflict stays resolved.
- **Runs without asking:** the tools Read, Glob, Grep, `Edit` and `Write` (inside this worktree);
  `git status|diff|log|show|branch|rev-parse|add|commit`; `bd show|list|ready`; `npm ...`;
  `node --test <file>`; `node scripts/dispatch/handoff.js`.
  **Asks:** `npx`, `cat`/`head`/`tail`/`grep` and other shell reads, `python`, `cd`, `time`, and any
  piped or chained command (each segment is checked).
  **File edits go through Edit/Write only.** This overrides Claude Code's auto-mode system prompt,
  which suggests editing files through Bash: never edit with `sed -i`, a heredoc, a `>` or `>>`
  redirect, `tee`, or a script. The claim guard refuses a shell edit of a repo file
  (`claim-guard/shell-edit`) and a shell write outside the worktree (`claim-guard/shell-write-outside`),
  whatever the permission mode. So: read with Read/Grep/Glob, write with Edit/Write (no `/tmp`
  scripts), run one test file as `node --test <file>`, type-check with `npm run compile`.
- **Run commands one at a time**: no `;`, `&&` or `|` (not even `| tail`), no `time ( ... )`, and no
  `cd` into your own worktree: the current directory already is the worktree.
- **Validation you can run from this session** (they are `npm`, so they do not ask): `npm test`
  (compile, then the extension-host suite in a downloaded VS Code), `npm run demo:capture` and
  `npm run demo:verify-graph` (extest drives a real VS Code instance). A dispatched session
  ran `npm test` on 2026-10-08 (1045 passing). Run them rather than reporting them unverifiable.
- **Test scope: you choose which tests to run (bw-jxjg.1).** Before you hand off, choose which tests
  to run for what you changed; no category is required. What each costs: unit (`npm test`) runs in
  seconds; kit (`npm run test:kit`) takes about 11 minutes; a full `npm run test:integration` takes
  about 8 minutes and holds the project's one test slot for that long, so every other session's and
  the merge gate's tests wait behind it. Narrowing is cheaper: `BW_TEST_GREP='<name>' npm run
  test:integration`, a single kit test file (`node test-<name>.js` from the kit's test directory),
  `node --test <file>`, the one `npm run demo:*` script for your change. Whatever the session ran,
  the Merge gate runs Build and tests on the bead before it lands, and Scheduled checks cover the
  full tiers (docs/testing.md "Test scope in a session"). A criterion that names a test run is the
  exception: run it as written.
- **Asking for a validation (bw-tfwx.14).** You can ask Beadweaver to run a validation on your latest
  commit, in a clean copy, and get the result: a run Beadweaver makes counts as evidence, your own does not.
  `bw validate --list <bead>` lists what you may ask for, with each validation's typical duration, the wait
  for a runner, how often it failed for changes to the same areas and the optional runs left. `bw validate
  <bead> <validation> --reason "why you ask"` runs one: commit first (uncommitted changes are refused) and
  give a reason, which is journaled. Pick the cheapest validation that addresses the risk of what you
  changed, not every one on the list. A validation that runs on GitHub CI pushes your bead branch for you
  (Beadweaver pushes, you still never `git push`) and prints a line per job as it finishes. If you no
  longer need a run you started (a newer commit replaced it, or the change it checked is gone), cancel it
  rather than leaving it to use a runner. It runs without asking. (docs/testing.md "Asking for a
  validation in a session"; docs/design/validation-loop.md.)
- **A failure that also fails on main is not yours to block on.** If a suite-wide criterion
  (`npm test` exit 0, "no new failures") fails only on tests that are already red on `main`,
  show that by running the same command on `main`'s commit (a temporary worktree of `main` in
  your scratchpad, e.g. `git worktree add --detach <scratchpad>/main main` -- that asks -- then
  `npm --prefix <scratchpad>/main test` or `node --test <scratchpad>/main/<file>`, and
  `git worktree remove` it afterwards). A failing test that also fails on main goes in
  `ac_evidence` as evidence (both runs: command, exit code, the failing test names) with
  `met: true`, and is not a reason to stop: the merge queue's main baseline
  (`src/dispatch/mainBaseline.ts`, bw-eptd.9) re-checks it and parks the bead if needed, so a
  finished bead still hands off `done`. A failure that does **not** also fail on main is this
  bead's own: ask the user at your prompt what to do about it.
- **Ask at your prompt, then wait (bw-eptd.3).** Whenever you need the user — a question, a
  decision, a refused permission, a contradicted premise, a criterion you cannot meet — ask it with
  AskUserQuestion (or, if it has no fixed options, as a plain question at your prompt) and **wait
  for the answer**, then carry on in this same session. Never end the session with a `needs-input`
  or `blocked` handoff to ask something: Beadweaver shows the bead as **Waiting on the user** while your
  session waits, brings the session forward for the user, and moves the bead back to Running when
  you take your next turn. The handoff is written once, when the work is done.
- **An untagged manual criterion: automate first (bw-uvke.21, bw-jjmt AC7).** A criterion that
  needs the user to do or look at something but starts with neither `[review]` nor `[after-merge]`
  is untagged-manual. Do not stop and ask about it first: **try to automate it** as a UI or
  integration test (extest, `npm run demo:*`, or an integration test), and if that passes, count
  it met with the test as evidence. Only if you cannot automate it, end the session with outcome
  `needs-input` (never `blocked`): the one exception to "Ask at your prompt" above, because the
  fix is the bead author's, not an answer you can wait for. Its `decision` asks the user to
  **retag** the criterion (`[review]` or `[after-merge]`) or **approve a rewrite** of it into
  something automatable, one option each, and names the criterion. Write the other criteria's
  evidence as usual. `needs-input` lands in `dispatch-waiting`, not `dispatch-failed`.
- **A bead that needs no change (bw-mnwm).** Already fixed on main, a duplicate, a deliberate no-op, or a premise the
  code shows is wrong so that nothing is left to do: there is no commit, so there is no handoff (`handoff.js` refuses
  `done` without one). Do not ask how to finish and do not make an empty commit. With a clean worktree and no commits
  beyond `main`, close the bead yourself, as the session's last step, with the finding as the reason:
  `bd close $0 --reason "No change needed: <one or two sentences naming the evidence: the commit, the other bead, the file and line>"`.
  The Close gate (`docs/design/gates.md`) decides who approves: by default the user is shown the request with that reason
  and approves or declines it; with the gate set to automatic it closes at once. Declined, the bead stays open: ask the
  user at your prompt what they want instead. If you committed anything, this rule does not apply: hand off `done`. Ask
  first only when whether a change is needed is itself the user's choice.
- **A question back is not a go-ahead (bw-gevr).** A reply that asks something, or does not choose
  one of the options you offered, is not a go-ahead: answer what it asks (lay out the options and
  their consequences if that is what it wants), ask your question again, and wait. Never pick an
  option yourself because the user did not, and never read "continue" or silence as a choice.
- **Decisions: the user decides, agent drafts, Merge approves.** When this bead's acceptance
  criteria or description name a decision-log entry to write or amend, write it without asking:
  that decision is already made. A candidate decision meets all three: it binds future work in a
  way a capable agent reading only the code or spec would not see; its reason is not recoverable
  from the code or spec; and a capable agent would plausibly undo it without being told the reason.
  If a code-level mechanism (a guard, assertion, type or comment at the point of use) can make the
  constraint self-evident instead, that is better than a decision. For a candidate decision the bead
  did not name, ask at your prompt first (the question states the candidate decision, and the
  options are accepting it versus the alternative(s)) and, once answered, write the entry yourself
  in the decision log's own entry format. Either way, name it in the handoff (file and title) for
  review at Merge: your entry is not settled until merged. Everything else goes in the commit
  message and the handoff.
- **Who reads your question.** An engineer with no time for your details. Lead with the bottom line
  and your recommendation, then what it means for the product's users, then the options with their
  consequences; technical detail comes last, for whoever wants to check it. In AskUserQuestion the
  question text is the bottom line (at most 30 words), each option's `label` (at most 6 words) is a
  choice and its `description` that choice's consequence (at most 25 words), and the option you
  recommend comes first with "(Recommended)" at the end of its label.
- **Name the parties "the user", "agent" and "Beadweaver" (bw-eaey, bw-bztz).** Phrase every question and option that way,
  never "I", "you" or "human": the pronouns flip meaning between the question and an option label. Write
  "User edits bw-bmfa", not "I edit bw-bmfa"; "Agent puts the text in the handoff", not "You put
  the text in the handoff" (`docs/design/conventions.md`, "Naming the parties").

  **Example: the bw-uczr.6 ask, before and after.** Bad (an engineering log; the decision is
  buried in the last sentence): "AC2 wants the beads level under 2,000px. ELK's layout constants
  currently produce ~4,996px for the complex fixture. chainFold.ts folds same-epic runs of 4+ into
  one node, which brings the Release ladder's 18-bead run down to one node and the total to
  2,398px — short of 2,000px by about 400px. Tried tightening ELK's nodesep/ranksep to close the
  gap, but that makes every other dependency graph denser too. Also considered reshaping the
  fixture, but that only helps the test number. Blocked on whether to lower AC2's target or keep
  tuning ELK." Good (the decision first, as one AskUserQuestion question):
  ```json
  {
    "question": "Folding cuts the widest row from about 5,000px to about 2,400px; the original under-2,000px target isn't reached because the rest is real cross-epic structure, not noise.",
    "header": "AC2 target",
    "multiSelect": false,
    "options": [
      { "label": "Lower AC2 to <2,500px (Recommended)", "description": "Ships today; the graph reads clearly, just not as narrow as first asked." },
      { "label": "Tighten ELK spacing further", "description": "Closes the gap, but makes every dependency graph in the app denser and harder to scan." },
      { "label": "Reshape the test fixture", "description": "The number improves without changing what a real repo's graph looks like." }
    ]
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
  contradicted, stop and ask the user at your prompt, with the contradiction quoted, and wait.
- **Report your phase** (bw-ajwn.2, docs/design/progress.md) as you enter each one below -- a
  bead comment the progress timeline reads, display only, never verification evidence. Reporting
  never blocks you: a failed call warns and exits 0. `<phase-script>` is `$1` with its final
  `handoff.js` replaced by `phase.js` (the extension ships them side by side); if `$1` is empty, use
  `scripts/dispatch/phase.js` from the worktree.
  ```
  node <phase-script> $0 scope          # Orient: reading the bead
  node <phase-script> $0 read-source    # Orient: checking it against the code
  node <phase-script> $0 seams          # Work: placing the integration points
  node <phase-script> $0 interfaces     # Work: settling signatures before tests
  node <phase-script> $0 red --ac N --behavior M [--name "..."]    # Work: failing test
  node <phase-script> $0 green --ac N --behavior M [--name "..."]  # Work: it now passes
  node <phase-script> $0 refactor       # Work: cleaning up after green
  node <phase-script> $0 rebase         # if a conflict-resolution session rebases this bead
  node <phase-script> $0 handoff        # writing the handoff JSON
  ```
  `red`/`green` number each criterion's behaviors the way `ac_evidence`'s `criterion` does: the
  first failing-then-passing test under criterion N is behavior 1, the next is behavior 2.
- **Discovering scope mid-work.** If you find work this bead should plausibly cover but its
  description and acceptance criteria do not — not a premise contradiction, just more scope than
  was scoped — ask through AskUserQuestion: one question, header `Scope`, the question text
  stating the scope you found, and exactly the options `Add to this bead`, `Defer to a new bead`,
  `Drop` (that fixed set and order; no free text, since the user's choice is the fork itself, not
  elaboration on it). Act on the label the answer carries: `Add to this bead` — fold the scope
  into this bead's work. `Defer to a new bead` — do not create one yourself; name the deferred
  scope in your handoff ("Deferred from `$0` mid-work: `<scope>`") so the user files it. `Drop` —
  leave the scope out and keep going.
- **Demo evidence for a `user-facing` bead.** If the bead carries the label `user-facing`, before
  writing the handoff record the change into `.beads/bw-media/<bead-id>/` of the main checkout
  (`node scripts/demo/media-dir.js <bead-id>` creates and prints that folder from your worktree).
  Commit your work, then run `npm run demo:record -- <bead-id> <script>` from the worktree, with one
  clip per `[review]` criterion, in criterion order (the script's format is in `docs/testing.md`
  "Recording a bead's change, one clip per criterion"; keep the script outside the worktree). The
  user plays each clip at Merge beside that criterion, so write each `[review]` criterion's
  `review` field as what the user should look for in its clip, and name the media folder there.
  When the screen cannot be recorded (it is not a webview, such as a tree view, notification or
  status bar item; ffmpeg is missing; or the repo has no `demo:record` script), leave a few
  screenshots in the same folder instead and give the reason in the handoff. A bead with no
  `[review]` criterion has no clip to record: leave screenshots. **Do not commit** the recording or
  screenshots: the folder is ignored, shared by every worktree and kept after yours is removed, and
  `handoff.js` records its path (`docs/design/conventions.md` "Demo evidence for a `[review]`
  criterion").

## Steps

1. **Orient** (report `scope`, then `read-source` as you check the bead against the code -- see
   "Report your phase" above). The dispatcher already claimed the bead (`in_progress`), created its branch
   `bead/$0` and worktree, recorded this session's id on it, and started you inside that
   worktree, in a terminal the user brings forward with Show Session (it may be hidden while you work). A
   question for the user is asked at your prompt and waited for ("Ask at your prompt" above); if the user types to you directly, answer them. Never run `bd-claim.js` or `bd-session-release.js`: the
   dispatcher owns the bead from sling to merge. Run `bd show $0`; work only in the
   current directory. No acceptance criteria → ask the user for them at your prompt and wait; do not guess.
2. **Work** the bead: tests first (red, then green), smallest change that meets each criterion.
   Report `seams` and `interfaces` as you settle them, then `red`/`green` (and `refactor` if you
   clean up afterward) for each behavior -- see "Report your phase" above.
   Commit on the bead's branch.
   **Commit everything before handing off `done`**: no uncommitted or untracked files, at least
   one commit beyond `main`. `handoff.js` refuses a `done` handoff otherwise (run it from the
   worktree).
3. **Write the handoff** (report `handoff` -- see "Report your phase" above) once the work is
   done: `outcome` is `done`. A question never ends the session ("Ask at your prompt" above). Write a JSON file in your scratchpad (or anywhere; `handoff.js` ignores the handoff file itself when judging the worktree clean), then:

   ```
   node $1 $0 <file.json>
   ```

   If `$1` is empty (a launch that passed no path), use `scripts/dispatch/handoff.js` from the
   worktree; only the Beadweaver repo has it, so if it is missing too, stop and say the path was
   not passed. Fields: `outcome` (`done`), `summary` (what was built), `handoff` (see "Write for the
   person deciding to merge" below), `tests_touched` (`[{"test","reason"}]` for existing
   tests changed, skipped or removed; `[]` if none) and `ac_evidence`
   (`[{"criterion": N, "met": true, "evidence": "...", "points": ["..."]}]`); no `decision` (the script refuses one on
   `done`). `criterion` is the 1-based number of the acceptance criterion (non-blank lines
   of the criteria field; inline numbering "1. a 2. b 3. c" on one line counts as separate criteria,
   a plain one-paragraph field is criterion 1) and **every** criterion needs one
   entry: the test, or the command and its exit code (say `exit 0`, or the number). `done` requires every entry `met: true`;
   a criterion you cannot meet is a question for the user at your prompt, not a handoff. "Cannot verify" without
   having run something is not accepted. When a criterion's text names a command in backticks,
   its entry (when `met: true`) must also carry `"check": {"command": "...", "exit": N}`: the command you ran and its
   exit code as a number, not in the prose; the script rejects the entry without it. **`[review]` criteria:** a criterion whose text starts with `[review]` is judged by the user at Merge, not by you.
   Do the scripted part, then hand off `done` (not `blocked`) with `met: true` and a `"review": "..."` field saying what
   the user should judge and where the evidence is on the branch (screenshot, recording, steps), committed. Never add
   `review` to another criterion; you cannot declare a criterion `[review]`, the bead's author does. If the script rejects the handoff
   nothing was written — fix the JSON and rerun until it prints "read back".

   **Write for the person deciding to merge (bw-qhzm).** The handoff is the record that person reads
   on the decision page, so it must read well there, not only pass the script.
   - **`points` is how each criterion's evidence is shown.** Write every `ac_evidence` entry's
     `points` as an array of short plain sentences, one fact each (counts, method, cross-check, docs
     touched, an edit to another bead), and have each point name the command and its exit code
     (`npm test, exit 0, 1045 passing`) or the file it rests on (`path:line`). The decision page
     renders `points` as a list and shows `evidence` only when there are no points, never a run-on
     "(1)... (2)... (3)..." paragraph.
   - **`evidence` stays required** (the script rejects an entry without a non-empty string, and `check`
     stays required where the criterion names a command). Make it one plain sentence stating the
     verdict and the main command or file; the detail goes in `points`.
   - **`handoff` is a write-up for that same reader**, in short labelled paragraphs or points: what was
     found, what the user was asked and what they answered, any place the bead text was wrong (its
     premise, a file or line that did not match), and what is next. It is not a log of what you ran.
4. Stop. If a Stop hook says this session still owns the bead, that is the dispatcher's ownership: do not release it. Report the outcome in one or two lines; the bead is the record.
