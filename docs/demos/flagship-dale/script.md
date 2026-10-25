voice: bm_george

# Flagship video: narrated cut (draft 3, 2026-10-25)

Same storyline and rules as [flagship-video.md](flagship-video.md) and
[merge-gate-narrowing.md](merge-gate-narrowing.md) (the essay). Target length 4:00; timings are
estimates until the first read-through. The developer, George, never speaks. A dry, omniscient,
faintly disappointed narrator tells his story, usually a half-beat ahead of the cursor. Every
on-screen beat is marked **built** (exists in the extension today, with the source cited) or
**convention** (done by hand or by a kit command, not by a feature).

Draft 2 brings draft 1 (the user's, 2026-10-22, kept verbatim in bead bw-dbjw's design field) up
to date with the product. The story, beats and voice are unchanged; the screen directions, names
and marks follow the extension as it is now, and where the narration named something the product
has since renamed, a new line in the same voice covers the change. Every edit is listed in
"Changes from draft 1" at the end.

Draft 3 (2026-10-25, bw-vjtr) restages section 2 around the planning chat. The Drafts page and its
Approve buttons no longer have a producer (bw-pyyk removed the command that made drafts):
confirming the plan in chat is the approval. The early Sling goes with them. See "Changes from
draft 2".

Recording setup: the `bw-demo` workspace with nothing in its bead store; the epic and its three
children are created on screen at 1:52, when George confirms the plan (draft 3, bw-vjtr: the
draft-gated planning command this beat used to show was removed in bw-pyyk). Lite backend, two agents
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

> This is the story of a man named [George](+2). (beat 0.7)
>
> George was a software developer. (beat 0.4) Or he [had](+2) [been](+1). He wasn't 
> coding anymore and had quietly become something entirely different (beat 0.4), 
> an engineering manager (beat 0.4) of robots. 
> (beat 0.4) This, is the story of the day he noticed.

---

## 1. The terminals (0:20–1:15)

**Screen (0:20–0:50):** a second VS Code window, no Beadweaver: four terminals tiled, each an
agent session. One is waiting on a question nobody has seen. A `git branch` listing shows six
`bead/...` branches. During the co-worker line, a chat-style toast in the corner from a fictional
colleague in a fictional workspace: "lol only 4? 🙃". **convention** (staged; the scripted
stand-in sessions in `scripts/demo/fake-terminal-session.js` can play the four agents, as the
promo's Shot 1 plan does)

**Narration:**

> George had four agents, so George had four terminal windows. He looked at the first (beat 0.4) then the second (beat 0.4) then
> the third (beat 0.7) which was printing something reassuring (beat 0.3) so he kept looking at it.
>
> He did not look at the fourth. (beat 0.7) Which had stopped 20 minutes ago and was waiting (politely)
> for an answer to its question. (beat) George just didn't notice.
>
> (beat 0.4) Nothing was broken. (beat 0.4) It was simply the wrong shape. (beat 0.4)
>
> His co-workers, naturally, ran ten agents each. (beat 0.4) They mentioned this often. (beat 0.4) George had once asked
> what these ten agents were doing. (beat 0.4) He had received a long, confident answer that contained no
> information whatsoever. George suspected they did not actually know. (beat 0.4) He was right. (beat 0.4) But they were
> running ten, (beat 0.3) and he was running four, (beat 0.4) and in a certain kind of office (beat 0.3) that is the only
> number anyone remembers.

**Screen (0:50–1:15):** cut to a simple slide, three logos or words: issue tracker, CI, source
control. Then one line fades in under them: "built for a team of humans; best practice priced for
a large one."

**Narration:**

> George's tools were good tools. (beat 0.7) But they were built for teams
> of humans (beat 0.4) where someone else did the product management. (beat 0.4) The really clever parts, like test selection,
> predictive CI and cost models, only existed at companies with thousands of engineers.
>
> George was one man with four agents. (beat 0.7) No! (beat 0.7) George was one man, who [needed](+1) ten agents. (beat 0.4)
> He was the engineering manager, product manager, tester, and chief bottlewasher.
>
> This old way of doing things would not do. (beat .07) So George opened a different window.

---

## 2. The plan (1:15–2:10)

One epic carries the rest of the video: a small, legible user-facing change in the demo repo,
with three children. Nothing of it exists yet: it is created on screen, by George's yes.

**Screen (1:15–1:38):** a terminal, a session running `/plan-epic from docs/design.md`. It shows
the plan in one block: the epic, "Say goodbye as well as hello", opening on its "Customer value:"
paragraph (who it is for, what problem it solves); then each child with its acceptance criteria;
then the one dependency, `.2` blocked by `.1`. Last, one question: "Create the epic and these 3
beads? (yes / no)". **convention** (a kit command, not a feature: `/plan-epic` shows the plan
and asks once before creating anything, `.claude/commands/plan-epic.md:206-213`, and opens the
epic on its customer value, `:25-34`. Filmed with the scripted stand-in
`scripts/demo/dale/plan-chat.js`. The label is read by `src/dispatch/conventions.ts:182-185`, and
the decision screen at 3:05 shows it again, `src/views/decisionHtml.ts:123`)

