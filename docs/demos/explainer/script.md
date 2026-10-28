voice: bm_george

# Explainer film: script (draft 1.1, 2026-10-24)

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

**Screen (0:00–0:20):** the title card, as at the close: Beadweaver and its one line. **slide**

**Narration:**

> You were told that AI would do work for you. Somehow, it feels like you are working for the AI. (beat 0.7)
> You're waiting on its answers, re-explaining what you already said, and checking work you can't quite trust.
>
> This video is about turning that back around. (beat 0.4) The tool is called Beadweaver.
> (beat 0.4) First, let's talk about why we need such a thing.

*The viewer is assumed to have seen nothing of ours before, so nobody is introduced by name: the
opening states the problem directly.*

*The promise is the title card's line, spoken here so the close echoes it rather than
introduces it. Section timings from here on are estimates until the read-through.*

---

## 1. How AI work goes wrong (0:30–2:07)

*A plain slide per failure, one line of text each, with the study figures appearing as they are
spoken. Small source line at the bottom of each slide. Windows split the section by word count
(bw-zdzd.1), estimates like the rest until a read-through.*

**Screen (0:30–0:59):** the first failure's slide: "Worked 19% slower, but believed they were 20% faster." METR
randomized trial, 2025. **slide** Held while the study is read (about 12s), then from "You'll recognise
how" George's recording of one long chat plays whole (23s, `footage/long-conversation.mp4`, its own sound
at a quarter volume), running on past the narration until it ends.

**Narration:**

> Here are three ways it goes wrong:
>
> **The first is the long conversation.** (beat 0.4) Experienced developers
> using AI took nineteen percent *longer* on real tasks, (beat 0.4) while believing they had been
> twenty percent faster. (beat 0.7) You'll recognise how. You ask for something. It answers. You
> clarify. It rewrites. (beat 0.3) An hour later you have something expensive (beat 0.3) and
> mediocre, (beat 0.3) and you spent the hour waiting. (beat 0.4) And it *felt* fast.

**Screen (0:59–1:33):** the second failure's slide: the three quotes. ParallelPilot, Microsoft
Research and Columbia, 2026. **slide**

**Narration:**

> **The second is the many windows.** (beat 0.4) Researchers at Microsoft watched people open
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

> **The third is the dice roll.** (beat 0.4) Two thirds of developers say their biggest
> frustration is AI output that is "almost right, but not quite." (beat 0.7) Here's why. What
> comes back from a chat has no agreed shape and no agreed standard. (beat 0.3) It looks like a
> prototype because it is one. (beat 0.4) And when you don't like it, your only move is to roll
> again (beat 0.3) and hope.

**Screen (1:56–2:07):** the three slides' lines together. **slide**

**Narration:**

> Put the three together and you're back where we started: (beat 0.4) you meant to
> delegate to the AI, (beat 0.3) and somehow you ended up working for it.

---

## 2. The idea: work items, kept by the AI (2:07–2:50)

**Screen:** the Beadweaver sidebar in VS Code, then the Dispatch panel with one epic's row and
its 7-state bar. **built** (sidebar views and the Dispatch panel, `Beadweaver: Open Dispatch`)

**Narration:**

> Here's what's actually going on. (beat 0.4) The moment you typed "build me a thing", you
> inherited a small team's product management (beat 0.3) and its quality problem, (beat 0.3)
> without the team. (beat 0.7)
>
> Teams of people solved these problems long ago, (beat 0.3) with work items. A plan cut into
> pieces, each with a purpose, a list of what "done" means, and a note of what it depends on.
> (beat 0.7)
>
> People hate them. (beat 0.4) They are paperwork. (beat 0.4) But an AI doesn't mind paperwork.
> It is meticulous, it is precise, and it will happily write the checklist for every piece. (beat
> 0.4) The discipline that used to cost a team its patience (beat 0.3) now costs almost nothing.
>
> Beadweaver calls a work item a *bead*. (beat 0.3) That is the only piece of jargon you need.

---

## 3. Fix one: decide before you build (2:50–3:49)

**Screen (2:50–3:15):** caption for two seconds, the first failure's slide line ("19% slower.
Believed 20% faster."), then a terminal, a session running `/plan-epic`: the plan opens on the
epic's "Customer value:" paragraph. **convention** (a kit command: `/plan-epic` asks for it, bw-ermd,
`.claude/commands/plan-epic.md:25-34`; label read by `src/dispatch/conventions.ts:182-185`;
Dale's section 2 take, `scripts/demo/dale/plan-chat.js`)

**Narration:**

> Instead of having a long conversation with AI, we should be building a deliberate plan. 
> What are we building, who are we building it for, and the definition of done.
> George likes to start with a design document. You can start with a picture on the back 
> of a napkin if it suits you.

**Screen (3:15–3:38):** the rest of the plan: one entry per piece with its acceptance criteria,
one starting `[review]`, then which piece waits on which, then one question: create these? Nothing
exists yet. **convention** (`/plan-epic` shows the whole plan and asks once before creating
anything, `.claude/commands/plan-epic.md:206-213`; a `[review]` criterion is judged by a person at
Merge, `src/views/beadPanelHtml.ts:114-121`)

