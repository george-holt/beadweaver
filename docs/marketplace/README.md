<!--
  The extension's Marketplace listing page (bw-phvr), converted from docs/drafts/marketplace/README.html.
  It is separate from the repo's developer README.md and is swapped in at package time
  (vsce package --readme-path docs/marketplace/README.md). Only renderer-safe elements are used:
  headings, lists, tables, details, blockquote, img, links. Comments like this one are not rendered.
  Vocabulary is the explainer film's (docs/demos/explainer/script.md): "pieces"; "bead" introduced once;
  no worktree, handoff, rebase or merge queue.
  The two diagrams are slides in the style of the gates design (basis-loop.png, narrowing-loop.png).
  plan-chat.png is a frame (cropped) of the explainer film's planning recording (take-22, sections23 at 44 s).
  Screenshots come from scripts/demo/capture-marketplace.ts (run with scripts/demo/run-marketplace-capture.js).
-->

![Beadweaver: a woven sheet of blue beads on dark thread](docs/images/beadweaver-banner.jpg)

**Delegate more to AI without losing control of quality.**

You were told that AI would do work for you. Somehow, it feels like you are working for the AI: waiting on its answers, re-explaining yourself, and checking work you can't quite trust. Beadweaver is a VS Code extension for fixing that relationship.

![The Dispatch cockpit, a piece asking its question in its own terminal, and the decision screen of a piece that is ready to merge](docs/images/marketplace/hero.gif)

## Three ways AI work goes wrong

### The long conversation

You ask for something. It answers. You clarify. It rewrites. An hour later you have something expensive and mediocre, and you spent the hour waiting. And it felt fast: in one study, experienced developers using AI took 19% longer on real tasks, while believing they had been 20% faster.

> METR randomized trial, 2025

### The many windows

So you open several AI sessions to go faster. One person in a Microsoft Research study said it felt "like a quarterback across three sessions"; another "couldn't even remember what I had told" the AI. Call it **awareness debt**: the gap between what your agents are doing and what you know they are doing. Guess which of your eight terminals has been waiting for you since you went to get coffee.

> ParallelPilot, Microsoft Research and Columbia, 2026

### The dice roll

Two thirds of developers say their biggest frustration is AI output that is "almost right, but not quite." What comes back from a chat has no agreed shape or standard, so when you don't like it, your only move is to roll the dice again and hope.

> Stack Overflow Developer Survey, 2025

Notice what the three have in common: the person is the one holding it all together. Run several agents at once, and the job stops being building and becomes supervision.

## How it works: BASIS

What does the system have to supply so you don't become the scheduler? We think it's five things: **Boundaries, Awareness, State, Intent and Steering**. It's a loop. Here are the five in the order you meet them while working.

![The five things as a loop: Intent, State, Boundaries, Awareness, Steering, and back to Intent. The user decides at Intent and at Steering; the agents work in between.](docs/images/marketplace/basis-loop.png)

### Intent: decide before you build

Describe what you're building, who it's for, and what "done" means. Put in the time to be specific; it will save you a lot of iteration later on.

Then an agent breaks it into smaller pieces. Each piece has **acceptance criteria** that remind the AI what the customer actually needs, and some require human review. You see the whole plan and answer one question, create these?, before anything exists. An agent may propose, but it may not decide.

![The planning chat: the customer value at the top, eight pieces each with its criteria, and the closing question, create these? (yes / no).](docs/images/marketplace/plan-chat.png)

### State: work items, kept by the AI

The work is written down where it outlives the session, where you and the agents read the same page, and where you decide who can change it. Each piece is a work item, a **bead**: its purpose, its criteria, and what it depends on.

People hate work items; they're paperwork. AI doesn't mind at all.

![The Beadweaver sidebar beside one piece open: its purpose, its acceptance criteria and what it depends on](docs/images/marketplace/bead-panel.png)

### Boundaries: parallel without trampling

Pieces run in parallel. Each agent gets its own branch and its own copy of the code, and a piece that depends on another waits for it, because you defined the dependencies while planning.

The other boundary is trust. By default an agent can build, but it doesn't merge its own work: you do, after reviewing the evidence. You set up the rules how you like, and because agents bend rules that are in their way, the rules live where agents can't normally edit them.

![The Dispatch cockpit: what needs the user, what is working, and what is done](docs/images/marketplace/dispatch.png)

### Awareness: they come to you

Not eight terminals to watch: one place that says what every piece is doing. Working, blocked, or waiting for you.

![The Beadweaver sidebar: pieces grouped by what they are doing, with the ones that need the user at the top](docs/images/marketplace/sidebar.png)

And when the agents need help, they come to you, under **Needs the user**. Open the session and answer right where the agent asked, in its own terminal. Nobody has been waiting since yesterday.

