import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { waitingReasonOf } from '../../../dispatch/conventions';
import { eventsFromComments, EventLog } from '../../../dispatch/events';
import { requestValidation, type ValidateDeps, type ValidateRunResult } from '../../../dispatch/validateRequest';
import { loopStop, optionalRunsSpent, type LoopLimits } from '../../../dispatch/validationLoop';
import type { Validation } from '../../../dispatch/validations';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.9: the loop's limits. The unit tier covers the optional-run budget and what each stop writes to the journal. */

const UNIT: Validation = { name: 'unit', commands: ['npm test'], trigger: 'manual', agentMayRequest: true };
const GATE: Validation = { name: 'gate', commands: ['npm run lint'], trigger: 'event', on: 'bead.merge-gate', agentMayRequest: true };
const FAIL: ValidateRunResult = { failingTests: [], failedCommands: ['npm test'] };
const PASS: ValidateRunResult = { failingTests: [], failedCommands: [] };

interface Harness {
  deps: ValidateDeps;
  backend: MemoryBackend;
  ran: string[];
  tree: { now: string };
}

/** A bead that is running, a journal kept in its comments, and runs that answer `answer(validation, tree)`. */
function harness(limits: LoopLimits, answer: (v: string, tree: string) => ValidateRunResult): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-loop-'));
  const backend = new MemoryBackend([queuedBead('bw-v', '/wt/bw-v', { labels: ['dispatch-running'] })]);
  const h: Harness = { deps: undefined as unknown as ValidateDeps, backend, ran: [], tree: { now: 'tree-1' } };
  h.deps = {
    backend,
    events: new EventLog(backend, { log: () => undefined, now: Date.now }),
    loop: () => limits,
    table: () => [UNIT, GATE],
    inspect: async () => ({ commit: `commit-${h.tree.now}`, tree: h.tree.now, dirty: false }),
    resultsDir: async () => dir,
    run: async (_wt, _commit, v) => {
      h.ran.push(`${v.name}@${h.tree.now}`);
      return answer(v.name, h.tree.now);
    },
  };
  return h;
}

const ask = (h: Harness, validation: string, tree: string, extra: { cause?: string } = {}) => {
  h.tree.now = tree;
  return requestValidation({ beadId: 'bw-v', validation, ...(extra.cause ? { cause: extra.cause, category: 'code' } : {}) }, h.deps);
};
const journal = async (h: Harness) => eventsFromComments(await h.backend.comments('bw-v'));

suite('validation loop: budget', () => {
  const limits: LoopLimits = { failedRounds: 9, stopOn: ['repeated-cause'], optionalRuns: 2 };

  test('with the optional-run budget used, a further optional request is refused with the budget shown and nothing runs', async () => {
    const h = harness(limits, () => PASS);
    assert.strictEqual((await ask(h, 'unit', 'tree-1')).exitCode, 0);
    assert.strictEqual((await ask(h, 'unit', 'tree-2')).exitCode, 0);
    const refused = await ask(h, 'unit', 'tree-3');
    assert.strictEqual(refused.exitCode, 2, refused.stdout);
    assert.match(refused.stdout, /^refused: the optional-run budget is used: 2 of 2 optional runs/m);
    assert.deepStrictEqual(h.ran, ['unit@tree-1', 'unit@tree-2']);
  });

  test('a validation the gate requires still runs after the budget is used, and the bead is not sent to the user', async () => {
    const h = harness(limits, () => PASS);
    await ask(h, 'unit', 'tree-1');
    await ask(h, 'unit', 'tree-2');
    await ask(h, 'unit', 'tree-3');
    const gate = await ask(h, 'gate', 'tree-3');
    assert.strictEqual(gate.exitCode, 0, gate.stdout);
    assert.match(gate.stdout, /^passed: gate on /m);
    assert.deepStrictEqual(h.ran, ['unit@tree-1', 'unit@tree-2', 'gate@tree-3']);
    const issue = await h.backend.show('bw-v');
    assert.strictEqual(waitingReasonOf(issue), undefined);
    assert.ok(issue.labels?.includes('dispatch-running'));
  });

  test('a run of a required validation spends no optional run, and a reused answer spends none either', async () => {
    const h = harness({ ...limits, optionalRuns: 1 }, () => PASS);
    await ask(h, 'gate', 'tree-1');
    await ask(h, 'gate', 'tree-2');
    assert.strictEqual((await ask(h, 'unit', 'tree-3')).exitCode, 0, 'the one optional run is still there');
    const again = await ask(h, 'unit', 'tree-3');
    assert.match(again.stdout, /^reused: unit/m);
    assert.strictEqual(optionalRunsSpent(await journal(h), new Set(['gate'])), 1);
    assert.strictEqual((await ask(h, 'unit', 'tree-4')).exitCode, 2);
  });
});

