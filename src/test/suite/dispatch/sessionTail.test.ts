import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OutputTail, stripAnsi, writeSessionLog } from '../../../dispatch/sessionTail';

suite('sessionTail (bw-anmf)', () => {
  test('stripAnsi removes colour and cursor escapes and keeps the text', () => {
    assert.strictEqual(stripAnsi('\u001b[31mfail\u001b[0m\u001b[2K ok\u001b]0;title\u0007'), 'fail ok');
  });

  test('OutputTail keeps only the last max characters across chunks', () => {
    const t = new OutputTail(5);
    t.append('abc');
    t.append('defg');
    assert.strictEqual(t.text(), 'cdefg');
  });

  test('writeSessionLog writes <dir>/<bead>.log, creating the folder, and returns its path', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-anmf-')), 'sessions');
    const file = writeSessionLog(dir, 'bw-a', 'boom\n');
    assert.strictEqual(file, path.join(dir, 'bw-a.log'));
    assert.strictEqual(fs.readFileSync(file as string, 'utf8'), 'boom\n');
  });

  test('writeSessionLog writes nothing for blank output, and returns none when the folder cannot be written', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-anmf-'));
    assert.strictEqual(writeSessionLog(dir, 'bw-a', '  \n'), undefined);
    const blocker = path.join(dir, 'file');
    fs.writeFileSync(blocker, '');
    assert.strictEqual(writeSessionLog(path.join(blocker, 'sessions'), 'bw-a', 'x'), undefined);
  });
});
