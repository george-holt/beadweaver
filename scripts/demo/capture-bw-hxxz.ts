/**
 * VS Code UI screenshot capture for bw-hxxz: the session cap no longer shows in the sidebar strip's
 * status line or the dispatcher ledger row's count chip -- only in the slot planner's "N free of cap".
 * One screenshot is enough: the Beadweaver sidebar (with the strip) and the Dispatch panel (with the
 * ledger row) are both on screen at once.
 *
 * Run via: npm run demo:capture-bw-hxxz
 * Output:  docs/demos/bw-hxxz/screenshots/
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, SideBarView, VSBrowser, Workbench } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-hxxz/screenshots');
const SETTLE = 2500;
const LONG_SETTLE = 4000;

function ensureDir(): void {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function screenshot(name: string): Promise<void> {
  const browser = VSBrowser.instance;
  const img = await browser.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openBeadweaverSidebar(): Promise<SideBarView> {
  const activityBar = new ActivityBar();
  const control = await activityBar.getViewControl('Beadweaver');
  const view = (await control?.openView()) as SideBarView;
  await sleep(SETTLE);
  return view;
}

suite('bw-hxxz Demo Capture: no session-cap readout in the strip or the ledger', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE); // wait for extension to activate and load beads
    workbench = new Workbench();
  });

  test('01-strip-and-ledger', async function () {
    await openBeadweaverSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(SETTLE);
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE); // the ledger row renders async
    await screenshot('01-strip-and-ledger');
  });
});
