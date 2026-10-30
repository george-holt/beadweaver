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

/** The width of the collapsed rail (bw-tzap.2): one expand button, toolbar style. */
export const EPIC_RAIL_WIDTH = 28;

/** The `.cols` tracks: the epic column, then the splitter, then the centre; a collapsed column is the rail and has no splitter track. */
export function epicColumnTracks(collapsed: boolean, width: number): string {
  return collapsed ? `${EPIC_RAIL_WIDTH}px minmax(0, 1fr)` : `${width}px 1px minmax(0, 1fr)`;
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
