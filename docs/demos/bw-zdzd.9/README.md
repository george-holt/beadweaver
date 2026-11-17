# Explainer film, draft 1.3 around BASIS, re-filmed in its order (bw-zdzd.9)

**The film:** `docs/demos/explainer/take-6/film.mp4`, 1920x1080, **5:28** (328.4s). It is gitignored
like every take, so it exists only in this bead's worktree on the capture machine
(`.beads/worktrees/bw-zdzd.9/docs/demos/explainer/take-6/`). Copy it out before the worktree is
retired. Assembled with `node scripts/demo/explainer/run.js --assemble docs/demos/explainer/take-6`
from take-6's two screen takes (recorded 2026-10-30, on the build with bw-syyh's Sling-to-Start
rename) and take-2's eight-terminal take (copied).

## What changed from take-3 (6:30)

- **George's draft 1.3** (sections 2–9 restructured around BASIS: Intent, State, Boundaries,
  Awareness, Steering), then two rounds of his cuts: 18 beats, 292s of narration. The three-together
  slide lost its narration and now opens BASIS; the loop's real-instance shot went with its
  narration.
- **New slides:** BASIS built a letter and its word on each pillar's name; the BASIS board from
  George's five-questions design (his board 12, in BASIS order, unnumbered, the words enlarged, no
  arrows, titled BASIS), rendered from `docs/demos/explainer/footage/basis-loop.html` by headless
  Edge; and a BASIS strip along the top of sections 3–8 with its pillar lit, the footage scaled
  beneath it. PILOT is gone.
- **Both screen takes re-filmed in 1.3's order**, each step waiting for 1.3's words: Intent then
  State (`yes` on "Write the work down", the bar, the waiting piece's bead panel), and Boundaries,
  Awareness, Steering and the close. Each beat is filmed to its own clip's length.
- **A push-in on the bead cards** the first time beads run (3:28–3:37): 2.5x on the Dispatch
  graph's three columns, cut from the take at its recorded resolution, so the README bead is seen
  moving from Ready into In flight and the cards read.
- **The sidebar:** set capacity readings (Window 34%, Week 48%, `footage/capacity.json` through
  bw-tgnf's `BW_DEMO_CAPACITY`) instead of "No reading"; Views and All Issues collapsed so Active
  Beads has room; the Dispatch view sized to end under its Week meter, its buttons hidden.
- **Start, not Sling**, on screen: rebased onto main after bw-syyh merged.

## Dead air (stretches of 1.5s or more with no narration)

24.6s in four, from 52.5s in take-4 (draft 1.3 cut from take-3's footage):

| When | Length | On screen | Why |
|---|---|---|---|
| 0:45–0:57 | 11.8s | the scripted long-conversation film (make-tests-pass), its own sound at a quarter volume | directed: it plays out whole |
| 1:54–1:58 | 4.0s | the dice roll, then the sideways reroll | directed: three silent seconds of the reroll |
| 4:47–4:49 | 2.1s | the decision screen after "You're steering" | Merge registering; left as is (George) |
| 5:22–5:28 | 6.8s | the close's last frames, then the title card | the title card is silent |

## Cues that landed late in take-6

Intent and State: **none** (`take-6/sections23/sections23.json` `lateCues: []`). The other take
(`take-6/sections457/sections457.json`), left as is (George, 2026-10-30):

| Beat | Step | Late by | Why |
|---|---|---|---|
| Boundaries | Working lit on "its own branch" | 6.2s | both Starts must register first |
| Boundaries | Blocked lit on "the third waits" | 1.3s | knock-on |
| Awareness | Talk on "they come to you" | 0.9s | the session's own question |
| Steering | Ready to merge on "nobody takes its word" | 1.2s | verify's own pace |
| Steering | the verify log on "Beadweaver rebuilds" | 1.1s | knock-on |
| Steering | the decision screen on "Then it tells you" | 1.7s | the screen opening |
| Steering | the Bill on "what the work cost" | 0.9s | knock-on |

## Stills (take-6)

| Time | Still | The narration | On screen |
|---|---|---|---|
| 2:19 | [01](01-basis-build.png) | "Intent," | BASIS building, a letter and its word per pillar |
| 2:28 | [02](02-basis-board.png) | "BASIS is what the tool should do instead." | the BASIS board |
| 2:39 | [03](03-plan-customer-value.png) | "We describe what we're building" | /plan-epic prints the epic and its Customer value |
| 2:40 | [04](04-design-doc.png) | "who it's for" | docs/design.md beside the plan |
| 2:51 | [05](05-pieces.png) | "smaller pieces" | the pieces printing |
| 2:58 | [06](06-question.png) | "some will require human review" | the [review] criterion and the question |
| 3:07 | [07](07-state-bar.png) | "where you and the agents read the same page" | `yes`; the bar: 2 Ready, 1 Blocked |
| 3:15 | [08](08-bead-criteria.png) | "People hate them" | the waiting piece's acceptance criteria lit |
| 3:17 | [09](09-bead-depends.png) | "AI doesn't mind at all" | its dependencies lit |
| 3:30 | [10](10-beads-push-in.png) | "the third waits on the first" | the push-in on the bead cards |
| 3:40 | [11](11-trust.png) | "an agent can build, but can't merge" | the Dispatch panel held |
| 4:02 | [12](12-aware-waiting.png) | "or waiting for you" | Waiting on you lit |
| 4:10 | [13](13-ask-answered.png) | "You can answer a single question" | the question answered in its terminal |
| 4:25 | [14](14-verify-evidence.png) | "evidence for every criterion" | the bead's acceptance-criteria evidence lit |
| 4:29 | [15](15-verify-integrity.png) | "it doesn't get to tick its own boxes" | its Verify record (integrity, 5 of 5) |
| 4:33 | [16](16-decide-bill.png) | "what the work cost" | the decision screen, the Bill $1.37 |
| 4:40 | [17](17-decide-reject.png) | "send it back with a reason" | Reject with reason… lit |
| 4:57 | [18](18-loop.png) | "Then use what you built" | the narrowing loop, all five pillars lit |
| 5:08 | [19](19-close.png) | "fast to start" | the close: one Done, one Working, one Blocked |

## Still open

- `docs/demos/explainer/narration/README.md`'s tables still describe draft 1.1 (a note at its top
  says so).
- Each terminal in the eight-session take shows `/rc` (from the person's own Claude Code config).
- The script's section 5 still marks the refused `git push` take as *decision needed*; the film
  holds the Dispatch panel there (the script's fallback).
- The takes keep draft 1.2's names and flags (`sections23` / `--section 2,3`, `sections457` /
  `--section 4,5,7`) though they now film 1.3's sections 3–4 and 5–9.
