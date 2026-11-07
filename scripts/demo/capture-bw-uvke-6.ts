/**
 * VS Code UI screenshot capture for bw-uvke.6: editing a gate, and choosing which layer to write.
 *
 * Run via: npm run demo:capture -- gates-edit
 * Output:  <BW_DEMO_OUT>/ 01-editor-layers.png, 02-editor-team-lock.png; default docs/demos/bw-uvke.6/
 *
 * Seeds a scratch BEADWEAVER_HOME (run-extest.js, `scratchHome`), never the real ~/.beadweaver: the team locks Merge (committed
 * onto `refs/beadweaver/main` by git plumbing, as the landed tree is the only place the team layer is read from). Plan is
 * unlocked, so its editor shows the three layer choices; Merge's editor shows the lock and defaults to the team layer.
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { By, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT_DIR = process.env.BW_DEMO_OUT ?? path.resolve(__dirname, '../../docs/demos/bw-uvke.6');
const WORKSPACE = process.env.BW_DEMO_PATH ?? '';
const HOME = process.env.BEADWEAVER_HOME ?? '';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const git = (args: string[], input?: string): string => execFileSync('git', args, { cwd: WORKSPACE, input, encoding: 'utf8' }).trim();

function landTeamSettings(settings: unknown): void {
  const blob = git(['hash-object', '-w', '--stdin'], JSON.stringify(settings));
  const sub = git(['mktree'], `100644 blob ${blob}\tsettings.json\n`);
  const tree = git(['mktree'], `040000 tree ${sub}\t.beadweaver\n`);
  const commit = git(['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', 'commit-tree', tree, '-m', 'team gate settings (bw-uvke.6 demo)']);
  git(['update-ref', 'refs/beadweaver/main', commit]);
}

suite('bw-uvke.6 Demo Capture: edit a gate and choose the layer', function () {
  this.timeout(300_000);

  suiteSetup(async function () {
    this.timeout(120_000);
    assert.ok(HOME !== '' && WORKSPACE !== '', 'run this through `npm run demo:capture -- gates-edit`: it sets a scratch BEADWEAVER_HOME');
    fs.mkdirSync(OUT_DIR, { recursive: true });
    landTeamSettings({ gates: { merge: { lock: { minimum: 'human-before' }, entries: [{ type: 'human', mode: 'human-before' }] } } });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(8000);
  });

  const shot = async (name: string): Promise<void> => {
    await sleep(2500);
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64'));
  };

  const openEditor = async (gate: string): Promise<WebView> => {
    const view = new WebView();
    await view.switchToFrame(20_000);
    await (await view.findWebElement(By.css(`[data-edit-gate="${gate}"]`))).click();
    return view;
  };

  test('01-editor-layers and 02-editor-team-lock', async function () {
    const workbench = new Workbench();
    await workbench.executeCommand('Notifications: Clear All Notifications').catch(() => undefined);
    await workbench.executeCommand('Beadweaver: Show Gates');
    await sleep(3000);
    let view = await openEditor('plan');
    await view.switchBack();
    await shot('01-editor-layers.png');

    view = new WebView();
    await view.switchToFrame(20_000);
    await (await view.findWebElement(By.css('#cancel'))).click();
    await view.switchBack();
    await sleep(2500);
    view = await openEditor('merge');
    await view.switchBack();
    await shot('02-editor-team-lock.png');
  });
});
