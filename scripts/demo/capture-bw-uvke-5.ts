/**
 * VS Code UI screenshot capture for bw-uvke.5: the Gates page shows where each gate value comes from.
 *
 * Run via: npm run demo:capture -- gates
 * Output:  <BW_DEMO_OUT>/ 01-project-view.png, 02-area-view.png (whole window), default docs/demos/bw-uvke.5/
 *
 * The scenario points BEADWEAVER_HOME at a scratch directory (run-extest.js, `scratchHome`), never the real
 * ~/.beadweaver. This script seeds the three layers there: a global value, a local value that goes below the team's, and the
 * team's own (the repo layer is read from the landed tree, `refs/beadweaver/main`, so it is committed into the demo
 * workspace's repo with git plumbing, leaving no working-tree change). The team locks Merge and adds one rule for the
 * `kit-hooks` area, which the area view shows and the project view does not.
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-uvke.5');
const WORKSPACE = process.env.BW_DEMO_PATH ?? '';
const HOME = process.env.BEADWEAVER_HOME ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const git = (args: string[], input?: string): string => execFileSync('git', args, { cwd: WORKSPACE, input, encoding: 'utf8' }).trim();
const writeJson = (file: string, value: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};

/** Commits `.beadweaver/settings.json` onto `refs/beadweaver/main` without touching the working tree or HEAD. */
function landTeamSettings(settings: unknown): void {
  const blob = git(['hash-object', '-w', '--stdin'], JSON.stringify(settings));
  const sub = git(['mktree'], `100644 blob ${blob}\tsettings.json\n`);
  const tree = git(['mktree'], `040000 tree ${sub}\t.beadweaver\n`);
  const commit = git(['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', 'commit-tree', tree, '-m', 'team gate settings (bw-uvke.5 demo)']);
  git(['update-ref', 'refs/beadweaver/main', commit]);
}

suite('bw-uvke.5 Demo Capture: where each gate value comes from', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    assert.ok(HOME !== '' && WORKSPACE !== '', 'run this through `npm run demo:capture -- gates`: it sets a scratch BEADWEAVER_HOME');
    fs.mkdirSync(OUT_DIR, { recursive: true });
    writeJson(path.join(HOME, 'settings.json'), { gates: { launch: { entries: [{ type: 'check', mode: 'human-before' }] } } });
    writeJson(path.join(HOME, 'projects', `${path.basename(WORKSPACE)}.json`), { gates: { plan: { entries: [{ type: 'human', mode: 'human-after' }] } } });
    landTeamSettings({
      areas: { 'kit-hooks': ['kit/hooks/'] },
      gates: {
        plan: { entries: [{ type: 'human', mode: 'human-before' }] },
        merge: {
          lock: { minimum: 'human-before' },
          entries: [
            { type: 'human', mode: 'human-before' },
            { type: 'ai-review', mode: 'human-before', when: { areas: ['kit-hooks'] } },
          ],
        },
      },
    });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  const shot = async (name: string): Promise<void> => {
    await sleep(3000);
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64'));
  };

  test('01-project-view and 02-area-view', async function () {
    const workbench = new Workbench();
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    await workbench.executeCommand('Beadweaver: Show Gates');
    for (let i = 0; i < 3; i++) {
      await workbench.executeCommand('View: Zoom Out');
    }
    await sleep(3000);
    await shot('01-project-view.png');

    const view = new WebView();
    await view.switchToFrame(20_000);
    await (await view.findWebElement(By.css('option[value="area:kit-hooks"]'))).click();
    await view.switchBack();
    await sleep(3000);
    await shot('02-area-view.png');
  });
});
