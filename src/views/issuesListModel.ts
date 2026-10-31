import { Issue } from '../backend/types';

// relativeAge, isActiveStatus and rowVisible are also injected, as source, into the webview
// script (issuesListHtml.ts), so they must stay dependency-free plain JS once types are stripped.

export interface ListFilter {
  search: string;
  /** Show only in_progress / blocked / hooked. */
  active: boolean;
  /** Statuses the user has unchecked. */
  hiddenStatuses: string[];
  /** User labels a bead must all carry; empty or absent shows every bead (bw-mxvu). */
  labels?: string[];
}

/** "now", "5m", "3h", "2d", "3w", "5mo", "1y": the Session Manager's compact age. */
export function relativeAge(iso: string | undefined, now: number): string {
  const then = Date.parse(iso as string);
  if (isNaN(then)) {
    return '';
  }
  const minutes = Math.floor(Math.max(0, now - then) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return minutes + 'm';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + 'h';
  const days = Math.floor(hours / 24);
  if (days < 7) return days + 'd';
  if (days < 30) return Math.floor(days / 7) + 'w';
  if (days < 365) return Math.floor(days / 30) + 'mo';
  return Math.floor(days / 365) + 'y';
}

export function isActiveStatus(status: string): boolean {
  return status === 'in_progress' || status === 'blocked' || status === 'hooked';
}

/** The Claude session that has claimed this bead, if it is still open work. */
export function claudeSessionOf(issue: Issue): string | undefined {
  const id = issue.metadata?.claude_session_id;
  return issue.status !== 'closed' && typeof id === 'string' && id !== '' ? id : undefined;
}

export function rowVisible(row: { text: string; status: string; labels?: string[] }, filter: ListFilter): boolean {
  if (filter.active && !isActiveStatus(row.status)) {
    return false;
  }
  if (filter.hiddenStatuses.indexOf(row.status) >= 0) {
    return false;
  }
  // Label filter (bw-mxvu): a bead must carry every chosen label.
  const chosen = filter.labels || [];
  const have = row.labels || [];
  for (let i = 0; i < chosen.length; i++) {
    if (have.indexOf(chosen[i]) < 0) {
      return false;
    }
  }
  const words = filter.search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = row.text.toLowerCase();
  return words.every((w) => text.indexOf(w) >= 0);
}
