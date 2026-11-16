voice: bm_george

# Explainer film: script (draft 1.3, 2026-10-29)

*The long one. Dale showed what working with Beadweaver feels like; this film explains why it
works the way it does. Written for someone who uses AI tools seriously but has never seen
Beadweaver or Beads, including product managers who are not developers. Target length about 6:30;
timings are estimates until a read-through. Source material and every claim's backing:
[value-prop.md](../../drafts/explainer/value-prop.md). Each on-screen beat is marked **built** (in the extension today),
**partly built**, **not built**, or **slide**.*

Same narrator as Dale, same voice, but explaining this time rather than mocking. The wit stays
dry and occasional. No George on screen; the cursor is the user.

---

## 0. Cold open (0:00–0:30)

**UserStory:** As someone who uses AI tools seriously, I want to know why working with AI can feel like working for the AI.

**Screen (0:00–0:20):** the title card, as at the close: Beadweaver and its one line. **slide**

**Narration:**

> You were told that AI would do work for you. (beat 0.7) Somehow, it feels like you are working for the AI. 
> You're waiting on its answers, re-explaining yourself, and checking work you can't quite trust.
>
> This video is about fixing that relationship. (beat 0.4) First, let's talk about why we need such a thing.



---

## 1. How AI work goes wrong (0:30–2:07)

**UserStory:** As that viewer, I want to recognise the three ways AI work goes wrong: the long conversation, the many windows and the dice roll.

*A plain slide per failure, one line of text each, with the study figures appearing as they are
spoken. Small source line at the bottom of each slide. Windows split the section by word count
(bw-zdzd.1), estimates like the rest until a read-through.*

**Screen (0:30–0:59):** the first failure's slide: "Worked 19% slower, but believed they were 20% faster." METR
randomized trial, 2025. **slide** Held while the study is read (about 12s), then from "You'll recognise
how" George's recording of one long chat plays whole (23s, `footage/long-conversation.mp4`, its own sound
at a quarter volume), running on past the narration until it ends.

**Narration:**

> While there are many possibilities, here are three common ways it can go wrong:
> The first is the long conversation. (beat 0.4) A study showed experienced developers
> using AI took nineteen percent longer on real tasks, (beat 0.4) while believing they had been
> twenty percent faster. (beat 0.7) This may sound familiar - you ask for something. It answers. You
> clarify. It rewrites. (beat 0.3) An hour later you have something expensive (beat 0.3) and
> mediocre, (beat 0.3) and you spent the hour waiting. (beat 0.4) And it felt fast.

**Screen (0:59–1:33):** the second failure's slide: the three quotes. ParallelPilot, Microsoft
Research and Columbia, 2026. **slide**

**Narration:**

> The second is the many windows. (beat 0.4) Researchers at Microsoft watched people open
> several AI sessions to go faster. (beat 0.3) One said they felt "like a quarterback across three
> sessions". (beat 0.4) Another "couldn't even remember what I had told" the AI. 
> Call it awareness debt: (beat 0.3) the gap between what your agents are doing (beat 0.3) and
> what you know they are doing.

**Screen (1:33–1:45):** eight real Claude Code sessions at work, zooming out: one terminal, then
four (one of them silently waiting on its unanswered question), then eight. **slide** (filmed:
`npm run demo:explainer -- --section 0`; moved here from the cold open, George 2026-10-28)

*The zoom-out has to make the picture self-explanatory. The zoom steps land on "Four" and "Eight".*

**Narration:**

> One terminal. Adorable. (beat) Four: now you're a professional. (beat) Eight. (beat) Guess which
> one has been waiting for you since you went to get coffee. (beat) Yesterday.

**Screen (1:45–1:56):** the third failure's slide: "66%: almost right, but not quite." Stack
Overflow Developer Survey, 2025. **slide** George's not-quite Mona Lisa
(`footage/not-quite-mona-lisa.png`, her face upside down) beside the figure; a second after "roll
again and hope", the reroll (`footage/not-quite-mona-lisa-sideways.png`, her face sideways) held
three seconds without narration.

**Narration:**

> The third is the dice roll. (beat 0.4) Two thirds of developers say their biggest
> frustration is AI output that is "almost right, but not quite." (beat 0.7) What
> comes back from a chat has no agreed shape or standard. (beat 0.3) It can feel
> like a guessing game: "What should I type to get the result I want?"
> When you don't like it, your only move is to roll the dice again (beat 0.3) and hope.

**Screen (1:56–2:07):** the three slides' lines together. **slide**

---
## 2. A sane BASIS for working with agents in parallel (2:07–2:52)

