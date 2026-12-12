import * as assert from 'assert';
import * as vscode from 'vscode';
import type { Issue, IssueBackend } from '../../../backend/types';
import { BeadPanel, BEAD_PANEL_VIEW_TYPE, type BeadPanelActionsDeps } from '../../../views/beadPanel';

/** Polls `read` until `done` holds for its value or 5 s pass, then returns the last value read. */
async function until<T>(read: () => T, done: (v: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5000;
  let value = read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
    value = read();
  }
  return value;
}

// bw-vezu AC3: Show All Runs for This Bead on a Checks row opens that bead's panel at the Runs list.

const issue = (id: string): Issue => ({ id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [] });
const backendOf = (show: (id: string) => Promise<Issue>): IssueBackend =>
  ({ list: async () => [], show, comments: async () => [], dependents: async () => [] }) as unknown as IssueBackend;
const deps: BeadPanelActionsDeps = {
  backend: {} as BeadPanelActionsDeps['backend'],
  refresh: () => {},
  runs: async () => ({ records: [], covered: new Set<string>() }),
};

suite('show all runs for this bead (bw-vezu)', () => {
  const panels: BeadPanel[] = [];
  setup(async function () {
    this.timeout(30000);
    await vscode.extensions.getExtension('george-holt.beadweaver')?.activate();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
  teardown(() => {
    panels.splice(0).forEach((p) => p.panel.dispose());
    return vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('the Checks row verb is contributed and registered', async () => {
    const contributed = (vscode.extensions.all.flatMap((e) => (e.packageJSON?.contributes?.commands ?? []) as { command: string; title: string }[])).find((c) => c.command === 'beadweaver.showBeadRuns');
    assert.strictEqual(contributed?.title, 'Show All Runs for This Bead');
    assert.ok((await vscode.commands.getCommands(true)).includes('beadweaver.showBeadRuns'), 'the command is registered');
  });

  test('a panel told to show runs draws with the Runs list focused', async () => {
    const ev = new vscode.EventEmitter<void>();
    const panel = BeadPanel.show('bw-vezu1', () => backendOf(async (id) => issue(id)), ev.event, deps);
    panels.push(panel);
    panel.showRuns();
    const html = await until(() => panel.panel.webview.html, (h) => h.includes('id="runs"'));
    assert.match(html, /<h2 id="runs" data-focus="1">Runs<\/h2>/, 'the page opens scrolled to the list');
  });

  test('the command opens the bead named by the row, at the Runs list', async () => {
    await vscode.commands.executeCommand('beadweaver.showBeadRuns', { bead: 'bw-zzzz', kind: 'Build and tests' });
    // The extension is a separate bundle (dist/), so its panels are found by their tab, not through this file's own BeadPanel class.
    const beadTabs = (): string[] =>
      vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(BEAD_PANEL_VIEW_TYPE)).map((t) => t.label);
    const labels = await until(beadTabs, (l) => l.includes('bw-zzzz'));
    assert.ok(labels.includes('bw-zzzz'), `the bead's panel is open (tabs: ${labels.join(', ')})`);  });

  test('a row with no bead does nothing', async () => {
    await vscode.commands.executeCommand('beadweaver.showBeadRuns', { kind: 'Scheduled check' });
    await vscode.commands.executeCommand('beadweaver.showBeadRuns');
    const beadTabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(BEAD_PANEL_VIEW_TYPE)).map((t) => t.label);
    assert.deepStrictEqual(beadTabs, [], 'no bead panel opens for a row that names no bead');
  });
});
