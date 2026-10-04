import * as assert from 'assert';
import { BackendError, Issue, IssueBackend } from '../../../backend/types';
import { answerQuestion } from '../../../views/inboxAnswer';

function fake(over: Partial<IssueBackend> = {}): { backend: IssueBackend; notes: { text: string }[]; store: { notes?: string } } {
  const store: { notes?: string } = { notes: 'earlier note' };
  const notes: { text: string }[] = [];
  const backend = {
    appendNotes: async (_id: string, text: string) => {
      notes.push({ text });
      store.notes = `${store.notes}\n${text}`;
    },
    show: async (id: string): Promise<Issue> => ({ id, title: 'T', status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], notes: store.notes }),
    ...over,
  } as unknown as IssueBackend;
  return { backend, notes, store };
}

suite('answerQuestion', () => {
  test('appends the answer to the bead notes and reads it back', async () => {
    const f = fake();
    await answerQuestion(f.backend, 'bw-q', 'Use port 8080');
    assert.strictEqual(f.notes.length, 1);
    assert.ok(f.notes[0].text.includes('Use port 8080'));
    assert.ok(/answer/i.test(f.notes[0].text), 'the note is labelled as an answer');
  });

  test('a blank answer is refused before anything is written', async () => {
    const f = fake();
    await assert.rejects(answerQuestion(f.backend, 'bw-q', '   '), /empty/i);
    assert.strictEqual(f.notes.length, 0);
  });

  test('rejects when the bead read back does not contain the answer', async () => {
    const f = fake({ appendNotes: async () => {} });
    await assert.rejects(answerQuestion(f.backend, 'bw-q', 'Use port 8080'), (e: BackendError) => e.kind === 'bad-output');
  });

  test('a write failure propagates', async () => {
    const f = fake({ appendNotes: async () => { throw new BackendError('command-failed', 'boom'); } });
    await assert.rejects(answerQuestion(f.backend, 'bw-q', 'x'), (e: BackendError) => e.kind === 'command-failed');
  });
});
