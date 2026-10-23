voice: bm_george

# Flagship video: narrated cut (draft 2, 2026-10-22)

Same storyline and rules as [flagship-video.md](flagship-video.md) and
[merge-gate-narrowing.md](merge-gate-narrowing.md) (the essay). Target length 4:00; timings are
estimates until the first read-through. The developer, Dale, never speaks. A dry, omniscient,
faintly disappointed narrator tells his story, usually a half-beat ahead of the cursor. Every
on-screen beat is marked **built** (exists in the extension today, with the source cited) or
**convention** (done by hand or by a kit command, not by a feature).

Draft 2 brings draft 1 (the user's, 2026-10-22, kept verbatim in bead bw-dbjw's design field) up
to date with the product. The story, beats and voice are unchanged; the screen directions, names
and marks follow the extension as it is now, and where the narration named something the product
has since renamed, a new line in the same voice covers the change. Every edit is listed in
"Changes from draft 1" at the end.

Recording setup: the `bw-demo` workspace seeded with one epic whose children are still `draft`,
and no other ready work (so the early Sling at 1:28 finds nothing). Lite backend, two agents
allowed (`beadweaver.lite.maxSessions` set to 2; it defaults to 8, package.json:439). The
dispatch permission policy already acknowledged, so the first Sling doesn't stop for it
(src/dispatch/actions.ts:228-235). One take for screen, narration recorded separately and laid
over. Captions and a one-line on-screen cue per section (bw-zssc). A visible cursor for the
choreography needs bw-vzhd.24: the capture rig records without the pointer today.

---

## 0. Cold open (0:00–0:20)

**Screen:** VS Code, the Beadweaver sidebar open: Views (Dispatch, Slot Planner, Planning,
Drafts, Issues List), the Dispatch strip with its state bar and Sling button, Active Beads
(Blocked, Working, Needs you) and All Issues. Nothing running yet. **built** (package.json views:
`beadweaver.views`, `beadweaver.dispatchStrip`, `beadweaver.activeBeads`, `beadweaver.epics`)

**Narration:**

> This is the story of a man named Dale.
>
> Dale was a software developer. Or he had been, until fairly recently, when he started running
> AI agents, and quietly became something else entirely. Nobody told him. Nobody ever does.
>
> Dale was now a dev lead. His team was bots. And this is the story of the day he noticed.

---

## 1. The terminals (0:20–1:15)

