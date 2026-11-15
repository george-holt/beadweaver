/**
 * VS Code UI screenshot capture for bw-hjrn.9: the low-fuel warning, wherever it shows -- the sidebar's Dispatch
 * strip (under its meters), the status bar (warning background and "running low"), and the Dispatch panel's ledger
 * row -- for whatever set reading this run's extension host has (BW_DEMO_CAPACITY). Run once per reading by
 * scripts/demo/run-capacity-warning-demo.js.
 *
 * BW_DEMO_SETTLE_SECONDS (default 0) waits that much longer before the first capture, so a stepped reading
 * (docs/demos/capacity-overrides/window-running-out.json) can be caught at a later step.
 *
 * Run via: npm run demo:capacity-warning
 * Output:  <BW_DEMO_OUT>/ 01-window.png (sidebar strip, status bar), 02-sidebar.png (the sidebar alone),
 *          03-panel.png (the Dispatch panel), 04-ledger.png (its ledger row alone) and warning.txt (the status bar
 *          text, and the panel's row words).
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, StatusBar, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-hjrn.9');
const SETTLE_MS = Number(process.env.BW_DEMO_SETTLE_SECONDS ?? '0') * 1000;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-hjrn.9 Demo Capture: the low-fuel warning in the strip, the status bar and the panel', function () {
  this.timeout(240_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000 + SETTLE_MS); // let the extension activate and read beads (and a stepped reading move on)
  });

  test('01-low-fuel-warning', async function () {
    const workbench = new Workbench();
    const driver = VSBrowser.instance.driver;
    await workbench.executeCommand('View: Close All Editors').catch(() => undefined);
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    const control = await new ActivityBar().getViewControl('Beadweaver');
    await control!.openView();
    await sleep(5000); // a set reading is polled every second; give the strip its first post
    fs.writeFileSync(path.join(OUT_DIR, '01-window.png'), Buffer.from(await driver.takeScreenshot(), 'base64'));
    // The strip is a sidebar webview view, which extest's WebView (editor webviews) does not locate; the sidebar
    // part itself is cropped instead, strip and all.
    const sidebar = await driver.wait(until.elementLocated(By.id('workbench.parts.sidebar')), 20_000);
    fs.writeFileSync(path.join(OUT_DIR, '02-sidebar.png'), Buffer.from(await sidebar.takeScreenshot(), 'base64'));

    let statusText = '';
    for (const item of await new StatusBar().getItems()) {
      const text = (await item.getText().catch(() => '')).trim();
      if (/need the user/.test(text)) {
        statusText = text;
        break;
      }
    }

    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(5000);
    fs.writeFileSync(path.join(OUT_DIR, '03-panel.png'), Buffer.from(await driver.takeScreenshot(), 'base64'));
    const view = new WebView();
    await view.switchToFrame(20_000);
    const ledger = await driver.wait(until.elementLocated(By.css('.ledger')), 20_000);
    fs.writeFileSync(path.join(OUT_DIR, '04-ledger.png'), Buffer.from(await ledger.takeScreenshot(), 'base64'));
    const rows = await ledger.findElements(By.css('.capacity-warning'));
    const panelText = rows.length > 0 ? (await rows[0].getText()).trim() : '(no warning row)';
    await view.switchBack();

    fs.writeFileSync(path.join(OUT_DIR, 'warning.txt'), `Status bar: ${statusText}\nPanel row:  ${panelText}\n`);
    console.log(`  Status bar: ${statusText}\n  Panel row:  ${panelText}`);
  });
});
