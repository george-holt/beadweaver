import * as assert from 'assert';
import { Issue } from '../../backend/types';
import { verifyBead, VerifyBackend, VerifyWorkspace } from '../../dispatch/verify';
import { renderDecisionPanel } from '../../views/decisionHtml';
import { renderBeadPanel } from '../../views/beadPanelHtml';

/**
 * bw-uvke.18 (split from bw-jjmt AC4): a bead whose only human-pending criteria are [after-merge] passes verify to
 * dispatch-needs-merge, and the Merge review panel lists those criteria under "After merge, the user will need to",
 * apart from "Awaiting the user's review". The bead goes through the real verifyBead and is then rendered from what
 * verify left in the store.
 */

const CRITERIA = ['An integration test shows the behavior', '[review] the screenshot shows the badge', '[after-merge] reinstall the extension from the VSIX'].join('\n');
const AFTER_MERGE_ONLY = ['An integration test shows the behavior', '[after-merge] reinstall the extension from the VSIX', '[after-merge] reload the window'].join('\n');

function bead(criteria: string, evidence: unknown[]): Issue {
  return {
    id: 'bw-am',
    title: 'after merge',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: criteria,
    labels: ['dispatch-running'],
    dependencies: [],
    metadata: { outcome: 'done', summary: 'built it', handoff: 'nothing left', tests_touched: '[]', ac_evidence: JSON.stringify(evidence) },
  };
}

function backend(issue: Issue): VerifyBackend {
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
  async changedFiles() {
    return [{ path: 'src/dispatch/verify.ts', status: 'added' }];
  },
  async addedLines() {
    return [];
  },
  async removedLines() {
    return [];
  },
  async run() {
    return { exitCode: 0, output: '' };
  },
};

const OPTS = { commands: ['npm run compile', 'npm test'] };

const EVIDENCE = [
  { criterion: 1, met: true, evidence: 'afterMergeVerify.test.ts passes' },
  { criterion: 2, met: true, evidence: 'ran the demo', review: 'judge docs/demos/bw-am/badge.png' },
  { criterion: 3, met: true, evidence: 'the VSIX builds', after_merge: 'Reinstall the VSIX; the badge shows in the status bar' },
];

const AFTER_MERGE_EVIDENCE = [
  { criterion: 1, met: true, evidence: 'afterMergeVerify.test.ts passes' },
  { criterion: 2, met: true, evidence: 'the VSIX builds', after_merge: 'Reinstall the VSIX; the badge shows' },
  { criterion: 3, met: true, evidence: 'the window reloads', after_merge: 'Reload the window; the cockpit opens' },
];

suite('After-merge criteria pass verify and show on the Merge review panel (bw-uvke.18)', () => {
  test('AC1: verify moves a bead whose only human-pending criteria are [after-merge] to dispatch-needs-merge', async () => {
    const issue = bead(AFTER_MERGE_ONLY, AFTER_MERGE_EVIDENCE);
    const r = await verifyBead('bw-am', backend(issue), workspace, OPTS);
    assert.strictEqual(r.passed, true, r.reason);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(
      (issue.labels ?? []).filter((l) => l.startsWith('dispatch-')),
      ['dispatch-needs-merge'],
    );
    assert.strictEqual(r.awaiting_review, undefined, 'an after-merge criterion is not a [review] criterion');
    assert.deepStrictEqual(r.awaiting_after_merge, [2, 3]);
    assert.deepStrictEqual(JSON.parse(String(issue.metadata?.verify)).awaiting_after_merge, [2, 3]);
  });

  test('AC1: an [after-merge] entry without after_merge, or a plain entry carrying it, fails verify', async () => {
    const bare = AFTER_MERGE_EVIDENCE.map((e) => ({ ...e, after_merge: undefined }));
    const f = await verifyBead('bw-am', backend(bead(AFTER_MERGE_ONLY, bare)), workspace, OPTS);
    assert.strictEqual(f.label, 'dispatch-waiting');
    assert.match(f.reason ?? '', /criterion 2.*after-merge/);

    const extra = AFTER_MERGE_EVIDENCE.map((e) => (e.criterion === 1 ? { ...e, after_merge: 'x' } : e));
    const g = await verifyBead('bw-am', backend(bead(AFTER_MERGE_ONLY, extra)), workspace, OPTS);
    assert.strictEqual(g.label, 'dispatch-waiting');
  });

  test('AC2: the Merge review panel lists the [after-merge] criteria under "After merge, the user will need to", apart from "Awaiting the user’s review"', async () => {
    const issue = bead(CRITERIA, EVIDENCE);
    await verifyBead('bw-am', backend(issue), workspace, OPTS);
    const html = renderDecisionPanel({ kind: 'ready', issue, demoMedia: [] }, undefined);
    const heading = html.indexOf('After merge, the user will need to');
    assert.ok(heading >= 0, 'the heading is missing');
    const section = html.slice(heading);
    assert.match(section, /Reinstall the VSIX; the badge shows in the status bar/);
    assert.match(section, /reinstall the extension from the VSIX/);
    assert.ok(!section.slice(0, section.indexOf('</ul>')).includes('screenshot shows the badge'), 'a [review] criterion is not listed under After merge');
  });

  test('AC2: a bead with no [after-merge] criteria has no After merge heading, on the panel or the bead page', () => {
    const issue = bead('A\nB', [
      { criterion: 1, met: true, evidence: 'x' },
      { criterion: 2, met: true, evidence: 'y' },
    ]);
    assert.ok(!renderDecisionPanel({ kind: 'ready', issue, demoMedia: [] }, undefined).includes('After merge, the user will need to'));
    assert.ok(!renderBeadPanel({ kind: 'bead', issue }).includes('After merge, the user will need to'));
  });

  test('AC2: the bead page handoff lists them under its own heading beside "Awaiting the user’s review"', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: bead(CRITERIA, EVIDENCE) });
    /** One list, from its heading to its end; fails when the page has no such heading. */
    const listUnder = (heading: string): string => {
      const start = html.indexOf(`<h3>${heading}</h3>`);
      assert.ok(start >= 0, `the "${heading}" heading is missing`);
      return html.slice(start, html.indexOf('</ul>', start));
    };
    const review = listUnder('Awaiting the user’s review');
    assert.match(review, /screenshot shows the badge/);
    assert.match(review, /judge docs\/demos\/bw-am\//);
    assert.ok(!review.includes('reinstall the extension'), 'an [after-merge] criterion is not listed for review');
    const after = listUnder('After merge, the user will need to');
    assert.match(after, /reinstall the extension from the VSIX/);
    assert.match(after, /Reinstall the VSIX; the badge shows in the status bar/);
    assert.ok(!after.includes('screenshot shows the badge'), 'a [review] criterion is not listed under After merge');
  });
});
