/**
 * Screenshot evidence for bw-ruag (AC4): View Verify Log is offered on a Ready to merge row, from its Active Beads
 * context menu, and opens the passing verify run's full-output log. `demo-play2` is staged `dispatch-needs-merge` by
 * `--stage`; this script records a passing `verify` metadata value (with a `logPath`) on it and writes that log file.
 *
 * Run via: npm run demo:capture-bw-ruag
 * Output:  docs/demos/bw-ruag/screenshots/
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { VSBrowser, Workbench, ActivityBar, SideBarView, CustomTreeSection, CustomTreeItem } from 'vscode-extension-tester';

const SCREENSHOTS_DIR = process.env.BW_DEMO_OUT ? path.join(process.env.BW_DEMO_OUT, 'screenshots') : path.resolve(__dirname, '../../docs/demos/bw-ruag/screenshots');
const SETTLE = 2500;
const LONG_SETTLE = 4000;
const DEMO_PATH = process.env.BW_DEMO_PATH ?? '';
const ID = 'demo-play2';

/** bd.exe beside the npm shim on Windows (execFile cannot run bd.cmd), else plain bd -- as setup-demo-state.js. */
function bdBinary(): string {
  if (process.platform !== 'win32') {
    return 'bd';
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
    if (fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) {
      return exe;
    }
  }
  return 'bd';
}

async function screenshot(name: string): Promise<void> {
  const img = await VSBrowser.instance.driver.takeScreenshot();
  fs.writeFileSync(path.join(SCREENSHOTS_DIR, `${name}.png`), Buffer.from(img, 'base64'));
  console.log(`  Captured: ${name}.png`);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('bw-ruag Demo Capture: View Verify Log on a Ready to merge bead', function () {
  this.timeout(120_000);
  let workbench: Workbench;

  suiteSetup(async function () {
    this.timeout(60_000);
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    const logPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ruag-')), 'verify-run.log');
    fs.writeFileSync(
      logPath,
      ['$ npm run compile', 'exit 0', '', '$ npm test', '  4147 passing (1m)', 'exit 0', '', 'verify: all checks passed', ''].join('\n'),
    );
    const verify = JSON.stringify({ passed: true, reason: 'all checks passed', logPath });
    execFileSync(bdBinary(), ['update', ID, '--set-metadata', `verify=${verify}`], { cwd: DEMO_PATH, encoding: 'utf8' });
    await VSBrowser.instance.waitForWorkbench();
    await sleep(LONG_SETTLE);
    workbench = new Workbench();
  });

  test('01-view-verify-log-on-ready-to-merge', async function () {
    const control = await new ActivityBar().getViewControl('Beadweaver');
    const view = (await control?.openView()) as SideBarView;
    await sleep(SETTLE);
    await workbench.executeCommand('Beadweaver: Refresh');
    await sleep(LONG_SETTLE);
    const section = await view.getContent().getSection<CustomTreeSection>('Active Beads', CustomTreeSection);
    await section.expand();
    await sleep(SETTLE);
    const item = (await section.findItem(async (el) => (await el.getLabel()).startsWith(ID), 2)) as CustomTreeItem | undefined;
    if (!item) {
      throw new Error(`${ID} not found in the Active Beads tree`);
    }
    const menu = await item.openContextMenu();
    const entry = await menu.getItem('Beadweaver: View Verify Log');
    if (!entry) {
      await screenshot('debug-menu-item-not-found');
      throw new Error('"Beadweaver: View Verify Log" not in the Ready to merge row\'s context menu');
    }
    await screenshot('01-ready-to-merge-context-menu');
    await entry.select();
    await sleep(LONG_SETTLE);
    await screenshot('02-verify-log-opened');
  });
});
