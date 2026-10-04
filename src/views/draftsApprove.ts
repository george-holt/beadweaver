import { BackendError, IssueBackend } from '../backend/types';
import { LABEL_DRAFT } from '../dispatch/conventions';

/**
 * Approves a draft bead: removes the `draft` label (docs/design/conventions.md: "human removes the
 * label"), then reads the bead back to confirm the label is gone. Nothing else about the bead changes.
 */
export async function approveDraft(backend: IssueBackend, id: string): Promise<void> {
  await backend.removeLabel(id, LABEL_DRAFT);
  const issue = await backend.show(id);
  if ((issue.labels ?? []).includes(LABEL_DRAFT)) {
    throw new BackendError('bad-output', `${id} still carries the draft label when read back`);
  }
}
