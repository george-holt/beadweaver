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
| Bead panel (handoff text), Input needed / Send back panel, Ask form | a bordered pill on each bead id; right-click for its verbs | built (bw-suxd.5) |
| Dispatch page reasons, Peek, epic capstones | the same pills | built (bw-suxd.6) |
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

## Webview pills (HTML panels)

`linkifyBeadIds(text, resolve, selfId)` (beadMentions.ts) is the one renderer: it escapes the
text and wraps each id `resolve` knows in a focusable `span.bead-pill` whose
`data-vscode-context` is the bead's full `beadContext` -- state, and every flag (session,
terminal, manual, epic, hold) written explicitly, `false` included, so a pill inside another
bead's element inherits none of that bead's flags (bw-suxd.1). The existing `webview/context`
menu (`webviewId =~ /^beadweaver./`) then gives the bead's verbs; nothing new is registered.
The pill style (`BEAD_PILL_STYLE`, html.ts, part of `PANEL_STYLE`) is a border and a rounded
shape, plus a focus ring.

Where it is applied, and whose id stays plain:

- **Bead panel**: the handoff's summary, question and handoff text; the panel's own bead stays plain.
- **Input needed / Send back**: the request body; the asking bead stays plain.
- **Ask form**: each question and each option's label, description and preview; `ask.beadId`
  stays plain. The option's submitted `value` is the plain label.

Each renderer takes the resolver as an optional last argument (`RESOLVE_NONE` by default:
nothing pilled); the extension passes `resolveBead` over the dispatch store.

**Why not the description, acceptance criteria and notes.** Since bw-yzwf.11 those fields are
the bead panel's editable form, i.e. `<textarea>`s, whose content is plain text and cannot hold
a pill. Editable text was taken out of bw-suxd.5's scope by the human (2026-10-21) rather than
adding a separate read-only rendering of it.

## The Dispatch page

The Preact Dispatch page shows bead free text in three places: the selected bead's reason (`reasonOf`,
dispatchPanelModel.ts -- for needs-input and failed it is the bead's `why`, the session's question or the verify
failure) in BeadWhy and in Peek, and each epic card's capstone (the first line of the epic's description) on the epic
map. The host splits each into segments, `mentionSegments(text, model, selfId)` in dispatchPanelModel.ts
(`BeadColumn.reasonText`, `EpicCard.capstoneText`; the plain `reason` and `capstone` strings stay), using
`findBeadMentions` and `resolveBead` over the same model the view is built from. A mention segment carries the
bead's title, state and flags (session, terminal, manual, epic, held), each written explicitly. The page's
`Mentions` component (components.tsx) renders a mention as a focusable `span.bead-pill` whose `data-vscode-context`
is `contextProps` of those flags, and the rest as text. The selected bead's own id in its reason, and an epic's own
id in its capstone, stay plain. The pill rule in dispatch.css matches `BEAD_PILL_STYLE`.

Why the host splits and the page does not: the page stays dumb (it derives nothing, dispatchPanelModel.ts's header).
Splitting on the page would mean posting it the whole known-id set and resolving there.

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
