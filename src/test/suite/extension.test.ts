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
    assert.ok(commands.includes('beadweaver.refreshIssues'));
    assert.ok(commands.includes('beadweaver.openIssuesList'));
    assert.ok(commands.includes('beadweaver.launchBead'));
    assert.ok(commands.includes('beadweaver.takeOverBead'));
  });

  test('beadweaver.lite.maxSessions is a setting that defaults to 2', () => {
    assert.strictEqual(vscode.workspace.getConfiguration('beadweaver.lite').get('maxSessions'), 2);
  });

  test('contributes an Issues view in its own activity-bar container', () => {
    const contributes = vscode.extensions.getExtension('george-holt.beadweaver')?.packageJSON.contributes;
    const container = contributes.viewsContainers.activitybar.find((c: { id: string }) => c.id === 'beadweaver');
    assert.ok(container, 'activity-bar container');
    assert.ok(contributes.views.beadweaver.some((v: { id: string }) => v.id === 'beadweaver.issues'));
  });
});
