import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RunHandle, listRuns } from '../../../dispatch/runRecord';
import {
  listValidationResults,
  lookupValidationResult,
  pruneValidationResults,
  recordValidationResult,
} from '../../../dispatch/validationResults';

// bw-tfwx.2: a validation's result is kept against the exact tree it ran on.

const DAY = 24 * 60 * 60 * 1000;

suite('validation results (bw-tfwx.2)', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vr-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('validation results: record keeps the name, the tree and who asked', async () => {
    await recordValidationResult(path.join(dir, 'store'), { validation: 'unit tests', tree: 'aaa111', requestedBy: 'agent', state: 'passed', beads: ['bw-x'] });
    const [r] = await listValidationResults(path.join(dir, 'store'));
    assert.strictEqual(r.validation, 'unit tests');
    assert.strictEqual(r.tree, 'aaa111');
    assert.strictEqual(r.requestedBy, 'agent');
    assert.strictEqual(r.state, 'passed');
    assert.deepStrictEqual(r.beads, ['bw-x']);
  });

  test('validation results: lookup on the same tree returns it, another tree or name returns nothing', async () => {
    await recordValidationResult(dir, { validation: 'unit tests', tree: 'aaa111', requestedBy: 'user', state: 'passed' });
    await recordValidationResult(dir, { validation: 'unit tests', tree: 'aaa111', requestedBy: 'queue', state: 'failed', now: new Date(Date.now() + 1000) });
    assert.strictEqual((await lookupValidationResult(dir, 'unit tests', 'aaa111'))?.state, 'failed', 'the newest conclusive one');
    assert.strictEqual(await lookupValidationResult(dir, 'unit tests', 'bbb222'), undefined);
    assert.strictEqual(await lookupValidationResult(dir, 'lint', 'aaa111'), undefined);
    assert.strictEqual(await lookupValidationResult(path.join(dir, 'missing'), 'unit tests', 'aaa111'), undefined);
  });

  test('validation results: cancelled and stopped runs are never returned as a pass', async () => {
    await recordValidationResult(dir, { validation: 'v', tree: 't1', requestedBy: 'agent', state: 'stopped', cancelReason: 'newer commit' });
    await recordValidationResult(dir, { validation: 'v', tree: 't2', requestedBy: 'agent', state: 'cancelled' });
    const mislabelled = await recordValidationResult(dir, { validation: 'v', tree: 't3', requestedBy: 'agent', state: 'passed', cancelReason: 'agent cancelled' });
    assert.strictEqual(mislabelled.state, 'cancelled');
    for (const t of ['t1', 't2', 't3']) {
      assert.strictEqual(await lookupValidationResult(dir, 'v', t), undefined, t);
    }
    // and one never hides an earlier pass
    await recordValidationResult(dir, { validation: 'v', tree: 't4', requestedBy: 'agent', state: 'passed' });
    await recordValidationResult(dir, { validation: 'v', tree: 't4', requestedBy: 'agent', state: 'stopped', now: new Date(Date.now() + 1000) });
    assert.strictEqual((await lookupValidationResult(dir, 'v', 't4'))?.state, 'passed');
  });

  test('validation results: pruning removes results over 30 days old except the newest for an open bead', async () => {
    const now = Date.now();
    const old = (n: number) => new Date(now - n * DAY);
    await recordValidationResult(dir, { validation: 'v', tree: 'old', requestedBy: 'a', state: 'passed', beads: ['bw-gone'], now: old(40) });
    await recordValidationResult(dir, { validation: 'v', tree: 'open1', requestedBy: 'a', state: 'passed', beads: ['bw-open'], now: old(50) });
    await recordValidationResult(dir, { validation: 'v', tree: 'open2', requestedBy: 'a', state: 'passed', beads: ['bw-open'], now: old(35) });
    await recordValidationResult(dir, { validation: 'v', tree: 'fresh', requestedBy: 'a', state: 'passed', now: old(2) });
    const removed = await pruneValidationResults(dir, { now, openBeads: new Set(['bw-open']) });
    assert.strictEqual(removed.length, 2);
    const left = (await listValidationResults(dir)).map((r) => r.tree).sort();
    assert.deepStrictEqual(left, ['fresh', 'open2']);
  });
});

suite('run record: validation fields (bw-tfwx.2)', () => {
  let dir: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rr-'));
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('run record: validation fields name the validation, who asked, why it was cancelled and the runner wait', async () => {
    const run = new RunHandle(dir, { check: 'verify', source: 'verify', validation: 'unit tests', requestedBy: 'agent' });
    run.setRunnerWait(1500);
    run.cancel('a newer commit');
    run.cancel('ignored: already ended');
    const [rec] = await listRuns(dir);
    assert.strictEqual(rec.validation, 'unit tests');
    assert.strictEqual(rec.requestedBy, 'agent');
    assert.strictEqual(rec.cancelReason, 'a newer commit');
    assert.strictEqual(rec.runnerWaitMs, 1500);
    assert.strictEqual(rec.state, 'stopped');
  });
});
