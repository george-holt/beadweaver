# Explainer film: value proposition and source material

*Captured 2026-10-24 from a conversation between George and Claude, for the explainer film
(bw-zdzd). Audience of the film: engineers and PMs who want to delegate more to AI, including
technical PMs who are not developers. George's words are quoted where they set the message.
Companion: [how-i-operate/raw-material.md](../how-i-operate/raw-material.md) (the strategy, the
data, the other film).*

---

## The customer

"My audience is engineers and PMs who want to get stuff done with AI. They want to delegate more,
but they need to be able to set guardrails. I want them to be able to do that, without having to
understand the technical implementation."

**First signal from that customer.** A friend, a strong technical PM, not a developer, big into AI
tools, on the Dale video: "The video is amusing for sure. Not as educational as it might need to
be? At least, if I'm supposed to be someone who understands this product naturally, I don't
quite." George: "either I need to explain more, or I need to make it more intuitive." Explaining
is cheap to test (this film); what still confuses after a good explanation is product backlog.

## The problem: three ways chat-window AI goes wrong

George, in his words: "Today, I can ask an AI for something, have a long, expensive conversation
with it, and get something of mediocre quality. And then if I want to go faster, I just run
multiple agent windows. But things get out of sync because I don't have any structure to keep
things under control."

1. **The long conversation.** Ask, answer, clarify, rewrite: expensive, slow, mediocre, and you
   wait the whole time.
   **Fix: discover first, then break it down.** "We have an up-front discussion where we discover
   requirements, eliminate ambiguity, perhaps run an experiment. Then we break things down and
   build them. Breaking them down allows us to build in parallel, so we're not just sitting
   waiting for an agent to come back with an answer."
2. **The many windows.** Four chats, no shared plan, no dependencies, no single view of done.
   **Fix: work items as the shared structure.** Each piece knows what it is for, what it needs and
   what done means. Structure is what makes parallel affordable rather than chaotic.
3. **The dice roll.** Chat output has "very little preconceived structure, standards, or quality.
   So we often get something that is thrown together like a prototype. At first it's not a
   problem, but that approach can make iterating on the output extremely painful." "I don't want
   to roll the dice, hate the output, then roll the dice again. I want to start with something
   that might be a bit random, and then see things I want to tweak and start to zero in on
   something great."
   **Fix: structure and standards from the start, so you steer instead of re-rolling.** Proof from
   George's own work: the AI-made demo films only became tweakable once structure was put around
   them.

## Degenerate cases: what the research says (gathered 2026-10-24)

Testimony to add: bw-vnjy. Items marked *secondhand* were seen only through press coverage;
check the original before quoting numbers on screen.

- **METR randomized trial (2025):** 16 experienced developers, 246 real tasks in codebases they
  knew. With AI allowed, tasks took 19% longer; they predicted 24% faster and afterwards believed
  20% faster. Time went to prompting and waiting. METR warns against generalizing.
- **Stack Overflow Developer Survey 2025:** 66% cite "AI solutions that are almost right, but not
  quite" as the top frustration; trust in AI accuracy about 29-33%; of agent users, only 38% say
  agents improved code quality. **Pulse survey, May 2026:** 68% prefer single-agent setups over
  multi-agent; 60% block agents from unapproved changes.
- **Lee et al., CHI 2025 (Microsoft Research / CMU, 319 knowledge workers):** effort shifts to
  verification, integration and "task stewardship"; more confidence in the AI, less critical
  thinking.
- **ParallelPilot (Microsoft Research and Columbia, arXiv 2609.33113, Sept 2026; checked against
  the paper):** interviews (14) found five practices for running agents in parallel, PILOT:
  Planning, Isolating, Logging, Observing, Triaging. Their supervision tool, vs baseline (16):
  throughput +63%, about one more concurrent agent, much lower tracking effort; perceived control,
  redirection success and output trust **not** significantly better. Quotes: "couldn't even
  remember what I had told Copilot" (P6); "like a quarterback across three sessions" (P12); "over
  your brain, fried quickly" (P2); agents that "pollute each other's context and make conflicting
  changes" (P8, P4); "pretty much always answering questions from the machine or trying to
  redirect... it really becomes like you're doing full-time coding again" (P5).
  PILOT maps onto Beadweaver: Planning = /plan-epic, customer value, drafts; Isolating = one bead,
  one branch, one worktree; Logging = beads as durable state, handoffs; Observing = Dispatch panel
  and the 7-state bar; Triaging = Needs you and the Ask form. The gap the paper leaves (control,
  trust) is what guardrails and deterministic verification aim at.
- **DORA 2025:** AI is "an amplifier"; throughput now improves with adoption, but adoption is
  associated with rising delivery instability.
- **Faros AI 2025** (vendor telemetry, 10,000+ developers): 98% more PRs merged, review time +91%,
  PR size +154%, bugs per developer +9%, no company-level gain.
