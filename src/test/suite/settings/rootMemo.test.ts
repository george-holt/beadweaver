import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RootMemo } from '../../../backend/rootMemo';
import { projectSettingsGeneration, projectSettingsPath, writeProjectValue } from '../../../settings/projectSettings';

suite('beadsFolder memo (bw-caec)', () => {
  test('the settings are not read again while the key is unchanged', () => {
    let reads = 0;
    const memo = new RootMemo(() => 0);
    for (let i = 0; i < 50; i++) {
      assert.strictEqual(memo.get('a|x|0', () => (reads++, '/root')), '/root');
    }
    assert.strictEqual(reads, 1);
  });

  test('a changed key (another folder, setting or settings write) reads again', () => {
    let reads = 0;
    const memo = new RootMemo(() => 0);
    memo.get('a|x|0', () => (reads++, '/r1'));
    assert.strictEqual(memo.get('a|x|1', () => (reads++, '/r2')), '/r2');
    assert.strictEqual(reads, 2);
  });

  test('an edit made outside Beadweaver is picked up once the entry is older than its bound', () => {
    let t = 0;
    let reads = 0;
    const memo = new RootMemo(() => t, 1000);
    memo.get('k', () => (reads++, '/r'));
    t = 999;
    memo.get('k', () => (reads++, '/r'));
    assert.strictEqual(reads, 1);
    t = 1000;
    memo.get('k', () => (reads++, '/r'));
    assert.strictEqual(reads, 2);
  });

  test('a settings write through the module changes the generation', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-memo-home-'));
    fs.mkdirSync(path.dirname(projectSettingsPath(home, 'p')), { recursive: true });
    const before = projectSettingsGeneration();
    writeProjectValue(home, 'p', 'rankMode', 'epicFirst');
    assert.notStrictEqual(projectSettingsGeneration(), before);
  });
});
