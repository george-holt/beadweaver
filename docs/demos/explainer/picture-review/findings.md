# Explainer film picture review: take-1 `Explainer v2.mp4` (bw-gczn)

The film is 6:29, 1920x1080, 60 fps. It was reviewed on 2026-12-12 as a still every 3 seconds (130 stills, tiled into
[contact-sheet-1.jpg](contact-sheet-1.jpg) to [contact-sheet-7.jpg](contact-sheet-7.jpg), each tile stamped with its
time), plus full-size stills at 0:09, 1:27, 2:39, 4:21, 4:22, 5:09 and 5:42 and ffmpeg `freezedetect` for static spans.
It was **not watched in motion**, so a shot that is only dark or empty for under 3 seconds can be missed here. The 4:22
still cited in the bead matches: a dark graph with its lower half empty and one pointer.

## Marked shots

`fix-B` is tighter framing, `fix-slide` is a re-laid-out text slide, `cut` removes the span, `keep` leaves it.
Treatments are named as in [Treatments](#treatments-mocked-on-four-shots).

| # | Span | What is on screen | Why it is marked | Decision |
|---|------|-------------------|------------------|----------|
| 1 | 0:00-0:06 | Spec preview and terminal, clipped at the top and right | text cut at the edges, dark | fix-B |
| 2 | 0:06-0:12 | Dependencies graph | lower third empty, text small (still 0:09) | fix-B |
| 3 | 0:12-0:24 | Decision page | small text at the left, right two thirds empty | fix-B |
| 4 | 0:24-0:27 | fade to near-black | a transition, short | keep |
| 5 | 0:27-0:48 | "Beadweaver" title card | static for 22 s (freeze 0:26-0:48), two lines, lower half empty | fix-slide, and cut the hold |
| 6 | 0:48-0:51 | terminal with one `>` | near-black, nothing to read | cut |
| 7 | 0:51-1:12 | terminal text | top-left only, lower half empty | fix-B |
| 8 | 1:12-1:17 | "19% slower" slide | text on one side, rest empty | fix-slide |
| 9 | 1:18-1:23 | terminal, prompt box | most of the frame empty | fix-B |
| 10 | 1:24-1:32 | six terminal panes | text unreadably small in a boxed picture | fix-B (one pane at a time) |
| 11 | 1:33-1:41 | nothing | blank dark frame, 7 s static (freeze 1:34-1:41) | cut |
| 12 | 1:42-1:50 | two quotes | three small lines on a dark field | fix-slide |
| 13 | 1:51-2:15 | upside-down Mona Lisa, "66%" | the picture fills the frame | keep |
| 14 | 2:15-2:23 | three-line summary slide | lower half empty | fix-slide |
| 15 | 2:24-2:35 | fade, then blank | blank dark frame for about 9 s | cut |
| 16 | 2:36-2:44 | row of five words | lower two thirds empty (still 2:39, cited in the bead) | fix-slide |
| 17 | 2:45-3:00 | terminal under the word strip | text tiny, lower half empty | fix-B |
| 18 | 3:00-3:33 | spec editor and terminal | tiny text on dark | fix-B |
| 19 | 3:36-3:57 | graph and detail editors | dark, tiny | fix-B |
| 20 | 4:00-4:08 | Dependencies graph | small, lower half empty | fix-B |
| 21 | 4:09-4:20 | Start preview | text only at the left, right half empty | fix-B |
| 22 | 4:21-4:28 | Dependencies graph | lower half empty, one pointer (still 4:22) | fix-B |
| 23 | 4:30-4:50 | Boundaries diagram | diagram small, lower third empty, 20 s | fix-B |
| 24 | 4:51-4:56 | Gates page | small text on dark | fix-B |
| 25 | 5:00-5:14 | Now board | dark, text small (still 5:09) | fix-B |
| 26 | 5:15-5:22 | board above a terminal | terminal text tiny | fix-B |
| 27 | 5:24-5:38 | Steering, board and diagram | small, dark | fix-B |
| 28 | 5:39-5:50 | decision page | dark, tiny (still 5:42) | fix-B |
| 29 | 5:51-5:53 | Merge button zoomed | already tight | keep |
| 30 | 5:54-5:59 | nothing | blank near-black, 4 s static | cut |
| 31 | 6:00-6:17 | closing summary slide | three lines then a word list, sparse | fix-slide |
| 32 | 6:18-6:29 | end card | the same title card, short | keep |

Every marked shot has a decision. Counts: fix-B 18, fix-slide 6 (rows 5, 8, 12, 14, 16, 31), cut 4 (rows 6, 11, 15, 30,
about 27 s together), keep 4 (rows 4, 13, 29, 32): 32 rows. Row 5 also has its 21 s hold shortened.

## Treatments mocked on four shots

Mocks are ffmpeg filters on take-1's own stills; no take or assembly code was changed.
Shots: 0:09, 2:39, 4:21 and 5:09 (one frame of each marked group).

- **A: framed window on a lighter, coloured canvas** (rounded corners, shadow; this is bw-vabd). The window is scaled to
  87%, so text gets smaller and the window itself is still dark.
- **B: tighter framing.** Crop to the subject and scale back to 1920x1080. Text is about 1.2 to 1.5 times larger and the
  empty lower third is gone.
- **C: contrast lift and emphasis.** Brighter, with the discussed element ringed and the rest dimmed. The dimming made
  the frame darker, the opposite of what the bead wants. A ring alone is worth keeping.

| Shot | Mocks |
|------|-------|
| 0:09 graph | [mock-compare-9s.jpg](mock-compare-9s.jpg) |
| 2:39 five words | [mock-compare-159s.jpg](mock-compare-159s.jpg), no B: nothing to crop on a slide |
| 4:21 graph | [mock-compare-261s.jpg](mock-compare-261s.jpg) |
| 5:09 board | [mock-compare-309s.jpg](mock-compare-309s.jpg) |

## Decision (the user, 2026-12-12)

- **Build B**: bw-myte (crop each screen shot).
- **Build the cuts**: bw-znuy (blank and empty shots, the title-card hold).
- **Build the slide re-layout**: bw-krqn (not mocked beyond A and C, which did not help; the bead mocks it first).
- **Drop A** (the framed window): bw-vabd's question is answered no; it needs closing by the user.
- **C**: not built as mocked. Ring-only emphasis was offered as a bead and the user did not pick it.
