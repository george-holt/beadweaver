/**
 * Pure rules for the Dispatch page's centre toggle (bw-uczr.3): the five views it now lists, which
 * saved choice to restore, and when a plain Enter opens the shared selection in Focus. Kept free of
 * the DOM so it is unit-tested; the webview (webview/dispatch/index.tsx) owns the click handlers and
 * the persisted state.
 */

export type Centre = 'graph' | 'dependencies' | 'focus' | 'matrix' | 'list';

/** In toggle order (Graph, Dependencies, Focus, Matrix, Beads); `list` is the internal name for Beads, unchanged since bw-reme.2. */
export const CENTRE_VIEWS: ReadonlyArray<{ id: Centre; label: string }> = [
  { id: 'graph', label: 'Graph' },
  { id: 'dependencies', label: 'Dependencies' },
  { id: 'focus', label: 'Focus' },
  { id: 'matrix', label: 'Matrix' },
  { id: 'list', label: 'Beads' },
];

const CENTRE_IDS: ReadonlySet<string> = new Set(CENTRE_VIEWS.map((v) => v.id));

/** The centre to render with: a saved, still-valid choice; otherwise Graph (an unknown or missing value falls back to it). */
export function restoreCentre(saved: unknown): Centre {
  return typeof saved === 'string' && CENTRE_IDS.has(saved) ? (saved as Centre) : 'graph';
}

/** The centre an epic opened from the sidebar epic map lands in (bw-uczr.16): Dependencies stays put, where the epic's group is sought; every other view goes to Graph. */
export function centreForOpenedEpic(current: Centre): Centre {
  return current === 'dependencies' ? 'dependencies' : 'graph';
}

/**
 * Whether a plain Enter (no modifiers, not already handled by the focused control) should open the shared
 * selection in Focus: there is a selection, the page is not already on Focus, and focus is not on an element
 * that gives Enter its own meaning (an input, a button or a link, or a graph card -- its own Enter already
 * opens the bead, rev-4 §3).
 */
export function opensFocusOnEnter(
  e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
  active: { tagName: string; isContentEditable: boolean; closesCard: boolean } | null,
  hasSelection: boolean,
  centre: Centre,
): boolean {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || !hasSelection || centre === 'focus') {
    return false;
  }
  if (active === null) {
    return true;
  }
  return !active.isContentEditable && !active.closesCard && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(active.tagName);
}
