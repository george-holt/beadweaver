/**
 * Live-window check of the Stop verb (bw-vbvr), against a real VS Code window, a real background session (the
 * scripted `claude` stand-in, scripts/demo/fake-claude.js, so no quota is spent) and the real extension -- driven
 * like verify-show-bead.ts. Unit tests already prove the package.json wiring and the no-verify-retry logic in
 * isolation; this is what no unit test reaches: a real Dispatch-panel button click and a real Sessions-tree
 * right-click resolve to Stop in a live window, and pressing it actually kills the running process without the
 * bead ever moving through Verifying/Failed/Ready-to-merge.
 *
 * Not runnable on its own: scripts/demo/run-verify-stop.js stages the isolated bw-demo copy, the scripted `claude`
 * and the settings, and creates the one bead this drives (BW_VERIFY_STOP_BEAD).
 *
 * Run via: npm run demo:verify-stop
 */
import * as assert from 'assert';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, DefaultTreeSection, Key, ModalDialog, SideBarView, VSBrowser, WebElement, WebView, Workbench } from 'vscode-extension-tester';
import { until } from 'selenium-webdriver';

const DEMO = process.env.BW_WINDOW_DEMO ?? process.env.BW_VERIFY_STOP_DEMO ?? '';
const BEAD = process.env.BW_VERIFY_STOP_BEAD ?? '';
const LOGDIR = process.env.BW_VERIFY_STOP_LOGDIR ?? '';
const SETTLE = 2000;
const LONG_SETTLE = 6000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Bead {
  status: string;
  labels: string[];
  metadata: Record<string, string>;
}

function show(id: string): Bead {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO, encoding: 'utf8' }));
  const b = Array.isArray(v) ? v[0] : v;
  return { status: b.status, labels: b.labels ?? [], metadata: b.metadata ?? {} };
}

/** What the scripted session printed: one log file per `claude` invocation. */
const logText = (): string =>
  fs
    .readdirSync(LOGDIR)
    .filter((n) => n.startsWith('claude-'))
    .map((n) => fs.readFileSync(path.join(LOGDIR, n), 'utf8'))
    .join('\n');

/** The scripted session's own report of its pid (the stand-in logs `<id>: pid N, session S`). */
function pidOf(id: string): number | undefined {
  const m = new RegExp(`${id}: pid (\\d+), session (\\S+)`).exec(logText());
  return m ? Number(m[1]) : undefined;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number, pollMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}; ${BEAD}: ${JSON.stringify(show(BEAD))}`);
    }
    await sleep(pollMs);
  }
}

function rowOf(id: string): ReturnType<typeof By.xpath> {
  return By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`);
}

/** Every row's id, read from its `.meta` span, for a diagnostic when the wanted row never shows up. */
async function visibleRowIds(view: WebView): Promise<string[]> {
  try {
    const metas = await view.findWebElements(By.css('button.row span.meta'));
    const texts = await Promise.all(metas.map((m) => m.getText()));
    return texts.map((t) => t.split(' · ')[0]);
  } catch {
    return [];
  }
}

/** The bead's row in the Dispatch panel, retried: a cold first activation (bd read, dependency preflight) can take a while to render its first list. */
async function findRow(view: WebView, id: string): Promise<WebElement> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await view.findWebElement(rowOf(id));
    } catch (err) {
      if (attempt >= 12) {
        throw new Error(`${id}: row never appeared in the Dispatch list; rows seen there: ${(await visibleRowIds(view)).join(', ') || '(none)'}\n${(err as Error).message}`);
      }
      await sleep(3000);
    }
  }
}

async function command(workbench: Workbench, name: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await workbench.executeCommand(name);
      return;
    } catch (err) {
      if (attempt >= 4) throw err;
      await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
      await sleep(SETTLE);
    }
  }
}

/**
 * The page opens on the Graph by default (webview/dispatch/index.tsx: `centre` starts 'graph' unless saved
 * webview state says 'list', which a fresh/disposed panel never has); the Dispatch panel's row-and-detail UI this
 * script drives is the "Beads" list centre, so every open switches to it. Idempotent: harmless if already there.
 */
async function switchToList(view: WebView): Promise<void> {
  const button = await VSBrowser.instance.driver.wait(
    until.elementLocated(By.xpath(".//div[@class='views']//button[normalize-space(text())='Beads']")),
    20_000,
    "the views toggle's Beads button never appeared",
  );
  await button.click();
  await sleep(SETTLE);
}