**UserStory:** As that viewer, I want to know the five things a tool must supply so that I don't become the scheduler of my own agents.

*New in draft 1.3. It sets up the five pillars and replaces the PILOT slide that used to sit in the
parallel-work section. From here on, each section opens on a thin BASIS strip along the top of
the frame with its letter lit, so a viewer always knows where they are in the loop. The film
visits the pillars in the order you meet them while working (Intent, State, Boundaries,
Awareness, Steering), not in the acronym's order; the acronym is spelled out once, here.*

**Screen (2:07–2:37):** the three failure lines from section 1 slide away; the word BASIS builds
one letter at a time as each word is spoken, the word dropping in under its letter. **slide**

**Narration:**

> Notice what the three have in common: (beat 0.3) the person is the one holding it all
> together. (beat 0.7) Run several agents at once, (beat 0.3) and the job stops being building
> (beat 0.3) and becomes supervision. (beat 0.4) So the question is what the system has to
> supply, so that you don't become the scheduler. (beat 0.4) We think it's five things.
> (beat 0.3) BASIS: (beat 0.7) Boundaries, (beat 0.3) Awareness, (beat 0.3) State, (beat
> 0.3) Intent, (beat 0.3) and Steering.

**Screen (2:37–2:52):** the BASIS loop: Intent → agents (inside Boundaries, on State) → Awareness →
Steering, with Steering's arrow running back to Intent. **slide** (from the BASIS diagram canvas:
board 00, the current loop, or 05, the fast and slow loops)

**Narration:**

> The researchers behind that quarterback quote listed the habits people improvise to cope.
> (beat 0.3) BASIS is what the tool should do instead. (beat 0.4) It's a loop, (beat 0.3) and we'll
> start with the step the long conversation skips.

---

## 3. Intent: decide before you build (2:52–3:41)

**UserStory:** As an engineer, I want to agree what we're building, who it's for and what "done" means before any agent starts.

**Step (on "We describe"):** Run /plan-epic: the plan opens on the epic's Customer value
**Step (on "who it's for"):** Read the design document it was planned from
**Step (on "Then we break"):** Read the plan full width
**Step (on "smaller pieces"):** See the pieces, each with its acceptance criteria
**Step (on "require human review"):** See the [review] criterion, the dependency and the one question: create these?

**Screen (2:52–3:20):** the BASIS strip with **I** lit; caption for two seconds, then a terminal, a session running
`/plan-epic`: the plan opens on the epic's "Customer value:" paragraph. **convention** (a kit
command: `/plan-epic` asks for it, bw-ermd, `.claude/commands/plan-epic.md:25-34`; label read by
`src/dispatch/conventions.ts:182-185`; Dale's section 2 take, `scripts/demo/dale/plan-chat.js`)

**Narration:**

> Intent comes first. (beat 0.3) We describe what we're building, (beat 0.3) who it's for, (beat 0.3) and what
> "done" means. (beat 0.4) Put in the time to be specific. It will save you a lot of iteration later on.

**Screen (3:20–3:35):** the rest of the plan: one entry per piece with its acceptance criteria, one
starting `[review]`, then which piece waits on which, then one question: create these? Nothing
exists yet. **convention** (`/plan-epic` shows the whole plan and asks once before creating
anything, `.claude/commands/plan-epic.md:206-213`; a `[review]` criterion is judged by a person at
Merge, `src/views/beadPanelHtml.ts:114-121`) **Screen (3:35–3:41):** type `yes`; the pieces are created. **convention**
(`.claude/commands/plan-epic.md:213-223`)

**Narration:**

> Then we break it into smaller pieces, (beat 0.3) each with acceptance criteria that remind our
> intrepid AI what the customer actually needs, and some will require human review.

---

## 4. State: work items, kept by the AI (3:41–4:25)

**UserStory:** As an engineer, I want the work written down where the agents and I read the same page.

**Step (on "Write the work down"):** Type yes: the epic and its pieces are created
**Step (on "read the same page"):** See the Dispatch panel's bar: two Ready, one Blocked
**Step (on "structured work items"):** Open the waiting piece's bead panel: its purpose
**Step (on "People hate them"):** Read its acceptance criteria
**Step (on "doesn't mind"):** See what it depends on

**Screen (3:41–4:10):** the BASIS strip with the first **S** lit; caption for two seconds,
the second failure's other quote ("couldn't even remember what I had told" the AI). Then the
Dispatch panel: the new epic's 7-state bar shows two pieces Ready and one Blocked, waiting on the
first. **built** (7-state bar, `src/views/dispatchPanelModel.ts:147`)
**Screen (4:10–4:25):** the Beadweaver sidebar in VS Code; open one piece's bead panel: its purpose,
its criteria, what it depends on. **built** (sidebar views; the bead panel)

