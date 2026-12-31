/**
 * bw-xbtm: the picker Verify now shows after a failed verify, in a real VS Code window on the complex bw-demo seed. A
 * waiting bead is given a failed verify record naming the demo repo as its worktree, once on the code as it is now and
 * once on code that can no longer be read (the suggestion with a reason). Escape closes it, so nothing runs.
 *
 * Run via: npm run demo:capture-bw-xbtm
 * Output:  BW_DEMO_OUT, else .beads/bw-media/bw-xbtm of the main checkout.
 */
import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { By, InputBox, Key, ModalDialog, until, VSBrowser, Workbench } from 'vscode-extension-tester';

const OUT = process.env.BW_DEMO_OUT ? path.resolve(process.env.BW_DEMO_OUT) : path.resolve(__dirname, '../../docs/demos/bw-xbtm');
/** bd.exe beside the npm shim on Windows (execFile cannot run bd.cmd), else plain bd -- as setup-demo-state.js. */
function bdBinary(): string {
  if (process.env.BW_REAL_BD) {
    return process.env.BW_REAL_BD;
  }
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      const exe = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.exe');
      if (fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(exe)) {
        return exe;
      }
    }
  }
  return 'bd';
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

suite('Re-running only what failed (bw-xbtm)', function () {
  this.timeout(10 * 60_000);
  const driver = () => VSBrowser.instance.driver;
  let id = '';
  let repo = '';

  const bd = (...args: string[]) => execFileSync(bdBinary(), args, { cwd: repo, encoding: 'utf8', windowsHide: true });
  function failedRecord(testedTree: string): void {
    const at = new Date(Date.now() - 20 * 60_000).toISOString();
    const runs = [
      { command: 'npm run compile', exitCode: 0 },
      { command: 'npm test', exitCode: 0 },
      { command: 'npm run test:integration', exitCode: 1, failingTests: ['bead page shows the result above the definition after a merge'] },
    ];
    const record = { passed: false, label: 'dispatch-waiting', waitingReason: 'checks-failed', testedTree, at, checks: [{ name: 'rerun', ok: false, detail: '`npm run test:integration` exit 1', runs }] };
    bd('update', id, '--set-metadata', `verify=${JSON.stringify(record)}`);
  }

  suiteSetup(async function () {
    this.timeout(120_000);
    repo = process.env.BW_DEMO_PATH ?? '';
    assert.ok(repo, 'run through scripts/demo/run-extest.js (npm run demo:capture-bw-xbtm)');
    fs.mkdirSync(OUT, { recursive: true });
    const waiting = JSON.parse(bd('list', '--label=dispatch-waiting', '--json')) as { id: string }[];
    assert.ok(waiting.length > 0, 'the staged seed has no waiting bead');
    id = waiting[0].id;
    bd('update', id, '--set-metadata', 'waiting_reason=checks-failed', '--set-metadata', `git_worktree_path=${repo.replace(/\\/g, '/')}`);
    await VSBrowser.instance.waitForWorkbench();
    await sleep(3500);
  });

  const shot = async (name: string): Promise<void> => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await driver().takeScreenshot(), 'base64'));

  async function capture(name: string, dialog = false): Promise<void> {
    await sleep(3000);
    await new Workbench().executeCommand('Notifications: Clear All');
    await new Workbench().executeCommand('Beadweaver: Verify Now');
    const pickBead = await InputBox.create();
    await pickBead.setText(id);
    await sleep(1000);
    await pickBead.confirm();
    if (dialog) {
      await driver().wait(until.elementLocated(By.css('.monaco-dialog-box')), 30_000);
      await sleep(1000);
      await shot('dialog-reason');
      await new ModalDialog().pushButton('Choose what to run…');
    }
    await driver().wait(async () => (await (await InputBox.create()).getTitle().catch(() => ''))?.startsWith(`Verify ${id} again`), 30_000);
    await sleep(1000);
    await shot(name);
    await driver().actions().sendKeys(Key.ESCAPE).perform();
    await sleep(1000);
  }

  test('unchanged since the failed run', async () => {
    failedRecord(execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: repo, encoding: 'utf8' }).trim());
    await capture('picker-unchanged');
  });

  test('changed, with a suggestion and its reason', async () => {
    failedRecord('0'.repeat(40));
    await capture('picker-suggestion', true);
  });
});
