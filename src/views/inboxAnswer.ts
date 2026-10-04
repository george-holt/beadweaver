import { BackendError, IssueBackend } from '../backend/types';

/**
 * Records the human's answer to a `dispatch-needs-input` bead's question in the bead's notes
 * (docs/design/conventions.md#lifecycle), then reads the bead back to confirm it is there. The
 * dispatcher relaunches the session separately; this does not touch the label.
 */
export async function answerQuestion(backend: IssueBackend, id: string, answer: string): Promise<void> {
  const text = answer.trim();
  if (text === '') {
    throw new BackendError('command-failed', 'The answer is empty');
  }
  await backend.appendNotes(id, `Answer to the session's question (from the human):\n${text}`);
  const issue = await backend.show(id);
  if (!issue.notes?.includes(text)) {
    throw new BackendError('bad-output', `The answer did not appear in the notes of ${id} when read back`);
  }
}
