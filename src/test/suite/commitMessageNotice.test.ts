import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../backend/types';
import { buildLifecycle } from '../../gates/lifecycleModel';
import { effectiveForScope } from '../../gates/scope';
import { projectSettingsPath } from '../../settings/projectSettings';
import { renderDecisionPanel, type DecisionData } from '../../views/decisionHtml';
import { renderGatesPage } from '../../views/gatesHtml';

/** bw-fhcx: what goes into a merged bead's commit message is shown at Ready to merge and where the Merge gate is set. */
const bead = (): Issue => ({
  id: 'bw-x',
  title: 'Title',
  status: 'in_progress',
  priority: 2,
  issueType: 'task',
  dependencies: [],
  acceptanceCriteria: '1. it works',
  labels: ['dispatch-needs-merge'],
  metadata: { outcome: 'done', summary: 'What <was> built' },
});

suite('commit message notices (bw-fhcx)', () => {
  const ready = (over: Partial<DecisionData> = {}): string => renderDecisionPanel({ kind: 'ready', issue: bead(), demoMedia: [], ...over } as DecisionData, undefined);

  test('AC2: with Stealth off, Ready to merge shows the summary as editable text and says it and the criteria go into the commit message', () => {
    const html = ready({ summaryEditable: true });
    assert.match(html, /<textarea id="summary-edit"[^>]*>What &lt;was&gt; built<\/textarea>/);
    assert.match(html, /go into the commit message/);
    assert.match(html, /acceptance criteria/);
  });

  test('AC2: the criteria themselves stay read-only', () => {
    const html = ready({ summaryEditable: true });
    assert.doesNotMatch(html, /<textarea[^>]*>[^<]*it works/);
  });

  test('AC5: with Stealth on, the summary is editable too, shown with bead ids and Beadweaver removed, and the notice says so', () => {
    const issue = bead();
    issue.metadata = { ...issue.metadata, summary: 'Built it for bw-x in Beadweaver' };
    const html = renderDecisionPanel({ kind: 'ready', issue, demoMedia: [], summaryEditable: true, stealth: true } as DecisionData, undefined);
    assert.match(html, /<textarea id="summary-edit"[^>]*>Built it for in<\/textarea>/);
    assert.match(html, /every bead id and any mention of Beadweaver removed/);
  });

  test('AC5: the user can choose to send nothing: the box is ticked by default and unticked once commit_body is none', () => {
    assert.match(ready({ summaryEditable: true }), /id="commit-include" checked/);
    const issue = bead();
    issue.metadata = { ...issue.metadata, commit_body: 'none' };
    assert.doesNotMatch(renderDecisionPanel({ kind: 'ready', issue, demoMedia: [], summaryEditable: true } as DecisionData, undefined), /id="commit-include" checked/);
  });

  test('the Stuck screen offers no summary editor', () => {
    const html = renderDecisionPanel({ kind: 'failed', issue: bead(), demoMedia: [], summaryEditable: true } as DecisionData, undefined);
    assert.doesNotMatch(html, /summary-edit/);
  });

  suite('gates page', () => {
    let root: string;
    const write = (file: string, value: unknown): void => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(value));
    };
    setup(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-commit-note-'));
      fs.mkdirSync(path.join(root, 'repo'));
    });
    teardown(() => {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const page = (mode: string): string => {
      write(projectSettingsPath(path.join(root, 'home'), 'proj'), { gates: { merge: { entries: [{ type: 'human', mode, ...(mode === 'sampled' ? { sample: 4 } : {}) }] } } });
      const eff = effectiveForScope({ home: path.join(root, 'home'), name: 'proj', repoRoot: path.join(root, 'repo'), showRepo: () => undefined }, 'project', []);
      return renderGatesPage(buildLifecycle(undefined, eff), {});
    };

    test('AC4: merge without approval (automatic, review after, sampled) says the criteria and summary go into commits unread', () => {
      for (const mode of ['automatic', 'human-after', 'sampled']) {
        assert.match(page(mode), /data-commit-note[^>]*>[^<]*without the user reading them first/, mode);
      }
    });

    test('AC4: approval before merge shows no such note', () => {
      assert.doesNotMatch(page('human-before'), /data-commit-note/);
    });
  });
});
