import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { BeadFieldDocs, BeadFieldDocsBackend, BeadFieldDocsUi, beadFieldUri } from '../../../views/beadFieldDocs';
import { createIssueThenOpenDescription } from '../../../views/issueCommands';
import { CreateIssuePrompts, IssueActions, IssueActionsBackend, IssueActionsUi } from '../../../views/issueActions';

interface Manifest {
  contributes: {
    commands: { command: string }[];
    menus: {
      commandPalette?: { command: string; when?: string }[];
      'view/item/context': { command: string; when: string; group: string }[];
      'webview/context'?: { command: string; when: string; group?: string }[];
      'editor/title'?: { command: string; when: string; group?: string }[];
    };
  };
}

// out/test/suite/views -> repo root
const manifest: Manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));

const COMMANDS = ['beadweaver.setIssueParent', 'beadweaver.addIssueDependency', 'beadweaver.removeIssueDependency'];

suite('issue menus', () => {
  test('Set Parent, Add Dependency and Remove Dependency are contributed commands', () => {
    const contributed = manifest.contributes.commands.map((c) => c.command);
    const missing = COMMANDS.filter((c) => !contributed.includes(c));
    assert.deepStrictEqual(missing, [], `missing from contributes.commands: ${missing.join(', ')}`);
  });

  test('each is offered on Issues tree items', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const missing = COMMANDS.filter((c) => !itemMenu.some((m) => m.command === c && m.when.includes('beadweaver.issues') && m.when.includes('issue\\.')));
    assert.deepStrictEqual(missing, [], `missing a view/item/context entry for Issues tree items: ${missing.join(', ')}`);
  });

  test('each is available from the command palette (not excluded with a "false" when-clause)', () => {
    const excluded = (manifest.contributes.menus.commandPalette ?? []).filter((m) => m.when === 'false').map((m) => m.command);
    const stillExcluded = COMMANDS.filter((c) => excluded.includes(c));
    assert.deepStrictEqual(stillExcluded, [], `excluded from the command palette: ${stillExcluded.join(', ')}`);
  });

  test('Delete Bead... is a contributed command', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'beadweaver.deleteIssue');
    assert.ok(command, 'beadweaver.deleteIssue is in contributes.commands');
  });

  test('Delete Bead... is offered on Issues tree items', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const entry = itemMenu.find((m) => m.command === 'beadweaver.deleteIssue');
    assert.ok(entry, 'beadweaver.deleteIssue is in view/item/context');
    assert.strictEqual(entry!.when, 'view == beadweaver.issues && viewItem =~ /^issue\\./');
  });

  test('Delete Bead... is not excluded from the command palette', () => {
    const paletteExclusions = manifest.contributes.menus.commandPalette ?? [];
    assert.ok(
      !paletteExclusions.some((m) => m.command === 'beadweaver.deleteIssue' && m.when === 'false'),
      'no commandPalette entry hides beadweaver.deleteIssue, so it stays visible there',
    );
  });

  test('New Child Bead... is a contributed command', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'beadweaver.newChildBead');
    assert.ok(command, 'beadweaver.newChildBead is in contributes.commands');
  });

  test('New Child Bead... is contributed on epic items only', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const entry = itemMenu.find((m) => m.command === 'beadweaver.newChildBead');
    assert.ok(entry, 'beadweaver.newChildBead is in view/item/context');
    assert.ok(entry!.when.includes('beadweaver.issues'), entry!.when);
    // Extract the `viewItem =~ /PATTERN/` regex and check it against the contextValue strings
    // issuesTree.ts actually produces (`issue.<status>` plain, `issue.<status>.epic` for epics).
    const match = entry!.when.match(/viewItem\s*=~\s*\/(.*)\//);
    assert.ok(match, `expected a viewItem =~ /.../ regex clause: ${entry!.when}`);
    const pattern = new RegExp(match![1]);
    for (const status of ['open', 'closed', 'deferred']) {
      assert.ok(!pattern.test(`issue.${status}`), `must not match a plain issue.${status} row`);
      assert.ok(pattern.test(`issue.${status}.epic`), `must match an epic's issue.${status}.epic row`);
    }
  });

  test('Close Issue and Undefer Issue still match an epic row (the `.epic` contextValue suffix does not hide them)', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const close = itemMenu.find((m) => m.command === 'beadweaver.closeIssue');
    const undefer = itemMenu.find((m) => m.command === 'beadweaver.undeferIssue');
    assert.ok(close && undefer, 'both entries exist');
    const closePattern = new RegExp(close!.when.match(/viewItem\s*=~\s*\/(.*)\//)![1]);
    const undeferPattern = new RegExp(undefer!.when.match(/viewItem\s*=~\s*\/(.*)\//)![1]);
    assert.ok(closePattern.test('issue.open') && closePattern.test('issue.open.epic'));
    assert.ok(!closePattern.test('issue.closed') && !closePattern.test('issue.deferred'));
    assert.ok(undeferPattern.test('issue.deferred') && undeferPattern.test('issue.deferred.epic'));
    assert.ok(!undeferPattern.test('issue.open') && !undeferPattern.test('issue.closed'));
  });

  test('Edit Bead… (bw-yzwf.9) is a contributed command, reachable from the palette', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'beadweaver.editBead');
    assert.ok(command, 'beadweaver.editBead is in contributes.commands');
    const excluded = (manifest.contributes.menus.commandPalette ?? []).find((m) => m.command === 'beadweaver.editBead' && m.when === 'false');
    assert.strictEqual(excluded, undefined, 'beadweaver.editBead must be reachable from the palette');
  });

  test('Edit Bead… is offered on Issues, Needs You, Sessions, Queue and Epics bead items, not on their group rows', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const entry = itemMenu.find((m) => m.command === 'beadweaver.editBead');
    assert.ok(entry, 'beadweaver.editBead is in view/item/context');
    for (const view of ['beadweaver.issues', 'beadweaver.needsYou', 'beadweaver.sessions', 'beadweaver.queue', 'beadweaver.epics']) {
      assert.ok(entry!.when.includes(view), `${entry!.when} does not mention ${view}`);
    }
    assert.ok(entry!.when.includes('viewItem != epicBand') && entry!.when.includes('viewItem != statusGroup'), 'group rows (epicBand, statusGroup) are excluded');
  });

  test('Edit Bead… is offered on Issues list rows, the Dispatch panel and every other Beadweaver webview (webview/context)', () => {
    const entries = manifest.contributes.menus['webview/context'] ?? [];
    const entry = entries.find((m) => m.command === 'beadweaver.editBead');
    assert.ok(entry, 'beadweaver.editBead is in webview/context');
    assert.ok(entry!.when.includes("webviewSection == 'bead'"), entry!.when);
    const rx = new RegExp(/webviewId =~ \/(.+?)\/ &&/.exec(entry!.when)![1]);
    for (const id of ['beadweaver.issuesList', 'beadweaver.dispatch', 'beadweaver.dispatchStrip', 'beadweaver.bead', 'beadweaver.drafts', 'beadweaver.planning']) {
      assert.ok(rx.test(id), `${entry!.when} does not match ${id}`);
    }
  });

  test('Edit Bead… is an editor/title button on the bead panel tab', () => {
    const entries = manifest.contributes.menus['editor/title'] ?? [];
    const entry = entries.find((m) => m.command === 'beadweaver.editBead');
    assert.ok(entry, 'beadweaver.editBead is in editor/title');
    assert.strictEqual(entry!.when, "activeWebviewPanelId == 'beadweaver.bead'");
  });

  test('Reopen Issue… and Add Comment… (bw-yzwf.9) are contributed commands, reachable from the palette', () => {
    for (const command of ['beadweaver.reopenIssue', 'beadweaver.addIssueComment']) {
      assert.ok(manifest.contributes.commands.some((c) => c.command === command), `${command} is in contributes.commands`);
      const excluded = (manifest.contributes.menus.commandPalette ?? []).find((m) => m.command === command && m.when === 'false');
      assert.strictEqual(excluded, undefined, `${command} must be reachable from the palette`);
    }
  });
});

