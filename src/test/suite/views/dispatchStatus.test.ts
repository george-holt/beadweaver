import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, SESSION_START_GRACE_MS } from '../../../dispatch/model/dispatch';
import { DispatchStore } from '../../../dispatch/store';
import { pushPendingText, pushPendingTooltip, registerDispatchStatus } from '../../../views/dispatchStatus';
import { bead, NOW } from '../dispatch/model/fixture';

// bw-aakp: a sling labels the bead dispatch-running before the session is registered; that gap is not "session lost".
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
const tick = () => new Promise((r) => setImmediate(r));

function running(startedAtMs: number | undefined): Issue {
  return bead('bw-s', {
    status: 'in_progress',
    labels: ['dispatch-running'],
    metadata: startedAtMs === undefined ? {} : { dispatch_started_at: new Date(startedAtMs).toISOString() },
  });
}

function setup() {
  const state = { issues: [running(NOW - 1000)] as Issue[], live: [] as string[], now: NOW };
  const listeners: Array<() => void> = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const store = new DispatchStore(
    { get: async () => state.issues, onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => state.live, onDidChange: (cb) => listeners.push(cb) },
    () => PREFS,
    () => state.now,
    undefined,
    undefined,
    (fn, ms) => {
      timers.push({ fn, ms });
      return { dispose: () => undefined };
    },
  );
  const notes: string[] = [];
  const reg = registerDispatchStatus({ store, setBadge: () => undefined, notifyOn: () => undefined, notify: (m) => void notes.push(m) });
  const fire = async () => {
    listeners.forEach((l) => l());
    await tick();
  };
  return { state, store, notes, timers, fire, dispose: () => (reg.dispose(), store.dispose()) };
}

suite('dispatch status: sling gap (bw-aakp)', () => {
  test('dispatch-running before its session registers is no session-lost entry and no notification; registering keeps it quiet', async () => {
    const t = setup();
    await t.store.refresh();
    assert.deepStrictEqual(t.store.model!.needsYou.map((n) => n.kind), []);
    assert.deepStrictEqual(t.notes, []);
    t.state.live = ['bw-s'];
    await t.fire();
    assert.strictEqual(t.store.model!.items.find((i) => i.id === 'bw-s')?.state, 'in-session');
    assert.deepStrictEqual(t.notes, []);
    t.dispose();
  });

  test('a store timer re-derives when the grace expires, and a session that never registered then surfaces as session-lost', async () => {
    const t = setup();
    await t.store.refresh();
    assert.strictEqual(t.timers.length, 1, 'one refresh scheduled for the end of the window');
    assert.ok(t.timers[0].ms > 0 && t.timers[0].ms <= SESSION_START_GRACE_MS);
    t.state.now = NOW + SESSION_START_GRACE_MS + 1;
    t.timers[0].fn();
    await tick();
    assert.deepStrictEqual(t.store.model!.needsYou.map((n) => n.kind), ['session-lost']);
    assert.strictEqual(t.notes.length, 1);
    assert.match(t.notes[0], /session ended/);
    t.dispose();
  });

  test('a bead lost long ago, or with no start stamp, is session-lost at once', async () => {
    for (const started of [NOW - SESSION_START_GRACE_MS - 1, undefined]) {
      const t = setup();
      t.state.issues = [running(started)];
      await t.store.refresh();
      assert.deepStrictEqual(t.store.model!.needsYou.map((n) => n.kind), ['session-lost']);
      assert.strictEqual(t.timers.length, 0);
      t.dispose();
    }
  });
});

suite('dispatch status: status bar mark (bw-ctkn.4)', () => {
  test("the status bar item's text starts with the beadweaver-mark icon, contributed by package.json", async () => {
    const originalCreate = vscode.window.createStatusBarItem;
    let captured: vscode.StatusBarItem | undefined;
    (vscode.window as unknown as { createStatusBarItem: (...args: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (
      ...args: unknown[]
    ) => {
      captured = (originalCreate as (...a: unknown[]) => vscode.StatusBarItem).apply(vscode.window, args);
      return captured;
    };
    const t = setup();
    (vscode.window as unknown as { createStatusBarItem: typeof originalCreate }).createStatusBarItem = originalCreate;

    await t.store.refresh();
    assert.ok(captured, 'registerDispatchStatus creates a status bar item');
    assert.match(captured!.text, /^\$\(beadweaver-mark\)/);
    t.dispose();

    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../package.json'), 'utf8'));
    const icon = pkg.contributes.icons?.['beadweaver-mark'];
    assert.ok(icon, "package.json contributes.icons has a 'beadweaver-mark' entry");
    const fontPath = path.join(__dirname, '../../../../', icon.default.fontPath);
    assert.ok(fs.existsSync(fontPath), `fontPath ${icon.default.fontPath} should point at an existing file`);
    assert.ok(icon.default.fontCharacter, 'fontCharacter is set');
  });
});

suite('dispatch status: no capacity meters in the status bar (bw-hjrn.16)', () => {
  test("the item's text carries the need-you count but no Window/Week percentages; its tooltip keeps them", async () => {
    const originalCreate = vscode.window.createStatusBarItem;
    let captured: vscode.StatusBarItem | undefined;
    (vscode.window as unknown as { createStatusBarItem: (...args: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (
      ...args: unknown[]
    ) => {
      captured = (originalCreate as (...a: unknown[]) => vscode.StatusBarItem).apply(vscode.window, args);
      return captured;
    };
    const t = setup();
    (vscode.window as unknown as { createStatusBarItem: typeof originalCreate }).createStatusBarItem = originalCreate;

    await t.store.refresh();
    assert.ok(captured, 'registerDispatchStatus creates a status bar item');
    assert.match(captured!.text, /^\$\(beadweaver-mark\) \$\(pulse\) \d+ need the user/);
    assert.doesNotMatch(captured!.text, /Window|Week/);
    assert.match(String(captured!.tooltip), /^Window .* and week .* utilization/);
    t.dispose();
  });
});

suite('dispatch status: pending pushes (bw-mjzh.2)', () => {
  test('the status bar names how many merged beads are not on origin yet, singular and plural', () => {
    assert.strictEqual(pushPendingText(1), '1 push pending');
    assert.strictEqual(pushPendingText(3), '3 push pending');
    assert.match(pushPendingTooltip(1), /1 merged bead landed here but is not on origin yet/);
    assert.match(pushPendingTooltip(2), /2 merged beads landed here but are not on origin yet/);
  });
});
