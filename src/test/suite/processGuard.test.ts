import * as assert from 'assert';
import { GUARD_MESSAGE, installProcessGuard } from './processGuard';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const realChildProcess = require('child_process') as Record<string, (...args: unknown[]) => unknown>;
const NAMES = ['spawn', 'exec', 'execFile', 'fork', 'spawnSync', 'execSync', 'execFileSync'];

suite('Unit tier process guard (bw-qhru.4)', () => {
  test('the unit tier itself refuses child_process.execFile with the guard message', () => {
    assert.throws(() => realChildProcess.execFile('node', ['-v'], () => {}), (e: Error) => e.message === GUARD_MESSAGE);
    assert.strictEqual(GUARD_MESSAGE, 'unit tests may not start processes: move this test to the integration tier');
  });

  test('every spawn/exec/execFile/fork form, and Sync forms, throws in the unit tier', () => {
    for (const name of NAMES) {
      assert.throws(() => realChildProcess[name]('node', ['-v']), (e: Error) => e.message === GUARD_MESSAGE, name);
    }
  });

  test('an installed guard throws while active, passes through while inactive, and restores the originals', () => {
    const calls: string[] = [];
    const fake: Record<string, unknown> = {};
    for (const name of NAMES) fake[name] = (...a: unknown[]) => { calls.push(`${name}:${a.join()}`); return name; };
    const originals = { ...fake };
    const guard = installProcessGuard(fake);
    const wrapped = fake as Record<string, (...a: unknown[]) => unknown>;
    guard.setActive(true);
    for (const name of NAMES) assert.throws(() => wrapped[name]('x'), (e: Error) => e.message === GUARD_MESSAGE, name);
    assert.deepStrictEqual(calls, []);
    guard.setActive(false);
    assert.strictEqual(wrapped.execFile('x'), 'execFile');
    assert.deepStrictEqual(calls, ['execFile:x']);
    guard.restore();
    for (const name of NAMES) assert.strictEqual(fake[name], originals[name], name);
  });

  test('the util.promisify form of execFile is guarded too and keeps its custom promisify while inactive', async () => {
    const { promisify } = await import('util');
    const fake: Record<string, unknown> = {};
    const f = (..._a: unknown[]) => 'plain';
    (f as unknown as Record<symbol, unknown>)[promisify.custom] = async () => ({ stdout: 'out', stderr: '' });
    fake.execFile = f;
    const guard = installProcessGuard(fake);
    guard.setActive(true);
    await assert.rejects(async () => promisify(fake.execFile as never)('x'), (e: Error) => e.message === GUARD_MESSAGE);
    guard.setActive(false);
    assert.deepStrictEqual(await promisify(fake.execFile as never)('x'), { stdout: 'out', stderr: '' });
    guard.restore();
  });
});