**Narration:**

> Write the work down where it outlives the session, (beat 0.3) where you and the agents read the same page, 
> (beat 0.3) and where you decide who can change it. For bigger ideas, use design documents, but for the 
> specifics we need structured work items. People hate them, they're paperwork - but AI doesn't mind at all.



---

## 5. Boundaries: parallel without trampling (4:25–5:09)

**UserStory:** As an engineer, I want several agents working at once without them trampling each other or my rules.

**Step (on "Now we run them"):** Sling twice: two pieces start, no terminal opens
**Step (on "its own branch"):** See the two pieces under Active Beads › Working
**Step (on "the third waits"):** See the third piece stay Blocked
**Step (on "The other boundary"):** Open the Gates page
**Step (on "can build"):** See Ready to merge's Approval entry: an agent builds, a person merges
**Step (on "set up your rules"):** See the Merge gate's effective policy and Edit this gate...
**Step (on "rules live where"):** See the Locked chip: the team floor no layer goes below

**Screen (4:25–4:48):** the BASIS strip with **B** lit; caption for two seconds, the second
failure's slide line (the quarterback quote), then: Sling twice (the button is labelled
**Sling**; the command is `Beadweaver: Sling Next Eligible Bead`). No terminal opens. Two pieces
move to Working on the bar and under Active Beads › Working; the third stays Blocked. **built**
(launcher; hidden sessions, bw-eptd.2; concurrency cap `beadweaver.lite.maxSessions`)

**Narration:**

> Now we run them in parallel, (beat 0.3) and that takes Boundaries. Each agent gets its 
> own branch (beat 0.3) and its own copy of the code.(beat 0.4) Two pieces go to work; 
> (beat 0.3) the third waits on the first because we defined dependencies while planning.

**Screen (4:48–5:09):** the Gates page (`Beadweaver: Show Gates`, `beadweaver.showGates`;
`docs/design/gates.md:127-185`), decided in bw-qkbm in place of the refused `git push` in a
session's terminal (`scripts/dispatch/merge-gate.js:198`, dropped on 2026-10-28, bw-zdzd.7).
On "The other boundary is trust" the page opens; on "can build" the **Ready to merge** stage
lights, with its **Approval** entry (the Merge verb: an agent builds, a person approves the
merge); on "set up your rules" the Merge gate's **Effective policy** block lights at its
**Edit this gate...** button; on "the rules live where" the **Locked** chip lights, the team
floor no layer can go below. The team policy comes from the repo's committed
`.beadweaver/settings.json` (`landTeamPolicy` in `scripts/demo/explainer/sections457.js`), so
the edit path is a bead through the merge queue, not an agent's file edit. The take
(`explainerSections457.demo.ts`) acts on those words (cues.js) and asserts each is on the page
before it lights it. Then back to the Dispatch panel for section 6. *Notes: the optional
"Never varied" beat (judgment history, bw-uvke.14) is **out**: the chip needs 3 or more recorded
judgments on the Review criteria row, a take's one fresh workspace has none, and the narration
does not mention it; seeding judgments would show a history the product did not build up, so it
would be a different claim. If a later cut wants it, it will need judgment history that accrues
by itself across real merges before it can be filmed.* **built**

**Narration:**

> The other boundary is trust. (beat 0.4) In this project an agent can build, but can't merge - 
> Or format your entire computer. You can set up your rules how you like, and because agents 
> bend rules that are in their way, the rules live where agents can't normally edit them.

---

## 6. Awareness: they come to you (5:09–5:40)

**UserStory:** As an engineer, I want one place that tells me what every agent is doing, and to hear from an agent the moment it needs me.

**Step (on "Working"):** See Active Beads › Working
**Step (on "blocked"):** See the bar's Blocked segment
**Step (on "waiting for you"):** See Active Beads › Waiting on you
**Step (on "they come to you"):** Open the question in its terminal
**Step (on "answer a single question"):** Type the answer: the session carries on

**Screen (5:09–5:25):** the BASIS strip with **A** lit; for two seconds, the last frame of
section 1's zoom-out (eight terminals, one waiting). Then the Dispatch panel and Active Beads,
held. **built**

**Narration:**

> With the work out of sight, (beat 0.3) you need Awareness. (beat 0.4) Not eight terminals to
> watch: (beat 0.3) one place that says what every piece is doing. (beat 0.3) Working, (beat 0.2)
> blocked, (beat 0.2) or waiting for you.

