/**
 * Merge… (bw-rdcs.10, bw-dwhr): the review a human reads before queuing a Ready-to-merge bead is the bead panel
 * itself (handoff summary, [review] criteria awaiting approval, per-criterion evidence, the verify result), opened
 * or focused from a fresh read at the click, never from what the menu was drawn with. The diff stays reachable via
 * the separate Open diff action, not this flow.
 */

import { Issue, IssueBackend } from '../backend/types';
import { MergeResult } from '../dispatch/actions';
import { ResumeResult } from '../dispatch/launcher';
import { reviewCriteriaOf } from '../dispatch/verify';
import { LABEL_NEEDS_MERGE } from '../dispatch/conventions';

export interface MergeReviewDeps {
  /** A fresh read of `id`; not ok when it is no longer awaiting merge. */
  review(id: string): Promise<{ ok: true; reviewCount: number } | { ok: false; message: string }>;
  /** Open or focus the bead panel for `id`. */
  show(id: string): Promise<void>;
  /** The confirmation, which names `reviewCount` [review] criteria Merge approves. 'merge' is the explicit yes, 'sendBack' the decline that offers Send back..., undefined a dismissal. */
  confirm(id: string, reviewCount: number): Promise<'merge' | 'sendBack' | undefined>;
  /** The note for Send back...; undefined when dismissed. */
  askNote(id: string): Promise<string | undefined>;
  sendBack(id: string, text: string): Promise<ResumeResult>;
  merge(id: string): Promise<MergeResult>;
}

/** Merge…: show the review, ask, and queue only on a yes. */
export async function mergeAfterReview(id: string, deps: MergeReviewDeps): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await deps.review(id);
  if (!r.ok) {
    return r;
  }
  await deps.show(id);
  const choice = await deps.confirm(id, r.reviewCount);
  if (choice === 'sendBack') {
    const note = await deps.askNote(id);
    if (note !== undefined && note.trim() !== '') {
      const s = await deps.sendBack(id, note);
      return s.resumed ? { ok: true } : { ok: false, message: s.message };
    }
  }
  if (choice !== 'merge') {
    return { ok: false, message: 'Not merged: you did not confirm' };
  }
  const m = await deps.merge(id);
  return m.queued ? { ok: true } : { ok: false, message: m.message };
}

/** Re-read `id`; only a bead still `dispatch-needs-merge` is reviewed. */
export async function reviewIfAwaitingMerge(
  backend: Pick<IssueBackend, 'show'>,
  id: string,
): Promise<{ ok: true; reviewCount: number } | { ok: false; message: string }> {
  const issue: Issue = await backend.show(id);
  if (!(issue.labels ?? []).includes(LABEL_NEEDS_MERGE)) {
    return { ok: false, message: `${id} is not awaiting merge` };
  }
  return { ok: true, reviewCount: reviewCriteriaOf(issue.acceptanceCriteria).length };
}

/** The Merge... confirmation text; a bead with [review] criteria is told that Merge approves them (bw-puwb.2). */
export function mergeConfirmText(id: string, reviewCount: number): string {
  const base = `Queue ${id} for the merge queue? It is re-checked on current main, squash-merged, pushed and closed.`;
  return reviewCount > 0 ? `Merging approves ${reviewCount} [review] criteri${reviewCount === 1 ? 'on' : 'a'}. ${base}` : base;
}
