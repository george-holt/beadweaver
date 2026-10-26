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

## 0. Cold open (0:00–0:25)

**Screen:** two seconds of Dale's four tiled terminals, the fourth one silently waiting. Freeze.
**slide** (reused Dale footage)

**Narration:**

> You may remember George. (beat 0.84) Four agents, (beat 0.45) four terminals, (beat 0.6) and one
> question (beat 0.37) nobody answered for twenty minutes. (beat 0.98)
>
> That was the funny version. (beat 0.78) This is the useful one: (beat 0.9) why that happens to
> almost everyone who works with AI, (beat 0.61) and what to do instead.

---

## 1. How AI work goes wrong (0:25–1:50)

*A plain slide per failure, one line of text each, with the study figures appearing as they are
spoken. Small source line at the bottom of each slide. Windows split the section by word count
(bw-zdzd.1), estimates like the rest until a read-through.*

**Screen (0:25–0:51):** the first failure's slide: "19% slower. Believed 20% faster." METR
randomized trial, 2025. **slide**

**Narration:**

> There are three ways it goes wrong, (beat 0.75) and most of us have done all three this week.
>
> **The first is the long conversation.** (beat 0.4) You ask for something. (beat 0.45) It answers.
> (beat 0.77) You clarify. (beat 0.45) It rewrites. (beat 0.83) An hour later you have something
> expensive and mediocre (beat 1.58) and you spent the hour waiting. (beat 1.61) It also *feels*
> fast. (beat 0.9) In one careful study, experienced developers using AI (beat 0.49) took nineteen
> percent longer on real tasks, (beat 0.86) while believing they (beat 0.6) had been twenty percent
> faster.

**Screen (0:51–1:24):** the second failure's slide: the three quotes. ParallelPilot, Microsoft
Research and Columbia, 2026. **slide**

**Narration:**

> **The second is the many windows.** (beat 1.07) To go faster, (beat 0.57) you open four chats.
> (beat 1.4) Now nothing keeps them in step. (beat 0.47) No shared plan. (beat 0.51) No idea which
> one depends on which. (beat 0.85) No single place (beat 0.56) that says what is finished. (beat 1)
> Researchers at Microsoft watched people do exactly this. (beat 0.55) One said they felt
> (beat 0.76) "like a quarterback across three sessions". (beat 1.25) Another (beat 0.55) "couldn't
> even remember (beat 0.21) what I had told" the AI. (beat 1.1) And the sessions began to
> (beat 0.25) "pollute each other's context and (beat 0.49) make (beat 0.38) conflicting changes."
> (beat 1.62)
>
> Call it awareness debt: (beat 0.82) the gap between what your agents are doing (beat 0.65) and
> what you know they are doing.

**Screen (1:24–1:42):** the third failure's slide: "66%: almost right, but not quite." Stack
Overflow Developer Survey, 2025. **slide**

**Narration:**

> **The third is the dice roll.** (beat 0.6) What comes back from a chat (beat 0.47) has no agreed
> shape (beat 0.4) and no agreed standard. (beat 0.96) It looks like a prototype because it is one.
> (beat 1.33) When you don't like it, (beat 0.78) your only move is to roll again and hope.
> (beat 1.68) Two thirds of developers (beat 0.33) say their biggest frustration is (beat 0.34) AI
> output (beat 0.26) that is (beat 0.64) "almost right, (beat 0.8) but not quite."

**Screen (1:42–1:50):** the three slides' lines together. **slide**

**Narration:**

> Put the three together (beat 0.36) and you get the complaint everyone recognises: (beat 1.34) you
> meant to delegate to the AI, and (beat 0.52) somehow you ended up working for it.

---

## 2. The idea: work items, kept by the AI (1:50–2:25)

**Screen:** the Beadweaver sidebar in VS Code, then the Dispatch panel with one epic's row and
its 7-state bar. **built** (sidebar views and the Dispatch panel, `Beadweaver: Open Dispatch`)

**Narration:**