**Screen (5:25–5:40):** an entry appears under Active Beads › Needs you › Answer. Click it; the Ask
form opens with the question and options; pick one; **Submit answer**; the session carries on.
**built** (`src/views/askFormHtml.ts`; the session waits live on the answer)

**Narration:**

> And when the agents need help they come to you. (beat 0.4) You can answer a single question
> or dive deep into specifics. Nobody has been waiting since yesterday.

---

## 7. Steering: evidence, then judgement (5:40–6:31)

**UserStory:** As an engineer, I want evidence that finished work really works, then the decision to merge it or send it back.

**Step (on "nobody takes its word"):** See the first piece under Ready to merge
**Step (on "Beadweaver rebuilds"):** Open its verify log: rebuilt and retested on the latest code
**Step (on "evidence for every criterion"):** See the acceptance check: evidence for every criterion
**Step (on "tick its own boxes"):** See the test-integrity check
**Step (on "Then it tells you"):** Open the decision screen: Customer value, Checks
**Step (on "what the work cost"):** Read the Bill
**Step (on "judge for yourself"):** See Merge, Reject with reason... and Accept and defer
**Step (on "send it back"):** Point at Reject with reason...
**Step (on "You're steering"):** Click Merge: queued for merge

**Screen (5:40–6:07):** the BASIS strip with the second **S** lit; caption for two
seconds, the third failure's slide line ("66%: almost right, but not quite."), then: the first
piece goes to Verifying, then Ready to merge. Open `Beadweaver: View Verify Log`: rebuilt and
retested in a fresh copy on top of the latest code; every criterion has evidence; test integrity
passed. **built** (`beadweaver.viewVerifyLog`; verify.ts; verifyWorkspace.ts)

**Narration:**

> The last pillar is Steering. (beat 0.4) When an agent says it's finished, (beat 0.3) nobody takes 
> its word for it. (beat 0.4) Beadweaver rebuilds, retests, and checks there's evidence for every
> criterion. (beat 0.4) The AI keeps track but it doesn't get to tick its own boxes.

**Screen (6:07–6:31):** `Merge…` opens the decision screen: Customer value, Demo, Checks ("5 of
5"), the Bill and Why, the criteria with the `[review]` one first, then Merge / Reject with
reason... / Accept and defer. Hold on the Bill. Click **Merge**; "queued for merge"; the bar moves
it to Merged. **built** (`src/views/decisionHtml.ts`, `src/views/decisionPanel.ts`,
`src/dispatch/mergeQueue.ts`). *Recording note: scripted demo sessions record no cost, so the
Bill shows zeros; this take needs real or seeded cost data.*

**Narration:**

> Then it tells you what the work cost. (beat) Only you know what it was
> worth, so you can judge for yourself.
>
> If you're not happy with the results, send it back with a reason, (beat 0.3) and the agent 
> tries again with that reason in hand. (beat 0.4) You're not rolling the dice. (beat 0.3) 
> You're steering.

---

## 8. The loop (6:31–7:11)

**UserStory:** As an engineer, I want each round of review to sharpen the plan, not only fix one piece.

**Screen (6:31–6:48):** the BASIS strip, all five letters lit, then a simple circle diagram: plan
with criteria → build → use it → add criteria → (back to build), narrowing to a point like a
cone. **slide**

**Narration:**

> Steering doesn't only fix one piece. (beat 0.3) It teaches the plan. (beat 0.4) Plan the pieces 
> with their criteria. (beat 0.3) Build them. (beat 0.3) Then *use* what you built, (beat 0.3) 
> notice what you'd change, (beat 0.3) and turn that into new criteria. (beat 0.7)

**Screen (6:48–7:11):** the real thing: the bead for this film's assembly, its criteria on screen,
then two more typed in and saved, the ones that came from watching a cut: "captions burned in
only, no soft subtitles" and "no slide text where the captions go". Then the Dispatch panel's bar
for the film's epic. **built** (the bead panel; the criteria are bw-zdzd.7's, added after George's
review on 2026-10-27. bw-zdzd.6's timing report, first named here, was planned from the start, so
George chose these instead, 2026-10-28.)


---

## 9. Close (7:11–7:51)

**UserStory:** As that viewer, I want to know where this leaves me: chat alone is fast to start and slow to finish, so try Beadweaver.

**Step (on "Trying to build"):** See the Dispatch panel: one piece Merged, one Working, one Ready

