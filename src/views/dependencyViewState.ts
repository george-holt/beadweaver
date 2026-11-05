/**
 * The Dependencies view's zoom/selection state (bw-uczr.5, reduced to the beads level by bw-zcgp), as a pure
 * reducer: no DOM, no `vscode`. `depGraph.tsx` is the only caller, via `useReducer`; keeping the transition logic
 * here (not inline in the component) is what makes "Ctrl+wheel only scales" and "a saved epics state restores to
 * beads" testable without rendering anything. There is one level, the beads level; the epics overview it once
 * switched to was replaced by collapsible epics (bw-tujc).
 */

export interface DepViewState {
  /** The Ctrl+wheel zoom accumulator, clamped to [ZOOM_MIN, ZOOM_MAX]. It never switches anything. */
  scale: number;
  /** The epic whose group was last opened from the epic column; purely a header label, the view always draws every group. */
  focusedGroup?: string;
  /** The bead last selected. */
  selected?: string;
  /** A pending "scroll this group into view" request (bw-uczr.16): `n` rises with every open, so opening the
   * group already focused still seeks again. The view scrolls once its beads layout exists, then notes `n`
   * as handled itself; the reducer never clears it. */
  seek?: { group: string; n: number };
}

export const INITIAL_DEP_VIEW_STATE: DepViewState = { scale: 1 };

/**
 * A previously saved state, back into a valid one. Saved states from before the epics level was removed carry
 * `level: 'epics'` (and its 'beads' twin): the field is dropped, so they restore to the beads level, the only one.
 */
export function restoreDepViewState(saved: unknown): DepViewState {
  if (typeof saved !== 'object' || saved === null) {
    return INITIAL_DEP_VIEW_STATE;
  }
  const s = saved as Record<string, unknown>;
  return {
    scale: typeof s.scale === 'number' && Number.isFinite(s.scale) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s.scale)) : 1,
    focusedGroup: typeof s.focusedGroup === 'string' ? s.focusedGroup : undefined,
    selected: typeof s.selected === 'string' ? s.selected : undefined,
  };
}

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 2.4;
/** Matches the all-epics graph's own Ctrl+wheel feel (`graph.tsx`'s `ZOOM_STEP`). */
export const ZOOM_STEP = 0.0015;

export type DepViewAction =
  | { type: 'wheel'; deltaY: number }
  | { type: 'openGroup'; groupId: string }
  | { type: 'select'; id: string };

/** `deltaY < 0` is a zoom-in tick (wheel up with Ctrl held), matching `graph.tsx`'s own convention. */
function zoomedScale(scale: number, deltaY: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale * (1 - deltaY * ZOOM_STEP)));
}

/** Breathing room kept above and left of a group when it is scrolled to. */
export const SEEK_MARGIN = 16;

/**
 * Where to scroll the beads level so `box` sits at the top-left of the viewport (bw-uczr.16). `canvasAt` is the
 * canvas's own offset inside the scroll container's content (the header above it); the result is clamped to
 * the scrollable range, since a group near the far edge cannot reach the corner.
 */
export function seekTarget(
  box: { x: number; y: number },
  canvasAt: { x: number; y: number },
  content: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));
  return {
    left: clamp(canvasAt.x + box.x - SEEK_MARGIN, content.width - viewport.width),
    top: clamp(canvasAt.y + box.y - SEEK_MARGIN, content.height - viewport.height),
  };
}

export function depViewReducer(state: DepViewState, action: DepViewAction): DepViewState {
  switch (action.type) {
    case 'wheel':
      return { ...state, scale: zoomedScale(state.scale, action.deltaY) };
    case 'openGroup':
      return { ...state, focusedGroup: action.groupId, seek: { group: action.groupId, n: (state.seek?.n ?? 0) + 1 } };
    case 'select':
      return { ...state, selected: state.selected === action.id ? undefined : action.id };
    default:
      return state;
  }
}
