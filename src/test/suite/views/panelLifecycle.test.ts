import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { BEAD_MENU } from '../../../views/beadContext';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

/** Every `webview/context` entry for `command`, scoped to bead rows of a Beadweaver webview (same filter
 * `actionCatalogue.test.ts` and `beadContext.test.ts` use). */
function beadRowEntries(command: string): { command: string; when: string; group?: string }[] {
  return (manifest.contributes.menus['webview/context'] as { command: string; when: string; group?: string }[]).filter(
    (e) => e.command === command && e.when.includes("webviewSection == 'bead'"),
  );
}

function sidebarTreeHasIt(command: string): boolean {
  return (manifest.contributes.menus['view/item/context'] as { command: string }[]).some((e) => e.command === command);
}

function harness(issues: Issue[] = syntheticIssues()) {
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => PREFS,
  );
  const executed: Array<{ command: string; args: unknown[] }> = [];
  let lastLook: number | undefined;
  const deps: DispatchPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(__dirname),
    execute: async (command, ...args) => void executed.push({ command, args }),
    reveal: async () => true,
    reorderEpic: async () => ({ ok: true }),
    resetEpicOrder: async () => ({ ok: true }),
    lastLookAt: { get: () => lastLook, set: (ms) => (lastLook = ms) },
  };
  return { store, deps, executed };
}

async function opened(h = harness()) {
  await h.store.refresh();
  const panel = DispatchPanel.show(h.deps);
  await panel.handleMessage({ type: 'ready' });
  return { ...h, panel };
}

async function settle(): Promise<void> {
  DispatchPanel.current?.panel.dispose();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

suite('panelLifecycle: the Dispatch panel offers the sidebar\'s create/close/undefer/new-child/delete and the ranking-mode toggle (bw-eazq.3)', () => {
  teardown(settle);

  // Close Issue…, Undefer Issue, New Child Bead… and Delete Bead… reach the panel through the same mechanism
  // the shared lifecycle verbs already use: a `webview/context` entry (`BEAD_MENU` in beadContext.ts), scoped
  // to a bead row (`webviewSection == 'bead'`). VS Code runs the command directly against the clicked row's
  // BeadContext -- there is no page-side message to route, and no separate panel command: it is the exact
  // `beadweaver.*` command the sidebar's All Issues tree already runs (issueCommands.ts).

  test('Close Issue…: offered on a bead row of every Beadweaver webview, routed to the same command as All Issues', () => {
    assert.ok(sidebarTreeHasIt('beadweaver.closeIssue'), 'premise: the sidebar still offers it');
    assert.ok(BEAD_MENU.some((m) => m.command === 'beadweaver.closeIssue'), 'not in BEAD_MENU');
    const entries = beadRowEntries('beadweaver.closeIssue');
    assert.ok(entries.length > 0, 'no webview/context entry scoped to a bead row');
  });

  test('Undefer Issue: offered on a deferred bead row, routed to the same command as All Issues', () => {
    assert.ok(sidebarTreeHasIt('beadweaver.undeferIssue'), 'premise: the sidebar still offers it');
    const item = BEAD_MENU.find((m) => m.command === 'beadweaver.undeferIssue');
    assert.ok(item, 'not in BEAD_MENU');
    assert.deepStrictEqual(item!.states, ['deferred']);
    const entries = beadRowEntries('beadweaver.undeferIssue');
    assert.ok(entries.length > 0, 'no webview/context entry scoped to a bead row');
    assert.ok(entries.every((e) => /beadState =~ \/\^\(deferred\)\$\//.test(e.when)), 'should be gated on the deferred state');
  });

  test('New Child Bead…: offered on an epic row, routed to the same command as All Issues', () => {
    assert.ok(sidebarTreeHasIt('beadweaver.newChildBead'), 'premise: the sidebar still offers it');
    const item = BEAD_MENU.find((m) => m.command === 'beadweaver.newChildBead');
    assert.ok(item, 'not in BEAD_MENU');
    assert.strictEqual(item!.epic, true);
    const entries = beadRowEntries('beadweaver.newChildBead');
    assert.ok(entries.length > 0, 'no webview/context entry scoped to a bead row');
    assert.ok(entries.every((e) => /&&\s*beadEpic$/.test(e.when)), 'should be gated on an epic row, not a state');
  });

  test('Delete Bead…: offered on a bead or epic row, routed to the same command as All Issues', () => {
    assert.ok(sidebarTreeHasIt('beadweaver.deleteIssue'), 'premise: the sidebar still offers it');
    assert.ok(BEAD_MENU.some((m) => m.command === 'beadweaver.deleteIssue'), 'not in BEAD_MENU');
    const entries = beadRowEntries('beadweaver.deleteIssue');
    assert.ok(entries.length > 0, 'no webview/context entry scoped to a bead row');
  });

  // Create Issue… and Toggle Ranking Mode are not bead-row actions (they carry no bead id): the sidebar
  // reaches them from its `view/title` toolbar, so the panel's equivalent is a header control that posts a
  // message `dispatchPanel.ts` routes to the exact same command.

  test('Create Issue…: a header control in the panel runs the same command the sidebar\'s toolbar does', async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'createIssue' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.createIssue', args: [] }]);
  });

  test('Toggle Ranking Mode: a header control beside Reset to suggested runs the same command the sidebar\'s toolbar does', async () => {
    const { panel, executed } = await opened();
    await panel.handleMessage({ type: 'toggleRankingMode' });
    assert.deepStrictEqual(executed, [{ command: 'beadweaver.toggleRankingMode', args: [] }]);
  });

  test('the page itself posts createIssue from a header control, and toggleRankingMode beside Reset to suggested', () => {
    const componentsSrc = fs.readFileSync(path.join(ROOT, 'webview', 'dispatch', 'components.tsx'), 'utf8');
    const indexSrc = fs.readFileSync(path.join(ROOT, 'webview', 'dispatch', 'index.tsx'), 'utf8');
    assert.match(indexSrc, /postMessage\(\{\s*type:\s*'createIssue'\s*\}\)/, 'index.tsx should post createIssue');
    assert.match(indexSrc, /postMessage\(\{\s*type:\s*'toggleRankingMode'\s*\}\)/, 'index.tsx should post toggleRankingMode');
    // Beside Reset to suggested: both buttons live in the same epic-list-head block.
    const head = componentsSrc.slice(componentsSrc.indexOf('class="epic-list-head"'), componentsSrc.indexOf('class="epic-list"'));
    assert.match(head, /reset-order/);
    assert.match(head, /toggle-ranking-mode/);
  });
});
