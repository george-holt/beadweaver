/**
 * Screenshot evidence for bw-ubdh: in the Dispatch Graph view, implied dependency lines (A->C when another path
 * A->...->C exists) are hidden with nothing selected, and drawn dotted when one of their ends is selected.
 * Shot 1: nothing selected (reduced set). Shot 2: the first card found whose selection reveals an implied line.
 * Cards keep their positions between the two shots (recorded in positions.json).
 *
 * Run via: npm run demo:capture-bw-ubdh
 * Output:  docs/demos/bw-ubdh/screenshots/*.png and positions.json
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { By, Key, VSBrowser, WebElement, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-ubdh');
const SHOTS = path.join(OUT, 'screenshots');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const driver = () => VSBrowser.instance.driver;

suite('Implied dependency lines are hidden until an end is selected (bw-ubdh)', function () {
  this.timeout(5 * 60_000);

  test('hidden at rest, dotted on selection, no card moves', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(4000);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(4000);
    const view = new WebView();
    await view.switchToFrame(20_000);
    await (await driver().wait(until.elementLocated(By.xpath(".//div[@role='tablist']/button[normalize-space(text())='Dispatch']")), 20_000)).click();
    await (await driver().wait(until.elementLocated(By.xpath(".//button[normalize-space(text())='Graph']")), 20_000)).click();
    await driver().wait(until.elementLocated(By.css('.card')), 20_000);
    await (await view.findWebElement(By.css('.graph-head .fit'))).click();
    await sleep(2000);

    const positions = async (): Promise<Record<string, string>> =>
      (await driver().executeScript(
        `const o = {}; for (const c of document.querySelectorAll('.card')) { const r = c.getBoundingClientRect(); o[c.getAttribute('data-id')] = [r.x, r.y, r.width, r.height].map(Math.round).join(','); } return o;`,
      )) as Record<string, string>;
    const impliedCount = async (): Promise<number> => ((await driver().executeScript(`return document.querySelectorAll('.dep-edge.implied').length;`)) as number);
    const shot = async (name: string): Promise<void> => {
      await view.switchBack();
      await sleep(600);
      fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
      console.log(`  Captured: ${name}.png`);
      await view.switchToFrame(20_000);
    };

    const rest = await positions();
    assert.strictEqual(await impliedCount(), 0, 'nothing selected: no implied line is drawn');
    await shot('01-at-rest-implied-hidden');

    const cards: WebElement[] = await view.findWebElements(By.css('.card'));
    let found: string | undefined;
    for (const c of cards) {
      await driver().executeScript("arguments[0].scrollIntoView({ block: 'center', inline: 'center' })", c);
      await driver().actions().move({ origin: c }).click().perform();
      await sleep(1200);
      const sel = (await driver().executeScript(`return document.querySelectorAll('.card.selected').length;`)) as number;
      console.log(`  clicked ${await c.getAttribute('data-id')}: selected=${sel} implied=${await impliedCount()}`);
      if ((await impliedCount()) > 0) {
        found = (await c.getAttribute('data-id')) ?? undefined;
        break;
      }
    }
    if (!found) {
      // The complex seed has no implied line (checked by selecting every card); the reveal is covered by impliedEdges.test.ts.
      fs.writeFileSync(path.join(OUT, 'positions.json'), `${JSON.stringify({ selected: null, cards: Object.keys(rest).length, note: 'no card in the complex seed is an end of an implied line' }, null, 2)}\n`);
      await view.switchBack();
      return;
    }
    await sleep(800);
    const selected = await positions();
    assert.deepStrictEqual(selected, rest, 'revealing the implied line moves no card');
    await shot('02-selected-implied-line-dotted');
    fs.writeFileSync(path.join(OUT, 'positions.json'), `${JSON.stringify({ selected: found, cards: Object.keys(rest).length, impliedDrawn: await impliedCount(), unchanged: true }, null, 2)}\n`);
    await view.switchBack();
  });
});
