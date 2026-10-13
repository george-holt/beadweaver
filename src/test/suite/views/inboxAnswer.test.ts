import * as assert from 'assert';
import { BackendError, IssueBackend } from '../../../backend/types';
import { answerQuestion } from '../../../views/inboxAnswer';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/** `FakeIssueBackend` (bw-auda.2) seeded with one bead ('bw-q', every test's id), plus the `notes` log; an
 * `overAppend` replaces `appendNotes` outright for the write-confirmation and write-failure tests (bw-auda.6). */
function fake(overAppend?: (id: string, text: string) => Promise<void>): { backend: IssueBackend; notes: { text: string }[] } {
  const notes: { text: string }[] = [];
  class Backend extends FakeIssueBackend {
    async appendNotes(id: string, text: string) {
      if (overAppend) {
        return overAppend(id, text);
      }
      notes.push({ text });
      await super.appendNotes(id, text);
    }
  }
  const backend = new Backend();
  backend.seed({ id: 'bw-q', title: 'T', status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], notes: 'earlier note' });
  return { backend, notes };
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
    const f = fake(async () => {});
    await assert.rejects(answerQuestion(f.backend, 'bw-q', 'Use port 8080'), (e: BackendError) => e.kind === 'bad-output');
  });

  test('a write failure propagates', async () => {
    const f = fake(async () => { throw new BackendError('command-failed', 'boom'); });
    await assert.rejects(answerQuestion(f.backend, 'bw-q', 'x'), (e: BackendError) => e.kind === 'command-failed');
  });
});
