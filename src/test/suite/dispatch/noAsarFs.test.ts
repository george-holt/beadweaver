import * as assert from 'assert';
import { withoutAsar } from '../../../dispatch/noAsarFs';

type ProcWithNoAsar = NodeJS.Process & { noAsar?: boolean };

suite('dispatch/noAsarFs', () => {
  const proc = process as ProcWithNoAsar;
  const original = proc.noAsar;
  teardown(() => { proc.noAsar = original; });

  test('sets process.noAsar while fn runs and restores the previous value after', async () => {
    proc.noAsar = false;
    let duringCall: boolean | undefined;
    const result = await withoutAsar(async () => {
      duringCall = proc.noAsar;
      return 42;
    });
    assert.strictEqual(duringCall, true, 'asar handling is disabled for the duration of the call');
    assert.strictEqual(proc.noAsar, false, 'restored after');
    assert.strictEqual(result, 42);
  });

  test('restores the previous value even when fn throws', async () => {
    proc.noAsar = false;
    await assert.rejects(withoutAsar(async () => { throw new Error('boom'); }), /boom/);
    assert.strictEqual(proc.noAsar, false);
  });

  test('outside Electron (noAsar never set) it is restored to undefined: a harmless no-op there', async () => {
    delete proc.noAsar;
    let duringCall: boolean | undefined;
    await withoutAsar(async () => {
      duringCall = proc.noAsar;
    });
    assert.strictEqual(duringCall, true);
    assert.strictEqual(proc.noAsar, undefined);
  });
});
