import * as assert from 'assert';
import * as vscode from 'vscode';
import { mainCondition } from '../../../views/mainCondition';
import { mainStatusSegment } from '../../../views/mainStatus';
import { registerStatusBarHub, STATUS_ACTIONS_COMMAND } from '../../../views/statusBarHub';

const cfg = () => vscode.workspace.getConfiguration('beadweaver');
const tick = () => new Promise((r) => setTimeout(r, 50));
const NOW = Date.parse('2026-12-08T12:00:00Z');

suite('status bar main red (bw-dtux)', () => {
  teardown(async () => {
    await cfg().update('statusBar.show', undefined, vscode.ConfigurationTarget.Global);
  });

  test('status bar main red: shows `main red` only while main is red, and selecting it opens the Checks view without a menu', async () => {
    await cfg().update('statusBar.show', true, vscode.ConfigurationTarget.Global);
    await tick();
    const commandId = `${STATUS_ACTIONS_COMMAND}.test.mainRed`;
    let picked = 0;
    let opened = 0;
    const hub = registerStatusBarHub({ commandId, pickAction: async () => (picked++, undefined) });
    try {
      const visible: boolean[] = [];
      const show = hub.item.show.bind(hub.item);
      const hide = hub.item.hide.bind(hub.item);
      hub.item.show = () => (visible.push(true), show());
      hub.item.hide = () => (visible.push(false), hide());

      const green = mainCondition({ now: NOW, head: 'aaaa', records: [], redMain: [] });
      const red = mainCondition({ now: NOW, head: 'aaaa', records: [], redMain: [{ id: 'bw-r1', test: 'a test', status: 'open' }] });
      const showChecks = () => void opened++;

      hub.set('main', mainStatusSegment(green, showChecks));
      assert.deepStrictEqual(visible, [false], 'main is not red: nothing shows');

      hub.set('main', mainStatusSegment(red, showChecks));
      assert.strictEqual(visible[visible.length - 1], true, 'main is red: the item shows');
      assert.match(hub.item.text, /main red/);

      await vscode.commands.executeCommand(commandId);
      assert.strictEqual(opened, 1, 'selecting the item opens the Checks view');
      assert.strictEqual(picked, 0, 'with no other action to choose from, there is no menu');

      hub.set('main', mainStatusSegment(green, showChecks));
      assert.strictEqual(visible[visible.length - 1], false, 'main is green again: the item goes');
    } finally {
      hub.dispose();
    }
  });

  test('status bar main red: with another segment offering actions, the click still offers each of them', async () => {
    const commandId = `${STATUS_ACTIONS_COMMAND}.test.mainRedMenu`;
    const offered: string[][] = [];
    const hub = registerStatusBarHub({ commandId, pickAction: async (labels) => (offered.push([...labels]), undefined) });
    try {
      const red = mainCondition({ now: NOW, head: 'aaaa', records: [], redMain: [{ id: 'bw-r1', test: 'a test', status: 'open' }] });
      hub.set('main', mainStatusSegment(red, () => undefined));
      hub.set('backup', { text: 'Backup paused', actions: [{ label: 'Choose a backup destination', run: () => undefined }] });
      await vscode.commands.executeCommand(commandId);
      assert.deepStrictEqual(offered, [['Show Checks', 'Choose a backup destination']]);
    } finally {
      hub.dispose();
    }
  });
});
