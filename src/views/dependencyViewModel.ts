/**
 * The dependency slice of the posted DispatchView (docs/design/dispatch-views.md): every open bead with
 * its card look and the epic group it belongs to, plus the blocks edges between them. Beads carry the
 * whole `DispatchItem` (spread, not hand-picked), so a model field added later (e.g. child bw-uczr.1's
 * `steps`/`epicWaits`) reaches the Dependencies/Focus/Matrix views without an edit here. No `vscode`
 * import and no DOM, so it is unit-tested without a host.
 */

import { DispatchItem, DispatchModel } from '../dispatch/model/dispatch';
import { cardLook } from './dispatchGraphModel';

/** A bead with no epic (`epicId` unset, or naming an epic the model does not carry). */
export const OTHER_GROUP_ID = 'other';

export interface DependencyGroup {
  id: string;
  title: string;
}

export interface DependencyBead extends DispatchItem {
  /** The codicon and word a card leads with (`cardLook`), so every view draws the same look. */
  look: { icon: string; word: string };
  /** The epic this bead belongs to, or {@link OTHER_GROUP_ID}. */
  groupId: string;
}

export interface DependencyLine {
  /** The blocker. */
  from: string;
  /** The bead waiting on it. */
  to: string;
}

export interface DependencyView {
  beads: DependencyBead[];
  /** In epic order; {@link OTHER_GROUP_ID} last, and only when a bead actually has no epic (or there are no epics at all). */
  groups: DependencyGroup[];
  lines: DependencyLine[];
}

/** Every open bead, once, with its look and epic group; beads with no epic (or an epic the model does not carry) go in Other. */
export function buildDependencyView(model: DispatchModel): DependencyView {
  const epicIds = new Set(model.epics.map((e) => e.id));
  const groupIdOf = (epicId: string | undefined): string => (epicId !== undefined && epicIds.has(epicId) ? epicId : OTHER_GROUP_ID);

  const beads: DependencyBead[] = model.items.map((i) => ({ ...i, look: cardLook(i), groupId: groupIdOf(i.epicId) }));

  const hasOther = beads.some((b) => b.groupId === OTHER_GROUP_ID);
  const groups: DependencyGroup[] = [
    ...model.epics.map((e) => ({ id: e.id, title: e.title })),
    ...(hasOther || model.epics.length === 0 ? [{ id: OTHER_GROUP_ID, title: 'Other' }] : []),
  ];

  const lines: DependencyLine[] = model.items.flatMap((i) => i.unmet.map((from) => ({ from, to: i.id })));

  return { beads, groups, lines };
}
