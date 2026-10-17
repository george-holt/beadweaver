/**
 * Evidence capture for bw-exma: the graph header's Fit and Critical path buttons render with VS
 * Code button theme colours (not the browser-default grey button), with hover and keyboard focus
 * visible, and Critical path's pressed state readable without colour alone -- against a real VS
 * Code Extension Development Host window (the same mechanism verify-bead-graph.ts uses).
 *
 * Run via: npm run demo:verify-graph-head-theme
 * Needs the complex bw-demo seed (run-extest.js --scenario complex does this).
 *
 * Set BW_SHOT_STATE=before|after (default "after") to label the screenshots, so the same script
 * captures both sides of the fix when run once against the pre-fix CSS and once against the fix.
 * Writes docs/demos/bw-exma/screenshots/graph-head-<state>-<theme>-<shot>.png.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VSBrowser, Workbench, WebView, By, InputBox, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-exma/screenshots');
const STATE = process.env.BW_SHOT_STATE === 'before' ? 'before' : 'after';
const SETTLE = 1000;
const LONG_SETTLE = 3500;
// The complex seed's chain epic with a real critical path (demo-rel, also used by verify-bead-graph.ts).
const EPIC_ID = 'demo-rel';

function ensureDir(): void {
  fs.mkdirSync(OUT, { recursive: true });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('Graph header theming: Fit and Critical path (bw-exma)', function () {
  this.timeout(10 * 60_000);
  let view: WebView;
  const driver = () => VSBrowser.instance.driver;

  async function shot(name: string, themeKey: string): Promise<void> {
    await sleep(500);
    const img = await driver().takeScreenshot();
    fs.writeFileSync(path.join(OUT, `graph-head-${STATE}-${themeKey}-${name}.png`), Buffer.from(img, 'base64'));
  }

  // Idempotent: a theme switch reopens the frame but the React state (and so the single-epic focus) survives it,
  // so this only clicks "Open ... on its own" when the epic isn't already focused (it would otherwise find the
  // "Back to all epics" button under the same aria-label pattern and time out looking for the wrong one).
  async function openGraphSingleEpic(): Promise<void> {
    view = new WebView();
    await view.switchToFrame(20_000);
    const graphToggle = await driver().wait(until.elementLocated(By.xpath(".//div[@class='views']//button[normalize-space(text())='Graph']")), 20_000);
    await graphToggle.click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await sleep(SETTLE);
    const alreadyFocused = await view.findWebElements(By.css(`button.epic-open[aria-label="Back to all epics from ${EPIC_ID}"]`));
    if (alreadyFocused.length === 0) {
      const arrow = await driver().wait(until.elementLocated(By.css(`button.epic-open[aria-label="Open ${EPIC_ID} on its own"]`)), 10_000);
      await arrow.click();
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
    await openGraphSingleEpic();
  }

  suiteSetup(async function () {
    this.timeout(90_000);
    ensureDir();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    await openGraphSingleEpic();
  });

  suiteTeardown(async function () {
    if (view) await view.switchBack();
  });

  const THEMES: Array<{ name: string; key: string }> = [
    { name: 'Light Modern', key: 'light' },
    { name: 'Dark Modern', key: 'dark' },
    { name: 'Dark High Contrast', key: 'high-contrast' },
  ];

  for (const theme of THEMES) {
    test(`${theme.name}: Fit and Critical path are themed, with hover, keyboard focus and a non-colour pressed state`, async function () {
      await setTheme(theme.name);

      const toggle = await view.findWebElement(By.css('.critical-toggle'));
      const fit = await view.findWebElement(By.css('.graph-head .fit'));
      assert.strictEqual(await toggle.getAttribute('aria-pressed'), 'false', 'critical path starts off');

      // VS Code injects vscode-${light|dark|high-contrast}[-light] onto the webview's own body: a real
      // assertion that the requested theme actually applied to the surface being screenshotted, not a guess.
      const bodyClass = await driver().executeScript<string>('return document.body.className');
      assert.ok((bodyClass ?? '').includes(`vscode-${theme.key}`), `expected the webview body to carry "vscode-${theme.key}", got "${bodyClass}"`);

      await shot('default', theme.key);

      await driver().actions().move({ origin: fit }).perform();
      await sleep(300);
      await shot('hover-fit', theme.key);
      // Move off, so the next shot isn't still mid-hover on another element.
      await driver().actions().move({ origin: toggle }).perform();

      // Neither a script .focus() (no "this came from the keyboard" signal, so :focus-visible never
      // matches) nor a real Tab/Shift+Tab keypress (the webview's own focus-trap blurs out to the host
      // on any Tab, landing on <body> every time -- verified: both land there regardless of the
      // starting element) lets this extest harness render a live focus ring inside the webview iframe.
      // So this checks the shipped CSS rule itself via the CSSOM instead of a rendered screenshot: it
      // is the same `:focus-visible { outline: ...; outline-offset: ... }` shape already shipped (and
      // so already exercised by real keyboard users) for .card, .handle, .col-splitter and
      // .state-bar .seg in this file.
      // Only meaningful against the fix (BW_SHOT_STATE=after, the default): the before pass captures
      // the pre-fix CSS on purpose, which has no such rule.
      if (STATE === 'after') {
        const focusRuleOk = await driver().executeScript<boolean>(`
          for (const sheet of document.styleSheets) {
            let rules;
            try { rules = sheet.cssRules; } catch (e) { continue; }
            for (const rule of rules) {
              if (rule.selectorText === '.critical-toggle:focus-visible' && /outline/.test(rule.style.cssText)) return true;
            }
          }
          return false;
        `);
        assert.ok(focusRuleOk, 'expected a shipped .critical-toggle:focus-visible rule setting outline');
      }

      await toggle.click();
      await sleep(SETTLE);
      assert.strictEqual(await toggle.getAttribute('aria-pressed'), 'true', 'critical path toggles on');
      await shot('pressed-critical', theme.key);
      await toggle.click();
      await sleep(SETTLE);
    });
  }
});
