/**
 * Screenshot capture for the Dispatch centre toggle's new views (bw-uczr.3): light and dark PNGs of
 * whichever view `--view` asks for, against a real VS Code Extension Development Host window (the
 * same mechanism verify-bead-graph.ts and verify-graph-head-theme.ts use). Dependencies, Focus and
 * Matrix are placeholders until their own bead lands (bw-uczr.4/.5, .7, .10); this script's CLI and
 * output shape are the contract those beads' own `[review]` criteria point at, so it does not change
 * once they add real content.
 *
 * Run via: npm run demo:dep-views -- --view <graph|dependencies|focus|matrix|beads> [--level epics|beads] [--bead <id>] [--minimap map|list]
 * (scripts/demo/run-dep-views-demo.js parses the CLI and seeds the complex bw-demo scenario.)
 * Writes docs/demos/dep-views/screenshots/<view>-<light|dark>.png, or <view>-<minimap>-<light|dark>.png
 * when `--minimap` is given (bw-uczr.9), so a map run and a list run never overwrite each other.
 */
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, By, InputBox, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/dep-views/screenshots');
const VIEW = process.env.BW_DEP_VIEW ?? 'dependencies';
// Accepted now, for the views that add them (bw-uczr.7's bead, bw-uczr.9's minimap); unused by a placeholder.
const BEAD = process.env.BW_DEP_BEAD;
/** The Dependencies view's own level (bw-uczr.5): 'epics' (the default) or 'beads'. */
const LEVEL = process.env.BW_DEP_LEVEL;
// Focus only (bw-uczr.9): clicks the mini-map's own Map/List toggle before the screenshot.
const MINIMAP = process.env.BW_DEP_MINIMAP;
const SETTLE = 1000;
const LONG_SETTLE = 3500;

/** The toggle's button label for each centre id (webview/dispatch/index.tsx's `CENTRE_VIEWS`). */
const VIEW_LABEL: Record<string, string> = {
  graph: 'Graph',
  dependencies: 'Dependencies',
  focus: 'Focus',
  matrix: 'Matrix',
  beads: 'Beads',
};

function ensureDir(): void {
  fs.mkdirSync(OUT, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite(`Dependency views screenshot capture: ${VIEW} (bw-uczr.3)`, function () {
  this.timeout(10 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  async function shot(themeKey: string): Promise<void> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    const name = VIEW === 'focus' && MINIMAP ? `${VIEW}-${MINIMAP}-${themeKey}.png` : `${VIEW}-${themeKey}.png`;
    fs.writeFileSync(path.join(OUT, name), Buffer.from(img, 'base64'));
    console.log(`  Captured: ${name}`);
  }

  async function clickToggle(label: string): Promise<void> {
    const toggle = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='views']//button[normalize-space(text())='${label}']`)), 20_000);
    await toggle.click();
  }

  async function clickBeadRow(bead: string): Promise<void> {
    const rows = await view.findWebElements(By.xpath(`.//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${bead}')]]`));
    if (rows.length > 0) {
      await rows[0].click();
    }
  }

  /** The mini-map's own Map/List toggle (bw-uczr.9), beside the Focus board. */
  async function clickMinimapMode(label: 'Map' | 'List'): Promise<void> {
    const tab = await driver().wait(until.elementLocated(By.xpath(`.//div[@class='minimap-toggle']//button[normalize-space(text())='${label}']`)), 20_000);
    await tab.click();
  }

  /** The Dependencies view's own Epics|Beads toggle (bw-uczr.5), beside its level head. */
  async function clickLevel(label: 'Epics' | 'Beads'): Promise<void> {
    const level = await driver().wait(until.elementLocated(By.xpath(`.//div[contains(@class,'dep-level-toggle')]//button[normalize-space(text())='${label}']`)), 20_000);
    await level.click();
  }

  async function openView(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    if (VIEW === 'focus' && BEAD) {
      // Focus (bw-uczr.7) draws nothing until a bead is already the shared selection (bw-uczr.3) --
      // there is no row to click in an empty Focus view. Pick BEAD from Beads first, which does list
      // every row, then switch to Focus: it opens already centred on the selection it shares.
      await clickToggle('Beads');
      await sleep(SETTLE);
      await clickBeadRow(BEAD);
      await sleep(SETTLE);
      await clickToggle('Focus');
      await sleep(SETTLE);
      if (MINIMAP === 'map' || MINIMAP === 'list') {
        await clickMinimapMode(MINIMAP === 'map' ? 'Map' : 'List');
        await sleep(SETTLE);
      }
      return;
    }
    await clickToggle(VIEW_LABEL[VIEW] ?? 'Graph');
    await sleep(SETTLE);
    if (VIEW === 'dependencies' && LEVEL === 'beads') {
      await clickLevel('Beads');
      await sleep(LONG_SETTLE);
    }
    if (BEAD) {
      await clickBeadRow(BEAD);
      await sleep(SETTLE);
    }
  }

  async function setTheme(name: string): Promise<void> {
    await view.switchBack();
    await new Workbench().executeCommand('Preferences: Color Theme');
    const input = await InputBox.create();
    await input.setText(name);
    await input.confirm();
    await sleep(LONG_SETTLE);
    await openView();
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDir();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await openView();
  });

  suiteTeardown(async function () {
    if (view) {
      await view.switchBack();
    }
  });

  const THEMES: Array<{ name: string; key: string }> = [
    { name: 'Light Modern', key: 'light' },
    { name: 'Dark Modern', key: 'dark' },
  ];

  for (const theme of THEMES) {
    test(`${VIEW} view: ${theme.name}`, async function () {
      await setTheme(theme.name);
      await shot(theme.key);
    });
  }
});
