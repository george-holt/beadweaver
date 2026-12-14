import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { openProjectSettings } from '../../../settings/openProjectSettings';
import { projectName, projectSettingsPath } from '../../../settings/projectSettings';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

suite('project settings schema and Open Project Settings (bw-unfy.4)', () => {
  // "every key readProjectSettings reads appears in the project schema" moved to src/test/suite/rules/repoRules.test.ts (bw-fmsy).

  test('Open Project Settings creates <home>/projects/<name>.json under the fixture home and opens it; an existing file is kept', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-open-settings-'));
    const opened: string[] = [];
    const workspace = path.join(os.tmpdir(), 'my-project');
    const expected = projectSettingsPath(home, projectName(workspace));
    assert.ok(!fs.existsSync(expected));

    const file = await openProjectSettings({ home, workspace, open: async (f) => { opened.push(f); await vscode.window.showTextDocument(vscode.Uri.file(f)); } });

    assert.strictEqual(file, expected);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(expected, 'utf8')), {});
    assert.deepStrictEqual(opened, [expected]);
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath.toLowerCase(), expected.toLowerCase());

    fs.writeFileSync(expected, '{ "sessionCap": 3 }\n');
    await openProjectSettings({ home, workspace, open: async () => undefined });
    assert.strictEqual(fs.readFileSync(expected, 'utf8'), '{ "sessionCap": 3 }\n');
  });

  test('the registered command opens the file under BEADWEAVER_HOME for the open folder; with no folder it creates nothing', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-open-settings-cmd-'));
    const prior = process.env.BEADWEAVER_HOME;
    process.env.BEADWEAVER_HOME = home;
    try {
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const result = await vscode.commands.executeCommand<string | undefined>('beadweaver.projectSettings');
      if (folder) {
        const expected = projectSettingsPath(home, projectName(folder));
        assert.strictEqual(result, expected);
        assert.ok(fs.existsSync(expected));
      } else {
        assert.strictEqual(result, undefined);
        assert.ok(!fs.existsSync(path.join(home, 'projects')));
      }
    } finally {
      if (prior === undefined) {
        delete process.env.BEADWEAVER_HOME;
      } else {
        process.env.BEADWEAVER_HOME = prior;
      }
    }
  });
});
