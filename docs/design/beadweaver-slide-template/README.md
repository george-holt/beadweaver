# Beadweaver slide template ("Cobalt Paper")

Visual template for the slides in the Beadweaver YouTube video. The slides are short beats between product demos: they punctuate the narration, so they carry very little text and must read instantly on a phone.

**For Claude Code:** apply this template to the existing slides in the project. Port the layouts into whatever the project renders slides with (HTML, React/Remotion, etc.). The reference HTML files are the source of truth for positions, sizes, colors and motion. Keep the project's existing slide names, timings and wording unless this README says otherwise. See "Applying it to the existing slides" below.

## What's in the folder

| Path | What it is |
|---|---|
| `tokens.css` / `tokens.json` | Colors, fonts, type sizes, layout constants. `tokens.css` also declares the bundled fonts with `@font-face`. |
| `template.css` | All slide layouts. Every slide is a fixed 1920×1080 `.bw-slide`. Add `bw-animate` on an ancestor to turn on arrival motion. |
| `reference/*.html` | One reference file per slide type (open in a browser). `reference/index.html` shows all of them. |
| `fonts/` | IBM Plex Sans (400/500/600/700, italic 400/500) and IBM Plex Mono (400/500/600), latin subset, woff2. SIL Open Font License; see `OFL-IBM-Plex.txt`. |
| `assets/beads-art.jpg` | Key art: blue glass beads woven on black cord, colored pencil on cream. Used as the band on title, chapter and closing slides. |
| `assets/beadweaver-lockup-horizontal-light.svg` | Logo lockup, corrected to "Beadweaver" (lowercase w). Use this file whenever the name appears as a brand; never retype the wordmark. |

## Design rules

