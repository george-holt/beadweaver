# bw-fffn: search box in the sidebar

Captured by `npm run demo:sidebar-search` in a downloaded VS Code against a fresh bw-demo. Text is typed into the real box with DevTools key events.

## 1. Pasted id, focus on Search (reached by Tab)

The box holds `demo-shout`; Tab moved focus to the Search button, which shows a focus ring.

![Pasted id, focus on Search (reached by Tab)](screenshots/01-typed-before-search.png)

## 2. Enter on a bead id opens that bead

One match: it opens the way Show Bead… does (Dispatch graph, bead selected).

![Enter on a bead id opens that bead](screenshots/02-one-match-opens.png)

## 3. Several matches: a pick list

The text `add a` is in more than one title, so a pick list asks.

![Several matches: a pick list](screenshots/03-several-matches.png)

## 4. No match

One notification: `No bead matches "zzz-nothing".`

![No match](screenshots/04-no-match.png)
