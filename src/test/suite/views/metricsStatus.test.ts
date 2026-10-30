import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { BreachesFile, METRICS_STATUS_COMMAND, metricsReportCommand, metricsStatusText, registerMetricsStatus } from '../../../views/metricsStatus';

const AS_OF = '2026-10-20T00:00:00.000Z';
const NOW = Date.parse(AS_OF);
const STALE_AFTER_MS = 60 * 60 * 1000; // 1h, for a test fixture that can cross it cheaply

function file(breaches: BreachesFile['breaches'], asOf = AS_OF): BreachesFile {
  return { as_of: asOf, breaches };
}

interface Captured {
  item: vscode.StatusBarItem;
  visible(): boolean;
}

/** Creates the status bar item inside `run` via the real `createStatusBarItem`, wrapping its
 * show()/hide() (the only way the real API exposes visibility -- there is no getter) so a test can
 * assert which one the module last called. */
function captureItem(run: () => void): Captured {
  const originalCreate = vscode.window.createStatusBarItem;
  let captured: Captured | undefined;
  (vscode.window as unknown as { createStatusBarItem: (...args: unknown[]) => vscode.StatusBarItem }).createStatusBarItem = (
    ...args: unknown[]
  ) => {
    const item = (originalCreate as (...a: unknown[]) => vscode.StatusBarItem).apply(vscode.window, args);
    let shown = false;
    const originalShow = item.show.bind(item);
    const originalHide = item.hide.bind(item);
    item.show = () => {
      shown = true;
      originalShow();
    };
    item.hide = () => {
      shown = false;
      originalHide();
    };
    captured = { item, visible: () => shown };
    return item;
  };
  try {
    run();
  } finally {
    (vscode.window as unknown as { createStatusBarItem: typeof originalCreate }).createStatusBarItem = originalCreate;
  }
  if (!captured) {
    throw new Error('registerMetricsStatus never created a status bar item');
  }
  return captured;
}

let nextCommandId = 0;

function setup() {
  let current: BreachesFile | undefined;
  let now = NOW;
  let ran = 0;
  const listeners: Array<() => void> = [];
  let reg!: vscode.Disposable;
  // A unique command id per call: the real extension is activated in this same test host and already owns
  // METRICS_STATUS_COMMAND, so reusing it here would collide with that registration.
  const commandId = `beadweaver.metrics.run.test.${nextCommandId++}`;
  const captured = captureItem(() => {
    reg = registerMetricsStatus({
      breaches: () => current,
      now: () => now,
      staleAfterMs: STALE_AFTER_MS,
      runReport: () => void ran++,
      onDidChange: (cb) => (listeners.push(cb), new vscode.Disposable(() => undefined)),
      commandId,
    });
  });
  return {
    item: captured.item,
    visible: captured.visible,
    commandId,
    set: (f: BreachesFile | undefined) => {
      current = f;
      listeners.forEach((l) => l());
    },
    setNow: (n: number) => {
      now = n;
      listeners.forEach((l) => l());
    },
    ranCount: () => ran,
    dispose: () => reg.dispose(),
  };
}

suite('metricsStatus (bw-mqwq)', () => {
  test('two breaches show the icon and "2 metric alerts"', () => {
    const t = setup();
    t.set(
      file([
        { metric: 'ai.land_rate', value: 40, threshold: { min: 70 } },
        { metric: 'ai.h_to_closed', value: 90, threshold: { max: 48 } },
      ]),
    );
    assert.ok(t.visible());
    assert.match(t.item.text, /\$\(warning\)/);
    assert.ok(t.item.text.includes('2 metric alerts'), t.item.text);
    assert.strictEqual(t.item.alignment, vscode.StatusBarAlignment.Left);
    t.dispose();
  });

  test('none hides the item: an empty breach list, and no file at all', () => {
    const t = setup();
    assert.strictEqual(t.visible(), false, 'nothing set yet');
    t.set(file([{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]));
    assert.ok(t.visible());
    t.set(file([]));
    assert.strictEqual(t.visible(), false, 'an empty breach list hides the item again');
    t.set(file([{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]));
    assert.ok(t.visible());
    t.set(undefined);
    assert.strictEqual(t.visible(), false, 'no breaches.json at all hides the item');
    t.dispose();
  });

  test('a file older than its threshold adds the age in words, not only a colour', () => {
    const fresh = metricsStatusText(file([{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]), NOW + STALE_AFTER_MS - 1, STALE_AFTER_MS);
    assert.ok(fresh && !/old/.test(fresh), fresh);
    const stale = metricsStatusText(file([{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]), NOW + STALE_AFTER_MS + 61_000, STALE_AFTER_MS);
    assert.ok(stale && /old/.test(stale), stale);

    const t = setup();
    t.set(file([{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]));
    assert.strictEqual(t.item.backgroundColor, undefined);
    assert.ok(!/old/.test(t.item.text), t.item.text);
    t.setNow(NOW + STALE_AFTER_MS + 61_000);
    assert.ok(/old/.test(t.item.text), t.item.text);
    const bg: unknown = t.item.backgroundColor;
    assert.notStrictEqual(bg, undefined, 'a stale breaches file warns by colour too, not only in the text');
    assert.ok(bg instanceof vscode.ThemeColor);
    t.dispose();
  });

  test('the click runs the report command', async () => {
    const t = setup();
    t.set(file([{ metric: 'ai.land_rate', value: 40, threshold: { min: 70 } }]));
    assert.strictEqual(t.item.command, t.commandId);
    await vscode.commands.executeCommand(t.commandId);
    assert.strictEqual(t.ranCount(), 1);
    t.dispose();
  });

  test('the report command names the repo, so npm run metrics does not stop at its usage line (bw-jqem)', () => {
    assert.strictEqual(metricsReportCommand('C:\\Users\\me\\repo'), 'npm run metrics -- "C:\\Users\\me\\repo"');
    assert.strictEqual(metricsReportCommand('/home/me/my repo'), 'npm run metrics -- "/home/me/my repo"');
  });

  test('METRICS_STATUS_COMMAND is the id package.json contributes', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../package.json'), 'utf8'));
    const commands: Array<{ command: string }> = pkg.contributes.commands;
    assert.ok(commands.some((c) => c.command === METRICS_STATUS_COMMAND), `package.json contributes.commands should list ${METRICS_STATUS_COMMAND}`);
  });
});