**Screen (0:20–0:50):** a second VS Code window, no Beadweaver: four terminals tiled, each an
agent session. One is waiting on a question nobody has seen. A `git branch` listing shows six
`bead/...` branches. During the co-worker line, a chat-style toast in the corner from a fictional
colleague in a fictional workspace: "lol only 4? 🙃". **convention** (staged; the scripted
stand-in sessions in `scripts/demo/fake-terminal-session.js` can play the four agents, as the
promo's Shot 1 plan does)

**Narration:**

> Dale had four agents, so Dale had four terminals. He looked at the first, then the second, then
> the third, which was printing something reassuring, so he kept looking at it.
>
> He did not look at the fourth. The fourth had asked him a question twenty minutes ago and was
> still waiting, politely.
>
> Then there were the branches. Six of them. Dale knew what each was for, in the sense that he
> could find out if he opened every one. Nothing was broken. It was simply the wrong shape.
>
> His co-workers, naturally, ran ten agents each. They mentioned this often. Dale had once asked
> one of them what all ten were doing, and received a long, confident answer that contained no
> information whatsoever. Dale suspected they did not know either. He was right. But they were
> running ten, and he was running four, and in a certain kind of office that is the only number
> anyone remembers.

**Screen (0:50–1:15):** cut to a simple slide, three logos or words: issue tracker, CI, source
control. Then one line fades in under them: "built for a team of humans; best practice priced for
a large one."

**Narration:**

> Dale's tools were good tools. They had been built for teams of humans, where someone else does
> the product management. The really clever parts, like test selection, predictive CI and cost
> models, had been built for companies with thousands of engineers.
>
> Dale was one man with five agents. He had inherited the product management and the quality
> problem, and none of the scale.
>
> This would not do. So, Dale opened a different window.

---

## 2. The drafts (1:15–2:10)

One epic carries the rest of the video: a small, legible user-facing change in the demo repo,
with two or three children.

**Screen (1:15–1:28):** the Dispatch panel (`Beadweaver: Open Dispatch`); the epic's row in the
epic list on the left. Open the epic (`Beadweaver: Open Bead`). Its description starts with a
"Customer value:" paragraph: who it is for, what problem it solves. **built** (`/plan-epic` now
asks for it, bw-ermd; the label is read by `src/dispatch/conventions.ts:162-169`, and the
decision screen at 3:05 shows it again, `src/views/decisionHtml.ts:124`)

**Narration:**

> Every epic began with who it was for and what problem it solved. Dale was not sentimental about
> process. He simply knew that an agent that does not know who the customer is will build the
> wrong thing with enormous confidence. He had worked with people like that too.

**Screen (1:28–1:38):** Dale runs `Beadweaver: Sling Next Eligible Bead` too early. Nothing
launches: every child is still a draft, so the queue is empty. A small warning slides in at the
bottom right: "Not slung: No eligible bead to sling". **built** (`src/dispatch/actions.ts:276-280`,
`src/views/dispatchCommands.ts:343-359`)

**Narration:**

> Dale, eager, tried to dispatch the work at once.
>
> {rate 0.8: Nothing happened.}
>
> To be precise, a small notice appeared to confirm that nothing had happened. Beadweaver is
> thorough like that.
>
> Nothing happened because the work was not yet *work*. An agent had planned it, and in this
> building an agent may propose, but it may not hand work to other agents until a human has read
> it. Dale had, in fairness, written that rule himself. He had simply forgotten he was the human.

**Screen (1:38–1:52):** the Drafts page (`Beadweaver: Open Drafts`): "Drafts (3)", one row per
child with its id, title and type, and an **Approve** button. Open one draft
(`Beadweaver: Open Bead`): the bead panel shows its acceptance criteria, one of them starting
`[review]`, and what it depends on. **built** (Drafts page: `src/views/draftsHtml.ts:25-41`;
criteria and `[review]` in the bead panel: `src/views/beadPanelHtml.ts:106-110`;
`/bw-plan-epic-draft` creates the children as drafts)

**Narration:**

> So Dale read them. Each draft had acceptance criteria and a note of what it blocked. One
> criterion was marked *review*, which meant that Dale himself would judge it at merge time,
> whatever the tests said. Remember that one. It comes back.

**Screen (1:52–2:10):** click **Approve** on each row of the Drafts page; the row leaves the list
and the bead is ready work. Back on the Dispatch panel: the epic's row shows its 7-state bar, two
beads in Ready and the third in Blocked, waiting on the first. **built** (Approve: `src/views/draftsApprove.ts`; 7-state bar:
`src/views/dispatchPanelModel.ts:146`, the same bar in the sidebar strip,
`src/views/dispatchStripModel.ts:2`)

**Narration:**

> He approved them, and they became real. The bar showed the epic's state, and showed it
> identically everywhere it appeared, so that no two parts of the screen could ever argue about
> the truth. Dale found this deeply restful.
>
> Everything was ready. Nothing was running. Dale reached for the command again.

---

## 3. The team (2:10–3:25)

**Screen (2:10–2:25):** `Beadweaver: Sling Next Eligible Bead`, twice. No terminal opens: each
session runs out of sight. Two beads move to Working on the bar and appear under Active Beads ›
Working; the strip at the top of the Dispatch panel counts "System working"; the Dispatch graph
shows the two in flight and the third bead still blocked. **built** (launcher, concurrency cap
`beadweaver.lite.maxSessions`, hidden sessions bw-eptd.2, graph)

**Narration:**

> Two agents, two branches, two worktrees, so neither could trample the other. The third bead
> waited, because something it depended on was unfinished, and the graph does not do favours.
>
> The agents could build and test. They could not push, merge or close anything. They were, in
> short, trusted exactly as much as they had earned.

**Screen (2:25–2:45):** the cursor drifts toward the bottom panel where the terminals used to be,
finds it empty, then opens the Command Palette and types `Show Session`, and stops. It closes the
palette. One entry appears under Active Beads › Needs you › Answer: a question from one of the
sessions. Click it: the Ask form opens as its own tab with the question and its options. Pick
one; **Submit answer**. The tab closes and the session carries on. **built** (Show Session:
`beadweaver.showSessionBead`; Ask form: `src/views/askFormHtml.ts:96`; the session waits live on
the answer rather than being resumed)

**Narration:**

> Dale felt the old urge to open a terminal and watch.
>
> There was no terminal. Beadweaver had put them somewhere out of sight, the way one moves the
> biscuits to a higher shelf.
>
> Dale knew which shelf. There was a command for it.
>
> He did not run it.
>
> *(beat)*
>
> {rate 0.8, gain -3: He did not.}
>
> Instead, one item appeared under "Needs you." An agent had reached a decision it should not
> make alone, and asked. Dale answered. The agent carried on exactly where it had stopped, and did
> not thank him. Agents rarely do. Neither, historically, do developers.

**Screen (2:45–3:05):** the first bead goes to Verifying, then Ready to merge. Open
`Beadweaver: View Verify Log`: the build and test commands re-ran in a fresh checkout rebased on
main, the handoff was checked, each acceptance criterion has evidence, test integrity passed.
**built** (`beadweaver.viewVerifyLog`; verify.ts; verifyWorkspace.ts)

**Narration:**

> When the agent declared itself finished, nobody took its word for it. Beadweaver rebuilt and
> retested in a clean checkout on top of main. It checked the handoff, checked that every
> criterion had evidence, and checked the tests had not been quietly weakened to pass.
>
> No model decided whether the work was good enough. The narrator finds this reassuring. A story
> whose ending is decided by whoever sounds most confident is not a story. It is a meeting.

**Screen (3:05–3:25):** `Merge…` on the ready bead opens its decision screen: "Ready to merge";
Customer value; Demo; Checks ("Verified: handoff, evidence, rebase, rerun, integrity (5 of 5)");
the Bill and Why; the acceptance criteria with the `[review]` one first, with the agent's
evidence; then Decide, with an optional 1–5 rating, a note box and three buttons: **Merge**,
**Reject with reason...** and **Accept and defer**. Pause on all three. Click **Merge**. The
notice reads "queued for merge." The queue squashes, pushes, records the merged commit; the
bead closes; the bar moves it to Merged. Show `git log --oneline -1` on main. **built**
(`src/views/decisionHtml.ts:263-290`; pressing Merge is the approval of the `[review]` criteria,
`src/dispatch/mergeQueue.ts:347`; `src/views/decisionPanel.ts:202-213`; mergeQueue.ts)

**Narration:**

> And here it is. The review criterion. Three buttons, and the one decision the machinery will
> not make for him: not *does it pass*, {rate 0.85, gain +3: but *is it right*.}
>
> The third button, *Accept and defer*, is for work that is right but not finished. Dale did not
> need it today. Dale had needed it for most of his career.
>
> Dale read the evidence. It took about thirty seconds. He clicked Merge.
>
> Had he clicked *Reject with reason*, he would have had to supply a reason, and this would have
> been a much longer video.
>
> It squashed, it pushed, it closed the bead. And there it is on main. Not a mockup. The narrator
> checked.

---

## 4. Ending (3:25–4:00)

**Screen:** back to the Dispatch panel; the epic bar now shows one Merged, one Working, one
Ready. Hold on it.

**Narration:**

> Dale had learned three things.
>
> First, the loop transfers but the machinery does not. Record what every gate catches, trace
> every escape, keep the gates that earn their place. A hyperscaler does that with a platform.
> Dale needed a product.
>
> Second, the safety net should start small and grow on evidence. That review step exists because
> Dale does not yet trust the machine. When the record shows a judgment never changes, it
> graduates, first to sampling, then to a check. Scaffolding, not policy.
>
> Third, the scarce thing is not only Dale's attention. It is attention, tokens and compute
> together, and every gate ought to show its bill in all three.
>
> And so Dale, who had once been a developer and was now the lead of a team that never slept,
> leaned back, closed his laptop, and—
>
> No. Dale opened another epic.
>
> {rate 0.9, gain -4: Of course he did.}

**Screen:** title card: name, one line, where to find the essay.

---

## Voice and staging

- **Voice:** unhurried, precise, British, with affectionate disappointment. The comedy lives in
  the pauses: the repeated "He did not", "Nothing happened", and the false ending. Leave room for
  them in the edit rather than tightening to the timing marks. Voiced by Kokoro's `bm_george`
  (British English, male), set by the `voice:` line at the top of this file and read by
  `npm run demo:narrate -- flagship-dale` (`scripts/demo/run-narrate.js`); `--voice` overrides it
  for one run. The `*(beat)*` at 2:25 is voiced as a held 1.5s silence, not read out; the first
  render and its timing report are in [narration/](narration/README.md). Delivery marks (bw-fzuj,
  docs/testing.md "Demo narration"): `{rate ...: }` slows a phrase, `{gain ...: }` raises or lowers
  it in dB, `[word](-2)`/`(+2)` moves the stress. Used on "Nothing happened.", the second "He did
  not.", "but is it right." and "Of course he did." Stress marks alone did nothing for "is it
  right": misaki already reads it `ɪz ɪt ɹˈIt`, no stress on *is*, primary on *right*, so that
  line leans on *right* with rate and gain instead.
- **Choreography:** the narrator usually runs a half-beat ahead of the cursor, so the click lands
  just after the line describing it. The two deviations, the early Sling (1:28) and the drift
  toward the terminals that aren't there (2:25), are the only beats where the cursor disobeys;
  rehearse them so the narrator's reaction lands on the action. At 2:25 the palette should show
  `Show Session` typed, unrun, on "He did not run it."
- **The toast (0:20–0:50):** fictional colleague, fictional workspace, generic chat styling, so it
  reads as a gag rather than a real product or a real person.
- **Timing risk:** sections 2 and 3 each grew by a line ("a small notice appeared…", "the
  biscuits", "Accept and defer"). If the read-through runs long, cut "He was right." first, then
  "Neither, historically, do developers.", then the Accept and defer aside.

## What the product now gives this cut

Draft 1's punch list asked bw-jmqz for four things. All four are now in the product:

1. **The bill at Merge.** The decision screen has Bill and Why sections
   (`src/views/decisionHtml.ts`). The narrator could read it aloud at 3:20 ("This bead cost Dale
   eleven minutes and…"). Caveat: scripted demo sessions record no cost, so the Bill shows zeros
   and "No per-call cost data available" (seen in the promo's Shot 7 take); for this beat the
   demo session needs real or seeded cost data.
2. **Reject with a reason at Merge.** Built, as **Reject with reason...**; it records the reason
   and sends the bead back to its session (`src/views/decisionPanel.ts:219-225`). An alternate
   take is possible: Reject, the narrator sighs, the reason is recorded, the bead returns.
3. **The fork-in-the-road decision screen.** Built: it is the screen at 3:05.
4. **Customer value as a field** (bw-ermd, closed). The 1:15 beat is now **built**.

## Changes from draft 1

| Where | Draft 1 | Draft 2 | Why |
|---|---|---|---|
| Recording setup | two agents allowed | `beadweaver.lite.maxSessions` = 2; no other ready work; policy pre-acknowledged | the cap is a setting (package.json:439); Sling Next would otherwise launch some other ready bead, or stop for the first-run policy disclosure (actions.ts:228-235) |
| 0:00 screen | sidebar: Dispatch strip, Needs you, Queue, Sessions, Epics, Issues | Views, Dispatch strip, Active Beads, All Issues | the sidebar's four views today (package.json) |
| 1:15 screen | Epics view; **convention** | Dispatch panel's epic list, Open Bead; **built** | no Epics view; customer value is now asked by `/plan-epic` and shown on the decision screen |
| 1:28 screen | nothing launches; "confirm the empty-queue wording" | warning "Not slung: No eligible bead to sling" | wording confirmed in dispatchCommands.ts:359 and actions.ts:279 |
| 1:28 narration | "Nothing happened." | adds "a small notice appeared to confirm that nothing had happened" | covers the visible warning, which contradicts "nothing happened" |
| 1:38 screen | hover a draft to see its criteria | open a draft with Open Bead to see its criteria | the Drafts page lists id, title and type only, no hover (draftsHtml.ts:25-41); criteria are on the bead panel |
| 1:52 screen | the label drops, the bead reads back as open | the row leaves the Drafts list | what the page actually shows |
| 2:10 screen | the Sessions view lists two sessions | Active Beads › Working, "System working" in the strip; no terminal opens | no Sessions view; sessions run hidden (bw-eptd.2) |
| 2:25 screen | the cursor drifts toward the terminal panel; open the item, answer in the box; session resumes | panel is empty, `Show Session` typed and not run; Ask form tab, Submit answer; session waits live | sessions are hidden; questions come through the Ask form (askFormHtml.ts:96) and the session isn't resumed |
| 2:25 narration | "He did not. (beat) He did not." | adds the hidden terminals ("the biscuits"), the command, then "He did not run it. (beat) He did not." | there is no terminal to resist looking at any more; the joke moves to resisting the command that shows one |
| 3:05 screen | Merge and Send back; a confirmation that merging approves one review criterion | Merge, Reject with reason..., Accept and defer; no confirmation, "queued for merge." | decisionHtml.ts:263-290, decisionPanel.ts:202-213; pressing Merge is itself the approval (mergeQueue.ts:347) |
| 3:05 narration | "Two buttons" | "Three buttons", plus the Accept and defer line | there are three buttons when a `[review]` criterion is present |
| 3:05 narration | "Had he clicked Send back, this would have been a longer video." | "Had he clicked Reject with reason, he would have had to supply a reason, and this would have been a much longer video." | the button was renamed; the new name supplies its own joke |
| Punch list | four asks of bw-jmqz | "What the product now gives this cut" | all four were built since draft 1 |
