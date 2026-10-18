/**
 * The Dependencies view's level/zoom/selection state (bw-uczr.5), as a pure reducer: no DOM, no `vscode`.
 * `depGraph.tsx` is the only caller, via `useReducer`; keeping the transition logic here (not inline in the
 * component) is what makes "the button and the zoom threshold both switch levels, and the selection
 * survives" (the bead's own acceptance criterion) testable without rendering anything.
 */

export type DepLevel = 'epics' | 'beads';

export interface DepViewState {
  level: DepLevel;
  /** A semantic-zoom accumulator, not a visual scale: reset to 1 on every level change (button or threshold),
   * so one Ctrl+wheel gesture crossing a threshold cannot also cross the other one on its way past. */
  scale: number;
  /** The epic box last clicked into, at the beads level; unset when the level was reached by zooming or the
   * button instead. Purely a header label -- the beads level itself always draws every group. */
  focusedGroup?: string;
  /** The bead last selected, at either level. Untouched by every transition below, which is the whole point:
   * switching levels must not lose it. */
  selected?: string;
}

export const INITIAL_DEP_VIEW_STATE: DepViewState = { level: 'epics', scale: 1 };

/** Below this, a beads-level Ctrl+wheel zoom-out drops back to epics. Above it, an epics-level zoom-in opens
 * beads. The gap between the two (rather than one shared value) keeps a gesture that stops right at the
 * boundary from flipping straight back on its next tick. */
export const ZOOM_OUT_THRESHOLD = 0.7;
export const ZOOM_IN_THRESHOLD = 1.6;
export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 2.4;
/** Matches the all-epics graph's own Ctrl+wheel feel (`graph.tsx`'s `ZOOM_STEP`). */
export const ZOOM_STEP = 0.0015;

export type DepViewAction =
  | { type: 'wheel'; deltaY: number }
  | { type: 'switchLevel'; level: DepLevel }
  | { type: 'openGroup'; groupId: string }
  | { type: 'select'; id: string };

/** `deltaY < 0` is a zoom-in tick (wheel up with Ctrl held), matching `graph.tsx`'s own convention. */
function zoomedScale(scale: number, deltaY: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale * (1 - deltaY * ZOOM_STEP)));
}

export function depViewReducer(state: DepViewState, action: DepViewAction): DepViewState {
  switch (action.type) {
    case 'wheel': {
      const scale = zoomedScale(state.scale, action.deltaY);
      if (state.level === 'epics' && scale >= ZOOM_IN_THRESHOLD) {
        return { ...state, level: 'beads', scale: 1, focusedGroup: undefined };
      }
      if (state.level === 'beads' && scale <= ZOOM_OUT_THRESHOLD) {
        return { ...state, level: 'epics', scale: 1 };
      }
      return { ...state, scale };
    }
    case 'switchLevel':
      return state.level === action.level ? state : { ...state, level: action.level, scale: 1, focusedGroup: action.level === 'epics' ? undefined : state.focusedGroup };
    case 'openGroup':
      return { ...state, level: 'beads', scale: 1, focusedGroup: action.groupId };
    case 'select':
      return { ...state, selected: state.selected === action.id ? undefined : action.id };
    default:
      return state;
  }
}
