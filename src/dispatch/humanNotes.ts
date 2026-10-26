import { BackendError, IssueBackend } from '../backend/types';

type NotesBackend = Pick<IssueBackend, 'appendNotes' | 'show'>;

/**
 * Headings a human interaction is recorded under in a bead's notes (dispatch/bill.ts counts them). Input needed… wrote
 * `ANSWER_HEADING` until bw-eptd.7 removed it (Show Session opens a conversation in the session itself, not a note); older beads
 * still carry it, so it is still counted. Reject writes `SEND_BACK_HEADING`.
 */
export const ANSWER_HEADING = "Answer to the session's question (from the human):";
export const SEND_BACK_HEADING = 'Sent back by the human for rework:';

/** Append `text` under `heading` to the bead's notes and read the bead back to confirm it is there. */
export async function recordHumanNote(backend: NotesBackend, id: string, heading: string, raw: string, what: string): Promise<void> {
  const text = raw.trim();
  if (text === '') {
    throw new BackendError('command-failed', `The ${what} is empty`);
  }
  await backend.appendNotes(id, `${heading}\n${text}`);
  const issue = await backend.show(id);
  if (!issue.notes?.includes(text)) {
    throw new BackendError('bad-output', `The ${what} did not appear in the notes of ${id} when read back`);
  }
}
