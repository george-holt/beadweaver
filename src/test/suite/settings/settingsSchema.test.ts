import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { openProjectSettings } from '../../../settings/openProjectSettings';
import { projectName, projectSettingsPath } from '../../../settings/projectSettings';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

suite('project settings schema and Open Project Settings (bw-unfy.4)', () => {
  test('every key readProjectSettings reads appears in the project schema, which package.json registers', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src', 'settings', 'projectSettings.ts'), 'utf8');
    const start = source.indexOf('export function parseProjectSettings');
    const end = source.indexOf('\n}\n', start);
    assert.ok(start > 0 && end > start, 'found readProjectSettings');
    const read = new Set([...source.slice(start, end).matchAll(/\br\.(\w+)/g)].map((m) => m[1]));
    assert.ok(read.size >= 10, `found the keys it reads (${[...read].join(', ')})`);
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'project-settings.schema.json'), 'utf8'));
    const missing = [...read].filter((k) => !(k in schema.properties));
    assert.deepStrictEqual(missing, [], `settings read but missing from schemas/project-settings.schema.json: ${missing.join(', ')}`);

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const urls = (manifest.contributes.jsonValidation as { fileMatch: string; url: string }[]).map((j) => j.url);
    assert.ok(urls.includes('./schemas/project-settings.schema.json'));
    assert.ok(urls.includes('./schemas/machine-settings.schema.json'));
    for (const url of urls) {
      assert.ok(fs.existsSync(path.join(ROOT, url)), `${url} exists`);
    }
  });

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
