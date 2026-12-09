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
});