- **GitClear 2025** (*secondhand*): duplicated blocks about 8x, moved/refactored code down about
  40% in 2024.
- **Workslop** (Stanford / BetterUp, HBR, Sept 2025, *secondhand*): about 40% of workers received
  polished but empty AI output in the past month; about 2 hours to clean up each.
- **Names:** "comprehension debt" (Addy Osmani, March 2026): code nobody understands. "Cognitive
  and intent debt" (arXiv 2603.22106). George's **awareness debt** is distinct: not knowing what
  your agents are doing, waiting on or colliding over. Beadweaver targets awareness debt directly;
  comprehension debt only partly (criteria, evidence, `[review]`). Don't overclaim the second.

Sources: [METR coverage](https://newsletter.getdx.com/p/metr-study-on-how-ai-affects-developer-productivity),
[Stack Overflow 2025](https://stackoverflow.blog/2025/07/29/developers-remain-willing-but-reluctant-to-use-ai-the-2025-developer-survey-results-are-here/),
[Stack Overflow pulse 2026](https://stackoverflow.blog/2026/05/27/agents-on-a-leash-agentic-ai-remains-mostly-monitored-at-work),
[Lee et al. CHI 2025](https://advait.org/files/lee_2025_ai_critical_thinking_survey.pdf),
[ParallelPilot](https://arxiv.org/html/2609.33113v1),
[DORA 2025](https://cloud.google.com/blog/products/ai-machine-learning/announcing-the-2025-dora-report),
[Faros via Rob Bowley](https://blog.robbowley.net/2025/08/21/new-research-shows-ai-assisted-coding-isnt-moving-delivery/),
[GitClear via DevClass](https://devclass.com/2025/02/20/ai-is-eroding-code-quality-states-new-in-depth-report/),
[Workslop via 404 Media](https://www.404media.co/ai-workslop-is-killing-productivity-and-making-workers-miserable/),
[Osmani: comprehension debt](https://addyosmani.com/blog/comprehension-debt/),
[Cognitive and intent debt](https://arxiv.org/pdf/2603.22106).

## The insight: the AI keeps the checklist

"In the non-AI world, work items can be irritating. AI can be super-helpful here because it is
meticulous and precise. It doesn't mind repetitive work. So the AI operates as our 'checklist'
(ref. The Checklist Manifesto). That's a quality improvement, and it's a quality of life
improvement because the AI does the irritating part."

Reconciled with Dale's "nobody took its word for it": **the AI keeps the checklist, but it
doesn't tick its own boxes.** It writes and maintains the paperwork (breakdowns, acceptance
criteria, evidence); deterministic checks and the human verify its claims. Gawande's point fits:
checklists exist to catch competent people making simple mistakes, and agents make plenty.

George: "AI is surprisingly good at building acceptance criteria. I feel like they're above 90%."
(Unmeasured. Define first: accepted as drafted, survived to merge, or nothing added later; and
split additions into "should have been caught up front" vs "only visible in use", which is the
loop working, not an AI miss.)

## The loop, and the human's role

1. Generate work items with acceptance criteria.
2. Execute.
3. Experiment with the product.
4. Add new work items with acceptance criteria (or more criteria on the first item).

This is the cone of uncertainty narrowing. Used precisely: McConnell's cone narrows only when
someone makes decisions that remove variability. Chat-window work never narrows, since every
re-roll restarts at the wide end; this loop narrows at each step. **Step 3 is the human's job**:
not coder, not checklist keeper, but the one who uses it and decides what "good" means next.

Not built yet (tell the truth on screen if shown): the part after merge (deployed, tried,
judged, follow-up linked to its origin) has no state in the product. Data and the idea:
raw-material.md section 8a, bw-gtqx.

## Guardrails across the whole lifecycle

George: "We have guardrails in the product for each phase of the SDLC. Often people only think of
code-focused guard rails."

| Phase | Guardrail | Status |
|---|---|---|
| Intent / planning | Every epic states who it's for and what problem it solves (`/plan-epic`, bw-ermd) | built |
| | AI-planned work lands as a draft; it isn't work until a human approves it | built |
| | Acceptance criteria per item; `[review]` marks the ones the human judges | built |
| | File footprint and conflict set at planning, so overlap is caught before it becomes a merge conflict | built (convention, `/plan-epic`) |
| Build | One bead, one branch, one worktree; agents can't trample each other | built |
| | Agents build and test but can't push main, merge or close (merge gate) | built |
| | Forbidden actions denied outright: force-push, history rewrite, publishing | built |
| | Sessions can't edit their own guardrails (kit loaded from the pinned install, bw-jhhv) | built |
| | Questions go to the human (Ask form) instead of the agent guessing | built |
| | Concurrency cap; capacity and budget meters | partly built (bw-hjrn open) |
| Verify | Rebuild and retest in a clean checkout rebased on main; evidence per criterion; tests not weakened | built |
| | Tests already failing on main park the bead rather than blame it | built |
| Decide / merge | Decision screen: customer value, checks, bill, `[review]` criteria; Merge / Reject with reason / Accept and defer | built |
| | The merge queue is the only path to main | built |
| Deploy | Promote a tested build from origin/main, with rollback; gap between running build and main shown | built (bw-jhhv) |
| Use / learn | Metrics with thresholds and alarms; guard-friction loop; failure-cost report | built, for this repo only |
| | Tried, judged, follow-up linked to its origin | not built (bw-gtqx) |

Honest framing: guardrails cover every phase, densest where the process has settled (build,
verify) and growing as we learn. Matches the improvement loop: automate once a process stops
changing.

## Cost and value

"There is no universal theory of value. Value is subjective. ... But the costs are clear. So we
started there." Already paying off: "There have already been a few beads where I thought: 'It cost
HOW MUCH? I'm not sure I'd do THAT again.'" Line: "The machine knows what it cost. Only you know
what it was worth. So it puts them side by side and asks you."

## The value proposition

> **For** engineers and PMs who want to delegate more to AI, but need guardrails they can set
> without understanding the machinery,
> **who** today get either one long, expensive conversation with mediocre output, or several chat
> windows nobody can keep in sync,
> **Beadweaver** turns an idea into small work items, each with a stated customer value and a
> clear definition of done, then runs them in parallel and checks every one.
> **Guardrails cover the whole lifecycle**, from the idea to the merge to what you learn in use,
> not just the code. The AI keeps the checklist, but it doesn't tick its own boxes.
> **So that** you steer toward a great result instead of re-rolling, see what each piece cost,
> and decide what was worth it.
> **Unlike** running more chat windows, every piece of work has a purpose, a standard and a bill,
> and you decide what lands.

Three pillars, matching George's techniques: **intent** (capture intent as customer value, not
implementation), **guardrails** (real quality standards, manual first, automated as we learn),
**cost and value** (ROI-sensitivity).

Candidate one-liners: "Stop re-rolling. Start steering." / "Delegate more to AI without losing
control of quality." / "The discipline of a good team, without the paperwork. The AI does the
paperwork." / "Four chat windows aren't a team. They're four conversations."

## What a viewer should be able to say back

1. The problem: chat-window AI is slow, inconsistent, and impossible to iterate on.
2. The method: discover first, break it down, build in parallel, use it, narrow toward great.
3. My role: I decide what's worth building, set the standard, and judge results with the cost in
   front of me. The AI does the bookkeeping, and it doesn't tick its own boxes.

## Claims the film may make, and may not

May (supported, raw-material.md 8a): faster per day; much more disciplined (acceptance criteria on
95% of beads vs 45% before Beadweaver; criteria per bead rising from about two to three over three
weeks); more output per bead at about the same human time and slightly more tokens.
George's phrasing: "we've gradually become more disciplined and the subjective output per bead has
grown."

May not (yet): cheaper per item, in tokens or in human time; better than chat windows (no
comparison exists; proposed same-job-both-ways test in raw-material.md 8a).

## The opening claim: "the era of IDEs is over" (bw-pkbu, 2026-11-18)

The film's cold open says "It has been said that the era of IDEs is over", then disagrees. It is
reported speech, backed by commentary of the kind below (found 2026-11-18; vendor or opinion pieces,
so the film reports that it is *said*, never that it is true):

- InfoWorld, "The IDE is dead, long live the ADE" (2026): https://www.infoworld.com/article/4193975/the-ide-is-dead-long-live-the-ade.html
- Zed, "Death of the IDE": https://zed.dev/blog/death-of-the-ide
- Augment Code, "Beyond the IDE": https://www.augmentcode.com/blog/beyond-the-ide
- Coder, "Is the IDE dead? The rise of agentic AI in software development" (Jul 2025): https://coder.com/blog/is-the-ide-dead-the-rise-of-agentic-ai-in-software-development

The film's own position, that the IDE's job is putting engineers back in control, matches the
counter-view in Tessl's "Coding Interfaces" and 1Password's "Demoting the IDE".

## Decisions and open items for the film

- **VS Code:** stays. "VS Code is free. So there is no cost to a PM to use it." "Too convenient to
  change our direction in this phase of the product lifetime." A version without VS Code is far
  future (bw-smgt keeps the door open). Film staging: stay on the PM-facing panels (Dispatch,
  Drafts, Ask form, decision screen); avoid the file tree and terminal unless a scene needs them.
- **Vocabulary** (bead, Sling, worktree, handoff): "The jury is still out on the vocabulary. I'm
  getting this in front of real customers and seeing how it lands." The film is part of that
  discovery.
- **Dale edits** come after this film, including its closing card, which points at essays nobody
  can see yet (the drafts are untracked).
