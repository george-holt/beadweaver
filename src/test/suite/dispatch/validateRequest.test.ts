import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BeadEvent, parseEvent, formatEvent, StoredEvent } from '../../../dispatch/events';
import { requestValidation, ValidateDeps, ValidateRunResult } from '../../../dispatch/validateRequest';
import type { Validation } from '../../../dispatch/validations';
import { runCli } from '../../../cli/bw';
import { FakeRepo } from '../../fakes/fakeRepo';
import { MemoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.3: `bw validate <bead> <validation>`, against fake ports (no git, no child process). The real-git half is src/test/integration/validateRequest.test.ts. */

const TABLE: Validation[] = [
  { name: 'unit', commands: ['npm run unit'], trigger: 'manual', agentMayRequest: true },
  { name: 'slow', commands: ['npm run slow'], trigger: 'manual', agentMayRequest: true },
  { name: 'gate', commands: ['npm test'], trigger: 'event', on: 'bead.merge-gate' },
  { name: 'ci', commands: [], trigger: 'manual', runsOn: 'githubCi', workflow: 'ci.yml', agentMayRequest: true },
];

interface Harness {
  deps: ValidateDeps;
  events: Array<{ id: string; event: BeadEvent }>;
  runs: string[];
  dir: string;
}

function harness(over: { run?: ValidateRunResult; dirty?: boolean; tree?: string } = {}): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-validate-unit-'));
  const events: Harness['events'] = [];
  const runs: string[] = [];
  const backend = new MemoryBackend([queuedBead('bw-v', '/wt/bw-v')]);
  const deps: ValidateDeps = {
    backend,
    events: { record: async (id, event) => void events.push({ id, event }) },
    table: () => TABLE,
    inspect: async () => ({ commit: 'c0ffee1234567890', tree: over.tree ?? 'tree-1', dirty: over.dirty ?? false }),
    resultsDir: async () => dir,
    run: async (_wt, _commit, v) => {
      runs.push(v.name);
      return over.run ?? { failingTests: [], failedCommands: [], logPath: '/logs/run-1.log', runId: 'run-1' };
    },
  };
  return { deps, events, runs, dir };
}

const results = (h: Harness): StoredEvent[] => h.events.filter((e) => e.event.kind === 'validation').map((e) => ({ ...e.event, v: 1, at: 'x' }) as StoredEvent);

suite('bw validate: not requestable (bw-tfwx.3)', () => {
  test('a validation the project did not offer to agents is refused, with the list of ones that are, and never runs', async () => {
    const h = harness();
    const r = await requestValidation({ beadId: 'bw-v', validation: 'gate' }, h.deps);
    assert.strictEqual(r.exitCode, 2);
    assert.match(r.stdout, /gate/);
    assert.match(r.stdout, /not offered to agents/);
    assert.match(r.stdout, /^\s*unit$/m);
    assert.match(r.stdout, /^\s*slow$/m);
    assert.deepStrictEqual(h.runs, []);
  });

  test('an unknown name is refused the same way, and says so when no validation is offered at all', async () => {
    const h = harness();
    const unknown = await requestValidation({ beadId: 'bw-v', validation: 'nope' }, h.deps);
    assert.strictEqual(unknown.exitCode, 2);
    assert.match(unknown.stdout, /no validation named nope/);
    assert.match(unknown.stdout, /^\s*unit$/m);

    const none = harness();
    none.deps.table = () => [TABLE[2]];
    const r = await requestValidation({ beadId: 'bw-v', validation: 'unit' }, none.deps);
    assert.strictEqual(r.exitCode, 2);
    assert.match(r.stdout, /no validation is offered to agents/);
  });

  test('the refusal is journaled too, with the agent\'s reason', async () => {
    const h = harness();
    await requestValidation({ beadId: 'bw-v', validation: 'gate', reason: 'checking before handoff' }, h.deps);
    const [req, res] = results(h) as Array<Extract<StoredEvent, { kind: 'validation' }>>;
    assert.deepStrictEqual([req.edge, req.validation, req.reason], ['requested', 'gate', 'checking before handoff']);
    assert.deepStrictEqual([res.edge, res.state], ['result', 'refused']);
    assert.match(res.detail ?? '', /not offered to agents/);
  });

  test('a validation that runs on GitHub CI is not run here, and the refusal says where it runs', async () => {
    const h = harness();
    const r = await requestValidation({ beadId: 'bw-v', validation: 'ci' }, h.deps);
    assert.strictEqual(r.exitCode, 2);
    assert.match(r.stdout, /runs on GitHub CI/);
    assert.deepStrictEqual(h.runs, []);
  });

  test('the verb is wired: bw validate prints the refusal and exits 2; without a bead and a validation it prints usage', async () => {
    const h = harness();
    const deps = { backend: new MemoryBackend([queuedBead('bw-v', '/wt/bw-v')]), workspaceFor: new FakeRepo().workspaceFor, commands: [], git: new FakeRepo().git, batchGit: new FakeRepo().batchGit, validate: h.deps };
    const refused = await runCli(['validate', 'bw-v', 'gate', '--reason', 'because'], deps);
    assert.strictEqual(refused.exitCode, 2);
    assert.match(refused.stdout, /not offered to agents/);
    assert.match(h.events.map((e) => JSON.stringify(e.event)).join('\n'), /because/);
    const usage = await runCli(['validate', 'bw-v'], deps);
    assert.strictEqual(usage.exitCode, 2);
    assert.match(usage.stdout, /usage: bw validate <bead> <validation>/);
  });
});

