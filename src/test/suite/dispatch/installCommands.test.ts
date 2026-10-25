import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { installCommands, planInstall } from '../../../dispatch/installCommands';

suite('installCommands (docs/design/command-names.md#installing-the-commands)', () => {
  let src: string;
  let ws: string;
  const dest = () => path.join(ws, '.claude', 'commands');
  setup(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-install-'));
    src = path.join(root, 'src');
    ws = path.join(root, 'ws');
    fs.mkdirSync(src);
    fs.mkdirSync(ws);
    fs.writeFileSync(path.join(src, 'bw-dispatch.md'), 'shipped dispatch');
    fs.writeFileSync(path.join(src, 'bw-other.md'), 'shipped other');
  });
  teardown(() => fs.rmSync(path.dirname(src), { recursive: true, force: true }));

  // Beadweaver ships only bw-dispatch (bw-pyyk); a second name keeps the per-name behaviour under test.
  const names = ['bw-dispatch', 'bw-other'];

  test('writes every named file into a workspace with no .claude/commands', () => {
    const r = installCommands(src, ws, names, new Set());
    assert.deepStrictEqual(r.written.sort(), names);
    assert.strictEqual(fs.readFileSync(path.join(dest(), 'bw-dispatch.md'), 'utf8'), 'shipped dispatch');
    assert.strictEqual(fs.readFileSync(path.join(dest(), 'bw-other.md'), 'utf8'), 'shipped other');
  });

  test('never overwrites a differing existing file unless named in overwrite', () => {
    fs.mkdirSync(dest(), { recursive: true });
    fs.writeFileSync(path.join(dest(), 'bw-dispatch.md'), 'my edits');
    assert.deepStrictEqual(planInstall(src, ws, names), { missing: ['bw-other'], same: [], differs: ['bw-dispatch'] });
    const r = installCommands(src, ws, names, new Set());
    assert.deepStrictEqual(r.written, ['bw-other']);
    assert.deepStrictEqual(r.skipped, ['bw-dispatch']);
    assert.strictEqual(fs.readFileSync(path.join(dest(), 'bw-dispatch.md'), 'utf8'), 'my edits');
    const r2 = installCommands(src, ws, names, new Set(['bw-dispatch']));
    assert.deepStrictEqual(r2.written, ['bw-dispatch']);
    assert.strictEqual(fs.readFileSync(path.join(dest(), 'bw-dispatch.md'), 'utf8'), 'shipped dispatch');
  });

  test('an identical existing file is left alone', () => {
    installCommands(src, ws, names, new Set());
    assert.deepStrictEqual(planInstall(src, ws, names), { missing: [], same: names, differs: [] });
    assert.deepStrictEqual(installCommands(src, ws, names, new Set()).written, []);
  });
});
