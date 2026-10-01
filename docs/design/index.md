# Beadweaver design spec

What Beadweaver is and how it is meant to work, as a set of linked pages —
one topic per page — rather than one large document. Why each choice was made
lives in the [decisions log](../decisions.md); this spec states *what*, and
links to the *why*.

**Status: pre-implementation.** No extension code exists yet. Everything in
these pages is intended design, not a description of working software — per
[verification.md §1](../verification.md#what-the-claim-is-about-is-a-second-axis),
a page here proves what the design intends, never what the system does. When
a page's content is built, note the code that implements it.

## Pages

| page | covers |
|---|---|
| [product.md](product.md) | audience, the four jobs, MVP scope, non-goals |
| [architecture.md](architecture.md) | the backend/provider interface, the `bd` adapter, how views get data |
| [mvp.md](mvp.md) | the first release's features, mapped to beads |

## How to maintain this spec

- **One topic per page.** When a page grows past a few screens or mixes two
  topics, split it and add the new page to the table above.
- **Link, don't repeat.** A fact lives on exactly one page; others link to it.
  Rationale lives in `docs/decisions/`, not here.
- **Change the spec in the same bead as the code.** A bead that changes
  behaviour updates the page that describes it, so the spec and the code
  don't drift.
- **Mark the unbuilt.** Anything described but not implemented is labelled
  *(not built)* so nobody reads intent as status.
