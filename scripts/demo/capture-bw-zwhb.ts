/**
 * bw-zwhb: the redesigned bead cards on the Graph, in colour and in greyscale, with the docked Peek open and at a
 * ~900px window.
 *
 * Run via: npm run demo:capture-bw-zwhb
 * Output:  docs/demos/bw-zwhb/screenshots/
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const OUT = path.resolve(__dirname, '../../docs/demos/bw-zwhb/screenshots');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

suite('bw-zwhb: the redesigned bead cards', function () {
  this.timeout(5 * 60_000);
  const driver = () => VSBrowser.instance.driver;

  async function shot(name: string): Promise<void> {
    await sleep(700);
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));
    console.log(`  Captured: ${name}.png`);
  }

  test('cards, greyscale, docked Peek and a narrow window', async function () {
    fs.mkdirSync(OUT, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(6000);
    const view = new WebView();
    await view.switchToFrame(20_000);

    const tab = await driver().wait(until.elementLocated(By.xpath(`.//div[@role='tablist']//button[normalize-space(text())='Dispatch']`)), 20_000);
    await tab.click();
    await sleep(2000);
    const graphButtons = await driver().findElements(By.xpath(`.//div[contains(@class,'views')]//button[normalize-space(text())='Graph']`));
    if (graphButtons.length > 0) {
      await graphButtons[0].click();
    }
    await driver().wait(until.elementLocated(By.css('.card')), 30_000);
    await sleep(3500);
    await shot('01-cards');

    // AC1: the same board with the colour taken out -- each state is still told apart by its icon shape.
    await driver().executeScript(`document.documentElement.style.filter = 'grayscale(1)'`);
    await shot('02-greyscale');
    await driver().executeScript(`document.documentElement.style.filter = ''`);

    // The docked Peek, on the first card.
    const card = await driver().findElement(By.css('.card'));
    await card.click();
    await driver().wait(until.elementLocated(By.css('.peek.docked')), 10_000);
    await shot('03-docked-peek');

    // The cards at full size (the canvas is drawn scaled to fit): one crop per lane that holds a decision or running card.
    await driver().executeScript(`document.querySelector('.canvas-surface').style.transform = 'translate(0px, 0px) scale(1)'`);
    await sleep(800);
    const lanes = await driver().findElements(By.css('.lane'));
    let n = 0;
    for (const lane of lanes) {
      const kinds = (await driver().executeScript(`return [...arguments[0].parentElement.querySelectorAll('.card')].filter((c) => { const r = c.getBoundingClientRect(), l = arguments[0].getBoundingClientRect(); return r.left >= l.left && r.right <= l.right && r.top >= l.top && r.bottom <= l.bottom; }).map((c) => [...c.classList].find((k) => k.startsWith('kind-')))`, lane)) as string[];
      if (n < 3 && (kinds.includes('kind-decision') || kinds.includes('kind-running') || kinds.includes('kind-failed'))) {
        await driver().executeScript('arguments[0].scrollIntoView({ block: "start" })', lane);
        await sleep(500);
        n++;
        fs.writeFileSync(path.join(OUT, `05-lane-full-size-${n}.png`), Buffer.from(await lane.takeScreenshot(), 'base64'));
        console.log(`  Captured lane crop ${n} (${kinds.join(',')})`);
      }
    }

    // AC3: nothing overflows a card at about 900px -- the page capped to that width.
    await driver().executeScript(`document.querySelector('.dispatch').style.maxWidth = '900px'; document.documentElement.style.filter = ''`);
    await sleep(2500);
    const overflowing = (await driver().executeScript(`
      return [...document.querySelectorAll('.card')].filter((c) => c.scrollWidth > c.clientWidth + 1 || [...c.querySelectorAll('.cid, .state-label')].some((e) => e.scrollWidth > e.clientWidth + 1 && !e.classList.contains('state-label'))).map((c) => c.dataset.id);
    `)) as string[];
    fs.writeFileSync(path.join(OUT, 'overflow-at-900.json'), JSON.stringify({ pageWidth: 900, overflowingCards: overflowing }, null, 2));
    await shot('04-narrow-900');
    await view.switchBack();
  });
});
