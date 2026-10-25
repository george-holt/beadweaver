# Flagship video: as-is script (what the extension does today, 2026-10-16)

> **Superseded (2026-10-25, bw-vjtr).** The current cut is the narrated one,
> [flagship-dale/script.md](../flagship-dale/script.md). This script is kept as the record of
> takes 1–9 and no longer matches the product: its pre-flight step 1 (copying
> `bw-plan-epic-draft.md`) and the 1:05–2:05 planning, Drafts and Approve beats depend on
> `/bw-plan-epic-draft`, which bw-pyyk removed. Planning with `/plan-epic` and confirming the
> plan in chat is the approval now; flagship-dale's section 2 shows that flow.

The same five sections as the original flagship-video-script draft (no longer in the repo), rewritten so that
every beat is a real command, view or verb that exists on `main` today, run against a brand-new
project (`trip-split`, the shared trip expenses app) with an empty bead store: everything on screen
is planned in section 2, on camera. Nothing from epic bw-jmqz (decision screen, bill, preview)
appears. Where the first script leaned on a claim, this one shows the thing or cuts the claim.

Target length 4:00. Two takes in one sitting: take A is sections 0 and 2 and the first beat of 3
(planning from nothing, then the first sling, 0:00–0:20 and 1:05–2:25); take B is the rest of 3
and section 4 (2:25–4:00), recorded once the beads planned in take A have run far enough that the
states the camera needs (a real question waiting, a real bead at Ready to merge) exist without
depending on agent timing. Section 1 is a separate staged shot.

**How this is recorded (method A, 2026-10-16).** A session working bw-ujmx drives the whole
recording with a runner (`npm run demo:flagship`: `scripts/demo/run-flagship-demo.js` +
`src/test/demo/flagship.demo.ts`), against **real** agents throughout:

