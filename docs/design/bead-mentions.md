# Bead mentions

*(partly built, epic bw-suxd)* A bead id that appears where you are reading -- a terminal, a
dispatched session's output document, the free text of a Beadweaver webview -- becomes something
you can act on: open that bead's verb menu (notably Sling) from where you saw it.

## What is decorated where

| where | how | status |
|---|---|---|
| Command palette, any caller | **Beadweaver: Act on Bead…** (`beadweaver.beadVerbs`): given an id, a bead context or a tree node, it lists the bead's verbs; given nothing, it asks which bead first (Show Bead…'s picker, clipboard entry included) | built (bw-suxd.2) |
| Any terminal | Ctrl+click a bead id to open its verbs | built (bw-suxd.3) |
| A session's output document | a link on each bead id (Ctrl+click), to the same verbs | built (bw-suxd.4) |
| Bead panel, Input needed panel, Ask form | a bordered pill on each bead id; right-click for its verbs | *(not built, bw-suxd.5)* |
| Dispatch page reasons, Peek, epic capstones | the same pills | *(not built, bw-suxd.6)* |
| The Claude Code chat panel | see below | *(spike, bw-suxd.7)* |

Every surface calls one core, `src/views/beadMentions.ts` and `src/views/beadVerbPicker.ts`:

- `findBeadMentions(text, isKnown)` finds the ids: the generic `<prefix>-<body>(.n)*` shape
  (prefix a letter then letters/digits, body lowercase letters/digits), word-bounded on both
  sides so `bw-kdnqx` is never read as `bw-kdnq` and a sentence's closing period is not part of
  the id. Child ids (`bw-kdnq.1`) and grandfathered ids (`bw-7z1`) match.
- `resolveBead(store, id)` says what the cockpit knows of it now: an open work item with its
  dispatch state and the flags its menu reads (session, terminal, manual claim, hold, label
  conflict, merged unverified), an open epic, a closed work item, or unknown.
- `actOnBead` offers the verbs `menuFor` (beadContext.ts) gives for that state -- the same list
  and order as the bead's right-click menu in a webview -- and runs the chosen one. A closed
  bead offers only Peek, Open and Copy bead ID; an epic, the epic verbs (Sling Epic first).

## Terminals

`src/views/terminalBeadLinks.ts` registers a terminal link provider
(`vscode.window.registerTerminalLinkProvider`), so it covers every VS Code terminal, the
dispatcher's visible `/bead` sessions included. For each line the terminal asks about, it finds
the known ids (`findBeadMentions` with `knownIn`) and returns one link per id, whose hover reads
`id - state - title` (the dispatch state for an open item; `epic` or `closed` otherwise).
Ctrl+click runs Act on Bead… with the id, which computes the verbs at that moment.

Why a link and not a pill: an extension cannot style terminal text or add items to the
terminal's context menu, so VS Code's underline-on-hover link plus the verb picker is the most a
terminal allows. A background session has no terminal; its ids are linked in its output
document instead (see "Session output" below).

## Rules every surface keeps

- **Resolve only.** Only an id that resolves in the loaded bead set (`knownIn`) is decorated.
  There is no prefix setting: a configured prefix would still need the known-id check to tell
  `bw-kdnq` from `bw-text`, and the known-id check alone needs no configuration.
- **Verbs at click time.** The verbs are computed from the bead's state when the menu opens, not
  when the id was drawn, and the chosen command runs with `{id, beadState}` -- the state at that
  moment -- so the stale check every verb already makes (`staleReason`, `pick` in
  dispatchCommands.ts) refuses it if the bead moves on while the picker is open.
- **Never colour alone.** A pill carries a border, not only a colour.
- **Never your own id.** A card or panel does not pill the id of the bead it is about.

## Session output: a DocumentLink, not a hover

A session's output is a virtual document (scheme `beadweaver-output`, `sessionOutputView.ts`),
not a webview, so its ids are marked by a `DocumentLinkProvider` registered for that scheme only
(`src/views/sessionOutputLinks.ts`). Each known id becomes a link whose target is
`command:beadweaver.beadVerbs?["<id>"]`; the known set is read each time VS Code asks, so the
links follow the store as the document refreshes.

Why a link and not the hover fallback: VS Code's editor link opener opens a DocumentLink's target
with `allowCommands: true` (checked in the bundled `workbench.desktop.main.js` of VS Code 1.143:
`openerService.open(r,{openToSide:t,fromUserGesture:i,allowContributedOpeners:!0,allowCommands:!0,fromWorkspace:!0})`),
so a `command:` target runs on Ctrl+click. A link is also one gesture where a hover's command
link is two (hover, then click). If a later VS Code stops honouring `command:` DocumentLinks, the
fallback is a `HoverProvider` with a trusted `MarkdownString` command link over the same ranges.

## Why the Claude Code chat panel is out of reach

The Claude Code chat panel is another extension's webview. VS Code gives an extension no way to
read, decorate or add context-menu items to another extension's webview content, so nothing here
can turn an id in that panel into a pill or a link. What remains is text the session itself
writes: a `vscode://` link the chat renders as clickable, routed back to Act on Bead… by a URI
handler. bw-suxd.7 spikes whether that route works and is worth having; its outcome goes here.
