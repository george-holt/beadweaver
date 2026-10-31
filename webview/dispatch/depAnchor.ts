/** The bead a re-layout holds still (bw-mysd.3): its id and where it sits below the top of the scrolling pane. */
export interface DepAnchor {
  id: string;
  top: number;
}

/**
 * The selected bead if it is drawn, else the topmost bead still visible in the pane. Read before a new layout is
 * drawn and again after, it tells how far the cards moved under the reader; `probeView` reports it the same way.
 */
export function anchorOf(root: Element | null): DepAnchor | null {
  const scroller = root?.closest('.page-scroll');
  if (!root || !scroller) {
    return null;
  }
  const from = scroller.getBoundingClientRect().top;
  const cards = Array.from(root.querySelectorAll<HTMLElement>('.dep-canvas .card[data-id]'));
  const chosen = cards.find((c) => c.classList.contains('selected')) ?? cards.filter((c) => c.getBoundingClientRect().bottom > from).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
  return chosen ? { id: chosen.dataset.id ?? '', top: chosen.getBoundingClientRect().top - from } : null;
}

/** Scroll the pane so `anchor`'s bead is back where it was; a bead the new layout no longer draws leaves the scroll alone. */
export function keepAnchor(root: Element | null, anchor: DepAnchor | null): void {
  const scroller = root?.closest<HTMLElement>('.page-scroll');
  if (!root || !scroller || !anchor) {
    return;
  }
  const card = Array.from(root.querySelectorAll<HTMLElement>('.dep-canvas .card[data-id]')).find((c) => c.dataset.id === anchor.id);
  if (!card) {
    return;
  }
  const now = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  if (now !== anchor.top) {
    scroller.scrollTop += now - anchor.top;
  }
}
