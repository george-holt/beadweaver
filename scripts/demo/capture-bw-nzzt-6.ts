/**
 * VS Code UI screenshot capture for bw-nzzt.6: the Active Beads pane's Needs you sub-groups (Answer, Check on it,
 * Tidy up) and Landed always show too, an empty one as '(0)' with no expand arrow.
 *
 * Run via: npm run demo:capture-bw-nzzt-6
 * Output:  docs/demos/bw-nzzt.6/screenshots/ (plus the pane's visible row labels, as rows.txt)
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, SideBarView, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-nzzt.6');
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

suite('bw-nzzt.6 Demo Capture: Active Beads shows empty Needs you sub-groups and an empty Landed node', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE); // wait for extension to activate and load beads
    workbench = new Workbench();
  });

  test('01-active-beads-empty-subgroups-and-landed', async function () {
    const view = await openBeadweaverSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    const section = await view.getContent().getSection('Active Beads');
    await section.expand();
    await sleep(SETTLE);
    const labels = await Promise.all((await section.getVisibleItems()).map((i) => i.getText()));
    fs.writeFileSync(path.join(OUT_DIR, 'rows.txt'), labels.join('\n') + '\n');
    console.log(`  Rows:\n    ${labels.join('\n    ')}`);
    await screenshot('01-active-beads-empty-subgroups-and-landed');
  });
});
