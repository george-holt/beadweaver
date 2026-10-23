/**
 * bw-vfhe: every button in the Dispatch panel (Now, Dispatch and Epic map tabs, header, Up next strip), screenshotted
 * and audited from the rendered DOM. A button counts as unstyled when its computed background and border are still
 * the browser's own button look: the same as a probe button with `all: revert` (the user-agent styles) in that page.
 *
 * Run via: npm run demo:capture-bw-vfhe
 * Output:  docs/demos/bw-vfhe/<before|after>/: one screenshot per tab and buttons.json, the audit. The folder is
 *          "before" while any button is unstyled and "after" once none is, so the run names its own result.
 */
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench, until } from 'vscode-extension-tester';

const DEMO_DIR = path.resolve(__dirname, '../../docs/demos/bw-vfhe');
const TABS = ['Now', 'Dispatch', 'Epic map'] as const;

interface ButtonAudit {
  tab: string;
  cls: string;
  text: string;
  background: string;
  border: string;
  unstyled: boolean;
}

// In-page: each visible button's computed look against a user-agent button's.
const AUDIT = `
  const probe = document.createElement('button');
  probe.setAttribute('style', 'all: revert');
  probe.textContent = 'probe';
  document.body.appendChild(probe);
  const ua = getComputedStyle(probe);
  const uaBackground = ua.backgroundColor;
  const uaBorder = ua.borderTopStyle + ' ' + ua.borderTopColor;
  probe.remove();
  return [...document.querySelectorAll('button')]
    .filter((b) => b.getClientRects().length > 0)
    .map((b) => {
      const s = getComputedStyle(b);
      const border = s.borderTopStyle + ' ' + s.borderTopColor;
      return {
        cls: b.className,
        text: (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 40),
        background: s.backgroundColor,
        border,
        unstyled: s.backgroundColor === uaBackground && border === uaBorder,
      };
    });
`;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-vfhe: Dispatch panel buttons, screenshotted and audited per tab', function () {
  this.timeout(5 * 60_000);
  const driver = () => VSBrowser.instance.driver;

  suiteSetup(async function () {
    this.timeout(90_000);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000); // let the extension activate and read beads
    await new Workbench().executeCommand('Beadweaver: Open Dispatch');
    await sleep(6000);
  });

  test('every tab: screenshot and button audit', async function () {
    const view = new WebView();
    const shots: { tab: string; png: Buffer }[] = [];
    const audit: ButtonAudit[] = [];
    for (const tab of TABS) {
      await view.switchToFrame(20_000);
      const button = await driver().wait(until.elementLocated(By.xpath(`.//button[@role='tab'][normalize-space(text())='${tab}']`)), 20_000);
      await button.click();
      await sleep(2500);
      const rows = (await driver().executeScript(AUDIT)) as Omit<ButtonAudit, 'tab'>[];
      audit.push(...rows.map((r) => ({ tab, ...r })));
      await view.switchBack();
      shots.push({ tab, png: Buffer.from(await driver().takeScreenshot(), 'base64') });
    }
    const unstyled = audit.filter((a) => a.unstyled);
    const out = path.join(DEMO_DIR, unstyled.length > 0 ? 'before' : 'after');
    fs.mkdirSync(out, { recursive: true });
    for (const s of shots) fs.writeFileSync(path.join(out, `${s.tab.toLowerCase().replace(' ', '-')}.png`), s.png);
    fs.writeFileSync(path.join(out, 'buttons.json'), JSON.stringify(audit, null, 2) + '\n');
    console.log(`  ${audit.length} buttons, ${unstyled.length} unstyled -> ${out}`);
    for (const u of unstyled) console.log(`    [${u.tab}] class="${u.cls}" "${u.text}"`);
  });
});