- The planning chat is a real `claude` in VS Code's integrated terminal; the runner types the
  three **Me** turns verbatim and waits for each reply. It is terminal Claude Code, not the chat
  panel (a runner cannot type into another extension's webview).
- Every Beadweaver beat runs through the real command or view the script names; the recorder
  captures frames throughout. Agent waits are cut in the edit, not sped up by stand-ins.
- The between-takes staging (pre-flight 5–8) is done by the session with real sessions: it waits
  for the real states and never sets a `dispatch-*` label or fakes a handoff.
- `scripts/demo/fake-claude.js` is **not** used: it draws no UI and commits a placeholder, so the
  diff, the question and the verify log on screen would be fake. Take 1 used it; that is the main
  reason it did not match.
- Each take goes in `docs/demos/flagship/take-<n>/` (never overwritten): `recording.mp4`,
  `recording.srt` (the narration lines, see below), `notes.md` (what was staged, every place the
  take differs from this script, what the live chat actually said). Where the live chat differs
  from the script's wording, that is expected: record it in notes.md, do not retake for it.
- The human judges each take at Merge; *Send back…* with notes starts the next take.

**First runs are subtitled, not narrated.** Each **Narration** block below is shown as subtitles
over its beat, timed to the beat's screen window, so the pace can be judged before a voice take
exists. Voice-over replaces the subtitles only once the timing holds.

## Pre-flight (the day of recording, before the camera)

### Before take A: a brand-new project, empty store

1. Create the project, empty, outside any other repo:
   ```
   mkdir ~\source\trip-split
   cd ~\source\trip-split
   git init -b main
   bd init
   node ~\source\beadweaver\scripts\kit\install.js .
   copy ~\source\beadweaver\.claude\commands\bw-plan-epic-draft.md .claude\commands\
   git add -A && git commit -m "Empty project"
   ```
   The kit does not ship `/bw-plan-epic-draft` (only `/bead`, `/plan-epic`, `/ready-beads`), so it
   is copied by hand; it is what makes the planned beads land as `draft`. No app code, no
   `docs/`, no beads: `bd list` prints nothing. To rerun a take, delete the folder and repeat
   this step; never reuse a store a previous take planned into.
2. Pin background sessions in `trip-split\.vscode\settings.json`:
   `{ "beadweaver.lite.sessionMode": "background" }`. The default, `terminal`, opens a visible
   terminal per slung bead, which on camera looks like section 1's four-terminal mess. Not
   committed; it is the recorder's setting, not the project's.
3. Open `trip-split` in VS Code with the extension. Sidebar: Needs you, Queue, Sessions, Epics,
   Issues all empty. An integrated terminal running `claude` in the project root, beside the
   editor.
4. Window at the demo resolution (per bw-aadc), sidebar on Beadweaver, Dispatch panel closed.

### Between take A and take B: let the planned beads reach the states take B shows

Take A ends with the epic slung: only the trip & expense store is running; the other four wait
on the graph (section 3, first beat). Then, off camera:

5. Verify commands: once the store bead has picked a stack, set its test command (e.g.
   `npm test` or `python -m pytest -q`) in the project settings file
   (`~/.beadweaver/projects/trip-split.json`, per `beadweaver.lite.verifyCommands`); with none,
   verify fails by design and the Merge beat cannot happen.
6. Wait for the store bead to reach **Ready to merge**, and *Merge* it. That unblocks the balance
   engine and the trip page.
7. Stage the two states take B shows, both by hand, as the old seed did for `demo-lang` and
   `demo-shout`:
   - **The question (balance engine).** The remainder rule is left open on purpose: if the
     planning chat wrote one into `docs/design.md` (e.g. "remainders go to the payer"), delete
     that line and commit. Then *Beadweaver: Edit Acceptance Criteria* on the balance engine and
     append `A split that does not divide evenly gives the leftover cent to the person design.md
     names; a test checks $10.00 split three ways.` With design.md silent, the session cannot
     meet it without asking, so it hands off `needs-input` and sits in **Needs you**.
   - **The review (trip page).** *Beadweaver: Edit Acceptance Criteria* on the trip page and
     append `[review] the session commits a screenshot of the trip page at phone width, with three
     expenses entered; a human judges whether it reads well on a phone.`
8. *Beadweaver: Sling Bead…* → the balance engine and the trip page, at least thirty minutes
   before take B. Confirm in the sidebar: the balance engine in **Needs you** with the leftover
   cent question; the trip page at **Ready to merge** with one criterion awaiting review. If
   either did not land where expected, *Beadweaver: View Session Log* says why; fix and re-sling,
   do not fake the state.

### Section 1 and the subtitles

9. Second VS Code window for section 1: four plain terminals, each running `claude` in a scratch
   folder, one of them stopped at a question; `git branch` in a repo with six `bead/...` branches.
10. Subtitles: after each take, write the narration lines as a `recording.srt` beside the take's
   `recording.mp4` (one cue per sentence, inside the beat's screen window) and mux them in as a
   default-on soft track, the same way the recorder does (bw-zssc; docs/testing.md, "Demo
   recordings and their captions"):
   ```
   ffmpeg -i take.mp4 -i recording.srt -map 0 -map 1 -c copy -c:s mov_text -disposition:s:0 default recording.mp4
   ```
   Watch in VLC, which plays the track and can switch it off.

## 0. Elevator pitch (0:00–0:20)

**Screen:** the `trip-split` window, an empty project. Beadweaver sidebar: Dispatch strip, Needs
you, Queue, Sessions, Epics, Issues, all empty.

**Narration:**

> Today's developers are becoming dev managers (of agents). Prominent engineers are
> running dozens of agents at a time. But managing more than a few concurrent agents 
> is rough if chat is your main interface. The solution is a tiny bit of planning and 
> some guardrails. The key is to have just enough process for the agents to deliver 
> reliable throughput without babysitting. Beadweaver is a VS Code cockpit for that job: 
> it helps you plan the work, runs the agents in parallel, shows you only what needs you, 
> and helps you create clear guardrails.
> 
> Four minutes, one small project, start to finish.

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
> hundreds or thousands of engineers and millions of test runs. One developer running five agents 
> inherits the product management, inherits the quality problem, and has none of the scale. Let me show
> you the small-team version.

## 2. Product management (1:05–2:05)

**Screen (1:05–1:35):** `claude` in the integrated terminal, three human turns, agent replies
time-lapsed.
`docs/design.md` and `docs/decisions.md` open in the editor as the agent writes them (full text in
the appendix below).

> **Me:** Build an app that lets a group of friends log shared trip expenses and tells everyone
> who owes whom. What kind of architecture should we use? How should we break it down? Ask me
> questions and help me build functional requirements.
>
> **Agent:** Before any architecture: who this is for. Six questions, each with a suggested
> default. Answer "defaults" or change only what you care about.
> 1. Who is the customer, and what can't they do today? *Default: 3–8 friends on a trip; today
>    one person keeps a spreadsheet and chases everyone at the end.*
> 2. Does everyone use it, or one person for the group? *Default: one shared link, no accounts.*
> 3. Splits? *Default: equal, plus exact amounts.*
> 4. Currencies? *Default: one per trip.*
> 5. Settle-up? *Default: the fewest payments that clear everything ("Alex pays Sam $42").*
> 6. Where does it run? *Default: small web server, SQLite, one page, so the link works across
>    phones.*
>
> **Me:** Defaults are good. But keep it simple, this is really a demo app.
>
> **Agent:** Demo-sized, then. I've cut uneven splits and kept settle-up, because that's the one
> clever part. The plan is in two files so you can read it properly: `docs/design.md` (customer
> value, four functional requirements, architecture) and `docs/decisions.md` (what we cut and
> why, so nobody adds it back). Proposed breakdown:
> ```
> 1. Trip & expense store (SQLite + API)        ← foundation
> 2. Balance engine (net per person)             ← blocked by 1
> 3. Settle-up (fewest payments)                 ← blocked by 2
> 4. Trip page: add and list expenses            ← blocked by 1; runs alongside 2–3
> 5. Demo: three expenses → "Alex pays Sam $42"  ← blocked by 3, 4
> ```
> 3 and 4 both touch the trip page, so they merge one at a time. That's a scheduling fact, not a
> dependency. Create the epic and beads as drafts?
>
> **Me:** `/bw-plan-epic-draft from docs/design.md`
>
> *(The command is what makes the beads land as `draft`; a plain "make the beads" may create them
> open, and the Drafts beat would have nothing to show. It may ask about file footprint and
> untracked paths; on an empty project the runner answers `you decide` and notes.md records the
> extra turn.)*

**Narration:**

> Planning starts as a conversation. The agent asks who it's for before it asks what to build,
> and it suggests defaults so I only answer what matters. The requirements land in markdown,
> where I can read them, and the cuts land in a decision log, so the next agent doesn't helpfully
> add them back. Then the work gets structure: beads, with real dependencies.

**Screen (1:35–1:50):** Command Palette → *Beadweaver: Open Drafts*. The Drafts view lists the
trip expenses epic and its five children with the `draft` label. Open the settle-up child; its
acceptance criteria and its blocker (the balance engine) show.

**Narration:**

> The agent turned that plan into an epic and five beads. Each has acceptance criteria and what
> it blocks. They land as drafts. An agent can propose work. It cannot create work that will be
> dispatched to other agents until a human has read it.

**Screen (1:50–2:05):** click *Approve* on the epic and its five children; the label drops and
each reads back as open. Command Palette → *Beadweaver: Open Dispatch*. The panel's epic rail
shows the trip expenses epic with its 7-state bar: one child Ready (the store), four Blocked.

**Narration:**

> I read them and approve them. This bar is the epic's state at a glance, and the same bar
> appears in the sidebar strip and in every epic row, drawn from one model, so they can never
> disagree. One bead is ready, four are waiting on it. Let us start.

## 3. Engineering workflow (2:05–3:25)

**Screen (2:05–2:25):** right-click the trip expenses epic in the epic rail → *Sling Epic*. The
store bead moves to Working on the bar; Sessions lists it; the Dispatch graph shows the other four
still blocked behind it. *(End of take A.)*

**Narration:**

> Sling. Each bead gets its own branch and its own worktree, so two agents cannot collide. Before
> anything launches, the extension checks the bead is eligible: not a draft, has acceptance
> criteria, nothing it depends on still open. So only the foundation starts; the rest wait,
> because the graph says they must. The agent runs in the background with scoped permissions: it
> can build and test, it cannot push, merge or close anything.

**Screen (2:25–2:45):** *(Take B. The store has merged; the balance engine and trip page ran in
parallel.)* Needs you → the balance engine (Input needed) → *Beadweaver: Input Needed…*. The question is visible
(roughly: "$10.00 split three ways leaves a cent over; design.md doesn't say who gets it. The
payer, the first person, or spread round-robin?"). Type: `The payer. Add it to design.md.`
Submit. Sessions shows the balance engine running again.

**Narration:**

> This is the only kind of interruption I get. One agent hit a decision it should not make alone,
> so it stopped and asked. I answer here, the same session resumes where it left off, and I go
> back to what I was doing. I do not watch terminals. The cockpit watches them for me.

**Screen (2:45–3:05):** Sessions → the trip page (Ready to merge) → *View Verify Log*. The log
shows the rerun in a fresh checkout rebased on main, the test pass count, the handoff check, the
acceptance check listing one criterion awaiting review, the test-integrity check.

**Narration:**

> When an agent hands off, nothing is taken on trust. The extension reruns the tests in a clean
> checkout on top of current main, checks the handoff, checks that every acceptance criterion has
> evidence attached, and checks the tests were not weakened to pass. Deterministic code. No model
> decides whether work lands.

**Screen (3:05–3:25):** the trip page → *Merge…*. The bead panel opens with **Awaiting your
review**: the phone-width criterion, the agent's pointer to the screenshot on the branch; open
it. *Open Diff* briefly. The confirm reads "Merging approves 1 [review] criterion". Click *Merge*.
The bar moves the trip page to Merged. Terminal: `git log --oneline -3` shows the squash commit.

**Narration:**

> And here is the one judgment that stays with me. The tests cannot tell me whether the page reads
> well on a phone. I can, in thirty seconds, with the evidence in front of me. Merge. It squashes,
> closes the bead, cleans up the branch. That is not a mockup. That is the commit.

## 4. Closing (3:25–4:00)

**Screen:** the Dispatch panel; the trip expenses epic with beads in Merged (store, trip page),
Working (balance engine), Blocked (settle-up, demo). Hold.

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
- No agent asking mid-work on camera: the balance engine's question is pre-run between takes so
  the state exists; the answer and resume are live. The question is staged: the remainder rule is
  kept out of design.md and a criterion that needs it is added by hand (pre-flight 7).
- The `[review]` criterion on the trip page is added by hand between takes. The Customer value
  line is not: the planning chat asks for it and writes it into design.md on camera.
- The time between takes (the store bead running and merging, the next two running) is cut.
- Gas City is not mentioned. Lite only.

## Appendix: what the planning chat writes (section 2)

`docs/design.md`:

```markdown
# Design

A tiny web app that lets a group of friends on a trip log shared expenses and
see who owes whom. It is a demo app: the smallest thing that is genuinely
useful, and no bigger.

**Customer value:** a group of friends on a trip can see who owes whom without
one person keeping a spreadsheet and chasing everyone at the end.

## Functional requirements

- **FR1 Trip.** Create a trip with a name and a list of people; get a shareable link.
- **FR2 Expense.** Anyone with the link adds an expense: who paid, amount,
  description, who it was for. Split equally among those people.
- **FR3 Balances.** Each person's net balance, updated as expenses are added.
- **FR4 Settle-up.** The fewest payments that bring everyone to zero
  ("Alex pays Sam $42").

## Architecture

One small web server, one SQLite file, one HTML page.

The money logic (balances, settle-up) is a pure module with no I/O. It is the
only part that can be subtly wrong, so it is the part that is fully tested.

## Core principles

1. **Money is integer cents.** Never floats.
2. **Balances are derived, never stored.** Recomputed from the expense list,
   so they cannot drift.
```

`docs/decisions.md`:

```markdown
# Decisions

Established in the design conversation preceding any code.

**No accounts; the link is the access.**
A trip among friends does not need logins, and accounts would double the size
of the app. Rejected: email sign-in.

**Equal splits only.**
Uneven splits are the first thing a real user asks for, and the first thing we
cut because this is a demo. Rejected for v1: exact amounts, percentages, shares.

**One currency per trip.**
Exchange rates bring a data source, a date and a rounding policy. Not for a
demo.

**No editing expenses.**
Delete and re-add. Editing raises "what if someone already paid?", which is a
real product question and not this app's.
```

## On-screen cues (one per section, bw-zssc)

0 "Beadweaver: a cockpit for running agents" · 1 "Built for human teams, priced for large ones" ·
2 "Agents propose; a human approves" · 3 "Sling, answer, verify, merge" · 4 "Scaffolding, not policy"


Recording bead: bw-ujmx (one folder per take under docs/demos/flagship/, iterated through Merge review and Send back).
