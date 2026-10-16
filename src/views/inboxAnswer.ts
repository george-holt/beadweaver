import { BackendError, IssueBackend } from '../backend/types';

type NotesBackend = Pick<IssueBackend, 'appendNotes' | 'show'>;

/** Heading `recordHumanNote` writes for each kind of human interaction (dispatch/bill.ts counts these). */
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

/**
 * Records the human's answer to a bead's question in the bead's notes
 * (docs/design/conventions.md#lifecycle), then reads the bead back to confirm it is there. Resuming the
 * session with the answer is `Launcher.resume` (bw-rdcs.8); this does not touch the label.
 */
export function answerQuestion(backend: NotesBackend, id: string, answer: string): Promise<void> {
  return recordHumanNote(backend, id, ANSWER_HEADING, answer, 'answer');
}
