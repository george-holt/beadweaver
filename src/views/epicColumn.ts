/**
 * Pure sizing rules for the Dispatch page's epic-column splitter (bw-reme.2): the default width
 * and the clamp that keeps the epic rows usable and leaves the centre column room. Kept free of
 * the DOM so it is unit-testable; the webview (webview/dispatch/index.tsx) owns the drag and the
 * persisted state.
 */

export const EPIC_COLUMN_DEFAULT = 400;
export const EPIC_COLUMN_MIN = 240;
export const CENTRE_MIN = 480;
export const EPIC_COLUMN_STEP = 16;

/** How far past the minimum width a drag must go to snap the column closed (bw-peny); also how far from collapsed it must go to reopen. */
export const EPIC_COLLAPSE_SNAP = 80;

/** The `.cols` tracks: the epic column, the splitter, the centre; collapsed, the splitter alone stays at the left edge (bw-peny). */
export function epicColumnTracks(collapsed: boolean, width: number): string {
  return collapsed ? `1px minmax(0, 1fr)` : `${width}px 1px minmax(0, 1fr)`;
}

export interface EpicColumnState {
  collapsed: boolean;
  /** The open width; kept while collapsed, so reopening gives back the width the column had. */
  width: number;
}

/**
 * The state a splitter drag ends in (bw-peny), VS Code's sash rule: the requested width is the start width (zero when
 * collapsed) plus the pointer's travel; below the minimum by at least `EPIC_COLLAPSE_SNAP` the column is closed, else
 * it is open, clamped. A drag that stays collapsed, or collapses, leaves `width` as it was.
 */
export function dragEpicColumn(start: EpicColumnState, dx: number, paneWidth: number): EpicColumnState {
  const requested = (start.collapsed ? 0 : start.width) + dx;
  if (requested < EPIC_COLUMN_MIN - EPIC_COLLAPSE_SNAP) {
    return { collapsed: true, width: start.width };
  }
  return { collapsed: false, width: clampEpicColumnWidth(requested, paneWidth) };
}

/**
 * The state a key on the splitter produces, or undefined if the key is not one it handles: Left narrows by a step and,
 * at the minimum, collapses; Right widens by a step, and from collapsed expands to the width it had.
 */
export function keyEpicColumn(key: string, state: EpicColumnState, paneWidth: number): EpicColumnState | undefined {
  if (key === 'ArrowLeft') {
    if (state.collapsed) {
      return state;
    }
    return state.width <= EPIC_COLUMN_MIN ? { collapsed: true, width: state.width } : { collapsed: false, width: clampEpicColumnWidth(state.width - EPIC_COLUMN_STEP, paneWidth) };
  }
  if (key === 'ArrowRight') {
    return state.collapsed ? { collapsed: false, width: clampEpicColumnWidth(state.width, paneWidth) } : { collapsed: false, width: clampEpicColumnWidth(state.width + EPIC_COLUMN_STEP, paneWidth) };
  }
  return undefined;
}

/** The saved collapsed flag: only a real `true` counts, so a missing or corrupt value opens the column. */
export function restoreEpicCollapsed(saved: unknown): boolean {
  return saved === true;
}

/** Clamp a requested epic-column width so it stays usable and leaves the centre at least `CENTRE_MIN`. */
export function clampEpicColumnWidth(width: number, paneWidth: number): number {
  const max = Math.max(EPIC_COLUMN_MIN, paneWidth - CENTRE_MIN);
  return Math.min(max, Math.max(EPIC_COLUMN_MIN, width));
}

/** The width to render with: a saved finite positive number, clamped to the pane; otherwise the default, clamped. */
export function restoreEpicColumnWidth(saved: unknown, paneWidth: number): number {
  const width = typeof saved === 'number' && Number.isFinite(saved) && saved > 0 ? saved : EPIC_COLUMN_DEFAULT;
  return clampEpicColumnWidth(width, paneWidth);
}
