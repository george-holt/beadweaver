/**
 * The explainer film's staging of the Dispatch panel's Dependencies view, shared by its two takes (explainerSections23 for
 * the plan drawn, explainerSections457 for the launch): Dispatch panel expressions, run with inDispatchPanel.
 */

/** The Dependencies view's drawn bead cards (each a button with its bead id). */
export const DRAWN_BEADS = `document.querySelectorAll('.dep-canvas button[data-id]').length`;
/** The Dependencies view's drawn edge paths. */
export const DRAWN_EDGES = `document.querySelectorAll('.dep-edges path.dep-edge').length`;

/**
 * Stages the whole epic for the film: the drawn graph scaled to fit the panel, scrolled to its start, and every dependency
 * line lit as a selection lights it (at rest a line is 1.25px, which a 4K take shown at 1080p loses). Returns the scale.
 */
export const FIT_GRAPH = `(() => {
  const c = document.querySelector('.dep-canvas');
  const host = c.closest('.page-scroll') || c.parentElement;
  const s = Math.min(1, (host.clientWidth - 32) / c.scrollWidth, (host.clientHeight - 32) / c.scrollHeight);
  c.style.transformOrigin = '0 0';
  c.style.transform = 'scale(' + s + ')';
  for (const e of document.querySelectorAll('.dep-edges .dep-edge, .dep-edges .dep-arrow')) e.classList.add('lit');
  host.scrollTo(0, 0);
  return s;
})()`;

/** The card text of bead `id` in the Dependencies view, or null when it is not drawn. */
export const cardText = (id: string): string =>
  `(() => { const b = document.querySelector('.dep-canvas button[data-id=' + ${JSON.stringify(JSON.stringify(id))} + ']'); return b ? b.innerText : null; })()`;