/** A fresh scheme per test: a scheme can only be registered once, and the real extension (also active in this host) already owns `beadweaver-bead`. */
let schemeCounter = 0;
const nextScheme = () => `bw-test-create-issue-${++schemeCounter}`;

const stubPrompts: CreateIssuePrompts = {
  title: async () => 'A new bead',
  issueType: async () => 'task',
  priority: async () => 2,
  description: async () => '',
  parent: async () => ({ parent: undefined }),
  labels: async () => [],
};

function fakeIssueActionsBackend(created: Issue): { backend: IssueActionsBackend; show: BeadFieldDocsBackend } {
  const backend: IssueActionsBackend = {
    create: async () => created,
    setStatus: async () => {},
    setPriority: async () => {},
    setIssueType: async () => {},
    setAssignee: async () => {},
    close: async () => {},
    undefer: async () => {},
    reopen: async () => {},
    addComment: async () => {},
    addLabel: async () => {},
    removeLabel: async () => {},
    setParent: async () => {},
    addDependency: async () => {},
    removeDependency: async () => {},
    dependents: async () => [],
    delete: async () => {},
    updateText: async () => {},
  };
  const show: BeadFieldDocsBackend = { show: async (id) => (id === created.id ? created : Promise.reject(new Error(`not found: ${id}`))) };
  return { backend, show };
}

suite('createIssue', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));

  test('after create, the new bead\'s Description field document is the active editor', async () => {
    const created: Issue = { id: 'bw-new1', title: 'A new bead', status: 'open', priority: 2, issueType: 'task', dependencies: [] };
    const { backend, show } = fakeIssueActionsBackend(created);
    const ui: IssueActionsUi = { confirm: async () => true };
    const actions = new IssueActions({ backend, ui, refresh: () => {} });
    const docsUi: BeadFieldDocsUi = { resolveConflict: async () => 'cancel', showDiff: async () => {}, showError: () => {} };
    const scheme = nextScheme();
    const provider = new BeadFieldDocs(show, actions, docsUi, scheme);
    const registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
    try {
      const r = await createIssueThenOpenDescription(stubPrompts, {}, actions, provider);
      assert.deepStrictEqual(r, { ok: true, issue: created });
      const expectedUri = beadFieldUri(created.id, 'description', scheme);
      assert.strictEqual(vscode.window.activeTextEditor?.document.uri.toString(), expectedUri.toString());
    } finally {
      registration.dispose();
    }
  });
});
