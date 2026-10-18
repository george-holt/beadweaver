/**
 * The follow-up bead created from the decision screen (bw-jmqz.5, docs/design/dispatch-views.md) and
 * from the mid-work Scope ask (bw-jmqz.6): one task under the same epic, carrying the epic's customer
 * value (falling back to the bead's own) and a pointer back to the bead it was deferred from.
 * `DispatchActions.acceptAndDefer` (at Merge) records the new bead's id against each deferred
 * criterion in `review_approval.deferred`; the Scope ask (`askFormPanel.ts`) answers the ask with it.
 */

import { CreateIssueInput, Issue } from '../backend/types';

export type FollowUpBackend = { create(input: CreateIssueInput): Promise<Issue> };

export interface DeferredCriterion {
  n: number;
  text: string;
}

export interface FollowUpInput {
  /** The bead being merged, whose [review] criteria are being deferred. */
  beadId: string;
  /** Its epic, if it has one; the follow-up is created as that epic's child. */
  epicId: string | undefined;
  priority: number;
  /** `customerValueFor(bead, epic)`, already resolved by the caller. */
  customerValue: string | undefined;
  /** The human's reason (Accept and defer…), or the scope text (the Scope ask's question). */
  reason: string;
  /** The [review] criteria being deferred, in order; `[]` for a Scope ask (nothing to attach). */
  criteria: readonly DeferredCriterion[];
  /** The description's pointer phrase after the bead id, e.g. `at Merge` (default) or `mid-work`. */
  context?: string;
}

export interface FollowUpResult {
  id: string;
}

/** The follow-up bead's description: customer value (if any), the pointer back, then the deferred criteria. */
function descriptionOf(input: FollowUpInput): string {
  const parts = [
    input.customerValue ? `Customer value: ${input.customerValue}` : undefined,
    `Deferred from ${input.beadId} ${input.context ?? 'at Merge'}: ${input.reason}`,
    input.criteria.length > 0 ? `Deferred criteria:\n${input.criteria.map((c) => `${c.n}. ${c.text}`).join('\n')}` : undefined,
  ];
  return parts.filter((p): p is string => p !== undefined).join('\n\n');
}

/** Creates the follow-up bead and resolves with its id (read back by `create` itself). */
export async function createFollowUp(backend: FollowUpBackend, input: FollowUpInput): Promise<FollowUpResult> {
  const created = await backend.create({
    title: `Follow-up from ${input.beadId}: ${input.reason}`,
    issueType: 'task',
    priority: input.priority,
    description: descriptionOf(input),
    parent: input.epicId,
  });
  return { id: created.id };
}
