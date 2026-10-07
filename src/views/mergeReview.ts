/**
 * Merge… (bw-rdcs.10): the review a human reads before queuing a Ready-to-merge bead. One text document with the
 * handoff summary, the evidence per acceptance criterion, the verify result and the diff; built from the bead as read
 * at the click, never from what the menu was drawn with. Plain text so it opens in an editor tab with no new webview.
 */

import { Issue, IssueBackend } from '../backend/types';
import { MergeResult } from '../dispatch/actions';
import { LABEL_NEEDS_MERGE, META_VERIFY } from '../dispatch/conventions';
import { readHandoff } from './beadPanelModel';

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function verifyLine(issue: Issue): string {
  const raw = text(issue.metadata?.[META_VERIFY]);
  if (raw === '') {
    return 'No verify result recorded.';
  }
  try {
    const v = JSON.parse(raw) as { passed?: unknown; reason?: unknown; label?: unknown; at?: unknown };
    const when = typeof v.at === 'string' ? ` (${v.at})` : '';
    if (v.passed === true) {
      return `Verify: passed${when}`;
    }
    return `Verify: FAILED${when}${typeof v.reason === 'string' && v.reason !== '' ? `: ${v.reason}` : ''}`;
  } catch {
    return `Verify result unreadable: ${raw}`;
  }
}

/** `diff` undefined: the diff could not be read. Empty: the branch has no changes against main. */
export function buildMergeReview(issue: Issue, diff: string | undefined): string {
  const handoff = readHandoff(issue);
  const out: string[] = [`Merge ${issue.id}: ${issue.title}`, ''];

  out.push('Handoff summary', handoff?.summary ?? 'No handoff summary recorded.', '');

  out.push('Acceptance criteria and evidence');
  const criteria = text(issue.acceptanceCriteria)
    .split(/\r?\n/)
    .filter((l) => /^\s*\d+[.)]\s/.test(l));
  const evidence = handoff?.acEvidence ?? [];
  if (evidence.length === 0 && criteria.length === 0) {
    out.push('No evidence recorded.');
  }
  const seen = new Set<number>();
  for (const line of criteria) {
    const n = Number(/^\s*(\d+)/.exec(line)![1]);
    seen.add(n);
    const e = evidence.find((x) => x.criterion === n);
    out.push(line.trim(), e ? `   ${e.met ? 'met' : 'NOT met'}: ${e.evidence}` : '   No evidence recorded for this criterion.');
  }
  for (const e of evidence.filter((x) => !seen.has(x.criterion))) {
    out.push(`${e.criterion}. (not in the bead's criteria)`, `   ${e.met ? 'met' : 'NOT met'}: ${e.evidence}`);
  }
  if (criteria.length === 0 && evidence.length > 0) {
    // evidence only: it was listed above
  } else if (evidence.length === 0 && criteria.length > 0) {
    out.push('No evidence recorded.');
  }
  out.push('', verifyLine(issue), '');

  out.push(`Diff against main (${text(issue.metadata?.git_branch) || 'no branch recorded'})`);
  if (diff === undefined) {
    out.push('The diff could not be read.');
  } else if (diff.trim() === '') {
    out.push('No changes relative to main.');
  } else {
    out.push('```diff', diff.replace(/\n$/, ''), '```');
  }
  return out.join('\n') + '\n';
}

export interface MergeReviewDeps {
  /** A fresh read of the bead and its diff; not ok when it is no longer awaiting merge. */
  review(id: string): Promise<{ ok: true; text: string } | { ok: false; message: string }>;
  show(text: string): Promise<void>;
  /** The explicit yes; false when declined or dismissed. */
  confirm(id: string): Promise<boolean>;
  merge(id: string): Promise<MergeResult>;
}

/** Merge…: show the review, ask, and queue only on a yes. */
export async function mergeAfterReview(id: string, deps: MergeReviewDeps): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await deps.review(id);
  if (!r.ok) {
    return r;
  }
  await deps.show(r.text);
  if (!(await deps.confirm(id))) {
    return { ok: false, message: 'Not merged: you did not confirm' };
  }
  const m = await deps.merge(id);
  return m.queued ? { ok: true } : { ok: false, message: m.message };
}

/** Re-read `id`; only a bead still `dispatch-needs-merge` is reviewed, with the diff of the branch it records now. */
export async function reviewIfAwaitingMerge(
  backend: Pick<IssueBackend, 'show'>,
  id: string,
  readDiff: (branch: string) => Promise<string | undefined>,
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const issue = await backend.show(id);
  if (!(issue.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
    return { ok: false, message: `${id} is not awaiting merge` };
  }
  const branch = text(issue.metadata?.git_branch);
  return { ok: true, text: buildMergeReview(issue, branch === '' ? undefined : await readDiff(branch)) };
}