suite('validation loop: stop recorded', () => {
  test('a stop on spent rounds is journaled with its reason, and the bead waits on the user with the same reason', async () => {
    const h = harness({ failedRounds: 2, stopOn: ['rounds-spent'], optionalRuns: 99 }, () => FAIL);
    await ask(h, 'unit', 'tree-1');
    await ask(h, 'unit', 'tree-2', { cause: 'first fix' });
    const refused = await ask(h, 'unit', 'tree-3', { cause: 'second fix' });
    assert.strictEqual(refused.exitCode, 2, refused.stdout);
    const stops = (await journal(h)).filter((e) => e.kind === 'validation' && e.edge === 'stop');
    assert.strictEqual(stops.length, 1);
    const stop = stops[0] as Extract<(typeof stops)[number], { kind: 'validation' }>;
    assert.strictEqual(stop.stop, 'rounds-spent');
    assert.match(stop.detail ?? '', /2 failed rounds of 2 allowed are spent/);
    const issue = await h.backend.show('bw-v');
    assert.strictEqual(waitingReasonOf(issue), 'loop-stopped');
    assert.match(String(issue.metadata?.failure_reason), /2 failed rounds of 2 allowed/);
    assert.deepStrictEqual(h.ran, ['unit@tree-1', 'unit@tree-2']);
  });

  test('a stop on the same cause is journaled as repeated-cause with rounds left', async () => {
    const h = harness({ failedRounds: 5, stopOn: ['repeated-cause'], optionalRuns: 99 }, () => FAIL);
    await ask(h, 'unit', 'tree-1');
    await ask(h, 'unit', 'tree-2', { cause: 'tried a fix' });
    const refused = await ask(h, 'unit', 'tree-3', { cause: 'tried another' });
    assert.strictEqual(refused.exitCode, 2, refused.stdout);
    const stop = (await journal(h)).find((e) => e.kind === 'validation' && e.edge === 'stop');
    assert.ok(stop && stop.kind === 'validation');
    assert.strictEqual(stop.stop, 'repeated-cause');
    assert.match(stop.detail ?? '', /the same cause failed unit again after a fix/);
  });

  test('a budget stop is journaled with its reason', async () => {
    const h = harness({ failedRounds: 9, stopOn: ['repeated-cause'], optionalRuns: 1 }, () => PASS);
    await ask(h, 'unit', 'tree-1');
    await ask(h, 'unit', 'tree-2');
    const stop = (await journal(h)).find((e) => e.kind === 'validation' && e.edge === 'stop');
    assert.ok(stop && stop.kind === 'validation');
    assert.strictEqual(stop.stop, 'budget-used');
    assert.match(stop.detail ?? '', /1 of 1 optional runs/);
  });

  test('while the bead waits on the user a further request is refused again, and a stop is not journaled twice', async () => {
    const h = harness({ failedRounds: 1, stopOn: ['rounds-spent'], optionalRuns: 99 }, () => FAIL);
    await ask(h, 'unit', 'tree-1');
    await ask(h, 'unit', 'tree-2', { cause: 'fix' });
    const again = await ask(h, 'unit', 'tree-3', { cause: 'fix again' });
    assert.match(again.stdout, /waits for the user/);
    assert.strictEqual((await journal(h)).filter((e) => e.kind === 'validation' && e.edge === 'stop').length, 1);
    assert.deepStrictEqual(h.ran, ['unit@tree-1']);
  });

  test('after the user answers (the bead is running again) the count starts after the stop', async () => {
    const h = harness({ failedRounds: 1, stopOn: ['rounds-spent'], optionalRuns: 99 }, (_v, tree) => (tree === 'tree-3' ? PASS : FAIL));
    await ask(h, 'unit', 'tree-1');
    await ask(h, 'unit', 'tree-2', { cause: 'fix' });
    await h.backend.update('bw-v', { addLabels: ['dispatch-running'], removeLabels: ['dispatch-waiting'], unsetMetadata: ['waiting_reason', 'failure_reason'] });
    const go = await ask(h, 'unit', 'tree-3', { cause: 'the user said try the other approach' });
    assert.strictEqual(go.exitCode, 0, go.stdout);
  });
});

suite('validation loop: limits are pure', () => {
  test('failedRounds 0 stops at the first failure', () => {
    const at = '2026-12-13T00:00:00.000Z';
    const events = eventsFromComments([]);
    assert.strictEqual(loopStop(events, { failedRounds: 0, stopOn: ['rounds-spent'], optionalRuns: 1 }), undefined);
    const failed = [{ v: 1, at, kind: 'validation', edge: 'result', validation: 'unit', state: 'failed', commit: 'a' }] as unknown as Parameters<typeof loopStop>[0];
    assert.strictEqual(loopStop(failed, { failedRounds: 0, stopOn: ['rounds-spent'], optionalRuns: 1 })?.stop, 'rounds-spent');
  });
});
