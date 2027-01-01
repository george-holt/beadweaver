import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeAreasLayer } from '../../../gates/writePolicy';
import { openProjectSettings } from '../../../settings/openProjectSettings';
import { recordOwnSettingsWrites, stopRecordingSettingsWrites } from '../../../settings/ownWrites';
import { projectSettingsPath, writeProjectValue } from '../../../settings/projectSettings';

suite('own settings writes (bw-hsaj)', () => {
  let home: string;
  const notes = (): string[] => {
    try {
      return fs.readFileSync(path.join(home, 'own-writes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { file: string }).file);
    } catch {
      return [];
    }
  };
  const noted = (file: string): number => notes().filter((f) => path.relative(fs.realpathSync.native(path.dirname(file)), path.dirname(f)) === '').length;

  setup(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-own-writes-'));
  });
  teardown(() => {
    stopRecordingSettingsWrites();
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('nothing is noted until the extension turns recording on', () => {
    writeProjectValue(home, 'p', 'rankMode', 'epicFirst');
    assert.deepStrictEqual(notes(), []);
  });

  test('a settings writer, the gates page and Open Project Settings creating the file are noted', async () => {
    recordOwnSettingsWrites(() => home);
    await openProjectSettings({ home, workspace: home, open: async () => undefined });
    assert.strictEqual(notes().length, 1, 'creating the file');
    writeProjectValue(home, 'p', 'rankMode', 'epicFirst');
    assert.strictEqual(noted(projectSettingsPath(home, 'p')), 1);
    const r = writeAreasLayer({ home, name: 'p' } as never, 'local', { docs: ['docs/'] });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(noted(projectSettingsPath(home, 'p')), 2);
  });

  test('a save in the editor is noted for a project settings file, and for no other file', () => {
    const editor = recordOwnSettingsWrites(() => home);
    const file = projectSettingsPath(home, 'p');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const save = (target: string, text: string): void => {
      editor.willSave(target);
      fs.writeFileSync(target, text);
      editor.didSave(target);
    };
    save(path.join(home, 'elsewhere.json'), '{}\n');
    assert.deepStrictEqual(notes(), []);
    save(file, '{"testSlotLimit":2}\n');
    assert.strictEqual(noted(file), 1);
  });
});
