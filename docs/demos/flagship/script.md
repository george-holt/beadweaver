# Flagship video: as-is script (what the extension does today, 2026-10-16)

The same five sections as [flagship-video-script.md](../../drafts/flagship-video-script.md), rewritten so that
every beat is a real command, view or verb that exists on `main` today, run against the seeded
`bw-demo` workspace. Nothing from epic bw-jmqz (decision screen, bill, preview) appears. Where the
first script leaned on a claim, this one shows the thing or cuts the claim.

Target length 4:00. One narrated take for sections 0, 2, 3 and 4, with two beads pre-run before
recording so the states the camera needs (a real question waiting, a real bead at Ready to merge)
exist without depending on agent timing. Section 1 is a separate staged shot.

## Pre-flight (the day of recording, before the camera)

1. Reset bw-demo to the complex seed and stage it:
   ```
   node scripts/demo/setup-demo-state.js
   ```
   This seeds `~\source\bw-demo` with the epics the script uses: `demo-plugin`
   (six `draft` children, as `/bw-plan-epic-draft` leaves them), `demo-play` ("Greeting toys",
   independent ready children), and the basic beads `demo-shout`, `demo-bye`, `demo-lang`.
2. Verify commands for bw-demo: set `python -m pytest -q` in the project settings file
   (`~/.beadweaver/projects/<name>.json`, per `beadweaver.lite.verifyCommands`); with none, verify
   fails by design and the Merge beat cannot happen.
3. Customer value on `demo-play` (convention, by hand): *Beadweaver: Edit Description* on the
   epic and make the first paragraph
   `Customer value: for someone who greets a lot of people from a terminal and wants the greeting
   to fit the moment; today greet knows one sentence.`
4. A `[review]` criterion on `demo-shout`: *Beadweaver: Edit Acceptance Criteria*, append
   `4. [review] the shouted greeting reads well in a terminal; a human judges the casing and punctuation.`
5. Pre-run two beads, at least thirty minutes before recording, from the Command Palette:
   - *Beadweaver: Sling Bead…* → `demo-shout`. It hands off `done`, verify reruns pytest, and it
     sits at **Ready to merge** with one criterion awaiting review.
   - *Beadweaver: Sling Bead…* → `demo-lang`. Its spec is deliberately unspecified, so the session
     hands off `needs-input` with a question and it sits in **Needs you**.
   Confirm both states in the sidebar before starting the camera. If either did not land where
   expected, *Beadweaver: View Session Log* says why; fix and re-sling, do not fake the state.
6. Second VS Code window for section 1: four plain terminals, each running `claude` in a scratch
   folder, one of them stopped at a question; `git branch` in a repo with six `bead/...` branches.
7. Window at the demo resolution (per bw-aadc), sidebar on Beadweaver, Dispatch panel closed.

## 0. Elevator pitch (0:00–0:20)

**Screen:** the bw-demo window. Beadweaver sidebar: Dispatch strip, Needs you (badge: 1), Queue,
Sessions, Epics, Issues.

**Narration:**

> If you run AI coding agents, you have noticed that you are not a developer any more. You are a
> dev lead, and your team is bots. Beadweaver is a VS Code cockpit for that job: it plans the
> work with you, runs the agents in parallel, shows you only what needs you, and gates what reaches
> main. Four minutes, one small project, start to finish.

## 1. State of affairs (0:20–1:05)

**Screen (0:20–0:35):** the second window: four terminals, one stopped at a question, the
branch list.

**Narration:**

> This is what it looks like today. Four agents, four terminals. One has been waiting on a
> question for twenty minutes. Six branches, and I would have to open each one to remember what
> it was for. Nothing here is broken. It is the wrong shape.

**Screen (0:35–1:05):** a plain slide: issue tracker, CI, source control; then one line:
"built for a team of humans; best practice priced for a large one."

**Narration:**

> The tools we have are good. Jira, Azure DevOps, GitHub, the big CI systems. They were built for
> a team of humans, where product management is somebody else's job. And the best practice they
> encode, the test selection, the predictive CI, the cost models, was priced for a company with
> thousands of engineers and millions of test runs. One developer running five agents inherits
> the product management, inherits the quality problem, and has none of the scale. Let me show
> you the small-team version.

## 2. Product management (1:05–2:05)

**Screen (1:05–1:20):** Epics view → `demo-play` → *Show Bead*. The bead panel opens; the
description's first paragraph is the Customer value line.

**Narration:**

> Every piece of work starts as an epic, and the first line says who it is for and what they
> cannot do today. The agents read this. An agent that does not know who the customer is will
> build the wrong thing, confidently.

**Screen (1:20–1:45):** Command Palette → *Beadweaver: Open Drafts*. The Drafts view lists the
`demo-plugin` epic and its six children with the `draft` label. Open one child; its acceptance
criteria show.

**Narration:**

