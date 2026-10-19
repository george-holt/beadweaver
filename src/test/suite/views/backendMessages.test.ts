import * as assert from 'assert';
import { BackendError } from '../../../backend/types';
import { messageFor } from '../../../views/backendMessages';

suite('messageFor', () => {
  test('access-denied points at the Set Dolt Password command', () => {
    const text = messageFor(new BackendError('access-denied', 'Access denied for user'));
    assert.ok(text.includes('Beadweaver: Set Dolt Password'), text);
  });

  test('BackendError kinds map to distinct messages; a command failure shows its detail', () => {
    const messages = [
      messageFor(new BackendError('no-workspace', 'x')),
      messageFor(new BackendError('bd-missing', 'x')),
      messageFor(new BackendError('command-failed', 'boom')),
      messageFor(new Error('plain')),
    ];
    assert.strictEqual(new Set(messages).size, 4, `messages differ: ${messages.join(' | ')}`);
    assert.ok(messages[2].includes('boom'), 'command failure detail is shown');
  });
});
