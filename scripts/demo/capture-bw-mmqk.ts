/**
 * VS Code UI screenshot capture for bw-mmqk: a bead closed while the extension is running shows under Landed in both
 * the Active Beads pane and the Dispatch panel's Now tab, read from the fresh JSONL snapshot (the demo workspace turns
 * export.auto on, so this is the path that used to drop every closed bead).
 *
 * The bead is closed with `bd close` in the run's own demo workspace and nothing is refreshed by hand: the extension's
 * own file watcher picks the change up (AC6).
 *
 * Run via: npm run demo:capture-bw-mmqk
 * Output:  docs/demos/bw-mmqk/screenshots/ (plus the pane's visible row labels, as rows.txt)
 */
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { ActivityBar, By, SideBarView, TreeItem, until, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-mmqk');
const SCREENSHOTS_DIR = path.join(OUT_DIR, 'screenshots');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const SETTLE = 2500;

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `bd` through a shell (on Windows it is a shim execFile cannot start); every argument is quoted. */
function bd(...args: string[]): string {
  return execSync(['bd', ...args.map((a) => JSON.stringify(a))].join(' '), { cwd: DEMO_PATH, encoding: 'utf8' });
}

suite('bw-mmqk Demo Capture: a bead closed while running shows under Landed (Active Beads and the Now tab)', function () {
  this.timeout(180_000);
  let workbench: Workbench;
  let closedId: string;

  suiteSetup(async function () {
    this.timeout(60_000);
    if (!DEMO_PATH) throw new Error('BW_DEMO_PATH is unset: run through scripts/demo/run-extest.js');
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(6000); // let the extension activate and read beads
    workbench = new Workbench();
  });

  async function activeBeadsLabels(): Promise<string[]> {
    const control = await new ActivityBar().getViewControl('Beadweaver');
    const view = (await control?.openView()) as SideBarView;
    const section = await view.getContent().getSection('Active Beads');
    await section.expand();
    await sleep(SETTLE);
    return Promise.all((await section.getVisibleItems()).map((i) => i.getText()));
  }

  test('01: before -- Landed (0)', async function () {
    const labels = await activeBeadsLabels();
    console.log(`  Rows before:\n    ${labels.join('\n    ')}`);
    await screenshot('01-active-beads-before-close');
  });

  test('02: close a bead with bd; it shows under Active Beads > Landed (4h) without a refresh', async function () {
    const open = JSON.parse(bd('ready', '--json')) as { id: string; issue_type?: string }[];
    const target = open.find((i) => i.issue_type !== 'epic');
    if (!target) throw new Error('no ready bead to close in the demo workspace');
    closedId = target.id;
    bd('close', closedId, '--reason', 'bw-mmqk demo: closed while the extension is running');
    console.log(`  Closed ${closedId}`);

    const control = await new ActivityBar().getViewControl('Beadweaver');
    const view = (await control?.openView()) as SideBarView;
    const section = await view.getContent().getSection('Active Beads');
    await section.expand();
    const until_ = Date.now() + 60_000;
    let labels: string[] = [];
    for (;;) {
      const landed = (await section.findItem('Landed (4h)')) as TreeItem | undefined;
      if (landed) {
        await landed.expand();
        await sleep(500);
        labels = await Promise.all((await section.getVisibleItems()).map((i) => i.getText()));
        if (labels.some((l) => l.includes(closedId))) break;
      }
      if (Date.now() > until_) throw new Error(`Landed never showed ${closedId}; rows: ${labels.join(' | ')}`);
      await sleep(1000);
    }
    fs.writeFileSync(path.join(OUT_DIR, 'rows.txt'), `closed: ${closedId}\n` + labels.join('\n') + '\n');
    console.log(`  Rows after:\n    ${labels.join('\n    ')}`);
    await screenshot('02-active-beads-landed');
  });

  test('03: the Dispatch panel Now tab shows it in its Landed (4h) column', async function () {
    await workbench.executeCommand('Beadweaver: Open Dispatch');
    await sleep(SETTLE * 2);
    const driver = VSBrowser.instance.driver;
    const web = new WebView();
    await web.switchToFrame(20_000);
    const nowTab = await driver.wait(until.elementLocated(By.xpath("//div[contains(@class,'tabs')]/button[normalize-space()='Now']")), 20_000);
    await nowTab.click();
    const column = await driver.wait(until.elementLocated(By.css('section.now-landed')), 20_000);
    await driver.wait(async () => (await column.getText()).includes(closedId), 30_000);
    const text = await column.getText();
    fs.appendFileSync(path.join(OUT_DIR, 'rows.txt'), `\nNow tab Landed column:\n${text}\n`);
    await web.switchBack();
    await screenshot('03-now-tab-landed');
  });
});
