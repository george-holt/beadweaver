/**
 * bw-dhns.2: the decision page at Merge says what a session changed outside its worktree. Seeds two Ready-to-merge beads
 * (demo-play2 with three outside paths, demo-play3 with none), opens each through Merge… on its Needs-the-user row, and
 * screenshots the top of the page.
 *
 * Run via: npm run demo:capture -- outside-changes --out <folder>
 * Output:  <folder>/flagged.png, <folder>/clean.png
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ActivityBar, By, CustomTreeItem, CustomTreeSection, SideBarView, VSBrowser, WebView, Workbench } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-dhns.2');
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const BD: string = require('../../scripts/seed-bw-demo.js').BD;

const bd = (...args: string[]): void => void execFileSync(BD, args, { cwd: DEMO_PATH, encoding: 'utf8' });

function seed(id: string, outside: object): void {
  const verify = { passed: true, label: 'dispatch-needs-merge', checks: [{ name: 'handoff', ok: true, detail: 'outcome done' }, { name: 'outside-changes', ok: true, ...outside }] };
  bd('update', id, '--add-label', 'dispatch-needs-merge', '--set-metadata', `verify=${JSON.stringify(verify)}`);
}

async function capture(workbench: Workbench, id: string, name: string): Promise<void> {
  const view = (await (await new ActivityBar().getViewControl('Beadweaver'))?.openView()) as SideBarView;
  await workbench.executeCommand('Beadweaver: Refresh');
  await sleep(4000);
  const section = await view.getContent().getSection<CustomTreeSection>('Active Beads', CustomTreeSection);
  await section.expand();
  await sleep(2500);
  const item = (await section.findItem(async (el) => (await el.getLabel()).startsWith(id), 3)) as CustomTreeItem | undefined;
  if (!item) {
    const rows = await Promise.all((await section.getVisibleItems()).map((i) => i.getLabel()));
    throw new Error(`${id} not found under Active Beads: ${JSON.stringify(rows)}`);
  }
  const entry = await (await item.openContextMenu()).getItem('Beadweaver: Merge…');
  if (!entry) {
    throw new Error(`no Merge… entry on ${id}`);
  }
  await entry.select();
  await sleep(4000);
  await workbench.executeCommand('Notifications: Clear All Notifications');
  await workbench.executeCommand('View: Close Primary Side Bar');
  const webview = new WebView();
  await webview.switchToFrame(20_000);
  const parts = await webview.findWebElements(By.css('section.outside'));
  // A clean bead has no section; its screenshot is the top of the page, where the warning would be.
  if (parts.length !== (name === 'clean' ? 0 : 1)) {
    throw new Error(`${id}: ${parts.length} outside-the-worktree sections on the ${name} page`);
  }
  if (parts[0]) {
    await VSBrowser.instance.driver.executeScript('arguments[0].scrollIntoView({block:"center"})', parts[0]);
  }
  await webview.switchBack();
  await sleep(1000);
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await VSBrowser.instance.driver.takeScreenshot(), 'base64'));
  await workbench.executeCommand('View: Close Editor');
  await sleep(1000);
}

suite('What a session changed outside its worktree, at Merge (bw-dhns.2)', function () {
  this.timeout(180_000);

  suiteSetup(async function () {
    fs.mkdirSync(OUT, { recursive: true });
    seed('demo-play2', {
      warning: true,
      detail: '3 paths changed outside the worktree',
      outside: {
        since: '2026-12-22T17:00:00.000Z',
        paths: ['C:/Users/sam/.claude/settings.json', 'C:/src/bw-demo/README.md', 'C:/src/bw-demo/.git/hooks/pre-commit'],
        others: ['demo-play1'],
        total: 3,
      },
    });
    seed('demo-play3', { detail: 'nothing changed outside the worktree' });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(5000);
  });

  test('a flagged bead', async function () {
    await capture(new Workbench(), 'demo-play2', 'flagged');
  });

  test('a clean bead', async function () {
    await capture(new Workbench(), 'demo-play3', 'clean');
  });
});
