/**
 * Screenshot evidence for bw-hfze.7 (AC3): the Now tab, the sidebar and the decision screen in light, dark and
 * high-contrast themes, each painting a state in the one colour docs/design/conventions.md "State colours" gives it.
 *
 * Run via: npm run demo:capture-bw-hfze-7
 * Output:  .beads/bw-media/bw-hfze.7/screenshots/<theme>-<screen>.png in the main checkout (not committed; `node scripts/demo/media-dir.js bw-hfze.7`)
 *
 * `--stage` (setup-demo-state.js) labels `demo-play2` `dispatch-needs-merge`, so the sidebar's Needs the user group, the
 * Now tab's Needs the user column and the decision screen all have a bead to show.
 */
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, CustomTreeItem, CustomTreeSection, InputBox, Key, SideBarView, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

// Demo output is not committed (bw-vbsy.1): it goes to .beads/bw-media/<bead-id>/ of the main checkout, whichever worktree runs this.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ensureMediaDir } = require(path.resolve(__dirname, '../../scripts/demo/media-dir.js')) as { ensureMediaDir: (id: string) => string };
const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : ensureMediaDir('bw-hfze.7');
const SHOTS = path.join(OUT, 'screenshots');
const SETTLE = 2000;
const LONG_SETTLE = 4000;
const THEMES: Array<{ key: string; name: string }> = [
  { key: 'light', name: 'Light Modern' },
  { key: 'dark', name: 'Dark Modern' },
  { key: 'hc', name: 'Dark High Contrast' },
];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const driver = () => VSBrowser.instance.driver;

async function shot(name: string): Promise<void> {
  await sleep(600);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function setTheme(name: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await new Workbench().executeCommand('Preferences: Color Theme');
      const input = await InputBox.create();
      await sleep(500);
      await input.setText(name);
      await input.confirm();
      await sleep(LONG_SETTLE);
      return;
    } catch (err) {
      if (attempt >= 3) throw err;
      await driver().actions().sendKeys(Key.ESCAPE).perform();
      await sleep(SETTLE);
    }
  }
}

async function openSidebar(): Promise<SideBarView> {
  const control = await new ActivityBar().getViewControl('Beadweaver');
  const view = (await control?.openView()) as SideBarView;
  await sleep(SETTLE);
  return view;
}

suite('One colour per state, in three themes (bw-hfze.7)', function () {
  this.timeout(10 * 60_000);

  suiteSetup(async function () {
    this.timeout(90_000);
    fs.mkdirSync(SHOTS, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
  });

  for (const theme of THEMES) {
    test(`${theme.name}: sidebar, Now tab and decision screen`, async function () {
      await setTheme(theme.name);

      // The sidebar: every group and row in its state's colour.
      const view = await openSidebar();
      await new Workbench().executeCommand('Beadweaver: Refresh');
      await sleep(LONG_SETTLE);
      const needs = await view.getContent().getSection<CustomTreeSection>('Active Beads', CustomTreeSection);
      await needs.expand();
      await sleep(SETTLE);
      await shot(`${theme.key}-sidebar`);

      // The Now tab: the Needs the user, Working and Done columns beside each other.
      await new Workbench().executeCommand('Beadweaver: Open Dispatch');
      await sleep(LONG_SETTLE);
      const webview = new WebView();
      await webview.switchToFrame(20_000);
      await (await driver().wait(until.elementLocated(By.xpath(".//div[@role='tablist']/button[normalize-space(text())='Now']")), 20_000)).click();
      await sleep(SETTLE);
      await driver().wait(until.elementLocated(By.css('section.now-col .card')), 20_000);
      await webview.switchBack();
      await shot(`${theme.key}-now`);
      await new Workbench().executeCommand('workbench.action.closeActiveEditor');
      await sleep(500);

      // The decision screen: Merge… on the Ready to merge bead.
      const sidebar = await openSidebar();
      const section = await sidebar.getContent().getSection<CustomTreeSection>('Active Beads', CustomTreeSection);
      await section.expand();
      const stop = Date.now() + 30_000;
      let item: CustomTreeItem | undefined;
      while (!item && Date.now() < stop) {
        item = (await section.findItem(async (el) => (await el.getLabel()).startsWith('demo-play2'), 2)) as CustomTreeItem | undefined;
        if (!item) await sleep(1000);
      }
      if (!item) throw new Error('demo-play2 is not in the Active Beads tree');
      const menu = await item.openContextMenu();
      const entry = await menu.getItem('Beadweaver: Merge…');
      if (!entry) throw new Error('"Beadweaver: Merge…" is not in the context menu');
      await entry.select();
      await sleep(LONG_SETTLE);
      await shot(`${theme.key}-decision`);
      await new Workbench().executeCommand('workbench.action.closeActiveEditor');
      await sleep(500);
    });
  }
});