**Look.** Warm cream paper, warm near-black ink, one blue (the logo's). Light everywhere; the only dark element is the terminal, which stands in for screen-recording footage.

**Colors** (`--bw-*` in `tokens.css`):
- Backgrounds: `paper #F3EBDD` (default), `paper-alt #ECE2D0` (quote and figure slides, for rhythm).
- Text: `ink #1D1A15` (headlines), `ink-soft #3A352C` (taglines, secondary quotes), `muted #5E574B` (sources), `blue-text #1F5BA8` (mono labels).
- Accent: `blue #2971C6`, from the logo. Use it for the rule under the art band, highlight dots, key numbers and the quote mark. Only at 44px or larger when it's text (contrast 4.15:1 on paper).
- De-emphasis: `dim #8C8476` (inactive list items, 64px+ only), `rule-dim #C9BFAE` (inactive dot outline).

**Type.** IBM Plex, matching the logo (its lettering is IBM Plex Sans SemiBold).
- Headlines and list items: Plex Sans 600, slightly tight tracking (−1 to −4px depending on size).
- Taglines and secondary quotes: Plex Sans 400 (italic for secondary quotes).
- Labels ("Failure 2 of 3"), sources and terminal text: Plex Mono.
- Scale: 240 (figure) · 128 (stat) · 88 (quote, chapter failures) · 64 (lists, sub-stat) · 48/44 (lead, tagline) · 36 (labels) · 32 (sources). **Nothing that must be read is under 32px**; the video is often watched on phones.
- Never set the word "Beadweaver" as a headline next to the logo; use the lockup.

**Layout.**
- Stage 1920×1080, 128px side margins. All text sits **above y = 930**: the bottom ~150px is covered by YouTube's controls and captions.
- Elements are absolutely positioned at fixed coordinates so repeated slide types line up exactly from one cut to the next. Don't vertically center content per slide.
- Art band: 620px tall on the title, 300px on chapter and closing slides, always with an 8px blue rule beneath it. The band appears only on structural moments (title, chapter cards, closing), not on stat or quote slides.
- No numbering of list items and no decorative bead dots beyond the list markers.

**Motion** (one-shot on arrival; the plain CSS rule is the finished frame):
- Title: band fades in, lockup rises at 300ms, tagline at 550ms.
- Chapter cards: the list is static; only the highlight animates (text dim→ink, dot fills blue, 250ms delay). Cutting between consecutive chapter cards should look like the highlight moving.
- Stat zoom: the terminal goes from the full-frame position (`04`) to the left column (`05`); the stat lines rise in at 500/900/1100ms. Do the zoom as a camera move in the edit if the renderer can't interpolate.
- Quote and figure stat: lines rise in with 300ms staggers.
- No loops, nothing flashing, everything settled within ~1.7s.

## The slide types

| # | Reference | Use for |
|---|---|---|
| 1 | `01-title.html` | Opening title and end card. Art band (crop centered on the wave), blue rule, lockup at left, tagline at right. |
| 2 | `02-chapter-failure.html` | Chapter card before each failure segment. All three failures listed; `.on` on the current row. Label "Failure N of 3". |
| 3 | `03-chapter-answer.html` | Chapter card before each answer segment. All five answers; `.on` on the current one. Label "Answer N of 5". `.on` can also be applied cumulatively (see mapping). |
| 4 | `04-stat-zoom-start.html` | Terminal alone, full frame: the start of the zoom-out. |
| 5 | `05-stat-zoom-end.html` | Terminal in the left column, stat on the right: big number (ink), contrast line (blue), source (mono). |
| 6 | `06-figure-stat.html` | Image on the left, huge blue figure plus one line on the right. The image frame is a placeholder for the project's own image. |
| 7 | `07-quote.html` | Big blue quote mark, main quote at 88px, optional secondary quote (italic), source. |
| 8 | `08-closing.html` | Failures (faded, outline dots) → arrow → answers (ink, filled dots). Answers can build in one at a time. |

## Applying it to the existing slides

Mapping from the current video's slides (names from the existing contact sheet) to template types:

| Current slide(s) | Template | Notes |
|---|---|---|
| `01 opening-title` | 1 Title | Replace the dark title with the art band + lockup. |
| `02 figure-slower`, `03 figure-faster` | 5 Stat zoom end | Keep the two beats: `02` shows only "19% slower" (+ source); `03` adds "believed 20% faster". |
| `04 terminals-zoom` | footage / 4 | This is screen footage; if a framed terminal card is needed, use type 4. |
| `05`–`06 failure-many-windows-1/2` | 7 Quote | `05` shows the main quote only; `06` adds the secondary quote. Optional: a type 2 card ("Failure 2 of 3") before it. |
| `07 failure-dice-roll` | 6 Figure stat | Put the project's existing portrait image in the frame. |
| `08 failure-dice-roll-reroll` | full-bleed image | Keep as an image beat; no template text needed. |
| `09 failures-together` | 2 Chapter (failures) | All three rows `.on` (or the left column of type 8 on its own). |
| `10 five-0` … `15 five-things` | 3 Chapter (answers) | `five-0`: no rows `.on`. `five-1`…`five-4`: rows `.on` cumulatively (Intent; Intent+State; …). `five-things`: all five `.on`. Drop the eyebrow if it reads as noise here. |
| `16`–`18 gates-flow*` | not mocked | Diagram: apply tokens. Paper background, ink lines, `blue` for the active path/node, Plex Mono labels at 32px minimum (the current labels are far too small for video), stage labels in `muted`. Keep it above y = 930. |
| `19`–`21 close-failure-1..3` | 8 Closing | Build the failures column one row per slide; answers column empty. |
| `22 close-answers-focused`, `23 close-answers-control` | 8 Closing | `22`: Intent–Awareness shown; `23`: adds Steering. |
| `24 title-card`, `25 title-card-end` | 1 Title | Same layout as the opening. |
| New (optional) | 2 / 3 Chapter cards | Insert briefly between demo segments so viewers always know where they are in the argument. |

Wording is unchanged from the current slides, except that the eyebrow labels are new ("Failure N of 3", "Answer N of 5", "Three failures", "Five answers").

## Checklist after applying

- Render a frame of every slide and compare with a render of the matching `reference/*.html` (the designer's preview PNGs are not checked in; they were renders of those pages at 1280×720).
- No text below y = 930; nothing under 32px except decorative marks.
- Fonts load from `fonts/` (no fallback to Arial/Courier in renders).
- The logo is the SVG lockup with lowercase w, never retyped text.
- The art band uses `assets/beads-art.jpg` with `object-fit: cover`.
