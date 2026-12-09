/**
 * The persistent capacity alert in a real VS Code window (bw-cbxp AC2, docs/design/notifications.md): with a set
 * reading that has the window on pace to run out (BW_DEMO_CAPACITY, run by scripts/demo/run-persistent-alert-demo.js),
 * the extension raises one error notification with an Open Active Beads button, and it is still on screen well past
 * the time a warning or info notification fades. It then dismisses the notification and checks it is not raised again
 * while the capacity stays low (once per occurrence).
 *
 * Run via: npm run demo:persistent-alert
 * Output:  <BW_DEMO_OUT>/ 01-alert-raised.png, 02-alert-after-timeout.png and alert.txt (the message, type, buttons
 *          and how long the alert had been up when it was last seen).
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { NotificationType, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-cbxp');
/** Longer than VS Code's auto-hide for a notification that is not sticky (10 s; a warning with buttons still fades). */
const PAST_TOAST_TIMEOUT_MS = 25_000;
const ALERT = /Claude capacity is about to run out/;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function findAlert(workbench: Workbench) {
  for (const n of await workbench.getNotifications()) {
    if (ALERT.test(await n.getMessage().catch(() => ''))) {
      return n;
    }
  }
  return undefined;
}

suite('bw-cbxp Demo Capture: the capacity alert stays on screen until dismissed', function () {
  this.timeout(240_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    await VSBrowser.instance.waitForWorkbench();
  });

  test('01-capacity-alert-is-sticky', async function () {
    const workbench = new Workbench();
    const driver = VSBrowser.instance.driver;
    const shot = async (name: string): Promise<void> => {
      fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(await driver.takeScreenshot(), 'base64'));
    };

    // The extension reads the set capacity reading within seconds of activating.
    let raisedAt = 0;
    for (let i = 0; i < 40 && !raisedAt; i++) {
      await sleep(1500);
      if (await findAlert(workbench)) {
        raisedAt = Date.now();
      }
    }
    assert.ok(raisedAt, 'the capacity alert was raised');
    await shot('01-alert-raised');

    await sleep(PAST_TOAST_TIMEOUT_MS);
    const alert = await findAlert(workbench);
    assert.ok(alert, `the alert is still showing ${PAST_TOAST_TIMEOUT_MS / 1000} s later`);
    assert.strictEqual(await alert!.getType(), NotificationType.Error, 'it is an error notification');
    const actions = (await alert!.getActions()).length ? await Promise.all((await alert!.getActions()).map((a) => a.getTitle())) : [];
    assert.deepStrictEqual(actions, ['Open Active Beads']);
    const message = await alert!.getMessage();
    await shot('02-alert-after-timeout');
    const seenFor = Math.round((Date.now() - raisedAt) / 1000);

    // Dismissed, it is not raised again while the condition holds.
    await alert!.dismiss();
    await sleep(8000);
    assert.strictEqual(await findAlert(workbench), undefined, 'a dismissed alert is not raised again while capacity stays low');

    fs.writeFileSync(path.join(OUT_DIR, 'alert.txt'), `Message: ${message}\nType: error\nButtons: ${actions.join(', ')}\nStill showing after: ${seenFor} s\n`);
    console.log(`  ${message}\n  still showing after ${seenFor} s`);
  });
});