**Narration:**

> George already had a design document. (beat 0.4) He's not some rank amateur! (beat 0.7) He handed it to an agent,
> (beat 0.3) which turned it into an epic (beat 0.3) and cut the epic into pieces. (beat 0.7) Like every epic, it began
> with who it was for (beat 0.4) and what problem it solved. George was not sentimental about
> process. (beat 0.7) He simply knew that an agent that does not know the customer, will build the
> wrong thing (beat 0.4) with enormous confidence. (beat 0.7) He had worked with people like that too.

**Screen (1:38–1:52):** the plan still on screen, the question unanswered. The README child's
criteria: its second starts `[review]`. **convention** (the same `/plan-epic` block, which lists
every child's criteria, `.claude/commands/plan-epic.md:208-209`; a `[review]` criterion is judged
by the human at Merge, not by verify: `reviewCriteriaOf`, `src/dispatch/verify.ts`, shown on the
bead panel under "Awaiting your review", `src/views/beadPanelHtml.ts:114-121`)

**Narration:**

> So George read them. (beat 0.4) Nobody had told him that management was mostly reading. (beat 0.7) Each bead had
> acceptance criteria. One of the acceptance criteria was
> marked review, (beat 0.4) which meant that George himself would judge its success or failure.
> (beat 0.4) And nothing would exist until he said yes.

**Screen (1:52–2:10):** George types `yes`. The session creates the epic and its three children
and reads back their ids. Open the Dispatch panel (`Beadweaver: Open Dispatch`), its Dispatch tab:
the new epic's row shows its 7-state bar, two beads in Ready and the third in Blocked, waiting on
the first. **convention** for the create (`.claude/commands/plan-epic.md:213-223`: epic, then
children, then edges, read back), **built** for the bar (`src/views/dispatchPanelModel.ts:147`, the
same bar in the sidebar strip, `src/views/dispatchStripModel.ts:2`)

**Narration:**

> He said yes, and they became real ... like a certain velveteen rabbit. (beat 0.4) The bar showed the epic's
> state, and showed it identically everywhere it appeared, so that no two parts of the screen could ever
> argue about the truth. (beat 0.7) George found this deeply restful. (beat 0.4)
>
> Everything was ready ... Nothing was running. (beat 0.3) But how was George to commence the work?

---

## 3. The team (2:10–3:25)

**Screen (2:10–2:25):** `Beadweaver: Sling Next Eligible Bead`, twice. No terminal opens: each
session runs out of sight. Two beads move to Working on the bar and appear under Active Beads ›
Working; the strip at the top of the Dispatch panel counts "System working"; the Dispatch graph
shows the two in flight and the third bead still blocked. **built** (launcher, concurrency cap
`beadweaver.lite.maxSessions`, hidden sessions bw-eptd.2, graph)

**Narration:**

> Two agents (beat 0.3) two branches (beat 0.3) two worktrees (beat 0.3) so neither could trample the other. The third bead
> waited because something it depended on was unfinished.
>
> In George's system the agents could build and test. (beat 0.3) They could not push, merge or close
> anything. (beat 0.3) They were, in short ... trusted exactly as much as they had earned.

