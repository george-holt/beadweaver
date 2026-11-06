import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import type { BeadEvent } from '../../dispatch/events';
import { verifyBead, type ChangedFile, type VerifyBackend, type VerifyWorkspace } from '../../dispatch/verify';
import { stablePick } from '../../gates/launchGate';
import { mergeGateDecision, mergeGateReader } from '../../gates/mergeGate';
import { resolveGatePolicy } from '../../gates/policy';
import { projectSettingsPath } from '../../settings/projectSettings';

/** bw-uvke.7: the Merge gate. A verified bead waits at Ready to merge (human-before, the default), is queued with no human (automatic), or is held 1 in N (sampled). */
const bead = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  title: id,
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  acceptanceCriteria: 'It works.',
  labels: ['dispatch-verifying'],
  dependencies: [],
  metadata: {
    outcome: 'done',
    summary: 'built it',
    handoff: 'nothing left',
    tests_touched: '[]',
    ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'the test' }]),
  },
  ...over,
});

/** In-memory bd: writes mutate the store, `show` reads it back. */
function fakeBackend(issue: Issue): VerifyBackend {
  return {
    async show() {
      return JSON.parse(JSON.stringify(issue));
    },
    async relabel(_id, add, remove) {
      issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add];
    },
    async setMetadata(_id, key, value) {
      issue.metadata = { ...issue.metadata, [key]: value };
    },
    async unsetMetadata(_id, key) {
      const rest = { ...issue.metadata };
      delete rest[key];
      issue.metadata = rest;
    },
  };
}

const CMDS = ['npm test'];

const workspace =(files: ChangedFile[] = [{ path: 'src/a.ts', status: 'modified' }]): VerifyWorkspace => ({
  async changedFiles() { return files; },
  async addedLines() { return []; },
  async removedLines() { return []; },
  async run() { return { exitCode: 0, output: '' }; },
});

suite('merge gate policy', () => {
  let root: string;
  let home: string;
  const settings = (value: unknown): void => {
    const file = projectSettingsPath(home, 'repo');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  const reader = () => mergeGateReader({ home, name: 'repo', showRepo: () => undefined });
  const verify = async (issue: Issue, events: BeadEvent[] = [], files?: ChangedFile[]) =>
    verifyBead(issue.id, fakeBackend(issue), workspace(files), {
      commands: CMDS,
      mergeGate: reader(),
      events: { record: async (_id, e) => { events.push(e); } },
    });

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-merge-gate-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('merge gate policy: default: with no gates configured every verified bead reaches dispatch-needs-merge', async () => {
    const issue = bead('bw-a', { issueType: 'bug' });
    const r = await verify(issue);
    assert.strictEqual(r.passed, true);
    assert.strictEqual(r.queued, undefined);
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    const decision = JSON.parse(String(issue.metadata?.gate_decision));
    assert.deepStrictEqual([decision.gate, decision.mode, decision.layer], ['merge', 'human-before', 'default']);
    // The same with no policy reader at all: exactly as before the gate existed.
    const plain = bead('bw-b');
    await verifyBead('bw-b', fakeBackend(plain), workspace(), { commands: CMDS });
    assert.deepStrictEqual(plain.labels, ['dispatch-needs-merge']);
    assert.strictEqual(plain.metadata?.gate_decision, undefined);
  });

  test('merge gate policy: automatic: a rule {when: {type: [bug]}, mode: automatic} queues a verified bug with no human verb and writes gate_decision', async () => {
    settings({ gates: { merge: { entries: [{ type: 'human', mode: 'automatic', when: { type: ['bug'] } }] } } });
    const events: BeadEvent[] = [];
    const bug = bead('bw-bug', { issueType: 'bug' });
    const r = await verify(bug, events);
    assert.strictEqual(r.queued, true);
    assert.deepStrictEqual(bug.labels, ['dispatch-merging']);
    const decision = JSON.parse(String(bug.metadata?.gate_decision));
    assert.strictEqual(decision.gate, 'merge');
    assert.strictEqual(decision.mode, 'automatic');
    assert.strictEqual(decision.layer, 'local', 'projectSettingsPath is the local layer');
    assert.match(decision.rule, /human automatic when .*bug/);
    assert.strictEqual(JSON.parse(String(bug.metadata?.verify)).label, 'dispatch-needs-merge', 'the verify record still says it passed');
    const ended = events.find((e) => e.kind === 'step' && e.step === 'Merge gate' && e.edge === 'ended');
    assert.ok(ended && ended.kind === 'step' && ended.outcome === 'queued', JSON.stringify(events));

    // A task is not covered by the rule: it still waits for a person.
    const task = bead('bw-task');
    await verify(task);
    assert.deepStrictEqual(task.labels, ['dispatch-needs-merge']);
  });

  test('merge gate policy: automatic: a bead with [review] criteria is held for a human, whatever the rule', async () => {
    settings({ gates: { merge: { entries: [{ type: 'human', mode: 'automatic' }] } } });
    const issue = bead('bw-rev', { acceptanceCriteria: '[review] Looks right to a person.' });
    issue.metadata = { ...issue.metadata, ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'screenshot', review: 'check it' }]) };
    const r = await verify(issue);
    assert.strictEqual(r.queued, undefined);
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    assert.match(JSON.parse(String(issue.metadata?.gate_decision)).rule, /held: \[review\]/);
  });

  test('merge gate policy: sampled: sample 3 picks the same beads on every run and holds them at dispatch-needs-merge', async () => {
    settings({ gates: { merge: { entries: [{ type: 'human', mode: 'sampled', sample: 3 }] } } });
    const ids = Array.from({ length: 12 }, (_, i) => `bw-s${i}`);
    const run = async (): Promise<Record<string, string>> => {
      const out: Record<string, string> = {};
      for (const id of ids) {
        const issue = bead(id);
        await verify(issue);
        out[id] = (issue.labels ?? []).join(',');
      }
      return out;
    };
    const first = await run();
    assert.deepStrictEqual(await run(), first, 'the same beads are picked on every run');
    for (const id of ids) {
      assert.strictEqual(first[id], stablePick(id, 3) ? 'dispatch-needs-merge' : 'dispatch-merging', id);
    }
    const held = ids.filter((id) => first[id] === 'dispatch-needs-merge');
    assert.ok(held.length > 0 && held.length < ids.length, `a sample holds some and queues the rest: held ${held.length} of ${ids.length}`);
    const decision = mergeGateDecision({ id: held[0] }, resolveGatePolicy({ repo: { merge: { entries: [{ type: 'human', mode: 'sampled', sample: 3 }] } } }).merge);
    assert.deepStrictEqual([decision.mode, decision.queue], ['sampled', false]);
  });
});
