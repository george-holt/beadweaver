/**
 * Capacity meters and the wait queue, from the user point of view (bw-hjrn.6): the ledger's two
 * capacity mini-meters and the native status bar text, the as-of state before any session has run
 * and again once every session has ended, and a second sling that queues behind the session cap and
 * starts on its own once the first session's slot frees.
 *
 * Driven by vscode-extension-tester against an isolated demo workspace (run-extest.js), with
 * `beadweaver.lite.maxSessions` set to 1 and the scripted session (fake-session.js, via
 * `beadweaver.lite.sessionCommand`) standing in for claude so no quota is spent and the timing is
 * deterministic. The capacity probe itself (src/dispatch/capacity.ts) is real -- the Agent SDK's
 * experimental usage control request against this machine's own signed-in `claude`, spending no
 * tokens -- so the meters may or may not carry a live reading depending on what that probe returns;
 * either state is captured and called out in the walkthrough rather than assumed.
 *
 * Run via: npm run demo:capacity
 * Output:  docs/demos/capacity/screenshots/
 */
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { VSBrowser, Workbench, WebView, By, until } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/capacity/screenshots');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const SETTLE = 2500;
const SHOUT = 'demo-shout';
const BYE = 'demo-bye';

function ensureDir(): void {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

function beadLabels(id: string): string[] {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO_PATH, encoding: 'utf8' }));
  return (Array.isArray(v) ? v[0] : v).labels ?? [];
}