> This epic was planned by an agent. It proposed the children, each with acceptance criteria and
> what it blocks. They land as drafts. An agent can propose work. It cannot create work that will
> be dispatched to other agents until a human has read it.

**Screen (1:45–2:05):** click *Approve* on the epic and two of its children; the label drops
and each reads back as open. Command Palette → *Beadweaver: Open Dispatch*. The panel's epic rail
shows `demo-plugin` with its 7-state bar, two children in Ready; `demo-play` with all children
Ready.

**Narration:**

> I read them, I approve the ones I want now. This bar is the epic's state at a glance, and the
> same bar appears in the sidebar strip and in every epic row, drawn from one model, so they can
> never disagree. Right now: ready, nothing running. Let us change that.

## 3. Engineering workflow (2:05–3:25)

**Screen (2:05–2:25):** right-click `demo-play` in the epic rail → *Sling Epic*. Two or three
children move to Working on the bar; Sessions lists them; the Dispatch graph shows the chain
beads still blocked.

**Narration:**

> Sling. Each bead gets its own branch and its own worktree, so two agents cannot collide. Before
> anything launches, the extension checks the bead is eligible: not a draft, has acceptance
> criteria, nothing it depends on still open. The chained ones wait, because the graph says they
> must. The agents run in the background with scoped permissions: they can build and test, they
> cannot push, merge or close anything.

**Screen (2:25–2:45):** Needs you → the `demo-lang` entry (Input needed) → *Answer*. The question
is visible ("which languages, flag or environment variable?"). Type: `English, French, Spanish;
a --lang flag; default English.` Submit. Sessions shows `demo-lang` running again.

**Narration:**

> This is the only kind of interruption I get. One agent hit a decision it should not make alone,
> so it stopped and asked. I answer here, the same session resumes where it left off, and I go
> back to what I was doing. I do not watch terminals. The cockpit watches them for me.

**Screen (2:45–3:05):** Sessions → `demo-shout` (Ready to merge) → *View Verify Log*. The log
shows the rerun in a fresh checkout rebased on main, pytest's pass count, the handoff check, the
acceptance check listing "awaiting review: 4", the test-integrity check.

**Narration:**

> When an agent hands off, nothing is taken on trust. The extension reruns the tests in a clean
> checkout on top of current main, checks the handoff, checks that every acceptance criterion has
> evidence attached, and checks the tests were not weakened to pass. Deterministic code. No model
> decides whether work lands.

**Screen (3:05–3:25):** `demo-shout` → *Merge…*. The bead panel opens with **Awaiting your
review**: criterion 4, the agent's pointer to the evidence on the branch. *Open Diff* briefly.
The confirm reads "Merging approves 1 [review] criterion". Click *Merge*. The bar moves
`demo-shout` to Merged. Terminal: `git -C ../bw-demo log --oneline -3` shows the squash commit.

**Narration:**

> And here is the one judgment that stays with me. The tests cannot tell me whether the shouted
> greeting reads well. I can, in thirty seconds, with the evidence in front of me. Merge. It
> squashes, pushes, closes the bead, cleans up the branch. That is not a mockup. That is the
> commit.

## 4. Closing (3:25–4:00)

**Screen:** the Dispatch panel; `demo-play` with beads in Working, Ready and Merged. Hold.

**Narration:**

> Three things I believe after building this.
>
> First, the loop transfers but the mechanisms do not. Record what each gate catches, attribute
> what escapes, keep or drop gates on evidence: that works for a team of one. The machinery the
> big companies built for it does not. The small-team version is a product, not a platform.
>
> Second, the safety net should start small and grow on evidence. That human review step exists
> because I do not trust the machinery yet. As the record shows which judgments never change,
> they graduate. The gate is scaffolding, not policy.
>
> Third, the scarce resource is not only my attention. It is attention, tokens and compute
> together, and every gate should show its bill before I decide to keep it.
>
> The developer who runs agents is a dev lead now. This is what I think their cockpit should look
> like.

**Screen:** title card: name, one line, where the essay is.

## What this cut does not show, and why

- No bill, no cost estimate, no decision screen, no Scope fork: epic bw-jmqz. The closing states
  them as beliefs, which is honest for this cut.
- No agent asking mid-work on camera: the `demo-lang` question is pre-run so the state exists;
  the answer and resume are live.
- The Customer value line and the `[review]` criterion are added by hand in pre-flight; the
  planning command does not ask for them yet (bw-ermd).
- Gas City is not mentioned. Lite only.

## On-screen cues (one per section, bw-zssc)

0 "Beadweaver: a cockpit for running agents" · 1 "Built for human teams, priced for large ones" ·
2 "Agents propose; a human approves" · 3 "Sling, answer, verify, merge" · 4 "Scaffolding, not policy"


Recording bead: bw-ujmx (one folder per take under docs/demos/flagship/, iterated through Merge review and Send back).
