/**
 * Close-out outcomes (bw-msxj.10, docs/design/closeout.md): what the human can do once they agree with the review --
 * reword one of the epic's acceptance criteria, move open children to another epic, or file a follow-up bead under the
 * epic. Every write needs `confirm: true` (a call without it throws before touching the store) and is read back with a
 * fresh `show`; a read-back that disagrees throws. No `vscode` import: the backend is a seam, the panel supplies it.
 */

import { Issue, IssueBackend } from '../backend/types';
import { customerValueFor } from '../dispatch/conventions';
import { createFollowUp, DeferredCriterion } from '../dispatch/followUp';

export type OutcomesBackend = Pick<IssueBackend, 'show' | 'updateText' | 'setParent' | 'create'>;

function requireConfirm(what: string, confirm: boolean): void {
  if (confirm !== true) {
    throw new Error(`Not done: ${what} needs the human's explicit confirm.`);
  }
}

/** Non-blank lines of a criteria field: criterion N is the Nth, the way `ac_evidence` numbers them. */
function criterionLines(criteria: string | undefined): string[] {
  return (criteria ?? '').split('\n').filter((l) => l.trim() !== '');
}

/** Keeps a leading `N.` / `N)` marker if the line had one, so rewording does not renumber. */
function reworded(old: string, n: number, text: string): string {
  const marker = /^(\s*)(\d+)([.)])\s+/.exec(old);
  const bare = text.replace(/^\s*\d+[.)]\s+/, '').trim();
  return marker ? `${marker[1]}${marker[2]}${marker[3]} ${bare}` : bare;
}

export interface EditCriterionInput {
  epicId: string;
  /** 1-based, non-blank lines of the epic's acceptance criteria. */
  n: number;
  text: string;
  confirm: boolean;
}

/** Rewords criterion `n` of the epic; resolves with the field before and as read back. */
export async function editEpicCriterion(backend: OutcomesBackend, input: EditCriterionInput): Promise<{ before: string; after: string }> {
  requireConfirm(`rewording criterion ${input.n} of ${input.epicId}`, input.confirm);
  if (input.text.trim() === '') {
    throw new Error('Not done: the reworded criterion is empty.');
  }
  const epic = await backend.show(input.epicId);
  const before = epic.acceptanceCriteria ?? '';
  const lines = before.split('\n');
  const nonBlank = lines.map((l, i) => ({ l, i })).filter((x) => x.l.trim() !== '');
  const target = nonBlank[input.n - 1];
  if (!target) {
    throw new Error(`Not done: ${input.epicId} has no criterion ${input.n} (it has ${nonBlank.length}).`);
  }
  lines[target.i] = reworded(target.l, input.n, input.text);
  const next = lines.join('\n');
  await backend.updateText(input.epicId, 'acceptanceCriteria', next);
  const after = (await backend.show(input.epicId)).acceptanceCriteria ?? '';
  if (after !== next || criterionLines(after).length !== nonBlank.length) {
    throw new Error(`Not confirmed: ${input.epicId}'s acceptance criteria did not read back as written.`);
  }
  return { before, after };
}

export interface ReparentInput {
  childIds: readonly string[];
  toEpicId: string;
  confirm: boolean;
}

/** Moves each child under `toEpicId`, reading each back; resolves with the ids moved. */
export async function reparentChildren(backend: OutcomesBackend, input: ReparentInput): Promise<{ moved: string[] }> {
  requireConfirm(`moving ${input.childIds.length} bead(s) under ${input.toEpicId}`, input.confirm);
  const moved: string[] = [];
  for (const id of input.childIds) {
    await backend.setParent(id, input.toEpicId);
    const back: Issue = await backend.show(id);
    if (back.parent !== input.toEpicId) {
      throw new Error(`Not confirmed: ${id} reads back under ${back.parent ?? 'no parent'}, not ${input.toEpicId} (moved so far: ${moved.join(', ') || 'none'}).`);
    }
    moved.push(id);
  }
  return { moved };
}

export interface FollowUpBeadInput {
  epicId: string;
  /** Repo-relative path of the close-out report the follow-up points back to. */
  reportPath: string;
  reason: string;
  criteria: readonly DeferredCriterion[];
  confirm: boolean;
}

/** Files a follow-up task under the epic with the epic's Customer value and a pointer to the report; read back. */
export async function createFollowUpBead(backend: OutcomesBackend, input: FollowUpBeadInput): Promise<{ id: string }> {
  requireConfirm(`filing a follow-up under ${input.epicId}`, input.confirm);
  const epic = await backend.show(input.epicId);
  const { id } = await createFollowUp(backend, {
    beadId: input.epicId,
    epicId: input.epicId,
    priority: epic.priority,
    customerValue: customerValueFor(epic),
    reason: input.reason,
    criteria: input.criteria,
    context: `in close-out review (report: ${input.reportPath})`,
  });
  const back = await backend.show(id);
  if (back.parent !== input.epicId || !back.description?.includes(input.reportPath)) {
    throw new Error(`Not confirmed: follow-up ${id} did not read back under ${input.epicId} with the report pointer.`);
  }
  return { id };
}
