/**
 * VS Code UI screenshot capture for bw-tfwx.16: the Gates page lists the project's validations and each gate's loop settings.
 *
 * Run via: npm run demo:capture -- gates-loop
 * Output:  <BW_DEMO_OUT>/ 01-merge-validations.png, 02-merge-loop.png, 03-editor-loop.png; default the bead's media folder, .beads/bw-media/bw-tfwx.16/ (never committed)
 *
 * Seeds a scratch BEADWEAVER_HOME (run-extest.js, `scratchHome`), never the real ~/.beadweaver: the local file declares three
 * validations (one required on this computer, one optional on GitHub CI that an agent may ask for, one scheduled) and a loop
 * setting; the project (landed) layer sets and locks the failed-round count, so the page shows a locked value and where each
 * setting came from.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../../../bw-media/bw-tfwx.16');
const WORKSPACE = process.env.BW_DEMO_PATH ?? '';
const HOME = process.env.BEADWEAVER_HOME ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const layers = require('../../scripts/ui-review/fixtures/settingsLayers.js');
const writeJson: (file: string, value: unknown) => void = layers.writeJson;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const projectKeys = require('../../kit/hooks/lib/project-key.js');

suite('bw-tfwx.16 Demo Capture: validations and loop settings on the Gates page', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    assert.ok(HOME !== '' && WORKSPACE !== '', 'run this through `npm run demo:capture -- gates-loop`: it sets a scratch BEADWEAVER_HOME');
    fs.mkdirSync(OUT_DIR, { recursive: true });
    writeJson(projectKeys.projectSettingsFile(HOME, projectKeys.projectKey(WORKSPACE)), {
      validations: [
        { name: 'unit', trigger: 'event', on: 'bead.merge-gate', commands: ['npm test'] },
        { name: 'windows-ci', runsOn: 'githubCi', workflow: 'ci.yml', job: 'windows', agentMayRequest: true },
        { name: 'nightly', trigger: 'cron', schedule: '0 3 * * *', commands: ['npm run test:all'] },
      ],
      gates: { merge: { loop: { optionalRuns: 4, stopOn: ['repeated-cause', 'budget-used'] } } },
    });
    layers.landTeamSettings(WORKSPACE, { gates: { merge: { loop: { failedRounds: 5, lock: true } } } }, 'team loop settings (bw-tfwx.16 demo)');
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  const shot = async (name: string): Promise<void> => {
    await sleep(2500);
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64'));
  };

  const scrollTo = async (selector: string): Promise<void> => {
    const view = new WebView();
    await view.switchToFrame(20_000);
    const el = await view.findWebElement(By.css(selector));
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({ block: "start" })', el);
    await view.switchBack();
  };

  test('01-merge-validations, 02-merge-loop and 03-editor-loop', async function () {
    const workbench = new Workbench();
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    await workbench.executeCommand('Beadweaver: Show Gates');
    await sleep(3000);
    await scrollTo('[data-validation-pool]');
    await shot('01-merge-validations.png');
    await scrollTo('[data-loop="merge"]');
    await shot('02-merge-loop.png');

    const view = new WebView();
    await view.switchToFrame(20_000);
    await (await view.findWebElement(By.css('[data-edit-gate="merge"]'))).click();
    await view.switchBack();
    await sleep(2500);
    await scrollTo('[data-loop-fields]');
    await shot('03-editor-loop.png');
  });
});
