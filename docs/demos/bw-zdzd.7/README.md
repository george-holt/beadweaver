# Explainer film, assembled (bw-zdzd.7)

`npm run demo:explainer -- --record` records the three screen takes into a new
`docs/demos/explainer/take-<n>/` (`terminals/`, `sections23/`, `sections457/`) and assembles
`take-<n>/film.mp4` from them, the slides, the scripted long-conversation film, the narrator's
clips, captions and the cursor (`scripts/demo/explainer/assemble.js`). `--assemble <take-dir>`
rebuilds the film from a recorded take; no arguments is a dry run of the plan.

**The film:** `docs/demos/explainer/take-2/film.mp4`, 1920x1080, **6:46** (405.7s), recorded
2026-10-28 from George's script draft 1.2 (19 beats, about 6:03 of narration). It is gitignored
like every take, so it is on the capture machine only; rebuild it with the command above. The
stills below are taken from it. `take-1/` is the earlier 9:07 cut of draft 1.1.

**The cold open (George, 2026-10-28):** the title card under the introduction ("You were told that
AI would do work for you…").

**The many windows, shown (George, 2026-10-28):** right after the second failure's quotes, the
terminals zoom out: one, four on "Four", eight on "Eight" ("…since you went to get coffee.
Yesterday."), moved here from the cold open. It is filmed, not generated: eight real Claude Code
sessions on Haiku, each on its own prompt, in a clone of bw-demo (`C:\greet-studio`, deleted
after) in one VS Code window's 3x3 grid, every other window minimized for the take
(`scripts/demo/explainer/terminals.js`, `npm run demo:explainer -- --section 0`). Seven accept
edits; one is told to ask which language to add next and is left unanswered. The zoom is framed
from the grid cells the take logged and starts where most sessions are working (`assemble.js`
`zoomViews`, `zoomStart`, `zoomChain`).

**The long conversation (George, 2026-10-28):** section 1's first failure holds the study's slide
("Worked 19% slower…") for 12.6s while its figures are read, then cuts on "You'll recognise how" to
the scripted long chat (`docs/demos/explainer/footage/long-conversation.mp4`, 23.2s, from `scripts/demo/make-tests-pass/run.js`),
played whole with its own sound at a quarter volume (half was still too loud). The beat runs about
11s past the narration so the recording plays out (`assemble.js`: a slide `until` a phrase, a take
played `whole` with a `volume`).

**The dice roll (George, 2026-10-28):** the 66% figure beside his not-quite Mona Lisa (her face
upside down, `footage/not-quite-mona-lisa.png`); a second after "roll again and hope", the reroll,
her face sideways (`footage/not-quite-mona-lisa-sideways.png`), for three seconds without narration
(`slides.js`: a slide variant; `assemble.js`: `afterClip`, `seconds`).

**Cut to the narration:** both takes are filmed to the narration rather than to the script's
windows. Each beat is held for its clip plus a 0.8s tail, less the two-second recall card that
opens each fix (`assemble.js` `footageHolds`). So every beat's footage ends with its narration.
The exception is the ask, whose real wait for the session ran about 6s past its clip.

**Captions** are burned into the picture only: film.mp4 has one video and one audio stream, no
subtitle track, and no `.srt` beside it. Every slide keeps its content above y=840, where the
captions sit (`slides.js` `CAPTION_TOP`, checked against `assemble.js` `captionTop()`).

**George's calls on draft 1.2 (2026-10-28):** the refused `git push` shot is dropped (the Dispatch
panel after the merge carries that beat), the `[review]`-criterion slide is dropped, and the loop's
real instance is this film's own bead: its two planned criteria, then the two George's review of
the first cut added (burned-in captions only; no slide text where the captions go), typed into
the bead panel and saved, then the film epic's bar. bw-zdzd.6's timing report, first named for
that shot, was planned from the start.

| Time | Still | What it shows |
|---|---|---|
| 0:10 | [00](00-opening-title.png) | Section 0: the title card under the introduction |
| 0:27 | [01](01-failure-long-conversation.png) | Section 1: the study's slide, while it is read |
| 0:36 | [02](02-long-conversation-early.png) | the scripted long chat from "You'll recognise how" |
| 0:51 | [03](03-long-conversation-late.png) | the recording playing out after the narration |
| 1:04 | [04](04-failure-many-windows.png) | the two quotes |
| 1:19 | [05](05-zoom-one.png) | "One terminal. Adorable." |
| 1:21 | [06](06-zoom-four.png) | "Four: now you're a professional." |
| 1:26 | [07](07-zoom-eight.png) | "Eight." |
| 1:37 | [08](08-failure-dice-roll-mona-lisa.png) | the third failure beside the not-quite Mona Lisa |
| 1:55 | [09](09-failure-dice-roll-reroll.png) | the reroll, after "roll again and hope" |
| 2:01 | [10](10-failures-together.png) | the three together |
| 2:27 | [11](11-section2-dispatch.png) | Section 2: an empty Dispatch panel |
| 2:49 | [12](12-recall-failure-long-conversation.png) | Section 3 opens on the first failure, two seconds |
| 3:12 | [13](13-section3-read.png) | the plan with its criteria |
| 3:21 | [14](14-section3-bar.png) | `yes`: two Ready, one Blocked |
| 3:25 | [15](15-recall-failure-many-windows.png) | Section 4 opens on the second failure |
| 3:50 | [16](16-section4-pilot-over-panel.png) | PILOT over the Dispatch panel |
| 4:05 | [17](17-section4-ask.png) | the question, answered in its terminal |
| 4:15 | [18](18-recall-failure-dice-roll.png) | Section 5 opens on the third failure |
| 4:47 | [19](19-section5-decision.png) | the decision screen: Bill, [review] criterion |
| 5:16 | [20](20-section5-guardrail-panel.png) | the guardrail paragraph over the panel |
| 5:38 | [21](21-section6-loop.png) | Section 6: the loop |
| 5:54 | [22](22-section6-film-bead.png) | the film's bead with its four criteria |
| 6:21 | [23](23-section7-close.png) | Section 7: the close |
| 6:42 | [24](24-title-card.png) | the title card |

**Recording note:** close every other `[Extension Development Host]` window before `--record`.
The recorder captures a screen region, so any window that comes to the front gets filmed
(take-1's first takes were spoiled this way).
