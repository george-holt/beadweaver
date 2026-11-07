import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { META_AI_REVIEW, parseFindings } from '../../dispatch/aiReview';
import { worktreeReviewer, type ReviewExec } from '../../dispatch/aiReviewRun';
import { verifyBead, type VerifyBackend, type VerifyWorkspace } from '../../dispatch/verify';
import { mergeGateReader } from '../../gates/mergeGate';
import { projectSettingsPath } from '../../settings/projectSettings';
import { renderBeadPanel } from '../../views/beadPanelHtml';

/** bw-uvke.10: AI review as a validation type. verify runs an independent review (here scripts/demo/fake-claude.js) and an automatic bead with a finding at holdAt waits on the human. */
const FAKE_CLAUDE = path.resolve(__dirname, '..', '..', '..', 'scripts', 'demo', 'fake-claude.js');

/** Unit tests may not start processes, so the review's command line is answered in-process by fake-claude.js's own `aiReview`. */
const fakeExec: ReviewExec = async (_command, args, o) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { aiReview } = require(FAKE_CLAUDE) as { aiReview(args: string[], env: NodeJS.ProcessEnv, stdin: string): string | undefined };
  const stdout = aiReview(args, process.env, o.input);
  return stdout === undefined ? { code: 2, stdout: '', stderr: 'not a review' } : { code: 0, stdout, stderr: '' };
};

const bead = (id: string, worktree: string): Issue => ({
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
    git_worktree_path: worktree,
  },
});

function fakeBackend(issue: Issue): VerifyBackend {
  return {
    async show() { return JSON.parse(JSON.stringify(issue)); },
    async relabel(_id, add, remove) { issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add]; },
    async setMetadata(_id, key, value) { issue.metadata = { ...issue.metadata, [key]: value }; },
    async unsetMetadata(_id, key) { const rest = { ...issue.metadata }; delete rest[key]; issue.metadata = rest; },
  };
}

const workspace: VerifyWorkspace = {
  async changedFiles() { return [{ path: 'src/a.ts', status: 'modified' }]; },
  async addedLines() { return []; },
  async removedLines() { return []; },
  async run() { return { exitCode: 0, output: '' }; },
};

suite('ai review', () => {
  let root: string;
  let home: string;
  const saved = { findings: process.env.BW_FAKE_AI_REVIEW, cost: process.env.BW_FAKE_AI_REVIEW_COST };
  const gates = (merge: unknown[]): void => {
    const file = projectSettingsPath(home, 'repo');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ gates: { merge: { entries: merge } } }));
  };
  const AUTO_WITH_REVIEW = [{ type: 'human', mode: 'automatic' }, { type: 'ai-review', mode: 'automatic', effort: 'high', holdAt: 'high' }];
  const verify = (issue: Issue) =>
    verifyBead(issue.id, fakeBackend(issue), workspace, {
      commands: ['npm test'],
      mergeGate: mergeGateReader({ home, name: 'repo', showRepo: () => undefined }, worktreeReviewer({ exec: fakeExec })),
    });

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ai-review-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
  });
  teardown(() => {
    for (const [k, v] of [['BW_FAKE_AI_REVIEW', saved.findings], ['BW_FAKE_AI_REVIEW_COST', saved.cost]] as const) {
      if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('ai review: a high finding holds an automatic bead at Waiting on you with reason ai-review and records ai_review', async () => {
    gates(AUTO_WITH_REVIEW);
    process.env.BW_FAKE_AI_REVIEW = JSON.stringify([{ severity: 'high', file: 'src/a.ts', line: 7, summary: 'unchecked null' }]);
    process.env.BW_FAKE_AI_REVIEW_COST = '0.31';
    const issue = bead('bw-hi', root);
    const r = await verify(issue);
    assert.strictEqual(r.queued, undefined);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'ai-review');
    const review = JSON.parse(String(issue.metadata?.[META_AI_REVIEW]));
    assert.deepStrictEqual(review.findings, [{ severity: 'high', file: 'src/a.ts', line: 7, summary: 'unchecked null' }]);
    assert.strictEqual(review.cost, 0.31);
    assert.ok(Date.parse(review.at) > 0);
  });

  test('ai review: with no findings an automatic bead is queued, the empty review recorded', async () => {
    gates(AUTO_WITH_REVIEW);
    process.env.BW_FAKE_AI_REVIEW = '[]';
    const issue = bead('bw-ok', root);
    const r = await verify(issue);
    assert.strictEqual(r.queued, true);
    assert.deepStrictEqual(issue.labels, ['dispatch-merging']);
    assert.strictEqual(issue.metadata?.waiting_reason, undefined);
    assert.deepStrictEqual(JSON.parse(String(issue.metadata?.[META_AI_REVIEW])).findings, []);
  });

  test('ai review: a finding below holdAt does not hold the bead; in human-before mode the review is recorded and the bead waits at Ready to merge', async () => {
    gates(AUTO_WITH_REVIEW);
    process.env.BW_FAKE_AI_REVIEW = JSON.stringify([{ severity: 'medium', summary: 'naming' }]);
    const low = bead('bw-low', root);
    assert.strictEqual((await verify(low)).queued, true);
    gates([{ type: 'human', mode: 'human-before' }, { type: 'ai-review', mode: 'automatic' }]);
    process.env.BW_FAKE_AI_REVIEW = JSON.stringify([{ severity: 'high', summary: 'bad' }]);
    const human = bead('bw-human', root);
    await verify(human);
    assert.deepStrictEqual(human.labels, ['dispatch-needs-merge']);
    assert.strictEqual(JSON.parse(String(human.metadata?.[META_AI_REVIEW])).findings.length, 1);
  });

  test('ai review: a reviewer that cannot run is recorded with its error and does not hold the bead', async () => {
    gates(AUTO_WITH_REVIEW);
    const issue = bead('bw-err', root);
    const r = await verifyBead(issue.id, fakeBackend(issue), workspace, {
      commands: ['npm test'],
      mergeGate: mergeGateReader({ home, name: 'repo', showRepo: () => undefined }, worktreeReviewer({ exec: async () => { throw new Error('spawn claude ENOENT'); } })),
    });
    assert.strictEqual(r.queued, true);
    assert.ok(JSON.parse(String(issue.metadata?.[META_AI_REVIEW])).error);
  });

  test('ai review: parseFindings reads the list out of prose and a code fence', () => {
    assert.deepStrictEqual(parseFindings('Here:\n```json\n{"findings":[{"severity":"low","summary":"x"}]}\n```'), [{ severity: 'low', summary: 'x' }]);
    assert.strictEqual(parseFindings('no json here'), undefined);
  });

  test('ai review: panel: the bead panel lists the findings and the review cost', () => {
    const issue = bead('bw-panel', root);
    issue.metadata = {
      ...issue.metadata,
      [META_AI_REVIEW]: JSON.stringify({
        findings: [{ severity: 'high', file: 'src/a.ts', line: 7, summary: 'unchecked null' }, { severity: 'low', summary: 'naming' }],
        cost: 0.31,
        at: '2026-11-07T00:00:00.000Z',
        effort: 'high',
        holdAt: 'high',
      }),
    };
    const html = renderBeadPanel({ kind: 'bead', issue });
    assert.match(html, /AI review/);
    assert.match(html, /unchecked null/);
    assert.match(html, /src\/a\.ts:7/);
    assert.match(html, /naming/);
    assert.match(html, /\$0\.31/);
    assert.doesNotMatch(renderBeadPanel({ kind: 'bead', issue: bead('bw-none', root) }), /AI review/);
  });
});
