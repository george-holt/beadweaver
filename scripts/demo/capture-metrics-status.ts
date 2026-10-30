/**
 * VS Code UI screenshot capture for the delivery-metrics demo (bw-jqem, epic bw-zttx; first written for
 * bw-mqwq): the status bar item (and a close-up of it), what a Claude session start prints, and each section of
 * the report -- all from the files scripts/demo/run-metrics-demo.js wrote from the real bead store into
 * BW_DEMO_OUT/report/ and a scratch BEADWEAVER_HOME (never the real ~/.beadweaver; docs/testing.md).
 *
 * Run via: npm run demo:metrics
 * Output:  docs/demos/bw-jqem/screenshots/
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, StatusBar, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-jqem');
const SCREENSHOTS_DIR = path.join(OUT, 'screenshots');
const REPORT_DIR = path.join(OUT, 'report');
const SETTLE = 3000;
const LONG_SETTLE = 6000;

/** The report files the runner wrote, in the order they are shown, with the screenshot each becomes. */
const SECTIONS: Array<{ file: string; shot: string }> = [
  { file: 'session-start.txt', shot: '02-session-start-breach' },
  { file: 'alerts.txt', shot: '03-report-alerts' },
  { file: 'dora.txt', shot: '04-report-waited-failed-restored' },
  { file: 'flow-latest.txt', shot: '05-report-where-beads-queued' },
  { file: 'rating.txt', shot: '06-report-how-the-work-felt' },
  { file: 'disk.txt', shot: '07-report-disk' },
];

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The metrics status bar item (src/views/metricsStatus.ts): the one whose text says "metric alert". */
async function metricsItem() {
  for (const item of await new StatusBar().getItems()) {
    try {
      if ((await item.getText()).includes('metric alert')) return item;
    } catch {
      // a stale element from a mid-refresh re-render: try the next one
    }
  }
  return undefined;
}

suite('Metrics Demo Capture (bw-jqem)', function () {
  this.timeout(240_000);

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE); // extension activation and the first metrics-breaches read
    await new Workbench().executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
  });

  test('01-status-bar-metric-alerts', async function () {
    await sleep(SETTLE);
    const item = await metricsItem();
    if (!item) {
      await screenshot('01-status-bar-metric-alerts');
      throw new Error('no "metric alert" status bar item -- the runner wrote no breach into the scratch home');
    }
    await screenshot('01-status-bar-metric-alerts');
    // a close-up: on a 4K capture the item is a few pixels tall in the full window
    const bar = await VSBrowser.instance.driver.findElement(By.id('workbench.parts.statusbar'));
    const barRect = await bar.getRect();
    const itemRect = await item.getRect();
    fs.writeFileSync(path.join(SCREENSHOTS_DIR, '01a-status-bar-closeup.png'), Buffer.from(await item.takeScreenshot(), 'base64'));
    console.log(`  Captured: 01a-status-bar-closeup.png (item at x=${Math.round(itemRect.x)} of a ${Math.round(barRect.width)}px bar)`);
  });

  for (const { file, shot } of SECTIONS) {
    test(shot, async function () {
      const full = path.join(REPORT_DIR, file);
      if (!fs.existsSync(full)) this.skip();
      await new Workbench().executeCommand('View: Close All Editors').catch(() => undefined);
      await VSBrowser.instance.openResources(full);
      await sleep(SETTLE);
      await screenshot(shot);
    });
  }
});