**Screen (2:25–2:45):** the cursor drifts toward the bottom panel where the terminals used to be,
finds it empty, then opens the Command Palette and types `Show Session`, and stops. It closes the
palette. One entry appears under Active Beads › Needs you › Answer: a question from one of the
sessions. Click it: the Ask form opens as its own tab with the question and its options. Pick
one; **Submit answer**. The tab closes and the session carries on. **built** (Show Session:
`beadweaver.showSessionBead`; Ask form: `src/views/askFormHtml.ts:96`; the session waits live on
the answer rather than being resumed)

**Narration:**

> George felt the urge to open a terminal and watch. (Beat) There was no terminal. (beat 0.4)
> Beadweaver had put them somewhere out of sight. 
> > What if the robots needed him? (beat) They would ask.
>
> (beat)
>
> Just then, (beat 0.3) a bead moved from "Working" ... to "Needs [you](+2)". (beat 0.3) An agent had decided it was out
> of its depth and asked for help. (beat 0.3) George heroically answered the call.
> (beat 0.3) Then the agent carried on without a word of thanks. (beat 0.4) Agents rarely do. (beat 0.4) Neither,
> historically, do developers.

**Screen (2:45–3:05):** the first bead goes to Verifying, then Ready to merge. Open
`Beadweaver: View Verify Log`: the build and test commands re-ran in a fresh checkout rebased on
main, the handoff was checked, each acceptance criterion has evidence, test integrity passed.
**built** (`beadweaver.viewVerifyLog`; verify.ts; verifyWorkspace.ts)

**Narration:**

> When the agent declared itself finished (beat 0.4) nobody took its word for it. (beat 0.4) Beadweaver rebuilt
> and retested in a clean checkout on top of main. ... It read the handoff, checked that every
> criterion had evidence, and checked the tests had not been quietly weakened to pass. (beat 0.4)
> This sort of attention to monotonous detail is difficult for humans. (beat 0.4) But neglecting it
> can send a project into chaos.
>
> No model decided whether the work was good enough, just engineering best practices and human judgement. (beat 1) The narrator finds this reassuring. (beat 0.4)
> A story whose ending is decided by whoever sounds most confident (beat 0.4) is not a story. (beat 0.4) It is a meeting.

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

> And here it is! (beat 0.4) The review criterion. (beat 0.4) Go right ahead. (beat 0.7) Be amazed. (beat 0.7)
> Surely, the tests passed (beat 0.4) but (beat 0.4) [is](+2) it right? (beat 1)
>
> The third button, *Accept and defer*, is for work that is right (beat 0.4) but not finished. (beat 0.4) George did not
> need it today. (beat 0.7) George clicked merge.
>
> Had he clicked *Reject with reason* (beat 0.4) he would have had to supply a reason (beat 0.4) and this
> would have been a much longer video. (beat)
>
> It squashed (beat 0.4) it pushed (beat 0.4) it closed the bead. (beat 0.4) And there it is on main. Not a mockup.

---

## 4. Ending (3:25–4:00)

**Screen:** back to the Dispatch panel; the epic bar now shows one Merged, one Working, one
Ready. Hold on it.

**Narration:**

> George had learned three things. (beat 0.4)
>
> First: (beat 0.4) his job was no longer writing code. (beat 0.4) It was deciding what was worth building, (beat 0.3)
> and for whom. (beat 0.4) The robots would build anything. (beat 0.4) That was rather the problem. (beat 0.7)
>
> Second: (beat 0.4) his attention was the scarcest thing in the building. (beat 0.4) A good tool spent it only when it
> had to. (beat 0.4) A bad one opened four terminals. (beat 0.7)
>
> Third: (beat 0.4) he read the robots' work because they had not yet earned his trust. (beat 0.4) As the record showed
> they had, he would read less. (beat 0.7) Not because he was kind. (beat 0.4) Because he was busy.
>
> (beat)
>
> And so George (beat 0.4) who had once been a developer and was now the lead of a team that
> never slept, had finished his day's work. (beat 0.4) He leaned back, closed his laptop, and -
> (beat)
>
> No. (beat)
> George opened another epic.
> (beat 0.4)
> Of course he did.