suite('validation event (bw-tfwx.3)', () => {
  test('a request and its result are journaled in order, with the agent\'s reason, the commit and the outcome', async () => {
    const h = harness({ run: { failingTests: ['a > b'], failedCommands: ['npm run unit'], logPath: '/logs/x.log' } });
    const r = await requestValidation({ beadId: 'bw-v', validation: 'unit', reason: 'fixed the parser, checking' }, h.deps);
    assert.strictEqual(r.exitCode, 1);
    const [req, res] = results(h) as Array<Extract<StoredEvent, { kind: 'validation' }>>;
    assert.deepStrictEqual(h.events.map((e) => e.id), ['bw-v', 'bw-v']);
    assert.deepStrictEqual([req.edge, req.validation, req.reason, req.commit], ['requested', 'unit', 'fixed the parser, checking', 'c0ffee1234567890']);
    assert.deepStrictEqual([res.edge, res.validation, res.state, res.commit, res.logPath], ['result', 'unit', 'failed', 'c0ffee1234567890', '/logs/x.log']);
    assert.deepStrictEqual(res.failing, ['a > b']);
    assert.strictEqual(res.reused, undefined);
  });

  test('a reused result is journaled as reused, and a refusal for uncommitted changes as refused', async () => {
    const h = harness();
    await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    await requestValidation({ beadId: 'bw-v', validation: 'unit' }, h.deps);
    const second = (results(h) as Array<Extract<StoredEvent, { kind: 'validation' }>>).filter((e) => e.edge === 'result')[1];
    assert.deepStrictEqual([second.state, second.reused], ['passed', true]);

    const dirty = harness({ dirty: true });
    await requestValidation({ beadId: 'bw-v', validation: 'unit' }, dirty.deps);
    const res = (results(dirty) as Array<Extract<StoredEvent, { kind: 'validation' }>>).find((e) => e.edge === 'result');
    assert.strictEqual(res?.state, 'refused');
    assert.match(res?.detail ?? '', /commit/);
  });

  test('the event survives the log format: formatEvent then parseEvent returns it; a malformed edge is not an event', () => {
    const event: BeadEvent = { kind: 'validation', edge: 'result', validation: 'unit', state: 'passed', commit: 'abc', reused: true };
    assert.deepStrictEqual(parseEvent(formatEvent(event, '2026-12-12T00:00:00.000Z')), { v: 1, at: '2026-12-12T00:00:00.000Z', ...event });
    assert.strictEqual(parseEvent(`bw-event ${JSON.stringify({ v: 1, at: 'x', kind: 'validation', edge: 'sideways', validation: 'u' })}`), undefined);
  });

  test('a long reason is bounded like the other events\' reasons', async () => {
    const h = harness();
    await requestValidation({ beadId: 'bw-v', validation: 'unit', reason: 'r'.repeat(2000) }, h.deps);
    const req = (results(h) as Array<Extract<StoredEvent, { kind: 'validation' }>>)[0];
    assert.ok((req.reason ?? '').length <= 501);
  });
});
