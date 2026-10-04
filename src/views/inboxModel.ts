import { Issue } from '../backend/types';
import { LABEL_FAILED, LABEL_NEEDS_INPUT, LABEL_NEEDS_MERGE, LABEL_RUNNING, META_FAILURE_REASON, META_MERGED_UNVERIFIED } from '../dispatch/conventions';

export type InboxKind = 'needs-input' | 'failed' | 'ready-to-merge' | 'stalled' | 'merged-unverified';

export interface InboxItem {
  id: string;
  title: string;
  /** The question, failure reason, summary, idle time or merge commit, whichever the category turns on. */
  detail: string;
  /** ready-to-merge only: the bead's branch, to open its diff. */
  branch?: string;
}

export interface InboxCategory {
  kind: InboxKind;
  label: string;
  items: InboxItem[];
}

/** A `dispatch-running` bead untouched for this long is stalled (lite: a timer, only while VS Code is open). */
export const STALL_AFTER_MS = 30 * 60 * 1000;

const CATEGORIES: { kind: InboxKind; label: string }[] = [
  { kind: 'needs-input', label: 'Needs input' },
  { kind: 'failed', label: 'Failed' },
  { kind: 'ready-to-merge', label: 'Ready to merge' },
  { kind: 'stalled', label: 'Stalled' },
  { kind: 'merged-unverified', label: 'Merged, acceptance criteria not confirmed' },
];

const meta = (issue: Issue, key: string): string | undefined => {
  const v = issue.metadata?.[key];
  return typeof v === 'string' && v.trim() !== '' ? v : undefined;
};

/** Which category, if any, wants the human's attention; a bead is in at most one. */
function classify(issue: Issue, now: number, stallAfterMs: number): { kind: InboxKind; detail: string; branch?: string } | undefined {
  const mergedAt = meta(issue, META_MERGED_UNVERIFIED);
  if (mergedAt) {
    return { kind: 'merged-unverified', detail: `merged as ${mergedAt}; verify did not pass first` };
  }
  if (issue.status === 'closed') {
    return undefined;
  }
  const labels = issue.labels ?? [];
  if (labels.includes(LABEL_NEEDS_INPUT)) {
    return { kind: 'needs-input', detail: meta(issue, 'question') ?? '(no question recorded)' };
  }
  if (labels.includes(LABEL_FAILED)) {
    return { kind: 'failed', detail: meta(issue, META_FAILURE_REASON) ?? '(no reason recorded)' };
  }
  if (labels.includes(LABEL_NEEDS_MERGE)) {
    return { kind: 'ready-to-merge', detail: meta(issue, 'summary') ?? '(no summary)', branch: meta(issue, 'git_branch') };
  }
  if (labels.includes(LABEL_RUNNING) && issue.updatedAt) {
    const idle = now - Date.parse(issue.updatedAt);
    if (idle > stallAfterMs) {
      return { kind: 'stalled', detail: `no activity for ${Math.round(idle / 60000)} min` };
    }
  }
  return undefined;
}

/** The attention inbox: every category, in a fixed order, empty ones included. Pure. */
export function buildInbox(issues: readonly Issue[], now: number, stallAfterMs: number = STALL_AFTER_MS): InboxCategory[] {
  const categories: InboxCategory[] = CATEGORIES.map((c) => ({ ...c, items: [] }));
  for (const issue of issues) {
    const hit = classify(issue, now, stallAfterMs);
    if (hit) {
      categories.find((c) => c.kind === hit.kind)!.items.push({ id: issue.id, title: issue.title, detail: hit.detail, branch: hit.branch });
    }
  }
  return categories;
}
