import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { FilesChanged } from '../../../dispatch/filesChanged';
import { DecisionPanel } from '../../../views/decisionPanel';
import { GIT_CONTENT_SCHEME } from '../../../views/gitContent';
import { settledAt } from '../waitFor';

const READY: Issue = { id: 'bw-d', title: 'T', status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], labels: ['dispatch-needs-merge'], acceptanceCriteria: '1. works' };

const FILES: FilesChanged = {
  kind: 'files',
  total: { files: 3, added: 3, removed: 2 },
  conflicts: [],
  left: 'target1',
  right: 'tree1234',
  bead: 'beadtip1',
  files: [
    { path: 'src/mod.ts', status: 'modified', added: 1, removed: 1, binary: false, conflict: false },
    { path: 'src/new.ts', status: 'added', added: 1, removed: 0, binary: false, conflict: false },
    { path: 'src/gone.ts', status: 'deleted', added: 0, removed: 1, binary: false, conflict: false },
  ],
};

suite('open file diff (bw-xjhp.7): the decision page opens what Merge will change', () => {
  const panels: DecisionPanel[] = [];
  teardown(() => panels.splice(0).forEach((p) => p.panel.dispose()));

  async function open() {
    const diffs: Array<{ left: vscode.Uri; right: vscode.Uri; title: string }> = [];
    const opened: vscode.Uri[] = [];
    const reports: string[] = [];
    const actions = new Proxy({}, { get: () => async () => ({}) }) as never;
    const p = DecisionPanel.show(
      READY.id,
      {
        backend: { show: async () => READY },
        actions,
        report: (m) => reports.push(m),
        filesChanged: async () => FILES,
        openDiff: async (left, right, title) => void diffs.push({ left, right, title }),
        openFile: async (u) => void opened.push(u),
      },
      new vscode.EventEmitter<void>().event,
    );
    panels.push(p);
    await settledAt(() => p.panel.webview.html.includes('src/mod.ts'), true);
    return { p, diffs, opened, reports };
  }

  test('open file diff: a modified row posts its path and opens the target against the merge result', async () => {
    const { p, diffs } = await open();
    assert.ok(p.panel.webview.html.includes('data-path="src/mod.ts"'), 'the row links its path');
    await p.handleMessage({ type: 'openFile', path: 'src/mod.ts' });
    assert.strictEqual(diffs.length, 1);
    assert.strictEqual(diffs[0].left.scheme, GIT_CONTENT_SCHEME);
    assert.deepStrictEqual([diffs[0].left.query, diffs[0].right.query, diffs[0].left.path], ['target1', 'tree1234', '/src/mod.ts']);
  });

  test('open file diff: a deleted file opens the target\'s version read-only; a new one opens in the normal editor path', async () => {
    const { p, diffs, opened, reports } = await open();
    await p.handleMessage({ type: 'openFile', path: 'src/gone.ts' });
    assert.deepStrictEqual(opened.map((u) => [u.scheme, u.query]), [[GIT_CONTENT_SCHEME, 'target1']]);
    await p.handleMessage({ type: 'openFile', path: 'src/new.ts' });
    assert.strictEqual(diffs.length, 0, 'no diff for a new file');
    assert.strictEqual(opened.length, 1, 'a new file is not served from git');
    assert.ok(reports.some((r) => r.startsWith('Not opened')), 'it takes the worktree route, which reports a missing file');
  });

  test('open file diff: a link in the agent\'s text posts the same message, so it opens the same diff', async () => {
    const { p, diffs } = await open();
    await p.handleMessage({ type: 'openFile', path: 'src/mod.ts', line: 4 });
    assert.strictEqual(diffs.length, 1);
  });
});
