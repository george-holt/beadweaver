import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../dispatch/model/dispatch';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { verifyBead, type VerifyBackend, type VerifyWorkspace } from '../../dispatch/verify';
import { mergeGateReader } from '../../gates/mergeGate';
import { projectSettingsPath } from '../../settings/projectSettings';
import { activeBeadsNeedsYouRows } from '../../views/needsYouModel';
import { FakeRepo } from '../fakes/fakeRepo';
import { memoryBackend, queuedBead } from '../fakes/memoryBackend';
import { bead as modelBead, NOW } from './dispatch/model/fixture';

/**
 * bw-uvke.9: a Merge gate entry in human-after mode queues the verified bead with no human and, once the queue lands it,
 * leaves it open under dispatch-review (Needs You -> Review) instead of closing it, with `gate_decision` naming the rule.
 */
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

const verified = (id: string): Issue => ({
  id,
  title: `Title of ${id}`,
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  acceptanceCriteria: 'It works.',
  labels: ['dispatch-verifying'],
  dependencies: [],
  metadata: {
    outcome: 'done',
    summary: 'built the thing',
    handoff: 'nothing left',
    tests_touched: '[]',
    ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'the test' }]),
  },
});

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

const workspace: VerifyWorkspace = {
  async changedFiles() { return [{ path: 'src/a.ts', status: 'modified' as const }]; },
  async addedLines() { return []; },
  async removedLines() { return []; },
  async run() { return { exitCode: 0, output: '' }; },
};

suite('gate human-after', () => {
  let root: string;
  let home: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-human-after-'));
    home = path.join(root, 'home');
    const file = projectSettingsPath(home, 'repo');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ gates: { merge: { entries: [{ type: 'human', mode: 'human-after' }] } } }));
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const verify = async (issue: Issue) =>
    verifyBead(issue.id, fakeBackend(issue), workspace, { commands: ['npm test'], mergeGate: mergeGateReader({ home, name: 'repo', showRepo: () => undefined }) });

  test('gate human-after: a bead under a human-after merge rule is queued without a human verb, then labelled dispatch-review and left open after the land, with gate_decision naming the rule', async () => {
    const issue = verified('bw-ha');
    const r = await verify(issue);
    assert.strictEqual(r.queued, true, 'queued with no human verb');
    assert.deepStrictEqual(issue.labels, ['dispatch-merging']);
    const decision = JSON.parse(String(issue.metadata?.gate_decision));
    assert.strictEqual(decision.mode, 'human-after');
    assert.match(decision.rule, /human human-after/);

    const repo = new FakeRepo();
    const { dir: wt } = repo.makeBead('bw-ha', 'ha.txt');
    const base = queuedBead('bw-ha', wt);
    const backend = memoryBackend([{ ...base, metadata: { ...base.metadata, gate_decision: issue.metadata?.gate_decision } }]);
    const queue = new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: ['pass'] });
    const out = await queue.process([...backend.all.values()]);

    assert.strictEqual(out[0].kind, 'merged');
    const after = backend.all.get('bw-ha') as Issue;
    assert.strictEqual(repo.originMainSha(), repo.mainSha(), 'main pushed');
    assert.strictEqual(after.metadata?.merged_commit, repo.mainSha());
    assert.notStrictEqual(after.status, 'closed', 'stays open');
    assert.deepStrictEqual(after.labels, ['dispatch-review']);
    assert.strictEqual(JSON.parse(String(after.metadata?.gate_decision)).rule, decision.rule, 'gate_decision still names the rule');
  });

  test('gate human-after: a bead held for a [review] criterion is merged by a person and lands closed, not into Review', async () => {
    const issue = { ...verified('bw-hr'), acceptanceCriteria: '[review] Looks right.' };
    issue.metadata = { ...issue.metadata, ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'shot', review: 'look' }]) };
    const r = await verify(issue);
    assert.strictEqual(r.queued, undefined);
    assert.strictEqual(JSON.parse(String(issue.metadata?.gate_decision)).mode, 'human-before');
  });

  suite('gate human-after: needs you', () => {
    test('gate human-after: needs you: the Review row names the bead and what to review', () => {
      const rule = 'human human-after';
      const b = modelBead('bw-ha', {
        status: 'in_progress',
        labels: ['dispatch-review'],
        title: 'Show the badge',
        metadata: { merged_commit: 'abc1234', summary: 'built the thing', gate_decision: JSON.stringify({ gate: 'merge', mode: 'human-after', layer: 'local', rule }) },
      });
      const model = deriveDispatch({ issues: [b], liveSessions: new Set(), now: NOW }, PREFS);
      const row = activeBeadsNeedsYouRows(model).find((x) => x.id === 'bw-ha');
      assert.ok(row, 'a Review row');
      assert.ok((row.label as string).includes('bw-ha') && (row.label as string).includes('Show the badge'));
      assert.ok(/^Review · P/.test(row.description as string), String(row.description));
      assert.ok((row.description as string).includes('review the diff, the handoff summary and the evidence'));
      assert.ok((row.tooltip as string).includes(rule) && (row.tooltip as string).includes('Summary: built the thing'));
      assert.strictEqual(row.contextValue, 'needsyou.review');
    });
  });
});
