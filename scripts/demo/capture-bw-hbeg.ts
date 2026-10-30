/**
 * VS Code UI screenshot capture for bw-hbeg: the Active Beads pane's three flat groups (Working, Needs You, Done),
 * icon-less headers, and -- dependency expansion off by default -- leaf rows with no twistie gap (AC5). Done starts
 * collapsed (AC6); the second shot expands it.
 *
 * Run via: npm run demo:capture-bw-hbeg
 * Output:  docs/demos/bw-hbeg/screenshots/ (plus the pane's visible row labels, as rows.txt)
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, SideBarView, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-hbeg');
const SCREENSHOTS_DIR = path.join(OUT_DIR, 'screenshots');
const SETTLE = 2500;
const LONG_SETTLE = 4000;

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openBeadweaverSidebar(): Promise<SideBarView> {
  const control = await new ActivityBar().getViewControl('Beadweaver');
  const view = (await control?.openView()) as SideBarView;
  await sleep(SETTLE);
  return view;
}

suite('bw-hbeg Demo Capture: Active Beads as three flat groups', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE); // wait for extension to activate and load beads
    workbench = new Workbench();
  });

  test('01-three-flat-groups', async function () {
    const view = await openBeadweaverSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    const section = await view.getContent().getSection('Active Beads');
    await section.expand();
    await sleep(SETTLE);
    const labels = await Promise.all((await section.getVisibleItems()).map((i) => i.getText()));
    fs.writeFileSync(path.join(OUT_DIR, 'rows.txt'), labels.join('\n') + '\n');
    console.log(`  Rows:\n    ${labels.join('\n    ')}`);
    await screenshot('01-three-flat-groups');
  });

  test('02-done-expanded', async function () {
    const view = await openBeadweaverSidebar();
    const section = await view.getContent().getSection('Active Beads');
    const items = await section.getVisibleItems();
    for (const item of items) {
      if ((await item.getText()).startsWith('Done (')) {
        await item.click();
        await sleep(SETTLE);
        break;
      }
    }
    await screenshot('02-done-expanded');
  });
});
