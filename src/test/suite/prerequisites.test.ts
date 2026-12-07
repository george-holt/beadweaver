import * as assert from 'assert';
import { BackendError } from '../../backend/types';
import { getMissingPrerequisites, prerequisiteMessage, probePrerequisites, setMissingPrerequisites } from '../../prerequisites';
import { messageFor } from '../../views/backendMessages';

suite('prerequisites (bw-egej.11)', () => {
  teardown(() => setMissingPrerequisites([]));

  test('the probe names exactly the tools not on PATH, in a fixed order', async () => {
    assert.deepStrictEqual(await probePrerequisites(async () => false), ['git', 'bd', 'claude']);
    assert.deepStrictEqual(await probePrerequisites(async (exe) => exe === 'bd'), ['git', 'claude']);
    assert.deepStrictEqual(await probePrerequisites(async () => true), []);
  });

  test('a lookup that throws counts as missing, never as a crash', async () => {
    assert.deepStrictEqual(await probePrerequisites(async () => { throw new Error('boom'); }), ['git', 'bd', 'claude']);
  });

  test('the message names every missing tool and carries no URL; nothing missing says nothing', () => {
    const all = prerequisiteMessage(['git', 'bd', 'claude']);
    for (const s of ['git', 'bd (Beads)', 'Claude Code', 'reload the window']) {
      assert.ok(all.includes(s), `${s} in: ${all}`);
    }
    // the shipped-network check fails the build on an outside URL in shipped code (bw-egej.3)
    assert.ok(!/https?:\/\//.test(all), all);
    assert.ok(all.includes('git, bd (Beads) and Claude Code, which are not installed'), all);
    const one = prerequisiteMessage(['bd']);
    assert.ok(one.includes('needs bd (Beads), which is not installed') && !one.includes('git,'), one);
    assert.strictEqual(prerequisiteMessage([]), '');
  });

  test('with tools missing, a folder with no .beads says what is missing instead of only "No Beads workspace"', () => {
    setMissingPrerequisites(['git', 'bd', 'claude']);
    const text = messageFor(new BackendError('no-workspace', 'x'));
    assert.ok(text.includes('Beadweaver needs git, bd (Beads) and Claude Code'), text);
    assert.ok(messageFor(new BackendError('bd-missing', 'x')).includes('Claude Code'));
  });

  test('with nothing missing, messages are unchanged', () => {
    setMissingPrerequisites([]);
    assert.strictEqual(messageFor(new BackendError('no-workspace', 'x')), 'No Beads workspace (.beads) in this folder.');
    assert.strictEqual(messageFor(new BackendError('bd-missing', 'x')), 'The bd CLI was not found on PATH.');
    assert.deepStrictEqual(getMissingPrerequisites(), []);
  });

  test('other errors are not rewritten when tools are missing', () => {
    setMissingPrerequisites(['git']);
    assert.ok(messageFor(new BackendError('command-failed', 'boom')).includes('boom'));
    assert.ok(!messageFor(new BackendError('command-failed', 'boom')).includes('Beadweaver needs'));
  });
});