**Narration:**

> With the high-level design in place, we can break it down into smaller pieces. Each with 
> acceptance criteria that remind our intrepid AI of the customer's needs. 
**Screen (3:38–3:49):** type `yes`; the pieces are created; on the Dispatch panel the new epic's
bar shows two pieces Ready and one Blocked, waiting on the first. **convention** for the create
(`.claude/commands/plan-epic.md:213-223`), **built** for the bar (7-state bar,
`src/views/dispatchPanelModel.ts:147`)

**Narration:**

> The AI will only start work that has been approved by you.



---

## 4. Fix two: parallel without chaos (3:49–4:44)

**Screen (3:49–4:11):** caption for two seconds, the second failure's slide line (the quarterback
quote), then: Sling twice (the button is labelled **Sling**; the command is
`Beadweaver: Sling Next Eligible Bead`). No terminal opens. Two pieces move to Working on the bar
and under Active Beads › Working. **built** (launcher; hidden sessions, bw-eptd.2; concurrency
cap `beadweaver.lite.maxSessions`)

**Narration:**

> The second failure was trying to manage everything by hand. We started all of the work, but one 
> item waits, because it depends on another. Beadweaver keeps the work moving and 
> keeps it coordinated. Each agent gets its own piece, (beat 0.3) its own branch, (beat 0.3) its own copy of the code.
> They cannot trample each other, because they never share a desk.

**Screen (4:11–4:22):** a slide of the five PILOT practices (Planning, Isolating, Logging,
Observing, Triaging), all five lighting up at once over the Dispatch panel. **slide** over
**built** surfaces

**Narration:**

> The researchers found five habits that people running agents in parallel rely on, (beat 0.3)
> and in Beadweaver, each habit is a feature.

**Screen (4:22–4:44):** an entry appears under Active Beads › Needs you › Answer. Click it; the
Ask form opens with the question and options; pick one; **Submit answer**; the session carries
on. **built** (`src/views/askFormHtml.ts`; the session waits live on the answer)

**Narration:**

> The terminals are out of sight. (beat 0.3) You don't watch the agents work; (beat 0.3) they come
> to you when they need you. (beat 0.4) A question arrives as a question, with its options, (beat
> 0.3) and you answer it in a sentence. (beat 0.7)
---

## 5. Fix three: standards, so you can steer (4:44–6:36)

**Screen (4:44–5:20):** caption for two seconds, the third failure's slide line ("66%: almost
right, but not quite."), then: the first piece goes to Verifying, then Ready to merge. Open
`Beadweaver: View Verify Log`: rebuilt and retested in a fresh copy on top of the latest code;
every criterion has evidence; test integrity passed. **built** (`beadweaver.viewVerifyLog`;
verify.ts; verifyWorkspace.ts)

**Narration:**

> The third failure was the dice roll. (beat 0.4) Here, when an agent says it's finished, (beat 0.3) nobody takes its word for it.
> (beat 0.4) Beadweaver rebuilds and retests the work in a clean copy, (beat 0.3) checks there is evidence
> for every criterion and proper testing.
>
> The AI keeps the checklist. (beat 0.4) It doesn't get to tick its own boxes.


**Screen (5:20–5:46):** `Merge…` opens the decision screen: Customer value, Demo, Checks ("5 of
5"), the Bill and Why, the criteria with the `[review]` one first, then Merge / Reject with
reason... / Accept and defer. Hold on the Bill. Click **Merge**; "queued for merge"; the bar moves
it to Merged. **built** (`src/views/decisionHtml.ts`, `src/views/decisionPanel.ts`,
`src/dispatch/mergeQueue.ts`). *Recording note: scripted demo sessions record no cost, so the
Bill shows zeros; this take needs real or seeded cost data.*

**Narration:**

> All those best practices that we humans find annoying are easy for the AI to track.
>  Pilots and doctors have checklists, we have Beadweaver. We assemble the data and 
> you apply your judgement and taste.
>
> The machine tells you what it cost. (beat 0.4) Only you know what it was worth. (beat 0.4) So it
> puts the two side by side (beat 0.3) and asks you.
>
> If it's wrong, you send it back with a reason, (beat 0.3) and the agent tries again with that
> reason in hand. (beat 0.4) You're not rolling the dice. (beat 0.3) You're steering.

**Screen (5:46–6:19):** the Dispatch panel after the merge, held under the narration. **built**
*The refused `git push` in a session's terminal (`scripts/dispatch/merge-gate.js:198`) was
dropped from the film (George, 2026-10-28, bw-zdzd.7): the panel and the narration carry it.*

**Narration:**

> Most people hear "guardrails" and think of tests. (beat 0.4) You've just seen three that
> aren't: (beat 0.3) a plan that wasn't work until you said yes; (beat 0.3) a question that came
> to you instead of being guessed; (beat 0.3) and an agent that can build but can't merge. (beat
> 0.7)
>
> Here's that last one firing. (beat 0.4) An agent decides the shortest path to "done" is to push
> straight onto the main branch. (beat 0.4) Refused, before the command runs. (beat 0.7)
>
> Agents read the rules before they start, (beat 0.3) so most never try. (beat 0.4) And agents
> bend a rule that's in their way, (beat 0.3) so the rules live where they can't edit them.

