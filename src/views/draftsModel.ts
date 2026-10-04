import { Issue } from '../backend/types';
import { LABEL_DRAFT } from '../dispatch/conventions';

export interface DraftItem {
  id: string;
  title: string;
  type: string;
  parent?: string;
}

/** Open beads still carrying the `draft` label, in the order given. Pure. */
export function buildDrafts(issues: readonly Issue[]): DraftItem[] {
  return issues
    .filter((i) => i.status !== 'closed' && (i.labels ?? []).includes(LABEL_DRAFT))
    .map((i) => ({ id: i.id, title: i.title, type: i.issueType, parent: i.parent }));
}
