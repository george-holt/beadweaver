/**
 * The rev-4 §2 spotlight, as a pure predicate (no DOM, no `vscode`): which cards, lanes, bands and edges
 * stay lit when a state group and/or an epic is spotlighted. The page dims whatever is not lit; nothing
 * here moves anything. Epic AND state combine.
 */
import type { Group } from '../dispatch/model/dispatch';

export interface Spotlight {
  /** The epic (lane) id. Only set in the all-epics view. */
  epic?: string;
  /** The state group (a state-bar segment). */
  group?: Group;
}

/** What the predicate needs to know about a card: its lane, and its state group (`done` for a closed work item). */
export interface Target {
  laneId: string;
  group: Group | 'done';
}

export const isActive = (sp: Spotlight): boolean => sp.epic !== undefined || sp.group !== undefined;

/** A hovered segment previews its group and overrides the pinned one while it lasts. */
export const shownGroup = (pinned: Group | undefined, hover: Group | undefined): Group | undefined => hover ?? pinned;

/** Clicking a segment pins its group; clicking the pinned segment again unpins it. */
export const togglePin = (pinned: Group | undefined, clicked: Group): Group | undefined => (pinned === clicked ? undefined : clicked);

const epicMatches = (sp: Spotlight, laneId: string): boolean => sp.epic === undefined || sp.epic === laneId;

export const lit = (sp: Spotlight, t: Target): boolean => epicMatches(sp, t.laneId) && (sp.group === undefined || sp.group === t.group);

/** A lane dims only for an epic spotlight; a state spotlight dims cards, not the lane around them. */
export const laneLit = (sp: Spotlight, laneId: string): boolean => epicMatches(sp, laneId);

/** The Needs planning band dims unless the state spotlight is plan or empty, and the epic matches. */
export const bandLit = (sp: Spotlight, laneId: string): boolean => (sp.group === undefined || sp.group === 'plan') && epicMatches(sp, laneId);

/** An edge whose two ends are not both lit drops back. */
export const edgeLit = (sp: Spotlight, from: Target, to: Target): boolean => lit(sp, from) && lit(sp, to);
