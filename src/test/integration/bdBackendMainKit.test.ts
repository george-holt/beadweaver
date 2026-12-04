import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readMainKitConfig } from '../../backend/bdBackend';

/**
 * bw-axzc.1, real git: the kit config the extension reads is main's committed one, whatever branch the
 * main checkout has checked out and whatever its working tree holds. The unit tier covers the id-format
 * decision with an injected reader (src/test/suite/backend/bdBackend.test.ts); this covers the git read itself.
 */
suite('idFormat from main (real git, bw-axzc.1)', () => {
  let dir: string;
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', windowsHide: true });
  const writeConfig = (idFormat: string) => {
    fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat }));
  };
  const idFormatOf = (text: string | null | undefined) => (text ? (JSON.parse(text) as { idFormat?: string }).idFormat : text);

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mainkit-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    writeConfig('bw');
    git('add', '.claude');
    git('commit', '-q', '-m', 'kit');
  });

  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a branch that changes the config, checked out in the main checkout, does not change idFormat', async () => {
    git('checkout', '-q', '-b', 'feature');
    writeConfig('other');
    git('commit', '-qam', 'the branch changes the config');
    assert.strictEqual(idFormatOf(await readMainKitConfig(dir)), 'bw');
  });

  test('an uncommitted edit in the working tree does not change idFormat either', async () => {
    writeConfig('other');
    assert.strictEqual(idFormatOf(await readMainKitConfig(dir)), 'bw');
  });

  test('a branch with no .claude/kit at all, checked out, still reads main', async () => {
    git('checkout', '-q', '-b', 'nokit');
    git('rm', '-rq', '.claude');
    git('commit', '-qm', 'no kit');
    assert.ok(!fs.existsSync(path.join(dir, '.claude')));
    assert.strictEqual(idFormatOf(await readMainKitConfig(dir)), 'bw');
  });

  test('main carrying no kit config reads as none (null), not as the working tree', async () => {
    git('rm', '-rq', '.claude');
    git('commit', '-qm', 'main drops the kit');
    writeConfig('bw'); // a working-tree file, untracked
    assert.strictEqual(await readMainKitConfig(dir), null);
  });

  test('a directory that is not a git repo reads as undefined, so the caller falls back to the working tree', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-mainkit-plain-'));
    try {
      assert.strictEqual(await readMainKitConfig(plain), undefined);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });
});
