/**
 * Screenshot evidence for bw-btfj (AC4): the decision screen is reached from Merge… on a
 * Ready-to-merge bead and from View decision… on a Failed one, each a real right-click choice on
 * the Needs You tree row, through the registered commands (`beadweaver.mergeReviewBead`,
 * `beadweaver.viewDecisionBead`) -- not `DecisionPanel.show` called directly.
 *
 * bw-gmcr addition (AC3): after opening the Ready-to-merge screen, clicks the "5" experience
 * rating radio (one click) and screenshots that state, so the rating control and its one-click
 * selection are visible evidence, not just prose; the Merge button stays right there, unchanged.
 *
 * Run via: node scripts/demo/run-extest.js --label demo:decision-screen \
 *   --script out/demo/decisionScreenEntryPoints.js --capture --scenario complex --stage \
 *   --out docs/demos/bw-btfj
 * Output:  docs/demos/bw-btfj/screenshots/
 *
 * `--stage` (setup-demo-state.js) labels `demo-play2` `dispatch-needs-merge`; this script itself
 * labels `demo-play3` `dispatch-waiting` (`checks-failed`; not setup-demo-state.js, so the shared dispatch-cockpit
 * demo's own screenshots and counts are unaffected).
 */
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, ActivityBar, SideBarView, CustomTreeSection, CustomTreeItem, WebView, By } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-btfj/screenshots');
const SETTLE = 2500;
const LONG_SETTLE = 4000;
// The workspace this run opened: scripts/demo/run-extest.js sets BW_DEMO_PATH.
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';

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

/** Finds `id`'s row in the Needs You tree (searched up to 2 levels deep, past its group) and right-clicks `menuLabel` on it. */
async function rightClickNeedsYouRow(view: SideBarView, id: string, menuLabel: string, debugTag: string): Promise<void> {
  const section = await view.getContent().getSection<CustomTreeSection>('Needs the user', CustomTreeSection);
  await section.expand();
  await sleep(SETTLE);
  let item: CustomTreeItem | undefined;
  const until = Date.now() + 30_000;
  for (;;) {
    item = (await section.findItem(async (el) => (await el.getLabel()).startsWith(id), 2)) as CustomTreeItem | undefined;
    if (item) break;
    if (Date.now() > until) {
      const items = await section.getVisibleItems();
      const labels = await Promise.all(items.map((i) => i.getLabel()));
      console.log(`  [debug ${debugTag}] Needs you rows (${labels.length}): ${JSON.stringify(labels)}`);
      await screenshot(`debug-${debugTag}-row-not-found`);
      throw new Error(`${id} not found in the Needs You tree`);
    }
    await sleep(1000);
  }
  await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', item);
  const menu = await item.openContextMenu();
  const entry = await menu.getItem(menuLabel);
  if (!entry) {
    const labels = await Promise.all((await menu.getItems()).map((i) => i.getLabel()));
    console.log(`  [debug ${debugTag}] context menu items for ${id}: ${JSON.stringify(labels)}`);
    await screenshot(`debug-${debugTag}-menu-item-not-found`);
    await menu.close();
    throw new Error(`"${menuLabel}" not found in ${id}'s context menu`);
  }
  await entry.select();
  await sleep(LONG_SETTLE); // the decision screen is a new editor tab; let it render
}

suite('Decision screen entry points (bw-btfj)', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    execSync('bd update demo-play3 --set-metadata waiting_reason=checks-failed --add-label dispatch-waiting', { cwd: DEMO_PATH, encoding: 'utf8' });
    const browser = VSBrowser.instance;
    await browser.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
  });

  test('01-merge-review-opens-decision-screen', async function () {
    const view = await openBeadweaverSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await rightClickNeedsYouRow(view, 'demo-play2', 'Beadweaver: Merge…', '01');
    await screenshot('01-merge-review-decision-screen');

    // bw-gmcr AC3: the experience rating is one click and never blocks Merge -- show both in one screenshot.
    const webview = new WebView();
    await webview.switchToFrame(20_000);
    const rating5 = await webview.findWebElement(By.css('input[name="dx-rating"][value="5"]'));
    await rating5.click();
    await sleep(500);
    const mergeStillThere = (await webview.findWebElements(By.id('btn-merge'))).length === 1;
    await webview.switchBack();
    if (!mergeStillThere) {
      throw new Error('Merge button disappeared after picking a rating');
    }
    await screenshot('01b-rating-picked-one-click-merge-unblocked');

    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });

  test('02-view-decision-opens-for-failed', async function () {
    const view = await openBeadweaverSidebar();
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    await rightClickNeedsYouRow(view, 'demo-play3', 'Beadweaver: View Decision…', '02');
    await screenshot('02-view-decision-failed-screen');
    await workbench.executeCommand('workbench.action.closeActiveEditor');
    await sleep(500);
  });
});
