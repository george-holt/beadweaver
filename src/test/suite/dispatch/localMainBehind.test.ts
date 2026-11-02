import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { LocalMainBehind, localMainBehindText, localMainBehindTooltip } from '../../../dispatch/localMainBehind';
import { DispatchPrefs } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { registerDispatchStatus } from '../../../views/dispatchStatus';
import { bead, NOW } from './model/fixture';

// bw-dkue: local main stuck behind origin is a persistent cockpit indicator naming the blocking dirty file(s).

suite('localMainBehind: words (bw-dkue)', () => {
  const blocked: LocalMainBehind = { behind: 41, blockingFiles: ['docs/demos/explainer/script.md'] };

  test('text names the count and the blocking file', () => {
    assert.strictEqual(localMainBehindText(undefined), '');
    assert.match(localMainBehindText(blocked), /main 41 behind origin/);
    assert.match(localMainBehindText(blocked), /docs\/demos\/explainer\/script\.md/);
  });

  test('tooltip gives the one-step fix', () => {
    const t = localMainBehindTooltip(blocked);
    assert.match(t, /docs\/demos\/explainer\/script\.md/);
    assert.match(t, /commit or stash/);
    assert.match(t, /git merge --ff-only origin\/main/);
  });

  test('behind with no named file still says it is behind', () => {
    assert.match(localMainBehindText({ behind: 2, blockingFiles: [] }), /main 2 behind origin/);
  });
});

suite('localMainBehind: the status bar indicator (bw-dkue AC1, AC2)', () => {
  const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };

  test('shows while local main is behind, naming the file, and clears when it catches up', async () => {
    const original = vscode.window.createStatusBarItem;
    let captured: vscode.StatusBarItem | undefined;
    (vscode.window as unknown as { createStatusBarItem: (...a: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (...a: unknown[]) => {
      captured = (original as (...x: unknown[]) => vscode.StatusBarItem).apply(vscode.window, a);
      return captured;
    };
    const listeners: Array<() => void> = [];
    const store = new DispatchStore(
      { get: async () => [bead('bw-x', { status: 'open' })] as Issue[], onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
      { liveSessions: () => [], onDidChange: (cb) => listeners.push(cb) },
      () => PREFS,
      () => NOW,
    );
    let state: LocalMainBehind | undefined = { behind: 41, blockingFiles: ['docs/demos/explainer/script.md'] };
    const reg = registerDispatchStatus({ store, setBadge: () => undefined, notifyOn: () => undefined, notify: () => undefined, localMainBehind: () => state });
    (vscode.window as unknown as { createStatusBarItem: typeof original }).createStatusBarItem = original;
    try {
      await store.refresh();
      assert.ok(captured);
      assert.match(captured!.text, /main 41 behind origin/);
      assert.match(captured!.text, /docs\/demos\/explainer\/script\.md/);
      assert.match(String(captured!.tooltip), /git merge --ff-only origin\/main/);
      assert.ok(captured!.backgroundColor, 'the warning background shows');

      state = undefined;
      listeners.forEach((l) => l());
      await new Promise((r) => setImmediate(r));
      assert.doesNotMatch(captured!.text, /behind origin/);
      assert.doesNotMatch(String(captured!.tooltip), /git merge --ff-only/);
    } finally {
      reg.dispose();
      store.dispose();
    }
  });
});