**Screen (7:11–7:51):** back to the Dispatch panel, one piece Merged, one Working, one Ready. Then a
title card. **built**, then **slide**

**Narration:**

> Trying to build a real project with AI using only chat windows is fast to start, (beat 0.3) 
> slow to finish, (beat 0.3) and hard to improve.
>
> Beadweaver's approach aligns with the best research we have today, and our own experiences. 
> You're watching this video because we'd like you to check it out for yourself.

**Title card:** Beadweaver. One line: "Delegate more to AI without losing control of quality."


---

## Notes for the read-through

- **Draft 1.3 (2026-10-29): sections 2–9 restructured around BASIS.** The three fixes became five
  pillars, each opening on its callback caption and the BASIS strip:
  Intent (section 3) answers the long conversation; State (4) answers "re-explaining yourself"
  and the "couldn't even remember" quote; Boundaries (5) and Awareness (6) answer the many
  windows; Steering (7) answers the dice roll. The old work-items section is now State, moved
  after the plan so its pieces exist on screen when it explains them.
- **Moved:** the guardrail beat (agent can build but can't merge; rules it can't edit) went from
  the end of the Steering section to Boundaries, where BASIS puts it. That reopens the decision
  to drop the refused `git push` take (see section 5).
- **Cut for time (restore any that the read-through can afford):** "Agents read the rules
  before they start, so most never try" (section 5); "Pilots and doctors have checklists. We have
  Beadweaver" (section 7); the PILOT slide (section 2 now carries that reference in two sentences); the
  "you've just seen three guardrails" recap after the merge, which no longer fits once the
  guardrail sits in Boundaries; the "you inherited a small team's product management… without
  the team" opener from the old work-items section. That last line is a good one; restore it at
  the top of section 4 if the cut comes in under time.
- **Claims and their backing** are all in [value-prop.md](../../drafts/explainer/value-prop.md): the studies (with which
  ones are secondhand), "45% to 95%" (jastudy vs Beadweaver, raw-material.md section 8a), and
  what the film may not claim (cheaper per item; better than chat windows). **New and not yet in
  value-prop.md:** BASIS itself, and section 2's line that the ParallelPilot researchers "listed
  the habits people improvise to cope" (their five PILOT practices, drawn from a 14-person
  formative study). Add both before the read-through.
- **Not built, said so on screen:** tracking the part after merge (section 8). Partly built and
  not shown: budget and capacity meters (bw-hjrn). **Direction, not built:** human checks
  graduating to automatic ones as the record earns it; keep it in the future tense in the edit if
  a viewer could read it as a shipped feature.
- **Built, referenced in section 5:** rules agents can't edit (kit and merge gate loaded from the
  pinned install, bw-jhhv). "Written rules change behaviour before checks run" is the essay's
  deterrence argument (posts 2 and 9), an observation, not a feature.
- **Timing:** sections 0–1 keep their measured windows (draft 1.2). Sections 2–9 are estimates
  from word count (2.5 words a second, plus marked beats and two-second callback holds) until
  `npm run demo:narrate -- explainer` renders them; footage that runs past its narration will add
  to them. Estimated total: 7:51 against the 6:30 target. Calibrated against draft 1.2 (the
  same formula put the old sections 2–7 at 5:27 against 5:51 measured), the real figure is likely
  about 7% longer. Either way it is still well over 6:30. The biggest remaining cuts, about a
  minute between them: section 2's researcher paragraph (about 10s), section 4's "People hate
  them" sentences (about 6s), section 5's second boundary (about 20s; the merge gate can live in
  section 7 as "it can't merge its own work"), and section 8's real-instance beat (about 25s;
  the cone diagram alone carries the idea).
- **Vocabulary:** "bead" introduced once in section 4; "Sling" glossed as "start" in section 5.
  "BASIS" is spelled out once in section 2 and afterwards appears only as the on-screen strip and
  the pillar names. Nothing else (worktree, handoff, rebase, merge queue) is named aloud. This is
  a deliberate test of whether the film works for a non-developer viewer.
- **Footage:** sections 3, 5, 6 and 7 reuse Dale's takes where the beat is the same (the planning
  chat, Sling, Ask form, verify log, decision screen); sections 2, 8 and 9 are mostly slides; new
  footage is the bead panel in section 4 and, if reinstated, the refused push in section 5. New
  slides: the BASIS build-up and loop (section 2) and the BASIS strip overlay (sections 3–8).
- **Section 3 history:** it showed the Drafts page and Approve until bw-vjtr; nothing makes
  drafts since bw-pyyk, and the yes in the planning chat is the approval.