![A piece waiting under Needs the user, with its question open in the session's own terminal](docs/images/marketplace/question.png)

### Steering: evidence, then judgement

When an agent says it's finished, nobody takes its word for it. Beadweaver rebuilds and retests in a fresh copy on top of the latest code, and checks there's evidence for every criterion. The AI keeps track, but it doesn't get to tick its own boxes.

Then it tells you what the work cost. Only you know what it was worth, so you judge. Merge it, or send it back with a reason, and the agent tries again with that reason in hand. You're not rolling the dice. You're steering.

![The decision screen of a piece that is ready to merge: the checks, each criterion with its evidence, Merge and Reject with reason](docs/images/marketplace/decision.png)

## Steering teaches the plan

Steering doesn't only fix one piece. Plan the pieces with their criteria. Build them. Then *use* what you built, notice what you'd change, and turn that into new criteria, added by hand. Each turn of the loop narrows toward something great.

![Each turn of the loop: plan the pieces with criteria, build them, use what you built, add new criteria by hand.](docs/images/marketplace/narrowing-loop.png)

## You decide how much to check

- **Human review where it matters.** Mark any criterion for human review, and you judge it at merge. Every merge can wait for your yes, or you can review 1 in N, or let the checks decide alone.
- **A say before work starts, too.** A piece can be set to wait for your approval before its agent starts.
- **Your Claude plan, protected.** Before starting more work would eat into the reserve you set for your usage window or week, Beadweaver holds the queue and asks.
- **Try it quietly.** In Stealth mode nothing of Beadweaver's lands in the project's files, and your team sees only an ordinary pull request, so you can try it on a team repository without asking anyone. In Shared mode the pieces live in the repo for the whole team.

## Is this for you?

| A good fit if you… | Probably not yet if you… |
| --- | --- |
| want to delegate more to AI, and want to set the guardrails yourself | want inline completions or a single chat assistant |
| already use Claude Code, and have run several sessions at once and lost track | need agents working overnight with VS Code closed (sessions stop when VS Code closes) |
| are a PM or engineer who would rather judge results than watch terminals | use an agent other than Claude Code |
| want to set what "done" means without understanding the machinery | work outside VS Code, or on macOS or Linux (Windows only for now) |

## Get started

Building a real project with AI using only chat windows is fast to start, slow to finish, and hard to improve. Here's the other way.

### You'll need

- Windows 10 or 11
- VS Code 1.90 or later
- [Claude Code](https://claude.com/claude-code), installed and signed in to your Claude account
- [Beads](https://github.com/steveyegge/beads) (`bd`), the work-item tracker underneath, on your `PATH`
- A git repository

### Your first loop

1. **Install.** The *Get started* walkthrough opens.
2. **Choose your repository**, then Shared or Stealth, and optionally the branch your work lands on.
3. **Open Dispatch**, the cockpit that shows what is running, held and ready.
4. **Start a piece:** right-click a ready piece and choose *Start Bead…*.
5. **Answer and merge.** Answer what shows up under *Needs the user*, then merge what's proven.

To make pieces first, run `/plan-epic` in Claude Code, describe something small, and say yes to the plan.

![The Get started walkthrough, first step: choose the repository Beadweaver reads](docs/images/marketplace/walkthrough.png)

## Status and where it's going

**Preview.** Beadweaver is used daily to build itself. Expect rough edges and changing names.

| Today | Coming |
| --- | --- |
| All five BASIS pillars, as above, with agents running inside VS Code | Agents that keep working with VS Code closed (the Gas City engine, on WSL 2) |
| Human review: on every merge, 1 in N, or none | Following a piece after it merges, back into the loop |
| What each piece cost, beside the decision | Human checks that graduate to automatic ones as the record earns it |

## Questions

<details>
<summary>Do I need to understand the machinery?</summary>

No. You decide what to build, what "done" means and whether it was worth it. Branches, copies of the code and merging are Beadweaver's job. When you want to look closer, open any piece's session and see exactly what its agent is doing.

</details>

<details>
<summary>Does it replace Beads or Claude Code?</summary>

No. Beadweaver drives the `bd` command line and starts ordinary Claude Code sessions. Your pieces are plain Beads work items; uninstall Beadweaver and they're still there.

</details>

<details>
<summary>What does it cost?</summary>

The extension is free and MIT licensed. Agents run on your own Claude plan; Beadweaver tells you what each piece cost.

</details>

<details>
<summary>Where does my code go?</summary>

Nowhere new. The pieces live in your repo (Shared) or in a local store outside it (Stealth), and Beadweaver's own settings live under `~/.beadweaver`. Beadweaver itself sends nothing anywhere: it has no server and no telemetry. Claude Code and Beads are separate tools with their own policies.

</details>

<details>
<summary>Can an agent merge its own work?</summary>

Yes, but only if you set it up that way. By default, we use the merge as a place where you can review the acceptance criteria and evidence before you decide to merge.

</details>

<details>
<summary>Something broke. Where do I report it?</summary>

Open an issue at [github.com/george-holt/beadweaver/issues](https://github.com/george-holt/beadweaver/issues). That is where support happens.

</details>

## Words you'll see

| Word | Meaning |
| --- | --- |
| **Piece, or bead** | One work item: what to build, who it's for, and what "done" means. "Bead" comes from Beads, the tracker underneath. |
| **Epic** | Something you want built, broken into pieces. |
| **Acceptance criteria** | The checkable statements of "done" for a piece. Some require human review. |
| **Needs the user** | Everything waiting on a person: questions, failures, and work ready to merge. |
| **BASIS** | Boundaries, Awareness, State, Intent, Steering: the five things the system supplies so you don't become the scheduler. |

---

Built on [Beads](https://github.com/steveyegge/beads). MIT licensed.