function beadMeta(id: string): Record<string, unknown> {
  const v = JSON.parse(execSync(`bd show ${id} --json`, { cwd: DEMO_PATH, encoding: 'utf8' }));
  return (Array.isArray(v) ? v[0] : v).metadata ?? {};
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(what: string, ok: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}

/** The Dispatch panel's list row for a bead (its `.meta` line carries the id); clicking it expands the bead's detail. */
function rowOf(id: string): ReturnType<typeof By.xpath> {
  return By.xpath(`//button[contains(@class,'row')][.//span[@class='meta'][contains(., '${id}')]]`);
}

suite('Capacity meters and waiting beads, from the user point of view (bw-hjrn.6)', function () {
  this.timeout(5 * 60_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    ensureDir();
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000); // let the extension activate and read beads, and the window settle before the command palette is used
    workbench = new Workbench();
  });

  /** `Workbench.executeCommand` types into the command palette's input box, which is occasionally not yet
   * interactable right after it opens (observed live, bw-hjrn.6: `ElementNotInteractableError` from both
   * `InputBox.clear` and `InputBox.confirm`); retried rather than trusted on the first attempt. */
  async function runCommand(name: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await workbench.executeCommand(name);
        return;
      } catch (err) {
        if (attempt >= 4) throw err;
        console.log(`  command palette not ready for "${name}" (attempt ${attempt}); retrying`);
        await sleep(1000);
      }
    }
  }

  /**
   * Clicks a ready bead's row, opens its detail (the Sling button lives there), closes the frame back to the
   * outer window. A scripted session writing to the shared bd store in the background (worktree creation,
   * metadata) can race an automatic panel refresh and leave the list briefly missing a bead (observed live,
   * bw-hjrn.6); retried behind an explicit `Beadweaver: Refresh` rather than trusted on the first look.
   */
  async function openRow(id: string): Promise<void> {
    const driver = VSBrowser.instance.driver;
    for (let attempt = 1; ; attempt++) {
      const view = new WebView();
      await view.switchToFrame(20_000);
      const beadsToggle = await driver.wait(until.elementLocated(By.xpath("//div[contains(@class,'views')]/button[normalize-space()='Beads']")), 20_000);
      await beadsToggle.click();
      let row;
      try {
        row = await driver.wait(until.elementLocated(rowOf(id)), 8_000);
      } catch (err) {
        if (attempt >= 5) {
          const html = await driver.executeScript<string>(
            'return document.querySelector(".beads") ? document.querySelector(".beads").outerHTML : "(.beads not found) " + document.body.outerHTML.slice(0, 4000);',
          );
          fs.mkdirSync(path.dirname(OUT_DIR), { recursive: true });
          fs.writeFileSync(path.join(path.dirname(OUT_DIR), `debug-beads-dom-${id}.html`), html);
          console.log(`  [debug] dumped .beads DOM to debug-beads-dom-${id}.html`);
          throw err;
        }
        console.log(`  ${id} not in the list yet (attempt ${attempt}); refreshing and retrying`);
        await view.switchBack();
        await runCommand('Beadweaver: Refresh');
        await sleep(2000);
        continue;
      }
      await driver.executeScript('arguments[0].scrollIntoView({block:"center"})', row);
      await sleep(300);
      await row.click();
      await sleep(500);
      await view.switchBack();
      return;
    }
  }

  /**
   * Selects a card in the Graph view and opens its Peek popover (a click both selects and opens Peek,
   * webview/dispatch/graph.tsx). Used for demo-bye once it is `dispatch-queued`: the flat Beads list only
   * groups Eligible/In flight/Gated/Blocked/Draft rows (webview/dispatch/components.tsx's `GROUPS`), which
   * has no bucket for the `queued` state, so a queued bead has no row to click there at all -- Peek is the
   * surface that actually shows its "Slung: waiting for a session slot" subtitle.
   */
  async function peekCard(id: string): Promise<void> {
    const driver = VSBrowser.instance.driver;
    const view = new WebView();
    await view.switchToFrame(20_000);
    const graphToggle = await driver.wait(until.elementLocated(By.xpath("//div[contains(@class,'views')]/button[normalize-space()='Graph']")), 20_000);
    await graphToggle.click();
    const fit = await driver.wait(until.elementLocated(By.css('.graph-head .fit')), 20_000);
    await fit.click();
    const card = await driver.wait(until.elementLocated(By.xpath(`//button[contains(@class,'card')][@data-id='${id}']`)), 20_000);
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"})', card);
    await sleep(300);
    await card.click();
    await driver.wait(until.elementLocated(By.xpath(`//*[contains(@aria-label, 'Peek: ${id}')]`)), 10_000);
    await sleep(400);
    await view.switchBack();
  }

  /** Dismisses the once-per-installation dispatch-policy disclosure modal if this is the first sling of the run. */
  async function dismissPolicyModalIfShown(): Promise<void> {
    const continueButtons = await VSBrowser.instance.driver.findElements(
      By.xpath("//a[contains(@class,'monaco-button')][.//text()='Continue'] | //button[contains(@class,'monaco-button')][.//text()='Continue']"),
    );
    if (continueButtons.length > 0) {
      await continueButtons[0].click();
      await sleep(500);
    }
  }

  async function clickSling(id: string): Promise<void> {
    await openRow(id);
    const driver = VSBrowser.instance.driver;
    const view = new WebView();
    await view.switchToFrame(20_000);
    const slingButton = await driver.wait(until.elementLocated(By.xpath("//div[contains(@class,'bead-detail')]//div[contains(@class,'actions')]/button[1]")), 20_000);
    await slingButton.click();
    await view.switchBack();
    await dismissPolicyModalIfShown();
  }

  test('01-04: the ledger and status bar before any session has run, an over-cap sling that queues, then starts once room frees, and the as-of state again once both sessions have ended', async function () {
    this.timeout(5 * 60_000);

    await runCommand('Beadweaver: Open Dispatch');
    await sleep(SETTLE * 2); // the ledger and list render async

    // The capacity probe fires once at activation (src/extension.ts) and times out after 20s if it
    // gets no answer; wait it out so this first capture reflects whatever it actually resolved to,
    // live reading or the "no reading yet" fallback copy, rather than an in-flight probe.
    await sleep(22_000);
    await screenshot('01-ledger-and-status-bar-before-any-session');

    await clickSling(SHOUT);
    await waitFor(`${SHOUT} to settle as dispatch-running`, () => beadLabels(SHOUT).includes('dispatch-running'), 60_000);
    await sleep(SETTLE);
    await runCommand('Beadweaver: Refresh');
    await sleep(SETTLE);
    await screenshot('02-shout-running-sessions-1-of-1');

    // The session cap is 1 (capacity-settings.js): a second sling has nowhere to run and must queue
    // instead of being refused (bw-hjrn.3). demo-shout's own linger is long (capacity-settings.js)
    // precisely so this queued window is wide open rather than a race against it finishing -- captured
    // with the least possible delay once bd itself confirms the queue, before the webview's own
    // refresh cycle can catch up and the wait queue starts it.
    await clickSling(BYE);
    await waitFor(`${BYE} to queue with a wait reason`, () => beadLabels(BYE).includes('dispatch-queued') && beadMeta(BYE).dispatch_wait_reason !== undefined, 30_000);
    await runCommand('Beadweaver: Refresh');
    await sleep(800);
    await peekCard(BYE); // Graph view + Peek: the Beads list has no row for a queued bead (see peekCard's own comment)
    await screenshot('03-bye-queued-waiting-for-a-session-slot');

    // demo-shout's scripted session ends on its own (fake-session.js's --linger), verifies and frees
    // its slot; the wait queue (src/dispatch/waitQueue.ts) starts the oldest queued bead with no
    // further action here.
    await waitFor(`${BYE} to start once ${SHOUT}'s slot frees`, () => beadLabels(BYE).includes('dispatch-running'), 90_000);
    await sleep(SETTLE);
    await runCommand('Beadweaver: Refresh');
    await sleep(SETTLE);
    await screenshot('04-bye-started-once-room-freed');

    // demo-bye's own scripted session ends the same way; once neither bead is running, the ledger
    // and status bar fall back to the as-of state between sessions, the same shape as capture 01.
    await waitFor(`${BYE} to finish and free the last slot`, () => !beadLabels(BYE).includes('dispatch-running'), 90_000);
    await sleep(SETTLE);
    await runCommand('Beadweaver: Refresh');
    await sleep(SETTLE);
    await screenshot('05-ledger-and-status-bar-between-sessions');
  });
});