/** Opens the Dispatch panel, selects the bead and presses one of its inspector buttons. */
async function pressButton(workbench: Workbench, id: string, label: string): Promise<void> {
  await command(workbench, 'Beadweaver: Open Dispatch');
  await sleep(LONG_SETTLE);
  const view = new WebView();
  await view.switchToFrame(20_000);
  try {
    await switchToList(view);
    const row = await findRow(view, id);
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
    await row.click();
    await sleep(SETTLE);
    const buttons = await view.findWebElements(By.xpath(`//button[normalize-space()='${label}']`));
    assert.ok(buttons.length > 0, `${id} has no "${label}" button`);
    await buttons[0].click();
  } finally {
    await view.switchBack();
  }
  // bw-cgns: a fresh installation's first dispatch (Sling now) shows a one-time modal policy disclosure
  // ("Continue") that blocks every other command, including closing this editor, until dismissed.
  try {
    await new ModalDialog().pushButton('Continue');
  } catch {
    // not shown (already acknowledged this run, or this press was not a dispatch): nothing to dismiss
  }
  await sleep(SETTLE);
  await command(workbench, 'workbench.action.closeActiveEditor');
}

suite('Stop (bw-vbvr): a real Dispatch-panel click ends a real session with no verify/retry', function () {
  this.timeout(180_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(90_000);
    assert.ok(BEAD, 'BW_VERIFY_STOP_BEAD must be set by run-verify-stop.js');
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE + 2000);
    workbench = new Workbench();
  });

  test('Sling now starts a real background session (a pid the scripted claude reports)', async () => {
    await pressButton(workbench, BEAD, 'Sling now');
    await waitFor(`${BEAD} to record dispatch-running and a pid`, () => show(BEAD).labels.includes('dispatch-running') && pidOf(BEAD) !== undefined, 60_000);
    assert.ok(alive(pidOf(BEAD)!), 'the scripted session process is alive right after Sling now');
  });

  test('the Sessions tree right-click menu on the running row offers Stop', async () => {
    const control = await new ActivityBar().getViewControl('Beadweaver');
    const sideBar = await control?.openView();
    assert.ok(sideBar, 'Beadweaver activity bar container did not open');
    const section = await (sideBar as SideBarView).getContent().getSection('Sessions');
    const items = await (section as DefaultTreeSection).getVisibleItems();
    let row: WebElement | undefined;
    for (const it of items) {
      const label = await (it as unknown as { getLabel(): Promise<string> }).getLabel();
      if (label.startsWith(BEAD)) {
        row = it as unknown as WebElement;
        break;
      }
    }
    assert.ok(row, `${BEAD} is not a visible row in the Sessions tree`);
    const menu = await (row as unknown as { openContextMenu(): Promise<{ getItems(): Promise<Array<{ getLabel(): Promise<string> }>> }> }).openContextMenu();
    const labels = await Promise.all((await menu.getItems()).map((i) => i.getLabel()));
    assert.ok(labels.some((l) => /Stop/i.test(l)), `Sessions-tree context menu for ${BEAD} does not list Stop: ${labels.join(', ')}`);
    await VSBrowser.instance.driver.actions().sendKeys(Key.ESCAPE).perform();
    await sleep(SETTLE);
  });

  test('pressing Stop kills the real process, with no verify and no retry: the bead stays dispatch-running, session lost', async () => {
    const pid = pidOf(BEAD)!;
    await pressButton(workbench, BEAD, 'Stop');
    await waitFor(`${pid} (${BEAD}'s session) to exit`, () => !alive(pid), 15_000);

    // Give any (wrongly) triggered verify/retry chain a real chance to run before asserting it did not (bw-vbvr AC).
    await sleep(8000);

    const after = show(BEAD);
    assert.deepStrictEqual(after.labels.filter((l) => l.startsWith('dispatch-')), ['dispatch-running'], 'Stop must leave the bead dispatch-running: no verify, so no dispatch-verifying/failed/needs-merge/retrying');
    assert.strictEqual(after.metadata.dispatch_retry_count ?? '0', '0', 'Stop must never spend a retry');
  });

  test('Set aside… is now offered (Session lost): the inspector panel shows it as a button', async () => {
    await command(workbench, 'Beadweaver: Open Dispatch');
    await sleep(LONG_SETTLE);
    const view = new WebView();
    await view.switchToFrame(20_000);
    try {
      await switchToList(view);
      const row = await findRow(view, BEAD);
      await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
      await row.click();
      await sleep(SETTLE);
      const setAside = await view.findWebElements(By.xpath("//button[normalize-space()='Set aside…']"));
      assert.ok(setAside.length > 0, `${BEAD} does not offer Set aside… after Stop`);
    } finally {
      await view.switchBack();
    }
    await command(workbench, 'workbench.action.closeActiveEditor');
  });
});