**Screen:** title card: name, one line, where to find the essay.

---

## Voice and staging

- **Voice:** unhurried, precise, British, with affectionate disappointment. The comedy lives in
  the pauses: the repeated "He did not", and the false ending. Leave room for
  them in the edit rather than tightening to the timing marks. Voiced by Kokoro's `bm_george`
  (British English, male), set by the `voice:` line at the top of this file and read by
  `npm run demo:narrate -- flagship-dale` (`scripts/demo/run-narrate.js`); `--voice` overrides it
  for one run. The `*(beat)*` at 2:25 is voiced as a held 1.5s silence, not read out; the first
  render and its timing report are in [narration/](narration/README.md).
- **Choreography:** the narrator usually runs a half-beat ahead of the cursor, so the click lands
  just after the line describing it. The one deviation, the drift toward the terminals that
  aren't there (2:25), is the only beat where the cursor disobeys; rehearse it so the narrator's
  reaction lands on the action. At 1:52 `yes` is typed just after "until he said yes". At 2:25 the palette should show
  `Show Session` typed, unrun, on "He did not run it."
- **The toast (0:20–0:50):** fictional colleague, fictional workspace, generic chat styling, so it
  reads as a gag rather than a real product or a real person.
- **Timing risk:** section 3 grew by a line in draft 2 ("the biscuits", "Accept and defer");
  section 2 lost the early Sling beat in draft 3. If the read-through runs long, cut "He was right." first, then
  "Neither, historically, do developers.", then the Accept and defer aside.

## What the product now gives this cut

Draft 1's punch list asked bw-jmqz for four things. All four are now in the product:

1. **The bill at Merge.** The decision screen has Bill and Why sections
   (`src/views/decisionHtml.ts`). The narrator could read it aloud at 3:20 ("This bead cost George
   eleven minutes and…"). Caveat: scripted demo sessions record no cost, so the Bill shows zeros
   and "No per-call cost data available" (seen in the promo's Shot 7 take); for this beat the
   demo session needs real or seeded cost data.
2. **Reject with a reason at Merge.** Built, as **Reject with reason...**; it records the reason
   and sends the bead back to its session (`src/views/decisionPanel.ts:219-225`). An alternate
   take is possible: Reject, the narrator sighs, the reason is recorded, the bead returns.
3. **The fork-in-the-road decision screen.** Built: it is the screen at 3:05.
4. **Customer value as a field** (bw-ermd, closed). Recorded by `/plan-epic` and shown on the
   decision screen at 3:05; since draft 3 the 1:15 beat shows it in the plan, a **convention**.

## Changes from draft 2

| Where | Draft 2 | Draft 3 | Why |
|---|---|---|---|
| Recording setup | one epic whose children are still `draft`; nothing else ready | an empty bead store; the beads are created on screen at 1:52 | no shipped command makes drafts since bw-pyyk; `/plan-epic` creates the epic and children only after the human's yes |
| Section 2 title | The drafts | The plan | the beat is the planning chat, not a Drafts page |
| 1:15 screen | the Dispatch panel, Open Bead on the epic, its Customer value; **built** | the plan in a `/plan-epic` session, opening on the epic's Customer value; **convention** | the epic does not exist until the plan is confirmed |
| 1:28 beat | early Sling, "Not slung: No eligible bead to sling", and its narration | cut; 1:15 runs to 1:38 | the human's call (bw-vjtr): with no drafts there is nothing queued-but-unapproved for the Sling to miss |
| 1:38 screen | the Drafts page, Open Bead on the `[review]` draft | the `[review]` criterion read in the plan | the plan lists every child's criteria before anything is created |
| 1:38 narration | "Each draft had acceptance criteria." | "Each bead had…", plus "And nothing would exist until he said yes." | no drafts; the last line carries the rule the cut Sling beat used to |
| 1:52 screen | Approve on each Drafts row | `yes` typed; the beads created; the Dispatch panel's bar | confirming the plan in chat is the approval (bw-pyyk) |
| 1:52 narration | "He approved them, and they became real" | "He said yes, and they became real" | what he does on screen |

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