> Here's what actually happened to George. (beat 0.97) The moment he typed "build me a thing",
> (beat 0.84) he inherited a small team's product management (beat 0.73) and its quality problem,
> (beat 0.75) without the team. (beat 1.17)
>
> Teams of people solved these problems long ago, (beat 0.65) with work items. (beat 1.02) A plan
> cut into pieces, (beat 0.46) each with a purpose, (beat 0.75) a list of what "done" means,
> (beat 0.48) and a note of what it depends on. (beat 1.23)
>
> People hate them. (beat 0.83) They are paperwork. (beat 1.45) But (beat 0.26) an AI doesn't mind
> paperwork. (beat 0.82) It is meticulous, (beat 0.39) it is precise, (beat 1.39) and it will
> happily (beat 0.58) write the checklist for every piece. (beat 1.33) The discipline that used to
> cost a team its patience (beat 0.71) now costs almost nothing.
>
> Beadweaver calls a work item a *bead*. (beat 0.3) That is the only piece of jargon you need.

---

## 3. Fix one: decide before you build (2:25–3:25)

**Screen (2:25–2:45):** a terminal, a session running `/plan-epic`: the plan opens on the epic's
"Customer value:" paragraph. **convention** (a kit command: `/plan-epic` asks for it, bw-ermd,
`.claude/commands/plan-epic.md:25-34`; label read by `src/dispatch/conventions.ts:182-185`;
Dale's section 2 take, `scripts/demo/dale/plan-chat.js`)

**Narration:**

> Instead of one long conversation, (beat 1.24) there is one *deliberate* conversation, (beat 0.33)
> up front: (beat 0.98) what are we building, (beat 0.4) for whom, and (beat 0.67) what would make
> it done. (beat 1.21) Then the AI turns the design into a plan (beat 0.59) and cuts the plan into
> pieces. (beat 0.71)
>
> Every (beat 0.42) plan starts by saying who it is for (beat 0.84) and what problem it solves.
> (beat 1.01) An agent that doesn't know the customer (beat 0.26) will build the wrong thing
> (beat 0.48) with great confidence.

**Screen (2:45–3:10):** the rest of the plan: one entry per piece with its acceptance criteria,
one starting `[review]`, then which piece waits on which, then one question: create these? Nothing
exists yet. **convention** (`/plan-epic` shows the whole plan and asks once before creating
anything, `.claude/commands/plan-epic.md:206-213`; a `[review]` criterion is judged by a person at
Merge, `src/views/beadPanelHtml.ts:114-121`)

**Narration:**

> What the AI planned arrives as a *proposal*. (beat 1.04) A proposal is not work yet. (beat 0.93)
> It becomes work when a person says yes. (beat 1.22) Each piece carries its acceptance criteria:
> (beat 0.77) the tests of "done", (beat 0.65) written in plain language. (beat 0.91) Most are
> checked by machine. (beat 0.8) The ones marked *review* are checked by you, (beat 0.93) because
> some things only a person can judge.

**Screen (3:10–3:25):** type `yes`; the pieces are created; on the Dispatch panel the new epic's
bar shows two pieces Ready and one Blocked, waiting on the first. **convention** for the create
(`.claude/commands/plan-epic.md:213-223`), **built** for the bar (7-state bar,
`src/views/dispatchPanelModel.ts:147`)

**Narration:**

> Confirmed, (beat 0.44) they become ready work. (beat 1.42) One waits, because it depends on
> another. (beat 1.4) Nobody had to remember that. (beat 0.45) The plan remembers.

---

## 4. Fix two: parallel without chaos (3:25–4:30)

**Screen (3:25–3:45):** Sling twice (the button is labelled **Sling**; the command is
`Beadweaver: Sling Next Eligible Bead`). No terminal opens. Two pieces move to Working on the bar
and under Active Beads › Working. **built** (launcher; hidden sessions, bw-eptd.2; concurrency
cap `beadweaver.lite.maxSessions`)

**Narration:**

> Now the pieces can be built at the same time, (beat 0.72) and here structure earns its keep.
> (beat 0.98) The button says *Sling*. (beat 0.74) It means *start*. (beat 1.37)
>
> Each agent gets its own piece, (beat 0.38) its own branch, (beat 0.65) its own copy of the code.
> (beat 0.76) They cannot trample each other, (beat 0.62) because they never share a desk.

**Screen (3:45–3:55):** a slide of the five PILOT practices (Planning, Isolating, Logging,
Observing, Triaging), all five lighting up at once over the Dispatch panel. **slide** over
**built** surfaces

**Narration:**

> The researchers found five habits that people (beat 0.34) running agents in parallel rely on,
> (beat 0.98) and in Beadweaver, (beat 0.73) each habit (beat 0.24) is a feature.

**Screen (4:05–4:30):** an entry appears under Active Beads › Needs you › Answer. Click it; the
Ask form opens with the question and options; pick one; **Submit answer**; the session carries
on. **built** (`src/views/askFormHtml.ts`; the session waits live on the answer)

**Narration:**

> The terminals are out of sight. (beat 0.82) You don't watch the agents work; (beat 0.76) they come
> to you when they need you. (beat 1.12) A question arrives as a question, with (beat 0.57) its
> options, and you answer it in a sentence. (beat 1.69)
>
> And the agents can build and test, (beat 0.72) but they cannot merge their own work, (beat 0.48)
> push it, or close it. (beat 1.06) That is a guardrail, and (beat 0.58) it is not the only one.

---

## 5. Fix three: standards, so you can steer (4:30–5:40)

**Screen (4:30–4:50):** the first piece goes to Verifying, then Ready to merge. Open
`Beadweaver: View Verify Log`: rebuilt and retested in a fresh copy on top of the latest code;
every criterion has evidence; test integrity passed. **built** (`beadweaver.viewVerifyLog`;
verify.ts; verifyWorkspace.ts)

**Narration:**

> When an agent says it's finished, (beat 0.94) nobody takes its word for it. (beat 1.07) Beadweaver
> rebuilds and retests the work in a clean copy, (beat 0.85) checks there is evidence for every
> criterion, and (beat 0.53) checks the tests weren't quietly weakened to (beat 0.2) pass.
> (beat 1.15)
>
> The AI keeps the checklist. (beat 0.96) It doesn't get to tick its own boxes. (beat 2.09)
>
> Why not have a second AI review the first? (beat 1.02) Because a reviewer agent (beat 0.4) has the
> same incentives (beat 0.42) and the same blind spots (beat 0.48) as the agent it's reviewing.
> (beat 1.16) Its silence isn't evidence. (beat 0.9) So the checks are deterministic, (beat 0.95)
> and the judgment is (beat 0.28) yours.

**Screen (4:50–5:25):** `Merge…` opens the decision screen: Customer value, Demo, Checks ("5 of
5"), the Bill and Why, the criteria with the `[review]` one first, then Merge / Reject with
reason... / Accept and defer. Hold on the Bill. Click **Merge**; "queued for merge"; the bar moves
it to Merged. **built** (`src/views/decisionHtml.ts`, `src/views/decisionPanel.ts`,
`src/dispatch/mergeQueue.ts`). *Recording note: scripted demo sessions record no cost, so the
Bill shows zeros; this take needs real or seeded cost data.*

**Narration:**

> Then you decide, (beat 0.46) with everything on one screen: (beat 0.66) who it was for,
> (beat 0.69) what the checks found, (beat 0.59) the criterion only you can judge, (beat 0.76) and
> the bill. (beat 1.52)
>
> The machine knows what it cost. (beat 1.32) Only you know what it was worth. (beat 1.24) So it
> puts the two side by side and asks you. (beat 1.1)
>
> If it's wrong, you send it back with a reason, (beat 0.71) and the agent tries again with
> (beat 0.3) that reason in hand. (beat 0.8) You're not rolling the dice. (beat 0.59) You're
> steering.

**Screen (5:25–5:40):** a slide: guardrails by phase, five columns (Intent, Build, Verify,
Decide, Deploy), two or three short entries each, from the table in value-prop.md. A sixth column,
Use & learn, drawn in outline with "growing". **slide**

**Narration:**

> Most people hear "guardrails" (beat 0.38) and think of tests. (beat 1.48) Here they start at the
> idea: (beat 1.08) work isn't work until a person approves it, (beat 0.68) and every plan says who
> it's for. (beat 1.29)
>
> Two things make guardrails for agents different. (beat 1.19) Agents read the rules before they
> start, (beat 0.93) so a rule that's written down (beat 0.53) changes what they do (beat 0.25)
> before any check runs. (beat 1.26) And agents will bend a rule (beat 0.49) if it's the shortest
> path to "done", (beat 1.1) so the rules live where the agents can't edit them. (beat 1.06)
>
> The (beat 0.47) guardrails stay, (beat 0.46) and grow as we learn. (beat 0.87) What shrinks
> (beat 0.33) is how much of *your* attention they need. (beat 0.88) As the record shows a kind of
> judgment never varies, (beat 0.9) it can become an automatic check, (beat 1.07) and you look less.
> (beat 1.29) Not because you trust the robots. (beat 1.2) Because the record does.

---

## 6. The loop (5:40–6:15)

**Screen:** a simple circle diagram: plan with criteria → build → use it → add criteria → (back
to build), narrowing to a point like a cone. Under "use it", a small tag: "the part after merge:
next". **slide**

**Narration:**

> Which brings us to the real shape of the work. (beat 1.15) Plan the pieces with their criteria.
> (beat 0.39) Build them. (beat 0.51) Then *use* what you built, (beat 0.65) notice (beat 0.37) what
> you'd change, (beat 0.69) and turn that into new criteria. (beat 1.12)
>
> Every turn of the loop (beat 0.43) removes a little uncertainty. (beat 0.87) A chat starts again
> at (beat 0.48) the wide end every time. (beat 0.96) This (beat 0.36) narrows. (beat 1.61)
>
> And your job, in all of it, (beat 0.96) is the step (beat 0.29) in the middle: (beat 0.82) using
> the thing, (beat 0.52) and deciding what "good" means next. (beat 1.3) That step isn't tracked by
> the product yet. (beat 0.97) It's the next thing we're building.

---

## 7. Close (6:15–6:45)

**Screen:** back to the Dispatch panel, one piece Merged, one Working, one Ready. Then a title
card. **built**, then **slide**

**Narration:**

> So, three things. (beat 1.36)
>
> The problem: (beat 0.79) AI on its own is fast to start, (beat 0.54) slow to finish, (beat 0.58)
> and hard to improve. (beat 1.36)
>
> The method: (beat 0.83) decide first, (beat 0.57) break it down, (beat 0.6) build in parallel,
> (beat 0.57) use it, (beat 0.68) and narrow toward something great. (beat 1.33)
>
> Your role: (beat 0.82) decide what's worth building, (beat 0.72) set the standard, (beat 0.63) and
> judge the results with the cost in front of you. (beat 3.27)
>
> We've been building Beadweaver with Beadweaver. (beat 0.78) And since, (beat 0.48) the share of
> our work with acceptance criteria has (beat 0.39) improved from under half, (beat 0.71) to
> ninety-five percent. (beat 1.16) But you don't have to take our word for it, (beat 0.85) you can
> use Beadweaver yourself.

**Title card:** Beadweaver. One line: "Delegate more to AI without losing control of quality."
Where to find more: *(to decide: the essay is not yet public; do not repeat Dale's dead end)*.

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
- **Timing:** draft 1.1 added about 45 seconds in sections 2 and 5 and cut about 15 from the PILOT
  beat; expect roughly 7:00 on the read-through. Next cuts if long: the guardrails-by-phase slide,
  then the "why not a second AI" paragraph down to its last two sentences.
- **Vocabulary:** "bead" introduced once in section 2; "Sling" glossed as "start" in section 4.
  Nothing else (worktree, handoff, rebase, merge queue) is named aloud. This is a deliberate test
  of whether the film works for a non-developer viewer.
- **If it runs long:** cut the PILOT slide (section 4) to one sentence first, then the
  guardrails slide (section 5).
- **Footage:** sections 3–5 reuse Dale's takes where the beat is the same (the planning chat,
  Sling, Ask form, verify log, decision screen); sections 1, 6 and 7 are slides; new footage is
  mainly the Dispatch views at section 2. Section 3 showed the Drafts page and Approve until
  bw-vjtr: nothing makes drafts since bw-pyyk, and the yes in the planning chat is the approval.
