import * as assert from 'assert';
import * as vscode from 'vscode';

suite('Beadweaver extension', () => {
  test('activates', async () => {
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    assert.ok(ext, 'extension is installed in the host');
    await ext.activate();
    assert.strictEqual(ext.isActive, true);
  });

  test('registers its commands', async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('beadweaver.ping'));
  });
});
