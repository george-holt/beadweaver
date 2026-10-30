# bw-syyh: "Sling" is now "Start"

Captured by `npm run demo:pending-sling -- --out docs/demos/bw-syyh` (2026-10-30), against an isolated demo
workspace with the scripted session standing in for claude.

- `screenshots/00-palette-start-commands.png`: the palette filtered on "Beadweaver: Start". It lists Start & Show
  (was Start Session), Start Bead…, Start Epic… and Start Next Eligible Bead. Start Batch is hidden from the
  palette (`when: false`), as Sling Batch was.
- `screenshots/01-ready-before-sling.png`: the Dispatch panel's Now tab. Up next has a Start button per bead and
  Start… opens the slot planner.
- `screenshots/02-pending-slinging-instant.png`: right after clicking #1's Start, its button reads "Starting…"
  (the run logs `Pending button text: Starting…`). The one-time dispatch-policy disclosure is up.
- `screenshots/03-pending-with-phase-text.png`, `04-in-session-after-launch.png`: the launch proceeding and settling.
