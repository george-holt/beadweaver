/**
 * Screenshot evidence for bw-cmmw (AC6): right-clicking the same bead in each sidebar tree (Active Beads, All
 * Issues) and in the Dispatch graph shows the same verbs. One bead, `demo-eng4` (Honorific rules, labelled
 * `dispatch-needs-input` in the complex seed: it waits on the human, so it has the most verbs), right-clicked
 * for real in all three places; each open menu is screenshotted and its labels recorded, and the run fails if
 * the sidebar menus and the graph's differ by anything but the graph-canvas verbs (Peek, Spotlight epic/state).
 *
 * Run via: npm run demo:sidebar-parity
 * Output:  docs/demos/bw-cmmw/screenshots/*.png and docs/demos/bw-cmmw/menus.json
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, CustomTreeItem, CustomTreeSection, Key, SideBarView, VSBrowser, WebElement, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-cmmw');
const SHOTS = path.join(OUT, 'screenshots');
const BEAD = 'demo-eng4';
const EPIC = 'demo-eng';
const SETTLE = 2000;
const LONG_SETTLE = 4000;
/** The graph-canvas verbs the sidebar trees leave out on purpose (`GRAPH_ONLY_COMMANDS`, beadContext.ts). */
const GRAPH_ONLY = ['Beadweaver: Peek', 'Beadweaver: Spotlight Epic', 'Beadweaver: Spotlight State'];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const driver = () => VSBrowser.instance.driver;

async function shot(name: string): Promise<void> {
  await sleep(600);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
  console.log(`  Captured: ${name}.png`);
}

/** Polls until `find` returns a value, or fails naming `what` after 30s. */
async function waitFor<T>(what: string, find: () => Promise<T | undefined>): Promise<T> {
  const until = Date.now() + 30_000;
  for (;;) {
    const hit = await find();
    if (hit) return hit;
    if (Date.now() > until) throw new Error(`${what} not found`);
    await sleep(1000);
  }
}

const startsWith = (prefix: string) => async (el: CustomTreeItem | { getLabel(): Promise<string> }) => (await el.getLabel()).startsWith(prefix);

/** Opens `row`'s context menu, screenshots it, and returns its item labels (in menu order), then closes it. */
async function treeMenu(row: CustomTreeItem, name: string): Promise<string[]> {
  await driver().executeScript('arguments[0].scrollIntoView({block:"center"})', row);
  const menu = await row.openContextMenu();
  await sleep(SETTLE);
  await shot(name);
  const labels = (await Promise.all((await menu.getItems()).map((i) => i.getLabel()))).filter((l) => l.trim() !== '');
  await menu.close();
  await sleep(500);
  return labels;
}

suite('Sidebar trees offer the graph view\'s context-menu verbs (bw-cmmw)', function () {
  this.timeout(10 * 60_000);
  const menus: Record<string, string[]> = {};
  let view: SideBarView;

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(SHOTS, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    const control = await new ActivityBar().getViewControl('Beadweaver');
    view = (await control!.openView()) as SideBarView;
    await new Workbench().executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
  });

  test('Active Beads: right-click the bead\'s Needs you row', async () => {
    const section = await view.getContent().getSection<CustomTreeSection>('Active Beads', CustomTreeSection);
    await section.expand();
    await sleep(SETTLE);
    const row = await waitFor(`${BEAD} in Active Beads`, async () => (await section.findItem(startsWith(BEAD), 3)) as CustomTreeItem | undefined);
    menus.activeBeads = await treeMenu(row, '01-active-beads-menu');
  });

  test('All Issues: right-click the same bead under its epic', async () => {
    const section = await view.getContent().getSection<CustomTreeSection>('All Issues', CustomTreeSection);
    await section.expand();
    await sleep(SETTLE);
    const epic = await waitFor(`${EPIC} in All Issues`, async () => (await section.findItem(startsWith(`${EPIC} `), 2)) as CustomTreeItem | undefined);
    await epic.expand();
    await sleep(SETTLE);
    const row = await waitFor(`${BEAD} under ${EPIC}`, async () => {
      for (const child of await epic.getChildren()) {
        if (await startsWith(BEAD)(child)) return child as CustomTreeItem;
      }
      return undefined;
    });
    menus.allIssues = await treeMenu(row, '02-all-issues-menu');
  });

  test('Dispatch graph: right-click the same bead\'s card', async () => {
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    const webview = new WebView();
    await webview.switchToFrame(20_000);
    // The graph is the Dispatch tab's canvas (beside Now and Epic map).
    await (await driver().wait(until.elementLocated(By.xpath(".//div[@role='tablist']/button[normalize-space(text())='Dispatch']")), 20_000)).click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await sleep(SETTLE);
    const card = async (): Promise<WebElement> => {
      for (const c of await webview.findWebElements(By.css('.card'))) {
        if ((await c.getAttribute('data-id')) === BEAD) return c;
      }
      throw new Error(`no .card with data-id="${BEAD}"`);
    };
    // A real (non-scripted) right-click computes on-screen coordinates, so the card must be on screen; selecting it
    // first (a scripted click, then Escape for the Peek it opens) is how dispatch-graph-v4-walkthrough.ts does it.
    await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", await card());
    await sleep(500);
    await driver().executeScript('arguments[0].click()', await card());
    await sleep(SETTLE);
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(500);
    await driver().actions().contextClick(await card()).perform();
    await sleep(SETTLE);
    await webview.switchBack();
    try {
      await driver().wait(until.elementsLocated(By.css('.monaco-menu')), 10_000, 'right-click opens a menu in the outer workbench document');
    } catch (err) {
      await shot('debug-graph-no-menu');
      throw err;
    }
    await sleep(500);
    await shot('03-graph-card-menu');
    const spans = await driver().findElements(By.css('.monaco-menu .action-label'));
    menus.graph = (await Promise.all(spans.map((s) => s.getText()))).map((t) => t.trim()).filter((t) => t !== '');
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(500);
  });

  suiteTeardown(() => {
    const sorted = (l: string[] | undefined) => [...(l ?? [])].sort();
    const shared = sorted(menus.graph?.filter((l) => !GRAPH_ONLY.includes(l)));
    const report = {
      bead: BEAD,
      menus,
      graphMinusCanvasVerbs: shared,
      activeBeadsEqualsGraph: JSON.stringify(sorted(menus.activeBeads)) === JSON.stringify(shared),
      allIssuesEqualsGraph: JSON.stringify(sorted(menus.allIssues)) === JSON.stringify(shared),
    };
    fs.writeFileSync(path.join(OUT, 'menus.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
  });

  test('the two sidebar menus equal the graph menu, less Peek and the two Spotlights', () => {
    const shared = [...(menus.graph ?? []).filter((l) => !GRAPH_ONLY.includes(l))].sort();
    assert.ok(shared.length > 5, `graph menu: ${JSON.stringify(menus.graph)}`);
    assert.deepStrictEqual([...(menus.activeBeads ?? [])].sort(), shared, 'Active Beads');
    assert.deepStrictEqual([...(menus.allIssues ?? [])].sort(), shared, 'All Issues');
  });
});
