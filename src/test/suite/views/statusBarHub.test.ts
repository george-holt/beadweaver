import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { registerMetricsStatus } from '../../../views/metricsStatus';
import { registerStatusBarHub, STATUS_ACTIONS_COMMAND, StatusBarHub } from '../../../views/statusBarHub';
import { bead } from '../dispatch/model/fixture';

// bw-gtxu: one status bar item, off by default, never highlighted.
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const SHOW_KEY = 'statusBar.show';
const tick = () => new Promise((r) => setTimeout(r, 50));
const cfg = () => vscode.workspace.getConfiguration('beadweaver');
let nextId = 0;

interface Created {
  items: vscode.StatusBarItem[];
  visible(item: vscode.StatusBarItem): boolean;
}

/** Runs `run`, recording every status bar item created inside it and wrapping show()/hide() (the API has no visibility getter). */
async function recordItems(run: () => void | Promise<void>): Promise<Created> {
  const original = vscode.window.createStatusBarItem;
  const items: vscode.StatusBarItem[] = [];
  const shown = new Map<vscode.StatusBarItem, boolean>();
  (vscode.window as unknown as { createStatusBarItem: (...a: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (...a: unknown[]) => {
    const item = (original as (...x: unknown[]) => vscode.StatusBarItem).apply(vscode.window, a);
    const show = item.show.bind(item);
    const hide = item.hide.bind(item);
    item.show = () => (shown.set(item, true), show());
    item.hide = () => (shown.set(item, false), hide());
    items.push(item);
    return item;
  };
  try {
    await run();
  } finally {
    (vscode.window as unknown as { createStatusBarItem: typeof original }).createStatusBarItem = original;
  }
  return { items, visible: (i) => shown.get(i) === true };
}

/** Everything that can show: the dispatch segment (tool guardrails, main behind, pushes pending), metric alerts (stale), Backup paused. */
async function raiseEverything(hub: StatusBarHub, commandSuffix: string): Promise<vscode.Disposable[]> {
  const store = new DispatchStore(
    { get: async () => [bead('bw-x', { status: 'open' })] as Issue[], onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
    () => Date.now(),
  );
  const dispatch = registerDispatchStatus({
    store,
    hub,
    setBadge: () => undefined,
    notifyOn: () => undefined,
    notify: () => undefined,
    toolVersion: () => ({ commit: 'abc1234def5678901234567890123456789abcd', version: '0.1.538', aheadCount: 4, guardrailCount: 2 }),
    localMainBehind: () => ({ behind: 7, checkout: '/repo', dirtyPaths: ['a.ts'] }),
  });
  await store.refresh();
  const metrics = registerMetricsStatus({
    hub,
    breaches: () => ({ as_of: '2000-01-01T00:00:00.000Z', breaches: [{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }] }),
    runReport: () => undefined,
    onDidChange: () => new vscode.Disposable(() => undefined),
    commandId: `beadweaver.metrics.run.test.hub.${commandSuffix}`,
    snoozeCommandId: `beadweaver.metrics.snooze.test.hub.${commandSuffix}`,
  });
  hub.set('backup', { text: '$(cloud-upload) Backup paused', tooltip: 'paused', actions: [{ label: 'Choose a backup destination', run: () => undefined }] });
  return [dispatch, metrics, store];
}

suite('one status bar item (bw-gtxu)', () => {
  teardown(async () => {
    await cfg().update(SHOW_KEY, undefined, vscode.ConfigurationTarget.Global);
  });

  test('with default settings nothing shows, however many segments want to', async () => {
    assert.strictEqual(cfg().inspect<boolean>(SHOW_KEY)?.globalValue, undefined, 'a fresh profile has not set it');
    assert.strictEqual(cfg().get<boolean>(SHOW_KEY), false);
    let hub!: StatusBarHub;
    let owned: vscode.Disposable[] = [];
    const made = await recordItems(async () => {
      hub = registerStatusBarHub({ commandId: `${STATUS_ACTIONS_COMMAND}.test.${nextId++}` });
      owned = await raiseEverything(hub, `default${nextId}`);
    });
    assert.strictEqual(made.visible(hub.item), false);
    owned.forEach((d) => d.dispose());
    hub.dispose();
  });

  test('one setting turns on a single item carrying every segment; dispatch, metrics and Backup create no item of their own', async () => {
    let hub!: StatusBarHub;
    let owned: vscode.Disposable[] = [];
    // Registering the segments is where a second or third item would be created: count those too.
    const made = await recordItems(async () => {
      hub = registerStatusBarHub({ commandId: `${STATUS_ACTIONS_COMMAND}.test.${nextId++}` });
      owned = await raiseEverything(hub, `count${nextId}`);
    });
    assert.strictEqual(made.items.length, 1, 'the hub, its dispatch, metrics and Backup segments create exactly one item between them');

    await cfg().update(SHOW_KEY, true, vscode.ConfigurationTarget.Global);
    await tick();
    assert.strictEqual(made.visible(hub.item), true, 'the setting turns the one item on');
    assert.match(hub.item.text, /^\$\(beadweaver-mark\) \$\(bell\) .*metric alert.*Backup paused/);

    await cfg().update(SHOW_KEY, false, vscode.ConfigurationTarget.Global);
    await tick();
    assert.strictEqual(made.visible(hub.item), false, 'and off again');
    owned.forEach((d) => d.dispose());
    hub.dispose();
  });

  test('the old per-item settings are gone, and no source file but the hub creates a status bar item', () => {
    const root = path.join(__dirname, '../../../../src');
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== 'test') {
            walk(p);
          }
        } else if (e.name.endsWith('.ts') && e.name !== 'statusBarHub.ts' && /createStatusBarItem|showDispatchItem|showMetricsItem/.test(fs.readFileSync(p, 'utf8'))) {
          offenders.push(path.relative(root, p));
        }
      }
    };
    walk(root);
    assert.deepStrictEqual(offenders, []);
  });

  test('the item never has a background or a colour, whatever it shows (every alert condition raised)', async () => {
    let hub!: StatusBarHub;
    let owned: vscode.Disposable[] = [];
    await cfg().update(SHOW_KEY, true, vscode.ConfigurationTarget.Global);
    const made = await recordItems(async () => {
      hub = registerStatusBarHub({ commandId: `${STATUS_ACTIONS_COMMAND}.test.${nextId++}` });
      owned = await raiseEverything(hub, `colour${nextId}`);
    });
    await tick();
    assert.strictEqual(made.visible(hub.item), true);
    assert.match(hub.item.text, /metric alert.*old/, 'the stale metric alert says its age in words');
    assert.match(hub.item.text, /behind main/);
    assert.match(hub.item.text, /Backup paused/);
    assert.strictEqual(hub.item.backgroundColor, undefined);
    assert.strictEqual(hub.item.color, undefined);
    owned.forEach((d) => d.dispose());
    hub.dispose();
  });

  test('the hub source never assigns a background or colour', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../../src/views/statusBarHub.ts'), 'utf8');
    assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, ''), /\.(backgroundColor|color)\s*=/);
  });

  test('selecting the item offers the actions of the segments showing, and runs the chosen one', async () => {
    const offered: string[][] = [];
    const ran: string[] = [];
    const commandId = `${STATUS_ACTIONS_COMMAND}.test.${nextId++}`;
    const hub = registerStatusBarHub({ commandId, pickAction: async (labels) => (offered.push([...labels]), 'Choose a backup destination') });
    assert.strictEqual(hub.item.command, commandId);
    hub.set('dispatch', { text: 'd', actions: [{ label: 'Open Active Beads', run: () => void ran.push('open') }] });
    hub.set('metrics', { text: 'm', actions: [{ label: 'Run metrics report', run: () => void ran.push('run') }, { label: 'Snooze metric alerts for 24h', run: () => void ran.push('snooze') }] });
    hub.set('backup', { text: 'b', actions: [{ label: 'Choose a backup destination', run: () => void ran.push('backup') }] });
    await vscode.commands.executeCommand(commandId);
    assert.deepStrictEqual(offered, [['Open Active Beads', 'Run metrics report', 'Snooze metric alerts for 24h', 'Choose a backup destination']]);
    assert.deepStrictEqual(ran, ['backup']);

    // A segment that is gone offers nothing.
    hub.set('metrics', undefined);
    hub.set('backup', undefined);
    offered.length = 0;
    await vscode.commands.executeCommand(commandId);
    assert.deepStrictEqual(offered, [['Open Active Beads']]);
    hub.dispose();
  });

  test('package.json contributes the actions command', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../package.json'), 'utf8'));
    assert.ok(pkg.contributes.commands.some((c: { command: string }) => c.command === STATUS_ACTIONS_COMMAND));
  });
});
