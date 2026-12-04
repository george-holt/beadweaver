import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { CloseoutBundle, gatherEvidenceFromMain, RawBead, sourceFromBeads } from '../../../closeout/evidence';
import { CloseoutPanel } from '../../../views/closeoutPanel';
import { DecisionActions, DecisionPanel } from '../../../views/decisionPanel';
import { fakeMainFiles } from '../../fakes/fakeMainFiles';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

/** The main ref has the merged child's demo and a spec page; the main checkout's branch (`checkout`) has neither. */
const ON_MAIN = {
  'docs/demos/fx-epic.1/render.png': 'png-from-main',
  'docs/demos/fx-epic.1/README.md': '# demo from main\n',
  'docs/design/widgets.md': '# Widgets\n\n## Export *(not built)*\n',
};

const noActions = new Proxy({}, { get: () => async () => ({}) }) as unknown as DecisionActions;

suite('evidence from main (bw-axzc.2)', () => {
  let checkout: string;
  setup(() => {
    checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-axzc2-'));
    fs.mkdirSync(path.join(checkout, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(checkout, 'docs', 'only-on-this-branch.md'), 'branch\n');
  });
  teardown(() => fs.rmSync(checkout, { recursive: true, force: true }));

  const beads = (): RawBead[] => [
    { id: 'fx-epic', title: 'Epic', status: 'open', issue_type: 'epic', description: 'Spec: docs/design/widgets.md.', acceptance_criteria: '1. Widgets render' },
    { id: 'fx-epic.1', title: 'Render (AC1)', status: 'closed', parent: 'fx-epic', metadata: { merged_commit: SHA } },
    {
      id: 'fx-epic.2',
      title: 'Not merged (AC1)',
      status: 'in_progress',
      parent: 'fx-epic',
      metadata: { git_worktree_path: path.join(checkout, 'wt') },
    },
  ];

  test('the close-out bundle reads a merged child\'s demo and the spec page from main, not the checked-out branch', async () => {
    fs.mkdirSync(path.join(checkout, 'wt', 'docs', 'demos', 'fx-epic.2'), { recursive: true });
    fs.writeFileSync(path.join(checkout, 'wt', 'docs', 'demos', 'fx-epic.2', 'own.png'), 'wt');
    const main = fakeMainFiles(ON_MAIN);
    try {
      const b = await gatherEvidenceFromMain('fx-epic', sourceFromBeads(beads()), { repoRoot: checkout, mainFiles: main });
      const [merged, unmerged] = b.criteria[0].children;
      assert.deepStrictEqual(merged.demoMedia, ['docs/demos/fx-epic.1/render.png'], 'merged: from main (the checkout has no docs/demos)');
      assert.deepStrictEqual(unmerged.demoMedia, ['docs/demos/fx-epic.2/own.png'], 'unmerged: still its own worktree');
      assert.deepStrictEqual(b.notBuilt, [{ page: 'docs/design/widgets.md', line: 3, text: '## Export *(not built)*' }], 'the spec page is main\'s');
    } finally {
      main.dispose();
    }
  });

  test('the decision panel resolves a merged bead\'s evidence from main and an unmerged one\'s from its worktree', async () => {
    fs.mkdirSync(path.join(checkout, 'wt', 'docs', 'design'), { recursive: true });
    fs.writeFileSync(path.join(checkout, 'wt', 'docs', 'design', 'widgets.md'), 'worktree copy\n');
    const main = fakeMainFiles(ON_MAIN);
    const panels: DecisionPanel[] = [];
    const open = async (id: string, metadata: Record<string, unknown>) => {
      const issue: Issue = {
        id,
        title: id,
        status: 'in_progress',
        priority: 1,
        issueType: 'task',
        dependencies: [],
        labels: ['dispatch-needs-merge'],
        acceptanceCriteria: '1. it works',
        metadata: { ...metadata, ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'see docs/design/widgets.md and docs/demos/fx-epic.1/README.md' }]) },
      };
      const opened: string[] = [];
      const p = DecisionPanel.show(
        id,
        { backend: { show: async () => issue }, actions: noActions, report: () => undefined, repoRoot: () => checkout, mainFiles: () => main, openFile: async (uri) => void opened.push(uri.fsPath) },
        new vscode.EventEmitter<void>().event,
      );
      panels.push(p);
      await sleep(80);
      return { p, opened };
    };
    try {
      const merged = await open('fx-merged', { merged_commit: SHA, git_worktree_path: path.join(checkout, 'wt') });
      assert.ok(merged.p.panel.webview.html.includes('data-path="docs/design/widgets.md"'), 'the page main has is linked');
      await merged.p.handleMessage({ type: 'openFile', path: 'docs/design/widgets.md' });
      assert.strictEqual(fs.readFileSync(merged.opened[0], 'utf8'), ON_MAIN['docs/design/widgets.md'], "merged: opens main's version, not the worktree's or the checkout's");

      const unmerged = await open('fx-unmerged', { git_worktree_path: path.join(checkout, 'wt') });
      await unmerged.p.handleMessage({ type: 'openFile', path: 'docs/design/widgets.md' });
      assert.strictEqual(fs.readFileSync(unmerged.opened[0], 'utf8'), 'worktree copy\n', 'unmerged: its own worktree');
    } finally {
      panels.forEach((p) => p.panel.dispose());
      main.dispose();
    }
  });

  test('Reveal and Copy full path on a file only on main give a readable copy of main\'s version', async () => {
    const main = fakeMainFiles(ON_MAIN);
    const reports: string[] = [];
    const revealed: string[] = [];
    const copied: string[] = [];
    const bundle: CloseoutBundle = {
      version: 1,
      generatedAt: '2026-10-31T00:00:00.000Z',
      epic: { id: 'fx-copy', title: 'Epic', status: 'open' },
      criteria: [{ n: null, status: 'unspecified', text: '', children: [], deferredFollowUps: [] }],
      unmapped: [],
      openFollowUps: [],
      notBuilt: [{ page: 'docs/design/widgets.md', line: 3, text: '## Export *(not built)*' }],
    };
    const p = CloseoutPanel.show('fx-copy', {
      gather: async () => bundle,
      repoRoot: () => checkout,
      mainFiles: () => main,
      report: (m) => reports.push(m),
      revealInOS: async (uri) => void revealed.push(uri.fsPath),
      copyText: async (text) => void copied.push(text),
    });
    try {
      await p.rendered;
      assert.ok(p.panel.webview.html.includes('data-act="reveal" data-path="docs/design/widgets.md"'), 'Reveal is offered for a path only on main');
      await p.handleMessage({ type: 'revealPath', path: 'docs/design/widgets.md' });
      await p.handleMessage({ type: 'copyPath', path: 'docs/design/widgets.md' });
      await p.handleMessage({ type: 'copyPath', path: 'docs/demos/fx-epic.1' });
      assert.strictEqual(copied.length, 2);
      for (const file of [copied[0], revealed[0]]) {
        assert.ok(fs.existsSync(file), `${file} exists`);
      }
      assert.strictEqual(fs.readFileSync(copied[0], 'utf8'), ON_MAIN['docs/design/widgets.md']);
      assert.ok(fs.existsSync(path.join(copied[1], 'render.png')), 'a folder on main is copied whole');
      assert.ok(!copied[0].startsWith(checkout), 'the copy is not under the checkout');

      await p.handleMessage({ type: 'copyPath', path: 'docs/design/missing.md' });
      assert.ok(reports.some((r) => r.startsWith('Not copied: docs/design/missing.md')), reports.join('\n'));
      assert.strictEqual(copied.length, 2, 'a path on neither main nor the checkout is not copied');
    } finally {
      p.panel.dispose();
      main.dispose();
    }
  });
});
