import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { LocalMainBehind, localMainBehindText } from '../../../dispatch/localMainBehind';
import { DispatchStore } from '../../../dispatch/store';
import { ToolVersionGap, toolVersionText, toolVersionTooltip } from '../../../dispatch/toolVersion';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { bead } from '../dispatch/model/fixture';

// bw-gzbe: two settings hide the tool-version and local-main-behind segments of the dispatch status bar item.
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const GAP: ToolVersionGap = { commit: 'abc1234def5678901234567890123456789abcd', version: '0.1.538', aheadCount: 4, guardrailCount: 2 };
const STUCK: LocalMainBehind = { behind: 7, checkout: '/repo', dirtyPaths: ['a.ts'] };
const TOOL_KEY = 'statusBar.showToolVersion';
const BEHIND_KEY = 'statusBar.showMainBehind';
const tick = () => new Promise((r) => setTimeout(r, 50));
const cfg = () => vscode.workspace.getConfiguration('beadweaver');

async function setup(opts: { tool?: ToolVersionGap; stuck?: LocalMainBehind }) {
  const original = vscode.window.createStatusBarItem;
  let item: vscode.StatusBarItem | undefined;
  (vscode.window as unknown as { createStatusBarItem: (...a: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (...a: unknown[]) => {
    item = (original as (...x: unknown[]) => vscode.StatusBarItem).apply(vscode.window, a);
    return item;
  };
  const store = new DispatchStore(
    { get: async () => [bead('bw-x', { status: 'open' })] as Issue[], onDidChange: () => ({ dispose: () => undefined }) },
    { liveSessions: () => [], onDidChange: () => undefined },
    () => PREFS,
    () => Date.now(),
  );
  const reg = registerDispatchStatus({
    store,
    setBadge: () => undefined,
    notifyOn: () => undefined,
    notify: () => undefined,
    toolVersion: () => opts.tool,
    localMainBehind: () => opts.stuck,
  });
  (vscode.window as unknown as { createStatusBarItem: typeof original }).createStatusBarItem = original;
  await store.refresh();
  return { item: item!, dispose: () => (reg.dispose(), store.dispose()) };
}

suite('status bar settings (bw-gzbe)', () => {
  teardown(async () => {
    await cfg().update(TOOL_KEY, undefined, vscode.ConfigurationTarget.Global);
    await cfg().update(BEHIND_KEY, undefined, vscode.ConfigurationTarget.Global);
  });

  test('package.json contributes both settings, default true', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../package.json'), 'utf8'));
    const props = pkg.contributes.configuration.properties ?? Object.assign({}, ...[pkg.contributes.configuration].flat().map((c: { properties: object }) => c.properties));
    for (const k of ['beadweaver.statusBar.showToolVersion', 'beadweaver.statusBar.showMainBehind']) {
      assert.strictEqual(props[k]?.type, 'boolean', k);
      assert.strictEqual(props[k]?.default, true, k);
    }
  });

  test('showToolVersion false removes the text, the tooltip line and the warning colour, without a reload', async () => {
    const t = await setup({ tool: GAP });
    assert.ok(t.item.text.includes(toolVersionText(GAP)), t.item.text);
    assert.ok(String(t.item.tooltip).includes(toolVersionTooltip(GAP)));
    assert.ok(t.item.backgroundColor, 'a guardrail count warns by default');

    await cfg().update(TOOL_KEY, false, vscode.ConfigurationTarget.Global);
    await tick();
    assert.ok(!t.item.text.includes(toolVersionText(GAP)), t.item.text);
    assert.ok(!String(t.item.tooltip).includes(toolVersionTooltip(GAP)), String(t.item.tooltip));
    assert.strictEqual(t.item.backgroundColor, undefined);

    await cfg().update(TOOL_KEY, true, vscode.ConfigurationTarget.Global);
    await tick();
    assert.ok(t.item.text.includes(toolVersionText(GAP)));
    t.dispose();
  });

  test('showMainBehind false removes the text, the tooltip line and the warning colour, without a reload', async () => {
    const t = await setup({ stuck: STUCK });
    assert.ok(t.item.text.includes(localMainBehindText(STUCK)), t.item.text);
    assert.match(String(t.item.tooltip), /7 commits/);
    assert.ok(t.item.backgroundColor);

    await cfg().update(BEHIND_KEY, false, vscode.ConfigurationTarget.Global);
    await tick();
    assert.ok(!t.item.text.includes('behind main'), t.item.text);
    assert.doesNotMatch(String(t.item.tooltip), /7 commits/);
    assert.strictEqual(t.item.backgroundColor, undefined);

    await cfg().update(BEHIND_KEY, true, vscode.ConfigurationTarget.Global);
    await tick();
    assert.ok(t.item.text.includes('behind main'));
    t.dispose();
  });
});
