import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { nodeSessionFiles } from '../../../dispatch/claudeSessionFiles';

suite('nodeSessionFiles', () => {
  test('reads every file in the directory, and throws when the directory is missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-sessions-'));
    try {
      fs.writeFileSync(path.join(dir, '1.json'), '{"a":1}');
      assert.deepStrictEqual(nodeSessionFiles(dir).read(), [{ name: '1.json', text: '{"a":1}' }]);
      assert.throws(() => nodeSessionFiles(path.join(dir, 'nope')).read());
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('isAlive is true for this process and false for a pid that cannot exist', () => {
    const f = nodeSessionFiles(os.tmpdir());
    assert.strictEqual(f.isAlive(process.pid), true);
    assert.strictEqual(f.isAlive(2 ** 31 - 2), false);
  });
});
