import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../dispatch/model/dispatch';
import { verifyBead, type VerifyBackend, type VerifyWorkspace } from '../../dispatch/verify';
import { detectDecisionEntries, type DecisionFile } from '../../gates/decisionReview';
import { mergeGateReader } from '../../gates/mergeGate';
import { projectSettingsPath } from '../../settings/projectSettings';
import { mergeConfirmText } from '../../views/mergeReview';
import { activeBeadsNeedsYouRows } from '../../views/needsYouModel';
import { bead as modelBead, NOW } from './dispatch/model/fixture';

/** bw-uvke.11: a Merge gate `decision-review` entry finds the decision entries a bead's diff adds, and Merge approves them or Review lists them. */
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

const entry = (title: string, rule = 'One sentence.'): string => `## ${title}\n\n**Rule.** ${rule}\n**Why.** Because.\n`;
const LOG = '# Decisions\n\nintro\n\n';

const FILES: DecisionFile[] = [
  { path: 'docs/decisions/gates.md', before: `${LOG}${entry('Old one (2026-11-01, bw-a)')}`, after: `${LOG}${entry('Old one (2026-11-01, bw-a)')}\n${entry('First (2026-11-06, bw-x)')}\n${entry('Second (2026-11-06, bw-x)')}` },
  { path: 'src/a.ts', before: '', after: '## Not a decision\n**Rule.** nope' },
];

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
    async show() { return JSON.parse(JSON.stringify(issue)); },
    async relabel(_id, add, remove) { issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add]; },
    async setMetadata(_id, key, value) { issue.metadata = { ...issue.metadata, [key]: value }; },
    async unsetMetadata(_id, key) { const rest = { ...issue.metadata }; delete rest[key]; issue.metadata = rest; },
  };
}

const workspace = (files: DecisionFile[]): VerifyWorkspace => ({
  async changedFiles() { return files.map((f) => ({ path: f.path, status: 'modified' as const })); },
  async addedLines() { return []; },
  async removedLines() { return []; },
  async decisionFiles() { return files; },
  async run() { return { exitCode: 0, output: '' }; },
});

suite('gate decision-review', () => {
  let root: string;
  let home: string;
  const configure = (mode: string, human: string): void => {
    const file = projectSettingsPath(home, 'repo');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ gates: { merge: { entries: [{ type: 'human', mode: human }, { type: 'decision-review', mode }] } } }));
  };
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-decision-review-'));
    home = path.join(root, 'home');
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const verify = async (issue: Issue, files: DecisionFile[]) =>
    verifyBead(issue.id, fakeBackend(issue), workspace(files), { commands: ['npm test'], mergeGate: mergeGateReader({ home, name: 'repo', showRepo: () => undefined }) });

  test('gate decision-review: detect: a diff adding two entries yields both titles', () => {
    assert.deepStrictEqual(detectDecisionEntries(FILES).map((d) => d.title), ['First (2026-11-06, bw-x)', 'Second (2026-11-06, bw-x)']);
  });

  test('gate decision-review: detect: a diff editing an existing entry yields that entry', () => {
    const edited: DecisionFile[] = [{ path: 'docs/decisions.md', before: `${LOG}${entry('Old (2026-11-01, bw-a)')}`, after: `${LOG}${entry('Old (2026-11-01, bw-a)', 'A changed rule.')}` }];
    assert.deepStrictEqual(detectDecisionEntries(edited).map((d) => d.title), ['Old (2026-11-01, bw-a)']);
  });

  test('gate decision-review: detect: a diff with none yields none', () => {
    const none: DecisionFile[] = [
      { path: 'docs/decisions/index.md', before: '# Index', after: '# Index\n\n## Section\nlinks' },
      { path: 'docs/decisions.md', before: `${LOG}${entry('Same (2026-11-01, bw-a)')}`, after: `${LOG}${entry('Same (2026-11-01, bw-a)')}` },
      { path: 'src/a.ts', after: 'x' },
    ];
    assert.deepStrictEqual(detectDecisionEntries(none), []);
  });

  test('gate decision-review: before: mergeConfirmText says Merging approves 2 decisions, and verify holds the bead for a human', async () => {
    assert.ok(mergeConfirmText(2).includes('approves 2 decisions'), mergeConfirmText(2));
    assert.strictEqual(mergeConfirmText(1), 'Merging approves 1 decision');
    assert.strictEqual(mergeConfirmText(0), '');
    configure('human-before', 'automatic');
    const issue = verified('bw-db');
    const r = await verify(issue, FILES);
    assert.strictEqual(r.queued, undefined, 'held for Merge, not queued');
    const record = JSON.parse(String(issue.metadata?.gate_decision));
    assert.strictEqual(record.decisions.length, 2);
    assert.strictEqual(record.decisionMode, 'human-before');
  });

  test('gate decision-review: before: a bead adding no decision is unaffected', async () => {
    configure('human-before', 'automatic');
    const issue = verified('bw-dn');
    const r = await verify(issue, [{ path: 'src/a.ts', after: 'x' }]);
    assert.strictEqual(r.queued, true);
    assert.strictEqual(JSON.parse(String(issue.metadata?.gate_decision)).decisions, undefined);
  });

  test('gate decision-review: after: under human-after the landed bead is in Review listing its decisions', async () => {
    configure('human-after', 'automatic');
    const issue = verified('bw-da');
    const r = await verify(issue, FILES);
    assert.strictEqual(r.queued, true, 'the merge gate queues it');
    const gateDecision = String(issue.metadata?.gate_decision);

    const b = modelBead('bw-da', { status: 'in_progress', labels: ['dispatch-review'], title: 'Show the badge', metadata: { merged_commit: 'abc1234', gate_decision: gateDecision } });
    const row = activeBeadsNeedsYouRows(deriveDispatch({ issues: [b], liveSessions: new Set(), now: NOW }, PREFS)).find((x) => x.id === 'bw-da');
    assert.ok(row, 'a Review row');
    assert.strictEqual(row.contextValue, 'needsyou.review');
    const tip = row.tooltip as string;
    assert.ok(tip.includes('First (2026-11-06, bw-x)') && tip.includes('Second (2026-11-06, bw-x)'), tip);
  });
});