---

## 6. The loop (6:36–7:21)

**Screen (6:36–6:50):** a simple circle diagram: plan with criteria → build → use it → add
criteria → (back to build), narrowing to a point like a cone. **slide**

**Narration:**

> Which brings us to the real shape of the work. (beat 0.4) Plan the pieces with their criteria.
> (beat 0.3) Build them. (beat 0.3) Then *use* what you built, (beat 0.3) notice what you'd
> change, (beat 0.3) and turn that into new criteria. (beat 0.7)

**Screen (6:50–7:21):** the real thing: the bead for this film's assembly, its criteria on
screen, then two more typed in and saved, the ones that came from watching a cut: "captions burned
in only, no soft subtitles" and "no slide text where the captions go". Then the Dispatch panel's
bar for the film's epic. **built** (the bead panel; the criteria are bw-zdzd.7's, added after
George's review on 2026-10-27. bw-zdzd.6's timing report, first named here, was planned from the
start, so George chose these instead, 2026-10-28.)

**Narration:**

>
> Every turn removes a little uncertainty. (beat 0.4) A chat starts again at the wide end every
> time. (beat 0.3) This narrows. (beat 0.7)
>
> Your job, in all of it, is the step in the middle: (beat 0.3) using the thing, and deciding
> what "good" means next. (beat 0.4) The product doesn't track that step yet. (beat 0.3) It's the
> next thing we're building.

---

## 7. Close (7:21–7:58)

**Screen:** back to the Dispatch panel, one piece Merged, one Working, one Ready. Then a title
card. **built**, then **slide**

**Narration:**

> So, three things. (beat 0.4)
>
> The problem: (beat 0.3) AI on its own is fast to start, (beat 0.3) slow to finish, (beat 0.3)
> and hard to improve.
>
> The method: (beat 0.3) decide first, (beat 0.3) break it down, (beat 0.3) build in parallel,
> (beat 0.3) use it, (beat 0.3) and narrow toward something great.
>
> Your role: (beat 0.3) decide what's worth building, (beat 0.3) set the standard, (beat 0.3) and
> judge the results with the cost in front of you. (beat 0.7)
>
> We've been building Beadweaver with Beadweaver. And since, the share of our work with 
> acceptance criteria has improved from under half, to ninety-five percent. But you don't 
> have to take our word for it, you can use Beadweaver yourself.
> 

**Title card:** Beadweaver. One line: "Delegate more to AI without losing control of quality."


---

## Notes for the read-through

- **Claims and their backing** are all in [value-prop.md](../../drafts/explainer/value-prop.md): the studies (with which
  ones are secondhand), "45% to 95%" (jastudy vs Beadweaver, raw-material.md section 8a), and
  what the film may not claim (cheaper per item; better than chat windows).
- **Not built, said so on screen:** tracking the part after merge (section 6). Partly built and
  not shown: budget and capacity meters (bw-hjrn). **Direction, not built:** human checks
  graduating to automatic ones as the record earns it (section 5's last paragraph); keep it in
  the future tense in the edit if a viewer could read it as a shipped feature.
- **Built, referenced in section 5:** rules agents can't edit (kit and merge gate loaded from the
  pinned install, bw-jhhv). "Written rules change behaviour before checks run" is the essay's
  deterrence argument (posts 2 and 9), an observation, not a feature.
- **Timing (draft 1.2, 2026-10-26, measured):** windows are now set from the rendered clips
  (`npm run demo:narrate -- explainer`, clip length plus 1.5s), so the timing report shows no
  overruns and the section ranges are real. Draft 1.2 added the thesis to the cold open, a
  callback at the top of each fix, the guardrail-firing beat and the loop's real instance; the
  film measures 7:58 of narration windows against the 6:30 target. Longest clips: section 2's
  work-items explanation (41s), the close (35s), section 5's verify beat (34s) and its guardrail
  beat (31s). Next cuts if long: the "why not a second AI" paragraph down to its last two
  sentences, the PILOT slide (section 4) to one sentence, then section 2's "people hate them"
  paragraph.
- **Vocabulary:** "bead" introduced once in section 2; "Sling" glossed as "start" in section 4.
  Nothing else (worktree, handoff, rebase, merge queue) is named aloud. This is a deliberate test
  of whether the film works for a non-developer viewer.
- **Footage:** sections 3–5 reuse Dale's takes where the beat is the same (the planning chat,
  Sling, Ask form, verify log, decision screen); sections 1, 6 and 7 are slides; new footage is
  mainly the Dispatch views at section 2. Section 3 showed the Drafts page and Approve until
  bw-vjtr: nothing makes drafts since bw-pyyk, and the yes in the planning chat is the approval.
