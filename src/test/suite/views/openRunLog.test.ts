import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/** Waits until `cond` holds, up to `ms`. */
async function until(cond: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 100));
  }
}

suite('open log at step (bw-gtzc)', () => {
  test('open log at step: clicking a step opens the log with the cursor on the step\'s first line', async function () {
    this.timeout(30000);
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-open-step-'));
    const log = path.join(dir, '20261208T120000Z-verify-step.log');
    fs.writeFileSync(log, '$ npm ci\nok\n\n$ npm test\nfail 1\n\n$ npm run lint\n');
    try {
      await vscode.commands.executeCommand('beadweaver.openRunLog', { logPath: log, line: 4 });
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor, 'a tab opened');
      assert.strictEqual(editor.selection.active.line, 3, 'the cursor is on the second step\'s `$ npm test` line');
      assert.strictEqual(editor.document.lineAt(editor.selection.active.line).text, '$ npm test');
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite('open log (bw-ubrt)', () => {
  test('open log: Open Log shows the run log in a read-only tab, and the tab grows while the run is going', async function () {
    this.timeout(30000);
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    assert.ok((await vscode.commands.getCommands(true)).includes('beadweaver.openRunLog'), 'the command is registered');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-open-log-'));
    const log = path.join(dir, '20261208T120000Z-verify-abcd.log');
    fs.writeFileSync(log, '$ npm run compile\nsrc/a.ts(3,4): error TS2322\n');
    try {
      await vscode.commands.executeCommand('beadweaver.openRunLog', { logPath: log });
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor, 'a tab opened');
      assert.strictEqual(editor.document.uri.scheme, 'beadweaver-run-log');
      assert.strictEqual(editor.document.getText(), '$ npm run compile\nsrc/a.ts(3,4): error TS2322\n');
      // Read-only: the tab is a content-provider document, not a file; there is nothing to save an edit into.
      await assert.rejects(async () => vscode.workspace.fs.writeFile(editor.document.uri, new Uint8Array()), 'the log cannot be written through its tab');
      assert.ok(!fs.readFileSync(log, 'utf8').startsWith('x'));

      fs.appendFileSync(log, '[exit 2, 900 ms]\n');
      await until(() => editor.document.getText().includes('[exit 2'), 10000);
      assert.match(editor.document.getText(), /\[exit 2, 900 ms\]\n$/, 'the open tab grew with the file');
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('open log without a row (an overflow menu, the Dispatch icon row, the palette) asks which check rather than doing nothing (bw-tcqa)', async () => {
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext);
    await ext.activate();
    const win = vscode.window as unknown as Record<string, unknown>;
    const orig = { pick: win.showQuickPick, info: win.showInformationMessage };
    const offered: { logPath?: string }[][] = [];
    const told: string[] = [];
    win.showQuickPick = async (items: { logPath?: string }[]) => void offered.push(items);
    win.showInformationMessage = async (m: string) => void told.push(m);
    try {
      await vscode.commands.executeCommand('beadweaver.openRunLog');
    } finally {
      win.showQuickPick = orig.pick;
      win.showInformationMessage = orig.info;
    }
    assert.strictEqual(offered.length + told.length, 1, 'the user is offered the checks, or told there is none');
    for (const items of offered) {
      assert.ok(items.length > 0 && items.every((i) => typeof i.logPath === 'string'), 'every offered check has a log');
    }
    for (const m of told) {
      assert.match(m, /No check has a log/);
    }
  });
});
